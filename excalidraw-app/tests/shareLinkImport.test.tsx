import { webcrypto } from "node:crypto";

import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import {
  createRedoAction,
  createUndoAction,
} from "@excalidraw/excalidraw/actions/actionHistory";
import { compressData } from "@excalidraw/excalidraw/data/encode";
import {
  encryptData,
  generateEncryptionKey,
} from "@excalidraw/excalidraw/data/encryption";
import { serializeAsJSON } from "@excalidraw/excalidraw/data/json";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import { act, render, waitFor } from "@excalidraw/excalidraw/tests/test-utils";
import { vi } from "vitest";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import ExcalidrawApp from "../App";
import { SAVE_TO_LOCAL_STORAGE_TIMEOUT, STORAGE_KEYS } from "../app_constants";
import { LocalData } from "../data/LocalData";
import { importFromLocalStorage } from "../data/localStorage";

const { h } = window;

// Share-link payloads are really encrypted and decrypted in these tests, so
// use Node's WebCrypto rather than relying on what jsdom provides.
Object.defineProperty(window, "crypto", {
  value: webcrypto,
  configurable: true,
});

vi.mock("../../excalidraw-app/data/firebase.ts", () => ({
  loadFromFirebase: async () => null,
  saveToFirebase: () => {},
  isSavedToFirebase: () => true,
  loadFilesFromFirebase: async () => ({ loadedFiles: [], erroredFiles: [] }),
  saveFilesToFirebase: async () => ({
    savedFiles: new Map(),
    erroredFiles: new Map(),
  }),
}));

vi.mock("socket.io-client", () => ({
  default: () => ({
    close: () => {},
    on: () => {},
    once: () => {},
    off: () => {},
    emit: () => {},
  }),
}));

// always accept the "Replace my content" dialog
vi.mock(
  "@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmState",
  async (importOriginal) => {
    const actual = await importOriginal<
      typeof import("@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmState")
    >();
    return { ...actual, openConfirmModal: async () => true };
  },
);

const SHARE_ID = "abc123";

// passes the shape check, but restoreElements() drops it (restoring it throws,
// since legacy `boundElementIds` is expected to be an array)
const UNRESTORABLE_ELEMENT = {
  type: "rectangle",
  id: "unrestorable",
  boundElementIds: 1,
};

const liveIds = () =>
  h.elements.filter((element) => !element.isDeleted).map((el) => el.id);

const persistedIds = () =>
  (importFromLocalStorage().elements || []).map((el) => el.id);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** requests for the shared scene: one per initializeScene() run */
const shareLinkFetchCount = () =>
  vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes(SHARE_ID))
    .length;

const draw = (element: ExcalidrawElement) => {
  API.updateScene({
    elements: [...h.elements, element],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
};

const mockBackend = (respond: () => Promise<Response>) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => respond()),
  );
};

const encodeScene = async (data: object, encryptionKey: string) =>
  compressData(new TextEncoder().encode(JSON.stringify(data)), {
    encryptionKey,
  });

const openShareLink = (key: string) => {
  window.location.hash = `#json=${SHARE_ID},${key}`;
};

/**
 * Draws rectangle A, waits until autosave has written it to localStorage, then
 * draws rectangle B, which (asserted) is still only in memory: the autosave of
 * B is pending. This is the state in which a #json= import is then triggered.
 */
const setUpPendingAutosave = async () => {
  await render(<ExcalidrawApp />);
  await waitFor(() => expect(h.state.isLoading).toBe(false));

  const rectA = API.createElement({ type: "rectangle", x: 0 });
  draw(rectA);
  await waitFor(() => expect(persistedIds()).toEqual([rectA.id]));

  const rectB = API.createElement({ type: "rectangle", x: 200 });
  draw(rectB);

  // precondition for the race: B is live but not yet in localStorage
  expect(liveIds()).toEqual([rectA.id, rectB.id]);
  expect(persistedIds()).toEqual([rectA.id]);

  return { rectA, rectB };
};

const waitForAbortedImport = () =>
  waitFor(() => {
    expect(window.alert).toHaveBeenCalledTimes(1);
    expect(h.state.isLoading).toBe(false);
    expect(window.location.hash).toBe("");
  });

