import {
  CaptureUpdateAction,
  COLLAB_PROTOCOL,
  ElementRequests,
  LegacyPeers,
  MessageOutbox,
  SentElements,
  ToldSelection,
  encodeMessages,
} from "@excalidraw/excalidraw";
import { trackEvent } from "@excalidraw/excalidraw/analytics";
import { encryptData } from "@excalidraw/excalidraw/data/encryption";
import { newElementWith } from "@excalidraw/element";
import throttle from "lodash.throttle";

import type { UserIdleState } from "@excalidraw/common";
import type {
  ExcalidrawElement,
  OrderedExcalidrawElement,
} from "@excalidraw/element/types";
import type {
  OnUserFollowedPayload,
  SocketId,
} from "@excalidraw/excalidraw/types";

import { WS_EVENTS, FILE_UPLOAD_TIMEOUT, WS_SUBTYPES } from "../app_constants";

import { appJotaiStore } from "../app-jotai";
import { isSyncableElement } from "../data/syncable";
import { kidsPageAtom } from "../kids-mode/kidsModeSession";

import { JoinAnswers } from "./joinAnswers";
import { paceReconnects } from "./reconnectPacing";

import type { SocketUpdateData, SocketUpdateDataSource } from "../data";
import type { KidsModeMessage } from "../kids-mode/kidsModeSession";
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
  /**
   * The newest message format the server relays that this client knows: the
   * second one (`collabMessageFormat.ts` in the editor) once the server said
   * so. A server that says nothing relays the first one only.
   */
  protocol: 1 | typeof COLLAB_PROTOCOL = 1;
  /** the members of the room that need every message in the first format */
  private legacyPeers = new LegacyPeers();
  /** what the room has of the elements sent to it in the second format */
  private sentElements = new SentElements();
  /** the selection the room was last sent in the second format */
  private toldSelection = new ToldSelection();
  /** the elements asked for a moment ago */
  private elementRequests = new ElementRequests();
  /** messages in the second format that leave together, as one frame */
  private outbox = new MessageOutbox<SocketUpdateData>((messages, volatile) => {
    const { socket } = this;
    if (socket && this.roomId) {
      return this.sendFrame(messages, volatile, this.roomId, socket);
    }
  });
  /** the previous frame, once it's sent or failed to be */
  private frameBroadcast: Promise<unknown> = Promise.resolve();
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
    this.socket.on("init-room", (server?: { protocol?: number }) => {
      if (!this.socket) {
        return;
      }
      // said again by the server a connection comes back to, which may be
      // another one
      this.protocol =
        (server?.protocol ?? 1) >= COLLAB_PROTOCOL ? COLLAB_PROTOCOL : 1;
      this.resetMessageFormat();
      // the connection is the newest member of the room it joins
      this.joinAnswers.reset();
      const join = () => {
        if (socket === this.socket) {
          socket.emit(
            this.protocol === COLLAB_PROTOCOL
              ? WS_EVENTS.JOIN_ROOM_V2
              : WS_EVENTS.JOIN_ROOM,
            this.roomId,
          );
          trackEvent("share", "room joined");
        }
      };
      if (this.isOpen() && socket.id) {
        // The connection came back, and the scene is here already: told to
        // the room before it hears of the join, so that nobody sends it.
        this.broadcastJoinAnswered(socket.id, { joined: false })
          .catch(() => {})
          .then(join);
      } else {
        join();
      }
    });
    this.socket.on("new-user", (socketId?: string, protocol?: number) => {
      const readsCompact =
        this.protocol === COLLAB_PROTOCOL && (protocol ?? 1) >= COLLAB_PROTOCOL;
      if (this.protocol === COLLAB_PROTOCOL) {
        if (socketId && !readsCompact) {
          this.legacyPeers.joined(socketId);
        }
        // the new user has no revisions to apply changes to, and wasn't told
        // the selection: both go whole next
        this.sentElements.clear();
        this.toldSelection.reset();
      }
      const kidsPage = appJotaiStore.get(kidsPageAtom);
      if (kidsPage) {
        this.broadcastKidsMode(
          { page: kidsPage, onJoin: true },
          socketId,
          readsCompact,
        );
      }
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
            this.answerJoin(socketId, readsCompact, socket),
          );
        }
      });
    });
    this.socket.on(
      "room-user-change",
      (clients: SocketId[], formats?: { legacy?: SocketId[] }) => {
        this.legacyPeers.update(clients, formats?.legacy);
        this.joinAnswers.listed(clients);
        this.collab.setCollaborators(clients);
      },
    );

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
    this.protocol = 1;
    this.resetMessageFormat();
    this.joinAnswers.reset();
  }

  /** Forgets what was told to a room, or through a server, that is left. */
  private resetMessageFormat() {
    this.legacyPeers.reset();
    this.sentElements.clear();
    this.toldSelection.reset();
    this.elementRequests.clear();
    this.outbox.clear();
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

  /**
   * Sends a message in the second format: to the members of the room that
   * read it, or to `recipient`.
   *
   * What is sent to the room from one task leaves as one frame: a pointer and
   * the scene change it made arrive together, in one message instead of two.
   */
  private sendCompact(
    data: SocketUpdateData,
    volatile: boolean = false,
    recipient?: string,
  ) {
    const { socket } = this;
    if (!socket || !this.isOpen()) {
      return Promise.resolve();
    }
    if (recipient) {
      return this.sendFrame([data], volatile, recipient, socket);
    }
    return this.outbox.push(data, volatile);
  }

  private sendFrame(
    messages: SocketUpdateData[],
    volatile: boolean,
    recipient: string,
    /** the connection the messages were made for */
    socket: Socket,
  ) {
    // written now: the elements in it change in place
    const frame = encodeMessages(messages);
    const { roomKey } = this;

    // Encrypting takes a varying amount of time: frames leave in the order
    // they were made in.
    const sent = this.frameBroadcast.then(async () => {
      if (socket !== this.socket || !roomKey) {
        return;
      }
      const { encryptedBuffer, iv } = await encryptData(roomKey, frame);
      // The room may have been left while encrypting, and another one joined:
      // what was made for one room is never sent to the next.
      if (socket !== this.socket) {
        return;
      }
      // in one buffer: each one is a frame of its own on the wire
      const message = new Uint8Array(iv.length + encryptedBuffer.byteLength);
      message.set(iv);
      message.set(new Uint8Array(encryptedBuffer), iv.length);

      socket.emit(
        volatile ? WS_EVENTS.SERVER_VOLATILE_V2 : WS_EVENTS.SERVER_V2,
        recipient,
        message.buffer,
      );
    });
    this.frameBroadcast = sent.catch(() => {});
    return sent;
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
    /** whether `recipient` reads the second message format */
    recipientReadsCompact: boolean = false,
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

    const socketId = this.socket?.id as SocketId | undefined;
    const data: SocketUpdateDataSource[typeof updateType] = {
      type: updateType,
      payload: {
        elements: syncableElements,
        ...(updateType === WS_SUBTYPES.UPDATE && { socketId }),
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

    if (this.protocol !== COLLAB_PROTOCOL) {
      await this._broadcastSocketData(
        data as SocketUpdateData,
        false,
        recipient,
      );
      return;
    }

    if (recipient) {
      await (recipientReadsCompact
        ? this.sendCompact(data as SocketUpdateData, false, recipient)
        : this._broadcastSocketData(
            data as SocketUpdateData,
            false,
            recipient,
          ));
      return;
    }

    // to the room: what changed in the elements it has for those who can
    // apply that, the elements for the others
    const compact = this.sentElements.prepare(syncableElements, {
      patch: !syncAll,
    });
    const sent: Promise<unknown>[] = [];
    if (compact.patches.length) {
      const compactData: SocketUpdateDataSource["SCENE_UPDATE"] = {
        type: WS_SUBTYPES.UPDATE,
        payload: {
          elements: compact.elements,
          patches: compact.patches,
          socketId,
        },
      };
      sent.push(this.sendCompact(compactData as SocketUpdateData));
    } else if (compact.elements.length) {
      sent.push(this.sendCompact(data as SocketUpdateData));
    }
    if (this.legacyPeers.present) {
      sent.push(this._broadcastSocketData(data as SocketUpdateData));
    }
    await Promise.all(sent);
  };

  /**
   * The room has these revisions: another member sent them to it. They
   * aren't sent to it again, and the next change to one of them is sent as
   * the element, not as what changed since the revision this client sent.
   */
  receivedElements = (
    elements: Iterable<Pick<ExcalidrawElement, "id" | "version">>,
  ) => {
    for (const { id, version } of elements) {
      this.sentElements.forget(id);
      this.broadcastedElementVersions.set(id, version);
    }
  };

  /**
   * Asks `sender` for elements it sent changes of that couldn't be applied:
   * they aren't here in the revision the changes were made from.
   */
  requestElements = (
    ids: readonly ExcalidrawElement["id"][],
    sender: SocketId,
  ) => {
    const missing = this.elementRequests.take(ids);
    if (!missing.length) {
      return;
    }
    const data: SocketUpdateDataSource["ELEMENTS_REQUEST"] = {
      type: WS_SUBTYPES.ELEMENTS_REQUEST,
      payload: { ids: missing },
    };
    return this.sendCompact(data as SocketUpdateData, false, sender);
  };

  /** Sends elements a member asked for to the room again, whole. */
  resendElements = (ids: readonly ExcalidrawElement["id"][]) => {
    for (const id of ids) {
      // not as what changed since a revision the one who asks doesn't have
      this.sentElements.forget(id);
      this.broadcastedElementVersions.delete(id);
    }
    // what the room wasn't sent yet: now the elements asked for, too
    return this.broadcastScene(
      WS_SUBTYPES.UPDATE,
      this.collab.getSceneElementsIncludingDeleted(),
      false,
    );
  };

  /**
   * Sends the scene to a user that joined, when it's this member's turn (see
   * `JoinAnswers`).
   */
  private answerJoin = async (
    socketId: string,
    /** whether that user reads the second message format */
    readsCompact: boolean,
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
      readsCompact,
    );
  };

  /**
   * Sends a message to the room: in the second format to the members that
   * read it, and as it is to the others.
   */
  private broadcastToRoom(data: SocketUpdateData, volatile: boolean) {
    if (this.protocol !== COLLAB_PROTOCOL) {
      return this._broadcastSocketData(data, volatile);
    }
    const sent = this.sendCompact(data, volatile);
    return this.legacyPeers.present
      ? Promise.all([sent, this._broadcastSocketData(data, volatile)])
      : sent;
  }

  /**
   * Tells the room that a user who joined is sent the scene by this member,
   * or is this member and has it already: nobody else sends it.
   */
  private broadcastJoinAnswered = (
    socketId: string,
    {
      joined = true,
    }: {
      /**
       * Whether this connection joined the room. Before it did, a server
       * doesn't know which format it's sent in: only what is sent in the
       * first one reaches every member.
       */
      joined?: boolean;
    } = {},
  ) => {
    const data: SocketUpdateDataSource["JOIN_ANSWERED"] = {
      type: WS_SUBTYPES.JOIN_ANSWERED,
      payload: { socketId: socketId as SocketId },
    };
    return joined
      ? this.broadcastToRoom(data as SocketUpdateData, false)
      : this._broadcastSocketData(data as SocketUpdateData);
  };

  /** Tells the room, or only `recipient`, that the board is in kids mode. */
  broadcastKidsMode = (
    payload: KidsModeMessage,
    recipient?: string,
    /** whether `recipient` reads the second message format */
    recipientReadsCompact: boolean = false,
  ) => {
    const data = {
      type: WS_SUBTYPES.KIDS_MODE,
      payload,
    } as SocketUpdateData;
    const sent = !recipient
      ? this.broadcastToRoom(data, false)
      : recipientReadsCompact
      ? this.sendCompact(data, false, recipient)
      : this._broadcastSocketData(data, false, recipient);
    return Promise.resolve(sent).catch((error) => console.error(error));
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
      return this.broadcastToRoom(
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
      const { selectedElementIds } = this.collab.excalidrawAPI.getAppState();
      const withoutSelection = {
        socketId: this.socket.id as SocketId,
        pointer: payload.pointer,
        button: payload.button || "up",
        username: this.collab.state.username,
        samples: payload.samples,
      };
      const data: SocketUpdateDataSource["MOUSE_LOCATION"] = {
        type: WS_SUBTYPES.MOUSE_LOCATION,
        payload: {
          ...withoutSelection,
          // older clients overwrite these with whatever we send (even
          // `undefined`), so they ride along on every update
          selectedElementIds,
          // The second format has no need: a pointer update in the frame of
          // a scene update went with it. This serves rooms on a server that
          // only relays the first format.
          // TODO remove once the collab servers relay the second format
          // (and from where `Collab` reads it)
          withScene: payload.withScene,
        },
      };

      let sentCompact: Promise<unknown> | null = null;
      if (this.protocol === COLLAB_PROTOCOL) {
        // In the second format, the selection only when it changed, and now
        // and then in case that update was lost: the others keep the one
        // they were told.
        const tellSelection = this.toldSelection.shouldTell(selectedElementIds);
        const compactData: SocketUpdateDataSource["MOUSE_LOCATION"] = {
          type: data.type,
          payload: tellSelection
            ? { ...withoutSelection, selectedElementIds }
            : withoutSelection,
        };
        sentCompact = this.sendCompact(
          compactData as SocketUpdateData,
          // a changed selection has to arrive: no other update tells it
          volatile && tellSelection !== "change",
        );
        if (!this.legacyPeers.present) {
          return sentCompact;
        }
      }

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
      return sentCompact ? Promise.all([sentCompact, sent]) : sent;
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
