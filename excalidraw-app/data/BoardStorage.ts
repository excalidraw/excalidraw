import { clearAppStateForLocalStorage } from "@excalidraw/excalidraw/appState";
import {
  CaptureUpdateAction,
  restoreAppState,
  restoreElements,
} from "@excalidraw/excalidraw";
import { serializeAsJSON } from "@excalidraw/excalidraw/data/json";
import { loadFromBlob } from "@excalidraw/excalidraw/data/blob";
import {
  getNonDeletedElements,
  isInitializedImageElement,
} from "@excalidraw/element";
import { createStore, del, get, set, update } from "idb-keyval";

import type {
  ExcalidrawElement,
  FileId,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";
import type {
  AppState,
  BinaryFiles,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";

import { appJotaiStore, atom } from "../app-jotai";
import { STORAGE_KEYS } from "../app_constants";

import {
  deleteBoardComments,
  getBoardComments,
  updateBoardComments,
} from "./BoardComments";
import { updateStaleImageStatuses } from "./FileManager";
import { LocalData } from "./LocalData";

const boardsStore = createStore("excalidraw-boards-db", "boards-store");

const BOARDS_INDEX_KEY = "boards-meta-index";
const ACTIVE_BOARD_ID_KEY = "excalidraw-active-board-id";
const sceneKey = (id: string) => `board-scene:${id}`;

export interface BoardMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  elementCount: number;
  fileIds: FileId[];
}

export interface BoardSceneData {
  elements: readonly NonDeletedExcalidrawElement[];
  appState: Partial<AppState>;
  /** missing in scenes saved by older versions */
  savedAt?: number;
}

export const boardsListAtom = atom<BoardMeta[]>([]);
export const activeBoardIdAtom = atom<string | null>(
  localStorage.getItem(ACTIVE_BOARD_ID_KEY),
);

const generateBoardId = () =>
  `board_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const extractFileIds = (elements: readonly ExcalidrawElement[]): FileId[] => {
  const ids = new Set<FileId>();
  for (const el of elements) {
    if (!el.isDeleted && isInitializedImageElement(el)) {
      ids.add(el.fileId);
    }
  }
  return Array.from(ids);
};

const getLocalStorageSceneOwner = (): {
  boardId: string;
  savedAt: number;
} | null => {
  try {
    return JSON.parse(
      localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_SCENE_OWNER) || "null",
    );
  } catch (error) {
    console.error(error);
    return null;
  }
};

export class BoardStorage {
  private static initialized = false;
  private static isSwitching = false;

  static getActiveBoardId() {
    return appJotaiStore.get(activeBoardIdAtom);
  }

  /**
   * Atomically updates the index in IDB. Other tabs may have changed it, so
   * never write back this tab's in-memory list.
   */
  private static async updateIndex(
    updater: (list: BoardMeta[]) => BoardMeta[],
  ): Promise<BoardMeta[]> {
    let list: BoardMeta[] = [];
    await update<BoardMeta[]>(
      BOARDS_INDEX_KEY,
      (current) => (list = updater(current || [])),
      boardsStore,
    );
    appJotaiStore.set(boardsListAtom, list);
    return list;
  }

  /**
   * IDB writes may not finish when the page closes (or may fail), while
   * localStorage writes are synchronous. Copies the localStorage scene to its
   * board if it's newer.
   */
  private static async recoverFromLocalStorage(
    owner: { boardId: string; savedAt: number },
    elements: readonly ExcalidrawElement[],
    appState: Partial<AppState> | null,
  ) {
    const nonDeleted = getNonDeletedElements(elements);
    let recovered = false;
    await update<BoardSceneData | undefined>(
      sceneKey(owner.boardId),
      (scene) => {
        recovered = owner.savedAt > (scene?.savedAt ?? 0);
        return recovered
          ? {
              elements: nonDeleted,
              appState: clearAppStateForLocalStorage(appState || {}),
              savedAt: owner.savedAt,
            }
          : scene;
      },
      boardsStore,
    );
    if (recovered) {
      await this.updateIndex((list) =>
        list.map((b) =>
          b.id === owner.boardId
            ? {
                ...b,
                updatedAt: owner.savedAt,
                elementCount: nonDeleted.length,
                fileIds: extractFileIds(nonDeleted),
              }
            : b,
        ),
      );
    }
  }

  /** Never rejects: falls back to the localStorage scene if IDB fails. */
  static async init(
    initialElements: readonly ExcalidrawElement[],
    initialAppState: Partial<AppState> | null,
  ): Promise<{
    elements: readonly ExcalidrawElement[];
    appState: Partial<AppState> | null;
  }> {
    // read synchronously so that it matches the scene we were given
    const owner = getLocalStorageSceneOwner();
    try {
      return await this.load(initialElements, initialAppState, owner);
    } catch (error) {
      console.error("Failed to load boards", error);
      this.initialized = false;
      if (owner) {
        // attribute further edits to the board we're actually showing
        appJotaiStore.set(activeBoardIdAtom, owner.boardId);
      }
      return {
        elements: initialElements,
        appState: {
          ...initialAppState,
          errorMessage:
            "Không mở được kho bản vẽ của trình duyệt. Bạn vẫn có thể vẽ tiếp, nhưng danh sách bản vẽ tạm thời không dùng được. Hãy tải lại trang để thử lại.",
        },
      };
    }
  }

  private static async load(
    initialElements: readonly ExcalidrawElement[],
    initialAppState: Partial<AppState> | null,
    owner: { boardId: string; savedAt: number } | null,
  ): Promise<{
    elements: readonly ExcalidrawElement[];
    appState: Partial<AppState> | null;
  }> {
    let list = (await get<BoardMeta[]>(BOARDS_INDEX_KEY, boardsStore)) || [];
    if (owner && list.some((b) => b.id === owner.boardId)) {
      await this.recoverFromLocalStorage(
        owner,
        initialElements,
        initialAppState,
      );
      list = (await get<BoardMeta[]>(BOARDS_INDEX_KEY, boardsStore)) || list;
    }
    // not from localStorage, which may hold a board opened in another tab
    let activeId = appJotaiStore.get(activeBoardIdAtom);

    if (list.length === 0) {
      const nonDeleted = getNonDeletedElements(initialElements);
      const firstBoard: BoardMeta = {
        id: generateBoardId(),
        name: initialAppState?.name || "Bản vẽ 1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        elementCount: nonDeleted.length,
        fileIds: extractFileIds(nonDeleted),
      };
      list = [firstBoard];
      activeId = firstBoard.id;

      await set(
        sceneKey(firstBoard.id),
        {
          elements: nonDeleted,
          appState: initialAppState
            ? clearAppStateForLocalStorage(initialAppState as AppState)
            : {},
          savedAt: Date.now(),
        } as BoardSceneData,
        boardsStore,
      );
      await set(BOARDS_INDEX_KEY, list, boardsStore);
      localStorage.setItem(ACTIVE_BOARD_ID_KEY, activeId);
    } else if (!activeId || !list.some((b) => b.id === activeId)) {
      activeId = list[0].id;
      localStorage.setItem(ACTIVE_BOARD_ID_KEY, activeId);
    }

    appJotaiStore.set(boardsListAtom, list);
    appJotaiStore.set(activeBoardIdAtom, activeId);
    this.initialized = true;

    const savedScene = await get<BoardSceneData>(
      sceneKey(activeId),
      boardsStore,
    );
    if (savedScene) {
      const activeMeta = list.find((b) => b.id === activeId);
      return {
        elements: savedScene.elements,
        appState: {
          ...savedScene.appState,
          name: activeMeta?.name || savedScene.appState?.name || "Bản vẽ 1",
        },
      };
    }

    return { elements: initialElements, appState: initialAppState };
  }

  static async saveActiveBoard(
    elements: readonly ExcalidrawElement[],
    appState: AppState,
  ) {
    if (!this.initialized || this.isSwitching) {
      return;
    }
    const activeId = appJotaiStore.get(activeBoardIdAtom);
    // the board may have been deleted in another tab
    if (
      !activeId ||
      !appJotaiStore.get(boardsListAtom).some((b) => b.id === activeId)
    ) {
      return;
    }

    const nonDeleted = getNonDeletedElements(elements);
    const cleanedAppState = clearAppStateForLocalStorage(appState);

    await set(
      sceneKey(activeId),
      {
        elements: nonDeleted,
        appState: cleanedAppState,
        savedAt: Date.now(),
      } as BoardSceneData,
      boardsStore,
    );

    await this.updateIndex((list) =>
      list.map((b) =>
        b.id === activeId
          ? {
              ...b,
              name: appState.name?.trim() || b.name,
              updatedAt: Date.now(),
              elementCount: nonDeleted.length,
              fileIds: extractFileIds(nonDeleted),
            }
          : b,
      ),
    );
  }

  /**
   * Pulls changes made in other tabs. Each tab keeps its own active board, so
   * the scene is read from that board, not from the shared localStorage scene.
   */
  static async syncFromOtherTabs(
    excalidrawAPI: ExcalidrawImperativeAPI,
    isSceneStale: boolean,
  ) {
    const activeId = appJotaiStore.get(activeBoardIdAtom);
    if (!this.initialized || this.isSwitching || !activeId) {
      return;
    }

    const scene = isSceneStale
      ? await get<BoardSceneData>(sceneKey(activeId), boardsStore)
      : undefined;
    const list = await get<BoardMeta[]>(BOARDS_INDEX_KEY, boardsStore);

    // user switched boards or started collaborating while we were reading
    if (
      !list?.length ||
      this.isSwitching ||
      LocalData.isCollabLocked() ||
      appJotaiStore.get(activeBoardIdAtom) !== activeId
    ) {
      return;
    }
    appJotaiStore.set(boardsListAtom, list);

    const activeMeta = list.find((b) => b.id === activeId);
    if (!activeMeta) {
      await this.switchBoard(list[0].id, excalidrawAPI);
      return;
    }

    if (scene || excalidrawAPI.getAppState().name !== activeMeta.name) {
      excalidrawAPI.updateScene({
        ...(scene && { elements: scene.elements }),
        appState: {
          ...scene?.appState,
          name: activeMeta.name,
          // a text edit goes on through the sync
          editingTextElement: excalidrawAPI.getAppState().editingTextElement,
        } as AppState,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
  }

  static async switchBoard(
    targetBoardId: string,
    excalidrawAPI: ExcalidrawImperativeAPI,
  ) {
    const currentId = appJotaiStore.get(activeBoardIdAtom);
    // while collaborating, the canvas holds the room's scene: saving it would
    // overwrite the active board, and replacing it would leak into the room
    if (
      !this.initialized ||
      currentId === targetBoardId ||
      this.isSwitching ||
      LocalData.isCollabLocked()
    ) {
      return;
    }

    // Flush current board state before switching, including the pending
    // debounced save, which would otherwise run against the target board
    LocalData.flushSave();
    await this.saveActiveBoard(
      excalidrawAPI.getSceneElementsIncludingDeleted(),
      excalidrawAPI.getAppState(),
    );

    this.isSwitching = true;
    try {
      const list = appJotaiStore.get(boardsListAtom);
      const targetMeta = list.find((b) => b.id === targetBoardId);
      if (!targetMeta) {
        return;
      }

      const scene = await get<BoardSceneData>(
        sceneKey(targetBoardId),
        boardsStore,
      );
      const rawElements = scene?.elements || [];
      const rawAppState = scene?.appState || {};

      localStorage.setItem(ACTIVE_BOARD_ID_KEY, targetBoardId);
      appJotaiStore.set(activeBoardIdAtom, targetBoardId);

      const currentAppState = excalidrawAPI.getAppState();
      const restoredElements = restoreElements(rawElements, null, {
        repairBindings: true,
        deleteInvisibleElements: true,
      });
      const restoredAppState = restoreAppState(rawAppState, currentAppState);

      excalidrawAPI.updateScene({
        elements: restoredElements,
        appState: {
          ...restoredAppState,
          name: targetMeta.name,
          openSidebar: currentAppState.openSidebar,
          theme: currentAppState.theme,
        },
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      excalidrawAPI.history.clear();

      // Load any images belonging to this board from IndexedDB filesStore
      const fileIds = extractFileIds(restoredElements);
      if (fileIds.length > 0) {
        const { loadedFiles, erroredFiles } =
          await LocalData.fileStorage.getFiles(fileIds);
        if (loadedFiles.length > 0) {
          excalidrawAPI.addFiles(loadedFiles);
        }
        updateStaleImageStatuses({
          excalidrawAPI,
          erroredFiles,
          elements: excalidrawAPI.getSceneElementsIncludingDeleted(),
        });
      }
    } finally {
      this.isSwitching = false;
    }
  }

  static async createBoard(
    excalidrawAPI: ExcalidrawImperativeAPI,
    customName?: string,
    initialData?: {
      elements: readonly ExcalidrawElement[];
      appState?: Partial<AppState>;
      files?: BinaryFiles;
    },
  ): Promise<BoardMeta | null> {
    if (!this.initialized || LocalData.isCollabLocked()) {
      return null;
    }

    // Save current board first
    await this.saveActiveBoard(
      excalidrawAPI.getSceneElementsIncludingDeleted(),
      excalidrawAPI.getAppState(),
    );

    const nextNumber = appJotaiStore.get(boardsListAtom).length + 1;
    const name = customName?.trim() || `Bản vẽ ${nextNumber}`;
    const elements = initialData?.elements
      ? getNonDeletedElements(initialData.elements)
      : [];

    if (initialData?.files && Object.keys(initialData.files).length > 0) {
      excalidrawAPI.addFiles(Object.values(initialData.files));
      await LocalData.fileStorage.saveFiles({
        elements,
        files: initialData.files,
      });
    }

    const newBoard: BoardMeta = {
      id: generateBoardId(),
      name,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      elementCount: elements.length,
      fileIds: extractFileIds(elements),
    };

    const currentAppState = excalidrawAPI.getAppState();
    const newAppState: Partial<AppState> = {
      ...clearAppStateForLocalStorage(currentAppState),
      ...(initialData?.appState || {}),
      name,
      scrollX: initialData?.appState?.scrollX ?? 0,
      scrollY: initialData?.appState?.scrollY ?? 0,
    };

    await set(
      sceneKey(newBoard.id),
      {
        elements,
        appState: newAppState,
        savedAt: Date.now(),
      } as BoardSceneData,
      boardsStore,
    );

    await this.updateIndex((list) => [newBoard, ...list]);

    await this.switchBoard(newBoard.id, excalidrawAPI);
    return newBoard;
  }

  static async duplicateBoard(
    boardId: string,
    excalidrawAPI: ExcalidrawImperativeAPI,
  ) {
    if (LocalData.isCollabLocked()) {
      return;
    }
    const activeId = appJotaiStore.get(activeBoardIdAtom);
    if (boardId === activeId) {
      await this.saveActiveBoard(
        excalidrawAPI.getSceneElementsIncludingDeleted(),
        excalidrawAPI.getAppState(),
      );
    }

    const list = appJotaiStore.get(boardsListAtom);
    const sourceMeta = list.find((b) => b.id === boardId);
    if (!sourceMeta) {
      return;
    }

    const sourceScene = await get<BoardSceneData>(
      sceneKey(boardId),
      boardsStore,
    );
    const copy = await this.createBoard(
      excalidrawAPI,
      `${sourceMeta.name} (Bản sao)`,
      {
        elements: sourceScene?.elements || [],
        appState: sourceScene?.appState || {},
      },
    );
    const comments = await getBoardComments(boardId);
    if (copy && comments.length) {
      await updateBoardComments(copy.id, () => comments);
    }
  }

  static async renameBoard(
    boardId: string,
    newName: string,
    excalidrawAPI?: ExcalidrawImperativeAPI | null,
  ) {
    const trimmed = newName.trim();
    if (!trimmed) {
      return;
    }
    await this.updateIndex((list) =>
      list.map((b) =>
        b.id === boardId ? { ...b, name: trimmed, updatedAt: Date.now() } : b,
      ),
    );

    const activeId = appJotaiStore.get(activeBoardIdAtom);
    if (activeId === boardId && excalidrawAPI) {
      excalidrawAPI.updateScene({
        appState: { name: trimmed },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
  }

  static async deleteBoard(
    boardId: string,
    excalidrawAPI: ExcalidrawImperativeAPI,
  ) {
    if (
      LocalData.isCollabLocked() &&
      boardId === appJotaiStore.get(activeBoardIdAtom)
    ) {
      return;
    }
    const list = await this.updateIndex((current) => current);
    if (list.length <= 1) {
      // If deleting the last board, reset it to an empty board
      const onlyBoard = list[0];
      const resetMeta: BoardMeta = {
        ...onlyBoard,
        name: "Bản vẽ 1",
        updatedAt: Date.now(),
        elementCount: 0,
        fileIds: [],
      };
      await set(
        sceneKey(onlyBoard.id),
        { elements: [], appState: { name: "Bản vẽ 1" }, savedAt: Date.now() },
        boardsStore,
      );
      await this.updateIndex((current) =>
        current.map((b) => (b.id === resetMeta.id ? resetMeta : b)),
      );
      await updateBoardComments(onlyBoard.id, () => []);
      excalidrawAPI.resetScene();
      return;
    }

    const remaining = list.filter((b) => b.id !== boardId);
    const activeId = appJotaiStore.get(activeBoardIdAtom);

    if (activeId === boardId) {
      await this.switchBoard(remaining[0].id, excalidrawAPI);
    }

    await del(sceneKey(boardId), boardsStore);
    await this.updateIndex((current) =>
      current.filter((b) => b.id !== boardId),
    );
    await deleteBoardComments(boardId);
  }

  static async exportBoardToFile(
    boardId: string,
    excalidrawAPI: ExcalidrawImperativeAPI,
  ) {
    const activeId = appJotaiStore.get(activeBoardIdAtom);
    if (boardId === activeId) {
      if (LocalData.isCollabLocked()) {
        return;
      }
      await this.saveActiveBoard(
        excalidrawAPI.getSceneElementsIncludingDeleted(),
        excalidrawAPI.getAppState(),
      );
    }
    const list = appJotaiStore.get(boardsListAtom);
    const meta = list.find((b) => b.id === boardId);
    const scene = await get<BoardSceneData>(sceneKey(boardId), boardsStore);
    if (!meta || !scene) {
      return;
    }

    const fileIds = extractFileIds(scene.elements);
    const filesMap: BinaryFiles = {};
    if (fileIds.length > 0) {
      const { loadedFiles } = await LocalData.fileStorage.getFiles(fileIds);
      for (const f of loadedFiles) {
        filesMap[f.id] = f;
      }
    }

    const json = serializeAsJSON(
      scene.elements,
      scene.appState as AppState,
      filesMap,
      "local",
    );
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${meta.name || "excalidraw"}.excalidraw`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  static async importFilesAsBoards(
    fileList: FileList,
    excalidrawAPI: ExcalidrawImperativeAPI,
  ) {
    for (const file of Array.from(fileList)) {
      try {
        const data = await loadFromBlob(
          file,
          excalidrawAPI.getAppState(),
          null,
        );
        const boardName = file.name.replace(
          /\.(excalidraw|json|png|svg)$/i,
          "",
        );
        await this.createBoard(excalidrawAPI, boardName, {
          elements: data.elements || [],
          appState: data.appState || {},
          files: data.files,
        });
      } catch (err) {
        console.error("Failed to import board file:", file.name, err);
      }
    }
  }

  static async getAllReferencedFileIds(): Promise<Set<FileId>> {
    const list =
      (await get<BoardMeta[]>(BOARDS_INDEX_KEY, boardsStore)) ||
      appJotaiStore.get(boardsListAtom);
    const allIds = new Set<FileId>();
    for (const board of list) {
      if (board.fileIds) {
        for (const id of board.fileIds) {
          allIds.add(id);
        }
      }
    }
    return allIds;
  }
}

LocalData.boards = BoardStorage;
