import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { trackEvent } from "@excalidraw/excalidraw/analytics";
import { encryptData } from "@excalidraw/excalidraw/data/encryption";
import { newElementWith } from "@excalidraw/element";
import throttle from "lodash.throttle";

import type { UserIdleState } from "@excalidraw/common";
import type { OrderedExcalidrawElement } from "@excalidraw/element/types";
import type {
  OnUserFollowedPayload,
  SocketId,
} from "@excalidraw/excalidraw/types";

import { WS_EVENTS, FILE_UPLOAD_TIMEOUT, WS_SUBTYPES } from "../app_constants";

import { isSyncableElement } from "../data/syncable";

import { JoinAnswers } from "./joinAnswers";
import { paceReconnects } from "./reconnectPacing";

import type { SocketUpdateData, SocketUpdateDataSource } from "../data";
import type { TCollabClass } from "./Collab";
import type { Socket } from "socket.io-client";
import type { SyncableExcalidrawElement } from "../data/syncable";

class Portal {
  collab: TCollabClass;
  socket: Socket | null = null;
  socketInitialized: boolean = false; // we don't want the socket to emit any updates until it is fully initialized
  roomId: string | null = null;
  roomKey: string | null = null;
  broadcastedElementVersions: Map<string, number> = new Map();
  /** whose turn it is to send the scene to a user that joins */
  joinAnswers = new JoinAnswers();
  /** the previous pointer update, once it's sent or failed to be */
  private pointerBroadcast: Promise<unknown> = Promise.resolve();
  private stopPacingReconnects: (() => void) | null = null;

  constructor(collab: TCollabClass) {
    this.collab = collab;
  }

  open(socket: Socket, id: string, key: string) {
    this.socket = socket;
    this.roomId = id;
    this.roomKey = key;

    // Initialize socket listeners
    this.socket.on("init-room", () => {
      if (!this.socket) {
        return;
      }
      // the connection is the newest member of the room it joins
      this.joinAnswers.reset();
      const join = () => {
        if (socket === this.socket) {
          socket.emit("join-room", this.roomId);
          trackEvent("share", "room joined");
        }
      };
      if (this.isOpen() && socket.id) {
        // The connection came back, and the scene is here already: told to
        // the room before it hears of the join, so that nobody sends it.
        this.broadcastJoinAnswered(socket.id)
          .catch(() => {})
          .then(join);
      } else {
        join();
      }
    });
    this.socket.on("new-user", (socketId?: string) => {
      if (!socketId || !socket.id) {
        // A server that doesn't say who joined. Every member sends the scene
        // to the room: none can tell the others who it's for.
        this.broadcastScene(
          WS_SUBTYPES.INIT,
          this.collab.getSceneElementsIncludingDeleted(),
          /* syncAll */ true,
        );
        return;
      }
      // After what arrived before the news of the join: a user that has the
      // scene says so just ahead of joining.
      this.collab.whenReceivedIsRead().then(() => {
        if (socket === this.socket && socket.id) {
          this.joinAnswers.joined(socketId, socket.id, () =>
            this.answerJoin(socketId, socket),
          );
        }
      });
    });
    this.socket.on("room-user-change", (clients: SocketId[]) => {
      this.joinAnswers.listed(clients);
      this.collab.setCollaborators(clients);
    });

    this.stopPacingReconnects = paceReconnects(socket);

    return socket;
  }

  close() {
    if (!this.socket) {
      return;
    }
    this.stopPacingReconnects?.();
    this.stopPacingReconnects = null;
    this.queueFileUpload.flush();
    this.socket.close();
    this.socket = null;
    this.roomId = null;
    this.roomKey = null;
    this.socketInitialized = false;
    this.broadcastedElementVersions = new Map();
    this.joinAnswers.reset();
  }

  isOpen() {
    return !!(
      this.socketInitialized &&
      this.socket &&
      this.roomId &&
      this.roomKey
    );
  }

