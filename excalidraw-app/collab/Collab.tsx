import {
  CaptureUpdateAction,
  PointerBatcher,
  decodeMessages,
  getSceneVersion,
  mergeByIndex,
  resolveElementPatches,
  restoreElements,
  reconcileElements,
  throttleCollabUpdate,
  UnknownFrameFormatError,
} from "@excalidraw/excalidraw";
import { ErrorDialog } from "@excalidraw/excalidraw/components/ErrorDialog";
import { APP_NAME, cloneJSON, EVENT, toBrandedType } from "@excalidraw/common";
import {
  IDLE_THRESHOLD,
  ACTIVE_THRESHOLD,
  UserIdleState,
  assertNever,
  debounce,
  isDevEnv,
  isShallowEqual,
  isTestEnv,
  preventUnload,
  resolvablePromise,
  throttleRAF,
} from "@excalidraw/common";
import {
  decryptData,
  IV_LENGTH_BYTES,
} from "@excalidraw/excalidraw/data/encryption";
import { shouldDiscardRemoteElement } from "@excalidraw/excalidraw/data/reconcile";
import { getVisibleSceneBounds } from "@excalidraw/element";
import { newElementWith } from "@excalidraw/element";
import { isImageElement, isInitializedImageElement } from "@excalidraw/element";
import { AbortError } from "@excalidraw/excalidraw/errors";
import { t } from "@excalidraw/excalidraw/i18n";
import { withBatchedUpdates } from "@excalidraw/excalidraw/reactUtils";

import throttle from "lodash.throttle";
import { PureComponent } from "react";

import { bumpElementVersions } from "@excalidraw/excalidraw/data/restore";

import type {
  ReconciledExcalidrawElement,
  RemoteExcalidrawElement,
} from "@excalidraw/excalidraw/data/reconcile";
import type { ImportedDataState } from "@excalidraw/excalidraw/data/types";
import type {
  ExcalidrawElement,
  FileId,
  InitializedExcalidrawImageElement,
  OrderedExcalidrawElement,
} from "@excalidraw/element/types";
import type {
  BinaryFileData,
  ExcalidrawImperativeAPI,
  SocketId,
  Collaborator,
  Gesture,
  UserToFollow,
} from "@excalidraw/excalidraw/types";
import type { Mutable, ValueOf } from "@excalidraw/common/utility-types";

import { appJotaiStore, atom } from "../app-jotai";
import {
  FILE_UPLOAD_MAX_BYTES,
  FIREBASE_STORAGE_PREFIXES,
  INITIAL_SCENE_UPDATE_TIMEOUT,
  LOAD_IMAGES_TIMEOUT,
  WS_SUBTYPES,
  SYNC_FULL_SCENE_INTERVAL_MS,
  WS_EVENTS,
} from "../app_constants";
import { generateCollaborationLinkData, getCollaborationLink } from "../data";
import {
  encodeFilesForUpload,
  FileManager,
  updateStaleImageStatuses,
} from "../data/FileManager";
import { FileStatusStore } from "../data/fileStatusStore";
import { LocalData } from "../data/LocalData";
import {
  isSavedToFirebase,
  loadFilesFromFirebase,
  loadFromFirebase,
  saveFilesToFirebase,
  saveToFirebase,
} from "../data/firebase";
import {
  importUsernameFromLocalStorage,
  saveUsernameToLocalStorage,
} from "../data/localStorage";
import { resetBrowserStateVersions } from "../data/tabSync";

import { getSyncableElements } from "../data/syncable";

import { collabErrorIndicatorAtom } from "./CollabError";
import Portal from "./Portal";

import type { SocketUpdateDataSource } from "../data";
import type { SyncableExcalidrawElement } from "../data/syncable";

export const collabAPIAtom = atom<CollabAPI | null>(null);
export const isCollaboratingAtom = atom(false);
export const isOfflineAtom = atom(
  typeof navigator !== "undefined" && !navigator.onLine,
);

const OFFLINE_STATUS_DEBOUNCE_TIMEOUT = 1000;
/**
 * A save to storage is queued up to `SYNC_FULL_SCENE_INTERVAL_MS` after a
 * change. This is the extra time allowed for the save itself to finish.
 */
const STORAGE_SAVE_MARGIN = 5000;

interface CollabState {
  errorMessage: string | null;
  /** errors related to saving */
  dialogNotifiedErrors: Record<string, boolean>;
  username: string;
  activeRoomLink: string | null;
}

export const activeRoomLinkAtom = atom<string | null>(null);
export const userToFollowAtom = atom<UserToFollow | null>(null);

type CollabInstance = InstanceType<typeof Collab>;
type SceneUpdate = Parameters<ExcalidrawImperativeAPI["updateScene"]>[0];

export interface CollabAPI {
  /** function so that we can access the latest value from stale callbacks */
  isCollaborating: () => boolean;
  onPointerUpdate: CollabInstance["onPointerUpdate"];
  startCollaboration: CollabInstance["startCollaboration"];
  stopCollaboration: CollabInstance["stopCollaboration"];
  syncElements: CollabInstance["syncElements"];
  fetchImageFilesFromFirebase: CollabInstance["fetchImageFilesFromFirebase"];
  setUsername: CollabInstance["setUsername"];
  getUsername: CollabInstance["getUsername"];
  getActiveRoomLink: CollabInstance["getActiveRoomLink"];
  setCollabError: CollabInstance["setErrorDialog"];
  setUserToFollow: CollabInstance["setUserToFollow"];
}

interface CollabProps {
  excalidrawAPI: ExcalidrawImperativeAPI;
}

class Collab extends PureComponent<CollabProps, CollabState> {
  portal: Portal;
  fileManager: FileManager;
  excalidrawAPI: CollabProps["excalidrawAPI"];
  activeIntervalId: number | null;
  idleTimeoutId: number | null;

