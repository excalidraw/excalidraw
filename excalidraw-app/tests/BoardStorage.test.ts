import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import { getDefaultAppState } from "@excalidraw/excalidraw/appState";
import { vi } from "vitest";

import type { ExcalidrawElement } from "@excalidraw/element/types";
import type {
  AppState,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";

/** loads a fresh module graph, i.e. separate in-memory state sharing the same
 * IndexedDB and localStorage, just like another browser tab */
const openTab = async () => {
  vi.resetModules();
  const { BoardStorage, activeBoardIdAtom, boardsListAtom } = await import(
    "../data/BoardStorage"
  );
  const { appJotaiStore } = await import("../app-jotai");
  const { LocalData } = await import("../data/LocalData");
  const { importFromLocalStorage } = await import("../data/localStorage");

  let elements: readonly ExcalidrawElement[] = [];
  let appState = getDefaultAppState() as AppState;
  const api = {
    getSceneElementsIncludingDeleted: () => elements,
    getAppState: () => appState,
    updateScene: (data: any) => {
      elements = data.elements ?? elements;
      appState = { ...appState, ...data.appState };
    },
    history: { clear: () => {} },
  } as unknown as ExcalidrawImperativeAPI;

  const local = importFromLocalStorage();
  const initial = await BoardStorage.init(local.elements, local.appState);
  api.updateScene(initial as any);

  return {
    BoardStorage,
    LocalData,
    api,
    ids: () => elements.map((el) => el.id),
    activeId: () => appJotaiStore.get(activeBoardIdAtom)!,
    boards: () => appJotaiStore.get(boardsListAtom),
    draw: async (id: string) => {
      elements = [...elements, API.createElement({ type: "rectangle", id })];
      await BoardStorage.saveActiveBoard(elements, appState);
    },
    /** the way the app saves: localStorage first, then IDB */
    appSave: async (id: string) => {
      elements = [...elements, API.createElement({ type: "rectangle", id })];
      const onFilesSaved = vi.fn();
      LocalData.save(elements, appState, {}, onFilesSaved);
      LocalData.flushSave();
      await vi.waitFor(() => expect(onFilesSaved).toHaveBeenCalled());
    },
    save: () => BoardStorage.saveActiveBoard(elements, appState),
  };
};

describe("BoardStorage with two tabs", () => {
  it("keeps boards separate and doesn't lose changes across tabs", async () => {
    const a = await openTab();
    await a.draw("x1");
    const x = a.activeId();
    const b = await openTab();
    expect(b.activeId()).toBe(x);

    // tab B opens another board; tab A stays on its own
    const y = (await b.BoardStorage.createBoard(b.api, "Y"))!;
    await b.draw("y1");
    await a.BoardStorage.syncFromOtherTabs(a.api, true);
    expect(a.activeId()).toBe(x);
    expect(a.ids()).toEqual(["x1"]);
    expect(a.boards().map((board) => board.id)).toEqual([y.id, x]);

    // tab A saving with an outdated list doesn't drop B's new board
    const z = (await b.BoardStorage.createBoard(b.api, "Z"))!;
    await a.draw("x2");
    expect(a.boards().map((board) => board.id)).toEqual([z.id, y.id, x]);

    // re-initializing (hashchange) keeps the tab's own board
    const reinit = await a.BoardStorage.init([], null);
    expect(reinit.elements.map((el) => el.id)).toEqual(["x1", "x2"]);

    // edits and renames of the same board are picked up
    await b.BoardStorage.switchBoard(x, b.api);
    await b.draw("x3");
    await b.BoardStorage.renameBoard(x, "Renamed", b.api);
    await a.BoardStorage.syncFromOtherTabs(a.api, true);
    expect(a.ids()).toEqual(["x1", "x2", "x3"]);
    await a.save();
    expect(a.boards().find((board) => board.id === x)?.name).toBe("Renamed");

    // board deleted in the other tab: move to an existing one
    await b.BoardStorage.deleteBoard(x, b.api);
    await a.BoardStorage.syncFromOtherTabs(a.api, true);
    expect(a.activeId()).toBe(z.id);
    await a.save();
    expect(a.boards().map((board) => board.id)).toEqual([z.id, y.id]);
    await a.BoardStorage.switchBoard(y.id, a.api);
    expect(a.ids()).toEqual(["y1"]);
  });
});

describe("BoardStorage while collaborating", () => {
  it("neither saves the room's scene to a board nor replaces it", async () => {
    const tab = await openTab();
    const own = (await tab.BoardStorage.createBoard(tab.api, "Own"))!;
    await tab.draw("own");
    const other = tab.boards().find((board) => board.id !== own.id)!;
    const count = tab.boards().length;

    tab.LocalData.pauseSave("collaboration");
    tab.api.updateScene({
      elements: [API.createElement({ type: "rectangle", id: "room" })],
    });

    await tab.BoardStorage.switchBoard(other.id, tab.api);
    await tab.BoardStorage.createBoard(tab.api, "New");
    await tab.BoardStorage.duplicateBoard(own.id, tab.api);
    await tab.BoardStorage.exportBoardToFile(own.id, tab.api);
    await tab.BoardStorage.deleteBoard(own.id, tab.api);

    expect(tab.ids()).toEqual(["room"]);
    expect(tab.activeId()).toBe(own.id);
    expect(tab.boards()).toHaveLength(count);
    const saved = await tab.BoardStorage.init([], null);
    expect(saved.elements.map((el) => el.id)).toEqual(["own"]);

    // works again once collaboration ends
    tab.LocalData.resumeSave("collaboration");
    tab.api.updateScene(saved as any);
    await tab.BoardStorage.switchBoard(other.id, tab.api);
    expect(tab.activeId()).toBe(other.id);
  });
});

describe("BoardStorage when IndexedDB fails", () => {
  const breakIDB = () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => {
      throw new Error("IDB failed");
    });
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("recovers edits that only reached localStorage", async () => {
    const tab = await openTab();
    const mine = (await tab.BoardStorage.createBoard(tab.api, "Mine"))!;
    await tab.appSave("m1");
    const other = tab.boards().find((board) => board.id !== mine.id)!;

    breakIDB();
    await tab.appSave("m2");
    vi.restoreAllMocks();

    // another board opens on next load; the edit must still go to its own board
    localStorage.setItem("excalidraw-active-board-id", other.id);
    const next = await openTab();
    expect(next.activeId()).toBe(other.id);
    expect(next.ids()).not.toContain("m2");
    await next.BoardStorage.switchBoard(mine.id, next.api);
    expect(next.ids()).toEqual(["m1", "m2"]);
    expect(
      next.boards().find((board) => board.id === mine.id)?.elementCount,
    ).toBe(2);
  });

  it("doesn't replace a newer board with an older localStorage scene", async () => {
    const tab = await openTab();
    const mine = (await tab.BoardStorage.createBoard(tab.api, "Mine"))!;
    await tab.appSave("m1");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await tab.draw("m2"); // IDB only
    const next = await openTab();
    expect(next.activeId()).toBe(mine.id);
    expect(next.ids()).toEqual(["m1", "m2"]);
  });

  it("still loads, and keeps edits made meanwhile", async () => {
    const tab = await openTab();
    const mine = (await tab.BoardStorage.createBoard(tab.api, "Mine"))!;
    await tab.appSave("m1");

    breakIDB();
    const broken = await openTab();
    expect(broken.ids()).toEqual(["m1"]);
    expect(broken.api.getAppState().errorMessage).toBeTruthy();
    expect(await broken.BoardStorage.createBoard(broken.api)).toBe(null);
    await broken.appSave("m2");
    vi.restoreAllMocks();

    const next = await openTab();
    expect(next.activeId()).toBe(mine.id);
    expect(next.ids()).toEqual(["m1", "m2"]);
    expect(next.api.getAppState().errorMessage).toBeFalsy();
  });
});

describe("board comments", () => {
  it("are copied and deleted with their board", async () => {
    const tab = await openTab();
    const { getBoardComments, updateBoardComments } = await import(
      "../data/BoardComments"
    );
    const comment = {
      id: "c",
      x: 1,
      y: 2,
      text: "hi",
      createdAt: 0,
      resolved: false,
    };
    const source = (await tab.BoardStorage.createBoard(tab.api, "Source"))!;
    await updateBoardComments(source.id, () => [comment]);

    await tab.BoardStorage.duplicateBoard(source.id, tab.api);
    const copyId = tab.activeId();
    expect(copyId).not.toBe(source.id);
    expect(await getBoardComments(copyId)).toEqual([comment]);

    await tab.BoardStorage.deleteBoard(source.id, tab.api);
    expect(await getBoardComments(source.id)).toEqual([]);
    expect(await getBoardComments(copyId)).toEqual([comment]);
  });
});