  async _broadcastSocketData(
    data: SocketUpdateData,
    volatile: boolean = false,
    roomId?: string,
    /** the connection `data` was made for */
    socket: Socket | null = this.socket,
  ) {
    if (socket && socket === this.socket && this.isOpen()) {
      const recipient = roomId ?? this.roomId;
      const json = JSON.stringify(data);
      const encoded = new TextEncoder().encode(json);
      const { encryptedBuffer, iv } = await encryptData(this.roomKey!, encoded);

      // The room may have been left while encrypting, and another one joined:
      // what was made for one room is never sent to the next.
      if (socket !== this.socket) {
        return;
      }

      socket.emit(
        volatile ? WS_EVENTS.SERVER_VOLATILE : WS_EVENTS.SERVER,
        recipient,
        encryptedBuffer,
        iv,
      );
    }
  }

  queueFileUpload = throttle(async () => {
    try {
      await this.collab.fileManager.saveFiles({
        elements: this.collab.excalidrawAPI.getSceneElementsIncludingDeleted(),
        files: this.collab.excalidrawAPI.getFiles(),
      });
    } catch (error: any) {
      if (error.name !== "AbortError") {
        this.collab.excalidrawAPI.updateScene({
          appState: {
            errorMessage: error.message,
          },
        });
      }
    }

    let isChanged = false;
    const newElements = this.collab.excalidrawAPI
      .getSceneElementsIncludingDeleted()
      .map((element) => {
        if (this.collab.fileManager.shouldUpdateImageElementStatus(element)) {
          isChanged = true;
          // this will signal collaborators to pull image data from server
          // (using mutation instead of newElementWith otherwise it'd break
          // in-progress dragging)
          return newElementWith(element, { status: "saved" });
        }
        return element;
      });

    if (isChanged) {
      this.collab.excalidrawAPI.updateScene({
        elements: newElements,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
  }, FILE_UPLOAD_TIMEOUT);

  broadcastScene = async (
    updateType: WS_SUBTYPES.INIT | WS_SUBTYPES.UPDATE,
    elements: readonly OrderedExcalidrawElement[],
    syncAll: boolean,
    /**
     * The socket to send to, instead of the room. A server puts every socket
     * in a room of its own, named by the socket's id.
     */
    recipient?: string,
  ) => {
    if (updateType === WS_SUBTYPES.INIT && !syncAll) {
      throw new Error("syncAll must be true when sending SCENE.INIT");
    }

    // sync out only the elements we think we need to to save bandwidth.
    // periodically we'll resync the whole thing to make sure no one diverges
    // due to a dropped message (server goes down etc).
    const syncableElements = elements.reduce((acc, element) => {
      if (
        (syncAll ||
          !this.broadcastedElementVersions.has(element.id) ||
          element.version > this.broadcastedElementVersions.get(element.id)!) &&
        isSyncableElement(element)
      ) {
        acc.push(element);
      }
      return acc;
    }, [] as SyncableExcalidrawElement[]);

    const data: SocketUpdateDataSource[typeof updateType] = {
      type: updateType,
      payload: {
        elements: syncableElements,
      },
    };

    // what one member got says nothing about what the room has
    if (!recipient) {
      for (const syncableElement of syncableElements) {
        this.broadcastedElementVersions.set(
          syncableElement.id,
          syncableElement.version,
        );
      }
    }

    this.queueFileUpload();

    await this._broadcastSocketData(data as SocketUpdateData, false, recipient);
  };

  /**
   * Sends the scene to a user that joined, when it's this member's turn (see
   * `JoinAnswers`).
   */
  private answerJoin = async (
    socketId: string,
    /** the connection that heard of the join */
    socket: Socket,
  ) => {
    // Told first. It's small, so it reaches the other members before their
    // turn comes, also when the scene takes long to send.
    await this.broadcastJoinAnswered(socketId).catch(() => {});
    // the room may have been left meanwhile
    if (socket !== this.socket) {
      return;
    }
    await this.broadcastScene(
      WS_SUBTYPES.INIT,
      this.collab.getSceneElementsIncludingDeleted(),
      /* syncAll */ true,
      // Only the new user needs the scene. Sent to the room, it reaches
      // every other member, who has to decrypt it to find out it isn't meant
      // for them.
      socketId,
    );
  };

  /**
   * Tells the room that a user who joined is sent the scene by this member,
   * or is this member and has it already: nobody else sends it.
   */
  private broadcastJoinAnswered = (socketId: string) => {
    const data: SocketUpdateDataSource["JOIN_ANSWERED"] = {
      type: WS_SUBTYPES.JOIN_ANSWERED,
      payload: { socketId: socketId as SocketId },
    };
    return this._broadcastSocketData(data as SocketUpdateData);
  };

  broadcastIdleChange = (userState: UserIdleState) => {
    if (this.socket?.id) {
      const data: SocketUpdateDataSource["IDLE_STATUS"] = {
        type: WS_SUBTYPES.IDLE_STATUS,
        payload: {
          socketId: this.socket.id as SocketId,
          userState,
          username: this.collab.state.username,
        },
      };
      return this._broadcastSocketData(
        data as SocketUpdateData,
        true, // volatile
      );
    }
  };

  broadcastMouseLocation = (
    payload: {
      pointer: SocketUpdateDataSource["MOUSE_LOCATION"]["payload"]["pointer"];
      button: SocketUpdateDataSource["MOUSE_LOCATION"]["payload"]["button"];
      samples?: SocketUpdateDataSource["MOUSE_LOCATION"]["payload"]["samples"];
      withScene?: boolean;
    },
    /**
     * Whether the server may drop the update when it can't send it at once.
     * It does that to one that comes right behind another message: an update
     * that goes with a scene update has to be sent as one that must arrive.
     */
    volatile: boolean = true,
  ) => {
    if (this.socket?.id) {
      const data: SocketUpdateDataSource["MOUSE_LOCATION"] = {
        type: WS_SUBTYPES.MOUSE_LOCATION,
        payload: {
          socketId: this.socket.id as SocketId,
          pointer: payload.pointer,
          button: payload.button || "up",
          // older clients overwrite these with whatever we send (even
          // `undefined`), so they ride along on every update
          selectedElementIds:
            this.collab.excalidrawAPI.getAppState().selectedElementIds,
          username: this.collab.state.username,
          samples: payload.samples,
          withScene: payload.withScene,
        },
      };

      // Encrypting takes a varying amount of time, and two updates can be
      // sent together (the path up to a click, then the click): wait for
      // the previous one so they leave in order.
      const { socket } = this;
      const sent = this.pointerBroadcast.then(() =>
        this._broadcastSocketData(
          data as SocketUpdateData,
          volatile,
          undefined,
          // not the connection of a room joined while this one waited
          socket,
        ),
      );
      this.pointerBroadcast = sent.catch(() => {});
      return sent;
    }
  };

  broadcastVisibleSceneBounds = (
    payload: {
      sceneBounds: SocketUpdateDataSource["USER_VISIBLE_SCENE_BOUNDS"]["payload"]["sceneBounds"];
    },
    roomId: string,
  ) => {
    if (this.socket?.id) {
      const data: SocketUpdateDataSource["USER_VISIBLE_SCENE_BOUNDS"] = {
        type: WS_SUBTYPES.USER_VISIBLE_SCENE_BOUNDS,
        payload: {
          socketId: this.socket.id as SocketId,
          username: this.collab.state.username,
          sceneBounds: payload.sceneBounds,
        },
      };

      return this._broadcastSocketData(
        data as SocketUpdateData,
        true, // volatile
        roomId,
      );
    }
  };

  broadcastUserFollowed = (payload: OnUserFollowedPayload) => {
    if (this.socket?.id) {
      this.socket.emit(WS_EVENTS.USER_FOLLOW_CHANGE, payload);
    }
  };
}

export default Portal;