  private socketInitializationTimer?: number;
  private resyncTimer?: number;
  private lastBroadcastedOrReceivedSceneVersion: number = -1;
  private collaborators = new Map<SocketId, Collaborator>();
  /** the socket ids of the users following the current user */
  private followedBy = new Set<SocketId>();

  constructor(props: CollabProps) {
    super(props);
    this.state = {
      errorMessage: null,
      dialogNotifiedErrors: {},
      username: importUsernameFromLocalStorage() || "",
      activeRoomLink: null,
    };
    this.portal = new Portal(this);
    this.fileManager = new FileManager({
      onFileStatusChange: FileStatusStore.updateStatuses.bind(FileStatusStore),
      getFiles: async (fileIds) => {
        const { roomId, roomKey } = this.portal;
        if (!roomId || !roomKey) {
          throw new AbortError();
        }

        return loadFilesFromFirebase(`files/rooms/${roomId}`, roomKey, fileIds);
      },
      saveFiles: async ({ addedFiles }) => {
        const { roomId, roomKey } = this.portal;
        if (!roomId || !roomKey) {
          throw new AbortError();
        }

        const { savedFiles, erroredFiles } = await saveFilesToFirebase({
          prefix: `${FIREBASE_STORAGE_PREFIXES.collabFiles}/${roomId}`,
          files: await encodeFilesForUpload({
            files: addedFiles,
            encryptionKey: roomKey,
            maxBytes: FILE_UPLOAD_MAX_BYTES,
          }),
        });

        return {
          savedFiles: savedFiles.reduce(
            (acc: Map<FileId, BinaryFileData>, id) => {
              const fileData = addedFiles.get(id);
              if (fileData) {
                acc.set(id, fileData);
              }
              return acc;
            },
            new Map(),
          ),
          erroredFiles: erroredFiles.reduce(
            (acc: Map<FileId, BinaryFileData>, id) => {
              const fileData = addedFiles.get(id);
              if (fileData) {
                acc.set(id, fileData);
              }
              return acc;
            },
            new Map(),
          ),
        };
      },
    });
    this.excalidrawAPI = props.excalidrawAPI;
    this.activeIntervalId = null;
    this.idleTimeoutId = null;
  }

  private onUmmount: (() => void) | null = null;
  /** an unmounted instance must not connect: nothing would disconnect it */
  private mounted = false;

  componentDidMount() {
    this.mounted = true;
    window.addEventListener(EVENT.BEFORE_UNLOAD, this.beforeUnload);
    window.addEventListener("online", this.onOfflineStatusChange);
    window.addEventListener("offline", this.onOfflineStatusChange);
    window.addEventListener(EVENT.UNLOAD, this.onUnload);

    const unsubOnUserFollow = this.excalidrawAPI.onUserFollow((payload) => {
      this.setUserToFollow(
        payload.action === "FOLLOW" ? payload.userToFollow : null,
      );
    });
    type ZoomTarget = ReturnType<ExcalidrawImperativeAPI["getZoomTarget"]>;
    let lastZoom: { target: ZoomTarget; width: number; height: number } | null =
      null;
    const throttledRelayUserViewportBounds = throttleRAF((target: ZoomTarget) =>
      this.relayVisibleSceneBounds(false, target),
    );
    const unsubOnScrollChange = this.excalidrawAPI.onStateChange(
      // Stopping a zoom in place only changes the bitmap cache flag.
      ["scrollX", "scrollY", "zoom", "shouldCacheIgnoreZoom"],
      ({ width, height }) => {
        if (this.followedBy.size) {
          // Capture the destination with this frame. By the time the relay
          // runs, the animation may have ended but its final render be pending.
          const target = this.excalidrawAPI.getZoomTarget();
          // All intermediate frames share a destination. A retarget gets a
          // new object; stopping or interrupting the zoom always passes null.
          if (
            target &&
            target === lastZoom?.target &&
            width === lastZoom.width &&
            height === lastZoom.height
          ) {
            return;
          }
          lastZoom = target && { target, width, height };
          throttledRelayUserViewportBounds(target);
        }
      },
    );
    this.onUmmount = () => {
      unsubOnUserFollow();
      unsubOnScrollChange();
      throttledRelayUserViewportBounds.cancel();
    };

    this.onOfflineStatusToggle();

    const collabAPI: CollabAPI = {
      isCollaborating: this.isCollaborating,
      onPointerUpdate: this.onPointerUpdate,
      startCollaboration: this.startCollaboration,
      syncElements: this.syncElements,
      fetchImageFilesFromFirebase: this.fetchImageFilesFromFirebase,
      stopCollaboration: this.stopCollaboration,
      setUsername: this.setUsername,
      getUsername: this.getUsername,
      getActiveRoomLink: this.getActiveRoomLink,
      setCollabError: this.setErrorDialog,
      setUserToFollow: this.setUserToFollow,
    };

    appJotaiStore.set(collabAPIAtom, collabAPI);

    if (isTestEnv() || isDevEnv()) {
      window.collab = window.collab || ({} as Window["collab"]);
      Object.defineProperties(window, {
        collab: {
          configurable: true,
          value: this,
        },
      });
    }
  }

  onOfflineStatusToggle = () => {
    appJotaiStore.set(isOfflineAtom, !window.navigator.onLine);
  };

  onOfflineStatusChange = debounce(
    this.onOfflineStatusToggle,
    OFFLINE_STATUS_DEBOUNCE_TIMEOUT,
  );