/** Live scene, and (after autosave settles) localStorage, keep A and B. */
const expectLocalWorkPreserved = async (ids: string[]) => {
  expect(liveIds()).toEqual(ids);
  await sleep(SAVE_TO_LOCAL_STORAGE_TIMEOUT + 100);
  expect(liveIds()).toEqual(ids);
  // what a reload would restore
  expect(persistedIds()).toEqual(ids);
};

describe("share link import failure (#12567)", () => {
  beforeEach(() => {
    vi.spyOn(window, "alert").mockImplementation(() => {});
  });

  afterEach(async () => {
    LocalData.flushSave();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    window.history.replaceState({}, "", "/");
  });

  it("keeps unsaved in-memory edits when the backend responds with 503", async () => {
    const { rectA, rectB } = await setUpPendingAutosave();
    mockBackend(async () => new Response(null, { status: 503 }));

    openShareLink(await generateEncryptionKey("string"));

    await waitForAbortedImport();
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining(SHARE_ID));
    expect(shareLinkFetchCount()).toBe(1);
    await expectLocalWorkPreserved([rectA.id, rectB.id]);
  });

  it("keeps unsaved in-memory edits when the request fails at network level", async () => {
    const { rectA, rectB } = await setUpPendingAutosave();
    mockBackend(async () => {
      throw new TypeError("Failed to fetch");
    });

    openShareLink(await generateEncryptionKey("string"));

    await waitForAbortedImport();
    await expectLocalWorkPreserved([rectA.id, rectB.id]);
  });

  it("keeps unsaved in-memory edits when the payload is malformed", async () => {
    const { rectA, rectB } = await setUpPendingAutosave();
    mockBackend(async () => new Response(new Uint8Array([1, 2, 3])));

    openShareLink(await generateEncryptionKey("string"));

    // both the current and the legacy decoder reject this payload
    await waitForAbortedImport();
    await expectLocalWorkPreserved([rectA.id, rectB.id]);
  });

  it("keeps unsaved in-memory edits when the decryption key is wrong", async () => {
    const { rectA, rectB } = await setUpPendingAutosave();
    const remote = API.createElement({ type: "ellipse" });
    const payload = await encodeScene(
      JSON.parse(serializeAsJSON([remote], {}, {}, "database")),
      await generateEncryptionKey("string"),
    );
    mockBackend(async () => new Response(payload));

    openShareLink(await generateEncryptionKey("string"));

    await waitForAbortedImport();
    await expectLocalWorkPreserved([rectA.id, rectB.id]);
  });

  it("keeps unsaved in-memory edits when the decoded scene is not usable", async () => {
    const { rectA, rectB } = await setUpPendingAutosave();
    const key = await generateEncryptionKey("string");
    const payload = await encodeScene(
      { type: "excalidraw", version: 2, elements: "not-an-array" },
      key,
    );
    mockBackend(async () => new Response(payload));

    openShareLink(key);

    await waitForAbortedImport();
    await expectLocalWorkPreserved([rectA.id, rectB.id]);
  });

  it.each([
    ["contains a null element", [null]],
    ["contains an element without an id", [{ type: "rectangle" }]],
    // these pass the shape check, but restoreElements() drops them all
    ["contains an element that fails to restore", [UNRESTORABLE_ELEMENT]],
    [
      "contains only elements of an unknown type",
      [{ type: "unknown", id: "unknown" }],
    ],
  ])(
    "keeps unsaved in-memory edits when the decoded scene %s",
    async (_, elements) => {
      const { rectA, rectB } = await setUpPendingAutosave();
      const key = await generateEncryptionKey("string");
      const payload = await encodeScene({ elements }, key);
      mockBackend(async () => new Response(payload));

      openShareLink(key);

      await waitForAbortedImport();
      await expectLocalWorkPreserved([rectA.id, rectB.id]);
    },
  );

  it.each([
    [
      "the backend responds with 503",
      async () => new Response(null, { status: 503 }),
    ],
    [
      "the decoded scene contains a null element",
      async (key: string) =>
        new Response(await encodeScene({ elements: [null] }, key)),
    ],
    [
      "the decoded scene fails to restore",
      async (key: string) =>
        new Response(
          await encodeScene({ elements: [UNRESTORABLE_ELEMENT] }, key),
        ),
    ],
  ])(
    "keeps the stored drawing and clears loading when, on initial load, %s",
    async (_, respond) => {
      const rectA = API.createElement({ type: "rectangle", x: 0 });
      localStorage.setItem(
        STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
        JSON.stringify([rectA]),
      );
      const key = await generateEncryptionKey("string");
      mockBackend(() => respond(key));
      window.history.replaceState({}, "", `/#json=${SHARE_ID},${key}`);

      await render(<ExcalidrawApp />);

      await waitForAbortedImport();
      expect(shareLinkFetchCount()).toBe(1);
      await expectLocalWorkPreserved([rectA.id]);
      expect(shareLinkFetchCount()).toBe(1);
      expect(window.alert).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps local work when reading the response body fails", async () => {
    const { rectA, rectB } = await setUpPendingAutosave();
    mockBackend(
      async () =>
        ({
          ok: true,
          arrayBuffer: async () => {
            throw new TypeError("Failed to read response body");
          },
        } as unknown as Response),
    );

    openShareLink(await generateEncryptionKey("string"));

    await waitForAbortedImport();
    await expectLocalWorkPreserved([rectA.id, rectB.id]);
  });

  it("keeps deleted elements and the undo/redo history after an aborted import", async () => {
    await render(<ExcalidrawApp />);
    await waitFor(() => expect(h.state.isLoading).toBe(false));

    const rectA = API.createElement({ type: "rectangle", x: 0 });
    draw(rectA);
    const rectC = API.createElement({ type: "rectangle", x: 400 });
    draw(rectC);
    API.updateScene({
      elements: h.elements.map((el) =>
        el.id === rectC.id ? newElementWith(el, { isDeleted: true }) : el,
      ),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    await waitFor(() => expect(persistedIds()).toEqual([rectA.id]));

    const rectB = API.createElement({ type: "rectangle", x: 200 });
    draw(rectB);
    expect(persistedIds()).toEqual([rectA.id]);

    const undoStackSize = API.getUndoStack().length;
    mockBackend(async () => new Response(null, { status: 503 }));

    openShareLink(await generateEncryptionKey("string"));

    await waitForAbortedImport();
    expect(h.elements.find((el) => el.id === rectC.id)?.isDeleted).toBe(true);
    expect(API.getUndoStack().length).toBe(undoStackSize);
    expect(API.getRedoStack().length).toBe(0);

    // undo reverts the user's last action (drawing B), not a phantom import
    act(() => h.app.actionManager.executeAction(createUndoAction(h.history)));
    expect(liveIds()).toEqual([rectA.id]);

    act(() => h.app.actionManager.executeAction(createRedoAction(h.history)));
    expect(liveIds()).toEqual([rectA.id, rectB.id]);
  });

  it("still replaces the scene when the import succeeds, and undo restores it", async () => {
    const { rectA, rectB } = await setUpPendingAutosave();
    const remote = API.createElement({ type: "ellipse" });
    const key = await generateEncryptionKey("string");
    const payload = await encodeScene(
      JSON.parse(serializeAsJSON([remote], {}, {}, "database")),
      key,
    );
    mockBackend(async () => new Response(payload));

    openShareLink(key);

    await waitFor(() => {
      expect(liveIds()).toEqual([remote.id]);
      expect(h.state.isLoading).toBe(false);
    });
    expect(window.alert).not.toHaveBeenCalled();

    act(() => h.app.actionManager.executeAction(createUndoAction(h.history)));
    expect(liveIds()).toEqual(expect.arrayContaining([rectA.id, rectB.id]));
  });

  it("still imports a valid legacy-format payload", async () => {
    await render(<ExcalidrawApp />);
    await waitFor(() => expect(h.state.isLoading).toBe(false));

    const remote = API.createElement({ type: "ellipse" });
    const key = await generateEncryptionKey("string");
    const serialized = JSON.stringify(
      JSON.parse(serializeAsJSON([remote], {}, {}, "database")),
    );
    const { encryptedBuffer, iv } = await encryptData(key, serialized);
    const payload = new Uint8Array(iv.byteLength + encryptedBuffer.byteLength);
    payload.set(iv);
    payload.set(new Uint8Array(encryptedBuffer), iv.byteLength);
    mockBackend(async () => new Response(payload));

    openShareLink(key);

    await waitFor(() => {
      expect(liveIds()).toEqual([remote.id]);
      expect(h.state.isLoading).toBe(false);
    });
    expect(window.alert).not.toHaveBeenCalled();
  });
});