  componentWillUnmount() {
    window.removeEventListener("online", this.onOfflineStatusChange);
    window.removeEventListener("offline", this.onOfflineStatusChange);
    this.onOfflineStatusChange.cancel();
    window.removeEventListener(EVENT.BEFORE_UNLOAD, this.beforeUnload);
    window.removeEventListener(EVENT.UNLOAD, this.onUnload);
    document.removeEventListener(EVENT.POINTER_MOVE, this.onPointerMove);
    document.removeEventListener(
      EVENT.VISIBILITY_CHANGE,
      this.onVisibilityChange,
    );
    if (this.activeIntervalId) {
      window.clearInterval(this.activeIntervalId);
      this.activeIntervalId = null;
    }
    if (this.idleTimeoutId) {
      window.clearTimeout(this.idleTimeoutId);
      this.idleTimeoutId = null;
    }
    this.onUmmount?.();

    // Nothing else disconnects this instance: left connected, it would stay
    // in the room and keep applying what it receives (a hot reload mounts a
    // new instance, which joins the room again).
    this.mounted = false;
    window.clearTimeout(this.socketInitializationTimer!);
    // a change waiting for its turn still goes to the room it was made in
    this.queueSceneUpdate.flush();
    this.pointerBatcher.reset();
    this.queueBroadcastAllElements.cancel();
    this.loadImageFiles.cancel();
    // save what changed since the last save while the room is still known
    this.queueSaveToFirebase.flush();
    this.destroySocketClient({ isUnload: true });
  }

  isCollaborating = () => appJotaiStore.get(isCollaboratingAtom)!;

  private setIsCollaborating = (isCollaborating: boolean) => {
    appJotaiStore.set(isCollaboratingAtom, isCollaborating);
  };

  private onUnload = () => {
    this.queueSceneUpdate.flush();
    this.destroySocketClient({ isUnload: true });
  };

  private beforeUnload = withBatchedUpdates((event: BeforeUnloadEvent) => {
    const syncableElements = getSyncableElements(
      this.getSceneElementsIncludingDeleted(),
    );

    if (
      this.isCollaborating() &&
      (this.fileManager.shouldPreventUnload(syncableElements) ||
        !isSavedToFirebase(this.portal, syncableElements))
    ) {
      // this won't run in time if user decides to leave the site, but
      //  the purpose is to run in immediately after user decides to stay
      this.saveCollabRoomToFirebase(syncableElements);

      if (import.meta.env.VITE_APP_DISABLE_PREVENT_UNLOAD !== "true") {
        preventUnload(event);
      } else {
        console.warn(
          "preventing unload disabled (VITE_APP_DISABLE_PREVENT_UNLOAD)",
        );
      }
    }
  });

  saveCollabRoomToFirebase = async (
    syncableElements: readonly SyncableExcalidrawElement[],
  ) => {
    syncableElements = cloneJSON(syncableElements);
    try {
      const storedElements = await saveToFirebase(
        this.portal,
        syncableElements,
        this.excalidrawAPI.getAppState(),
      );

      this.resetErrorIndicator();

      // a save that outlives this instance leaves the scene alone
      if (this.mounted && this.isCollaborating() && storedElements) {
        this.handleRemoteSceneUpdate(this._reconcileElements(storedElements));
      }
    } catch (error: any) {
      const errorMessage = /is longer than.*?bytes/.test(error.message)
        ? t("errors.collabSaveFailed_sizeExceeded")
        : t("errors.collabSaveFailed");

      if (
        !this.state.dialogNotifiedErrors[errorMessage] ||
        !this.isCollaborating()
      ) {
        this.setErrorDialog(errorMessage);
        this.setState({
          dialogNotifiedErrors: {
            ...this.state.dialogNotifiedErrors,
            [errorMessage]: true,
          },
        });
      }

      if (this.isCollaborating()) {
        this.setErrorIndicator(errorMessage);
      }

      console.error(error);
    }
  };

  stopCollaboration = (keepRemoteState = true) => {
    // a change waiting for its turn still goes to the room it was made in
    this.queueSceneUpdate.flush();
    this.pointerBatcher.reset();
    this.queueBroadcastAllElements.cancel();
    this.queueSaveToFirebase.cancel();
    this.loadImageFiles.cancel();
    this.resetErrorIndicator(true);

    this.saveCollabRoomToFirebase(
      getSyncableElements(
        this.excalidrawAPI.getSceneElementsIncludingDeleted(),
      ),
    );

    if (this.portal.socket && this.fallbackInitializationHandler) {
      this.portal.socket.off(
        "connect_error",
        this.fallbackInitializationHandler,
      );
    }

    if (!keepRemoteState) {
      LocalData.fileStorage.reset();
      this.destroySocketClient();
    } else if (window.confirm(t("alerts.collabStopOverridePrompt"))) {
      // hack to ensure that we prefer we disregard any new browser state
      // that could have been saved in other tabs while we were collaborating
      resetBrowserStateVersions();

      window.history.pushState({}, APP_NAME, window.location.origin);
      this.destroySocketClient();

      LocalData.fileStorage.reset();

      const elements = this.excalidrawAPI
        .getSceneElementsIncludingDeleted()
        .map((element) => {
          if (isImageElement(element) && element.status === "saved") {
            return newElementWith(element, { status: "pending" });
          }
          return element;
        });

      this.excalidrawAPI.updateScene({
        elements,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
  };

  private destroySocketClient = (opts?: { isUnload: boolean }) => {
    window.clearTimeout(this.resyncTimer!);
    this.lastBroadcastedOrReceivedSceneVersion = -1;
    this.portal.close();
    this.fileManager.reset();
    this.followedBy = new Set();
    if (!opts?.isUnload) {
      this.setIsCollaborating(false);
      this.setActiveRoomLink(null);
      appJotaiStore.set(userToFollowAtom, null);
      this.collaborators = new Map();
      this.excalidrawAPI.updateScene({
        collaborators: this.collaborators,
      });
      LocalData.resumeSave("collaboration");
    }
  };

  private fetchImageFilesFromFirebase = async (opts: {
    elements: readonly ExcalidrawElement[];
    /**
     * Indicates whether to fetch files that are errored or pending and older
     * than 10 seconds.
     *
     * Use this as a mechanism to fetch files which may be ok but for some
     * reason their status was not updated correctly.
     */
    forceFetchFiles?: boolean;
  }) => {
    const unfetchedImages = opts.elements
      .filter((element) => {
        return (
          isInitializedImageElement(element) &&
          !this.fileManager.isFileTracked(element.fileId) &&
          !element.isDeleted &&
          (opts.forceFetchFiles
            ? element.status !== "pending" ||
              Date.now() - element.updated > 10000
            : element.status === "saved")
        );
      })
      .map((element) => (element as InitializedExcalidrawImageElement).fileId);

    return await this.fileManager.getFiles(unfetchedImages);
  };

  private decryptPayload = async (
    iv: Uint8Array<ArrayBuffer>,
    encryptedData: ArrayBuffer,
    decryptionKey: string,
  ): Promise<ValueOf<SocketUpdateDataSource>> => {
    try {
      const decrypted = await decryptData(iv, encryptedData, decryptionKey);

      const decodedData = new TextDecoder("utf-8").decode(
        new Uint8Array(decrypted),
      );
      return JSON.parse(decodedData);
    } catch (error) {
      window.alert(t("alerts.decryptFailed"));
      console.error(error);
      return {
        type: WS_SUBTYPES.INVALID_RESPONSE,
      };
    }
  };

  /** The messages of a frame in the second format. */
  private decryptFrame = async (
    message: ArrayBuffer,
    decryptionKey: string,
  ): Promise<ValueOf<SocketUpdateDataSource>[]> => {
    try {
      const bytes = new Uint8Array(message);
      const decrypted = await decryptData(
        bytes.subarray(0, IV_LENGTH_BYTES),
        bytes.subarray(IV_LENGTH_BYTES),
        decryptionKey,
      );
      return decodeMessages(
        new Uint8Array(decrypted),
      ) as ValueOf<SocketUpdateDataSource>[];
    } catch (error) {
      if (error instanceof UnknownFrameFormatError) {
        // A collaborator on a newer version. Not an alert: every frame they
        // send would raise one.
        this.askToReloadForNewerVersion();
        return [];
      }
      window.alert(t("alerts.decryptFailed"));
      console.error(error);
      return [];
    }
  };

  /** asked already: once until the page is reloaded is enough */
  private askedToReload = false;

  private askToReloadForNewerVersion = () => {
    if (this.askedToReload) {
      return;
    }
    this.askedToReload = true;
    this.excalidrawAPI.setToast({
      message: t("alerts.collabNewerVersion"),
      closable: true,
      duration: Infinity,
    });
  };

  private decryptQueue: Promise<unknown> = Promise.resolve();

  /**
   * Decrypts messages in the order they arrived. Decrypting takes a varying
   * amount of time, and pointer updates sent together (the path up to a
   * click, then the click) only make sense in order.
   */
  private decryptInOrder = (
    ...args: Parameters<Collab["decryptPayload"]>
  ): ReturnType<Collab["decryptPayload"]> => {
    const decrypted = this.decryptQueue.then(() =>
      this.decryptPayload(...args),
    );
    this.decryptQueue = decrypted;
    return decrypted;
  };

  /** In the one order of arrival both formats share. */
  private decryptFrameInOrder = (
    ...args: Parameters<Collab["decryptFrame"]>
  ): ReturnType<Collab["decryptFrame"]> => {
    const decrypted = this.decryptQueue.then(() => this.decryptFrame(...args));
    this.decryptQueue = decrypted;
    return decrypted;
  };

  /**
   * Resolves once the messages that arrived until now are read, in either
   * format. What a server tells itself, as that someone joined, isn't
   * decrypted and would otherwise be handled before a message that came
   * ahead of it.
   */
  whenReceivedIsRead = (): Promise<void> => this.decryptQueue.then(() => {});

  private fallbackInitializationHandler: null | (() => any) = null;

  startCollaboration = async (
    existingRoomLinkData: null | { roomId: string; roomKey: string },
  ) => {
    if (!this.state.username) {
      import("@excalidraw/random-username").then(({ getRandomUsername }) => {
        const username = getRandomUsername();
        this.setUsername(username);
      });
    }

    if (this.portal.socket || !this.mounted) {
      return null;
    }

    let roomId;
    let roomKey;

    if (existingRoomLinkData) {
      ({ roomId, roomKey } = existingRoomLinkData);
    } else {
      ({ roomId, roomKey } = await generateCollaborationLinkData());
      window.history.pushState(
        {},
        APP_NAME,
        getCollaborationLink({ roomId, roomKey }),
      );
    }

    // TODO: `ImportedDataState` type here seems abused
    const scenePromise = resolvablePromise<
      | (ImportedDataState & { elements: readonly OrderedExcalidrawElement[] })
      | null
    >();

    this.setIsCollaborating(true);
    LocalData.pauseSave("collaboration");

    const { default: socketIOClient } = await import(
      /* webpackChunkName: "socketIoClient" */ "socket.io-client"
    );

    // unmounted while the client was loading
    if (!this.mounted) {
      return null;
    }

    const fallbackInitializationHandler = () => {
      this.initializeRoom({
        roomLinkData: existingRoomLinkData,
        fetchScene: true,
      }).then((scene) => {
        scenePromise.resolve(scene);
      });
    };
    this.fallbackInitializationHandler = fallbackInitializationHandler;

    try {
      this.portal.socket = this.portal.open(
        socketIOClient(import.meta.env.VITE_APP_WS_SERVER_URL, {
          transports: ["websocket", "polling"],
        }),
        roomId,
        roomKey,
      );

      this.portal.socket.once("connect_error", fallbackInitializationHandler);

      // A connection that comes back (after sleep, a network change...)
      // missed what the room did meanwhile, and scene updates from
      // collaborators only carry what changes from now on.
      this.portal.socket.on("connect", () => {
        if (this.portal.socketInitialized) {
          this.resyncFromStorage();
          // Collaborators save in batches, so storage can be one save
          // interval behind what they did just before this client came
          // back: read it again once those saves have landed.
          window.clearTimeout(this.resyncTimer!);
          this.resyncTimer = window.setTimeout(
            this.resyncFromStorage,
            SYNC_FULL_SCENE_INTERVAL_MS + STORAGE_SAVE_MARGIN,
          );
        }
      });
    } catch (error: any) {
      console.error(error);
      this.setErrorDialog(error.message);
      return null;
    }

    if (existingRoomLinkData) {
      // when joining existing room, don't merge it with current scene data
      this.excalidrawAPI.resetScene();
    } else {
      const elements = this.excalidrawAPI.getSceneElements().map((element) => {
        if (isImageElement(element) && element.status === "saved") {
          return newElementWith(element, { status: "pending" });
        }
        return element;
      });
      // remove deleted elements from elements array to ensure we don't
      // expose potentially sensitive user data in case user manually deletes
      // existing elements (or clears scene), which would otherwise be persisted
      // to database even if deleted before creating the room.
      this.excalidrawAPI.updateScene({
        elements,
        captureUpdate: CaptureUpdateAction.NEVER,
      });

      this.saveCollabRoomToFirebase(getSyncableElements(elements));
    }

    // fallback in case you're not alone in the room but still don't receive
    // initial SCENE_INIT message
    this.socketInitializationTimer = window.setTimeout(
      fallbackInitializationHandler,
      INITIAL_SCENE_UPDATE_TIMEOUT,
    );

    // All socket listeners are moving to Portal
    const socket = this.portal.socket;
    const handleMessage = (
      decryptedData: ValueOf<SocketUpdateDataSource>,
      /** the message came in a frame of the second format with a scene update */
      withSceneUpdate = false,
    ) => {
      switch (decryptedData.type) {
        case WS_SUBTYPES.INVALID_RESPONSE:
          return;
        case WS_SUBTYPES.INIT: {
          if (!this.portal.socketInitialized) {
            this.initializeRoom({ fetchScene: false });
            const remoteElements = toBrandedType<
              readonly RemoteExcalidrawElement[]
            >(decryptedData.payload.elements);
            const reconciledElements = this._reconcileElements(remoteElements, {
              fromRoom: true,
            });
            this.handleRemoteSceneUpdate(reconciledElements);
            // noop if already resolved via init from firebase
            scenePromise.resolve({
              elements: reconciledElements,
              scrollToContent: true,
            });
          }
          break;
        }
        case WS_SUBTYPES.UPDATE: {
          const { elements, patches, socketId } = decryptedData.payload;
          this.handleRemoteSceneUpdate(
            this._reconcileElements(
              toBrandedType<readonly RemoteExcalidrawElement[]>(
                patches?.length
                  ? mergeByIndex(elements, this.applyPatches(patches, socketId))
                  : elements,
              ),
              { fromRoom: true },
            ),
            {
              animateTransforms: socketId ? { collaboratorId: socketId } : true,
            },
          );
          break;
        }
        case WS_SUBTYPES.ELEMENTS_REQUEST: {
          const { ids } = decryptedData.payload;
          if (Array.isArray(ids)) {
            this.portal.resendElements(ids);
          }
          break;
        }
        case WS_SUBTYPES.MOUSE_LOCATION: {
          const { pointer, button, username, samples, withScene } =
            decryptedData.payload;

          const socketId: SocketUpdateDataSource["MOUSE_LOCATION"]["payload"]["socketId"] =
            decryptedData.payload.socketId ||
            // @ts-ignore legacy, see #2094 (#2097)
            decryptedData.payload.socketID;

          // pointer updates arrive many times a second: only touch React
          // state when something other than the pointer changed
          const collaborator = this.collaborators.get(socketId);
          // the second message format only tells a selection that changed
          const selectedElementIds =
            "selectedElementIds" in decryptedData.payload
              ? decryptedData.payload.selectedElementIds
              : collaborator?.selectedElementIds;
          if (
            !collaborator ||
            collaborator.username !== username ||
            !isShallowEqual(
              collaborator.selectedElementIds ?? {},
              selectedElementIds ?? {},
            ) ||
            this.editorLostCollaborators()
          ) {
            this.updateCollaborator(socketId, {
              selectedElementIds,
              username,
            });
          }

          this.excalidrawAPI.updateCollaboratorPointer(socketId, {
            pointer,
            button,
            samples: samples?.map(([t, x, y]) => ({ t, x, y })),
            // marked in the first format, told by the frame in the second
            withScene: withSceneUpdate || withScene,
          });

          break;
        }

        case WS_SUBTYPES.USER_VISIBLE_SCENE_BOUNDS: {
          const { sceneBounds, socketId, animateZoom } = decryptedData.payload;

          const userToFollow = appJotaiStore.get(userToFollowAtom);

          // we're not following the user
          // (shouldn't happen, but could be late message or bug upstream)
          if (userToFollow?.socketId !== socketId) {
            console.warn(
              `receiving remote client's (from ${socketId}) viewport bounds even though we're not subscribed to it!`,
            );
            return;
          }

          // cross-follow case, ignore updates in this case
          if (this.followedBy.has(userToFollow.socketId)) {
            return;
          }

          this.excalidrawAPI.updateFollowedViewport(sceneBounds, animateZoom);

          break;
        }

        case WS_SUBTYPES.IDLE_STATUS: {
          const { userState, socketId, username } = decryptedData.payload;
          // active users repeat their status every few seconds: only
          // update the scene when it changed
          const collaborator = this.collaborators.get(socketId);
          if (
            !collaborator ||
            collaborator.userState !== userState ||
            collaborator.username !== username ||
            this.editorLostCollaborators()
          ) {
            this.updateCollaborator(socketId, {
              userState,
              username,
            });
          }
          break;
        }

        case WS_SUBTYPES.JOIN_ANSWERED: {
          const socketId = decryptedData.payload?.socketId;
          if (typeof socketId === "string") {
            this.portal.joinAnswers.answered(socketId);
          }
          break;
        }

        default: {
          assertNever(decryptedData, null);
        }
      }
    };

    socket.on(
      WS_EVENTS.CLIENT,
      async (encryptedData: ArrayBuffer, iv: Uint8Array<ArrayBuffer>) => {
        if (!this.portal.roomKey) {
          return;
        }

        const decryptedData = await this.decryptInOrder(
          iv,
          encryptedData,
          this.portal.roomKey,
        );

        // The room may have been left while decrypting: what it sent is not
        // for the scene shown now, nor for the next room.
        if (this.portal.socket !== socket) {
          return;
        }

        handleMessage(decryptedData);
      },
    );

    socket.on(WS_EVENTS.CLIENT_V2, async (message: ArrayBuffer) => {
      if (!this.portal.roomKey) {
        return;
      }

      const messages = await this.decryptFrameInOrder(
        message,
        this.portal.roomKey,
      );
      // A frame holds what its sender sent from one task: a pointer update
      // in it with a scene update is the pointer that made that change.
      const withSceneUpdate = messages.some(
        ({ type }) => type === WS_SUBTYPES.UPDATE,
      );

      for (const decryptedData of messages) {
        // left while decrypting, or by what an earlier message did
        if (this.portal.socket !== socket) {
          return;
        }
        handleMessage(decryptedData, withSceneUpdate);
      }
    });

    this.portal.socket.on("first-in-room", async () => {
      if (this.portal.socket) {
        this.portal.socket.off("first-in-room");
      }
      // The server says this again to a client that reconnects after
      // everyone else left. The scene is here already: loading it would
      // first empty it, along with what wasn't saved yet.
      if (this.portal.socketInitialized) {
        return;
      }
      const sceneData = await this.initializeRoom({
        fetchScene: true,
        roomLinkData: existingRoomLinkData,
      });
      scenePromise.resolve(sceneData);
    });

    this.portal.socket.on(
      WS_EVENTS.USER_FOLLOW_ROOM_CHANGE,
      (followedBy: SocketId[]) => {
        this.followedBy = new Set(followedBy);

        this.relayVisibleSceneBounds(true);
      },
    );

    this.initializeIdleDetector();

    this.setActiveRoomLink(window.location.href);

    return scenePromise;
  };

  private initializeRoom = async ({
    fetchScene,
    roomLinkData,
  }:
    | {
        fetchScene: true;
        roomLinkData: { roomId: string; roomKey: string } | null;
      }
    | { fetchScene: false; roomLinkData?: null }) => {
    clearTimeout(this.socketInitializationTimer!);
    if (this.portal.socket && this.fallbackInitializationHandler) {
      this.portal.socket.off(
        "connect_error",
        this.fallbackInitializationHandler,
      );
    }
    if (fetchScene && roomLinkData && this.portal.socket) {
      this.excalidrawAPI.resetScene();

      try {
        const elements = await loadFromFirebase(
          roomLinkData.roomId,
          roomLinkData.roomKey,
          this.portal.socket,
        );
        if (elements) {
          this.setLastBroadcastedOrReceivedSceneVersion(
            getSceneVersion(elements),
          );

          return {
            elements,
            scrollToContent: true,
          };
        }
      } catch (error: any) {
        // log the error and move on. other peers will sync us the scene.
        console.error(error);
      } finally {
        this.portal.socketInitialized = true;
      }
    } else {
      this.portal.socketInitialized = true;
    }
    return null;
  };

  /**
   * Brings the scene up to date with what the room has saved. Storage is the
   * source of truth for the scene: collaborators only relay changes as they
   * make them, and may have missed some themselves.
   */
  private resyncFromStorage = async () => {
    const { roomId, roomKey, socket } = this.portal;
    if (!roomId || !roomKey || !socket) {
      return;
    }

    try {
      const elements = await loadFromFirebase(roomId, roomKey, socket);
      // the room may have been left while loading
      if (!elements || this.portal.socket !== socket) {
        return;
      }
      this.handleRemoteSceneUpdate(
        this._reconcileElements(
          toBrandedType<readonly RemoteExcalidrawElement[]>(elements),
        ),
      );
      // what changed here while disconnected isn't in storage yet
      this.queueSaveToFirebase();
    } catch (error: any) {
      // not fatal: the next save, or the next full scene update from a
      // collaborator, brings this client up to date
      console.error(error);
    }
  };

  /**
   * The elements patches make of the ones here. A patch that can't be
   * applied, because the element isn't here in the revision it was made
   * from, is left out, and `sender` asked for the element.
   */
  private applyPatches = (
    patches: readonly unknown[],
    sender: SocketId | undefined,
  ) => {
    const { elements, missing } = resolveElementPatches(
      patches,
      this.excalidrawAPI.getSceneElementsMapIncludingDeleted(),
      this.excalidrawAPI.getAppState(),
    );

    if (missing.length && sender) {
      this.portal.requestElements(missing, sender);
    }
    return elements;
  };

  private _reconcileElements = (
    remoteElements: readonly RemoteExcalidrawElement[],
    {
      fromRoom = false,
    }: {
      /** sent by a member of the room, who sent it to everyone in it */
      fromRoom?: boolean;
    } = {},
  ): ReconciledExcalidrawElement[] => {
    const appState = this.excalidrawAPI.getAppState();

    const existingElements = this.getSceneElementsIncludingDeleted();

    // NOTE ideally we restore _after_ reconciliation but we can't do that
    // as we'd regenerate even elements such as appState.newElement which would
    // break the state
    remoteElements = restoreElements(remoteElements, existingElements);

    if (fromRoom) {
      // What is taken from the room isn't sent back to it. Noted now, in the
      // revision the room has: reconciling may make another one of it here,
      // which the room doesn't have.
      const localElements =
        this.excalidrawAPI.getSceneElementsMapIncludingDeleted();
      this.portal.receivedElements(
        remoteElements
          .filter((remoteElement) => {
            const localElement = localElements.get(remoteElement.id);
            return (
              !localElement ||
              !shouldDiscardRemoteElement(appState, localElement, remoteElement)
            );
          })
          .map(({ id, version }) => ({ id, version })),
      );
    }

    let reconciledElements = reconcileElements(
      existingElements,
      remoteElements,
      appState,
    );

    reconciledElements = bumpElementVersions(
      reconciledElements,
      existingElements,
    );

    // Avoid broadcasting to the rest of the collaborators the scene
    // we just received!
    // Note: this needs to be set before updating the scene as it
    // synchronously calls render.
    this.setLastBroadcastedOrReceivedSceneVersion(
      getSceneVersion(reconciledElements),
    );

    return reconciledElements;
  };

  private loadImageFiles = throttle(async () => {
    const { loadedFiles, erroredFiles } =
      await this.fetchImageFilesFromFirebase({
        elements: this.excalidrawAPI.getSceneElementsIncludingDeleted(),
      });

    this.excalidrawAPI.addFiles(loadedFiles);

    updateStaleImageStatuses({
      excalidrawAPI: this.excalidrawAPI,
      erroredFiles,
      elements: this.excalidrawAPI.getSceneElementsIncludingDeleted(),
    });
  }, LOAD_IMAGES_TIMEOUT);

  private handleRemoteSceneUpdate = (
    elements: ReconciledExcalidrawElement[],
    { animateTransforms }: Pick<SceneUpdate, "animateTransforms"> = {},
  ) => {
    this.excalidrawAPI.updateScene({
      elements,
      captureUpdate: CaptureUpdateAction.NEVER,
      animateTransforms,
    });

    this.loadImageFiles();
  };

  private onPointerMove = () => {
    if (this.idleTimeoutId) {
      window.clearTimeout(this.idleTimeoutId);
      this.idleTimeoutId = null;
    }

    this.idleTimeoutId = window.setTimeout(this.reportIdle, IDLE_THRESHOLD);

    if (!this.activeIntervalId) {
      this.activeIntervalId = window.setInterval(
        this.reportActive,
        ACTIVE_THRESHOLD,
      );
    }
  };

  private onVisibilityChange = () => {
    if (document.hidden) {
      // timers are throttled in hidden tabs: send the last pointer position
      // now rather than whenever the browser lets the batch timer run
      this.pointerBatcher.stop();
      if (this.idleTimeoutId) {
        window.clearTimeout(this.idleTimeoutId);
        this.idleTimeoutId = null;
      }
      if (this.activeIntervalId) {
        window.clearInterval(this.activeIntervalId);
        this.activeIntervalId = null;
      }
      this.onIdleStateChange(UserIdleState.AWAY);
    } else {
      this.idleTimeoutId = window.setTimeout(this.reportIdle, IDLE_THRESHOLD);
      this.activeIntervalId = window.setInterval(
        this.reportActive,
        ACTIVE_THRESHOLD,
      );
      this.onIdleStateChange(UserIdleState.ACTIVE);
    }
  };

  private reportIdle = () => {
    this.onIdleStateChange(UserIdleState.IDLE);
    if (this.activeIntervalId) {
      window.clearInterval(this.activeIntervalId);
      this.activeIntervalId = null;
    }
  };

  private reportActive = () => {
    this.onIdleStateChange(UserIdleState.ACTIVE);
  };

  private initializeIdleDetector = () => {
    document.addEventListener(EVENT.POINTER_MOVE, this.onPointerMove);
    document.addEventListener(EVENT.VISIBILITY_CHANGE, this.onVisibilityChange);
  };

  setCollaborators(sockets: SocketId[]) {
    const collaborators: InstanceType<typeof Collab>["collaborators"] =
      new Map();
    for (const socketId of sockets) {
      const isCurrentUser = socketId === this.portal.socket?.id;
      collaborators.set(
        socketId,
        Object.assign(
          // we never receive our own broadcasts, so we need to seed
          // our own collaborator entry with the local username
          isCurrentUser ? { username: this.state.username } : {},
          this.collaborators.get(socketId),
          { isCurrentUser },
        ),
      );
    }
    this.collaborators = collaborators;
    this.excalidrawAPI.updateScene({ collaborators });

    // unfollow if the followed user left the room
    const userToFollow = appJotaiStore.get(userToFollowAtom);
    if (userToFollow && !collaborators.has(userToFollow.socketId)) {
      this.setUserToFollow(null);
    }
  }

  /**
   * Whether the editor no longer has the collaborators it was given.
   * Resetting the scene or clearing the canvas empties them.
   */
  private editorLostCollaborators = () =>
    this.excalidrawAPI.getAppState().collaborators !== this.collaborators;

  updateCollaborator = (socketId: SocketId, updates: Partial<Collaborator>) => {
    const isCurrentUser = socketId === this.portal.socket?.id;
    const collaborators = new Map(this.collaborators);
    const user: Mutable<Collaborator> = Object.assign(
      // we never receive our own broadcasts, so we need to seed
      // our own collaborator entry with the local username
      isCurrentUser ? { username: this.state.username } : {},
      collaborators.get(socketId),
      updates,
      { isCurrentUser },
    );
    collaborators.set(socketId, user);
    this.collaborators = collaborators;

    this.excalidrawAPI.updateScene({
      collaborators,
    });
  };

  public setLastBroadcastedOrReceivedSceneVersion = (version: number) => {
    this.lastBroadcastedOrReceivedSceneVersion = version;
  };

  public getLastBroadcastedOrReceivedSceneVersion = () => {
    return this.lastBroadcastedOrReceivedSceneVersion;
  };

  public getSceneElementsIncludingDeleted = () => {
    return this.excalidrawAPI.getSceneElementsIncludingDeleted();
  };

  private pointerBatcher = new PointerBatcher(
    ({ pointer, button, samples, withScene }, { volatile }) => {
      if (this.portal.socket) {
        this.portal.broadcastMouseLocation(
          {
            pointer,
            button,
            // sent as `[t, x, y]` to keep the messages small
            samples: samples.map(({ t, x, y }) => [t, x, y]),
            withScene,
          },
          volatile,
        );
      }
    },
  );

  onPointerUpdate = (payload: {
    pointer: SocketUpdateDataSource["MOUSE_LOCATION"]["payload"]["pointer"];
    button: SocketUpdateDataSource["MOUSE_LOCATION"]["payload"]["button"];
    pointersMap: Gesture["pointers"];
  }) => {
    if (payload.pointersMap.size < 2 && this.portal.socket) {
      this.pointerBatcher.push(payload.pointer, payload.button || "up");
    }
  };

  private lastRelayedBounds: ReturnType<typeof getVisibleSceneBounds> | null =
    null;

  relayVisibleSceneBounds = (
    force: boolean,
    target = this.excalidrawAPI.getZoomTarget(),
  ) => {
    if (this.portal.socket && this.followedBy.size > 0) {
      const state = this.excalidrawAPI.getAppState();
      const sceneBounds = getVisibleSceneBounds(
        target
          ? { ...target, width: state.width, height: state.height }
          : state,
      );
      // Send a zoom's destination once, including across its final frame.
      // New followers always get the current destination, even mid-zoom.
      if (
        !force &&
        this.lastRelayedBounds?.every((n, i) => n === sceneBounds[i])
      ) {
        return;
      }
      this.lastRelayedBounds = sceneBounds;
      this.portal.broadcastVisibleSceneBounds(
        { sceneBounds, animateZoom: target ? true : undefined },
        `follow@${this.portal.socket.id}`,
      );
    }
  };

  onIdleStateChange = (userState: UserIdleState) => {
    this.portal.broadcastIdleChange(userState);
  };

  broadcastElements = (elements: readonly OrderedExcalidrawElement[]) => {
    if (
      getSceneVersion(elements) >
      this.getLastBroadcastedOrReceivedSceneVersion()
    ) {
      // only the send waits for its turn, the version it covers is recorded
      // now. It sends the newest elements, and only the ones changed since
      // they were last sent: nothing changed in between is lost.
      this.queueSceneUpdate(elements);
      this.lastBroadcastedOrReceivedSceneVersion = getSceneVersion(elements);
      this.queueBroadcastAllElements();
    }
  };

  /**
   * Scene changes go out at the pace pointer batches do, together with the
   * pointer that made them: collaborators get a cursor and what it drags or
   * draws at the same time.
   */
  private queueSceneUpdate = throttleCollabUpdate(
    (elements: readonly OrderedExcalidrawElement[]) => {
      this.pointerBatcher.flush();
      this.portal.broadcastScene(WS_SUBTYPES.UPDATE, elements, false);
    },
  );

  syncElements = (elements: readonly OrderedExcalidrawElement[]) => {
    this.broadcastElements(elements);
    this.queueSaveToFirebase();
  };

  queueBroadcastAllElements = throttle(() => {
    this.portal.broadcastScene(
      WS_SUBTYPES.UPDATE,
      this.excalidrawAPI.getSceneElementsIncludingDeleted(),
      true,
    );
    const currentVersion = this.getLastBroadcastedOrReceivedSceneVersion();
    const newVersion = Math.max(
      currentVersion,
      getSceneVersion(this.getSceneElementsIncludingDeleted()),
    );
    this.setLastBroadcastedOrReceivedSceneVersion(newVersion);
  }, SYNC_FULL_SCENE_INTERVAL_MS);

  queueSaveToFirebase = throttle(
    () => {
      if (this.portal.socketInitialized) {
        this.saveCollabRoomToFirebase(
          getSyncableElements(
            this.excalidrawAPI.getSceneElementsIncludingDeleted(),
          ),
        );
      }
    },
    SYNC_FULL_SCENE_INTERVAL_MS,
    { leading: false },
  );

  setUserToFollow = (userToFollow: UserToFollow | null) => {
    const prev = appJotaiStore.get(userToFollowAtom) ?? null;

    if (prev?.socketId !== userToFollow?.socketId && this.portal.socket) {
      // leave the previous user's follow room before joining the next one
      if (prev) {
        this.portal.broadcastUserFollowed({
          userToFollow: prev,
          action: "UNFOLLOW",
        });
      }
      if (userToFollow) {
        this.portal.broadcastUserFollowed({
          userToFollow,
          action: "FOLLOW",
        });
      }
    }

    appJotaiStore.set(userToFollowAtom, userToFollow);
  };

  setUsername = (username: string) => {
    this.setState({ username });
    saveUsernameToLocalStorage(username);

    // keep our own collaborator entry in sync
    const socketId = this.portal.socket?.id as SocketId | undefined;
    if (socketId && this.collaborators.has(socketId)) {
      this.updateCollaborator(socketId, { username });
    }
  };

  getUsername = () => this.state.username;

  setActiveRoomLink = (activeRoomLink: string | null) => {
    this.setState({ activeRoomLink });
    appJotaiStore.set(activeRoomLinkAtom, activeRoomLink);
  };

  getActiveRoomLink = () => this.state.activeRoomLink;

  setErrorIndicator = (errorMessage: string | null) => {
    appJotaiStore.set(collabErrorIndicatorAtom, {
      message: errorMessage,
      nonce: Date.now(),
    });
  };

  resetErrorIndicator = (resetDialogNotifiedErrors = false) => {
    appJotaiStore.set(collabErrorIndicatorAtom, { message: null, nonce: 0 });
    if (resetDialogNotifiedErrors) {
      this.setState({
        dialogNotifiedErrors: {},
      });
    }
  };

  setErrorDialog = (errorMessage: string | null) => {
    this.setState({
      errorMessage,
    });
  };

  render() {
    const { errorMessage } = this.state;

    return (
      <>
        {errorMessage != null && (
          <ErrorDialog onClose={() => this.setErrorDialog(null)}>
            {errorMessage}
          </ErrorDialog>
        )}
      </>
    );
  }
}

declare global {
  interface Window {
    collab: InstanceType<typeof Collab>;
  }
}

if (isTestEnv() || isDevEnv()) {
  window.collab = window.collab || ({} as Window["collab"]);
}

export default Collab;

export type TCollabClass = Collab;
