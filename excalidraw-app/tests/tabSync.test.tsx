import { render as rtlRender } from "@testing-library/react";
import { vi } from "vitest";

import { resolvablePromise } from "@excalidraw/common";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import {
  act,
  render,
  unmountComponent,
  waitFor,
} from "@excalidraw/excalidraw/tests/test-utils";

import type { ImportedDataState } from "@excalidraw/excalidraw/data/types";

import ExcalidrawApp from "../App";
import { STORAGE_KEYS, SYNC_BROWSER_TABS_TIMEOUT } from "../app_constants";
import { LocalData } from "../data/LocalData";
import * as localStorageModule from "../data/localStorage";
import { resetBrowserStateVersions } from "../data/tabSync";

const { mockIsTestEnv, mockOpenConfirmModal, mockImportFromBackend } =
  vi.hoisted(() => ({
    mockIsTestEnv: vi.fn(() => true),
    mockOpenConfirmModal: vi.fn(),
    mockImportFromBackend: vi.fn(),
  }));

vi.mock("@excalidraw/common", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@excalidraw/common")>();
  const { mockThrottleRAF } = await import(
    "@excalidraw/excalidraw/tests/helpers/mocks"
  );
  return {
    ...actual,
    throttleRAF: mockThrottleRAF,
    isTestEnv: () => mockIsTestEnv(),
  };
});

vi.mock(
  "@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmState",
  async (importOriginal) => {
    const actual = await importOriginal<
      typeof import("@excalidraw/excalidraw/components/OverwriteConfirm/OverwriteConfirmState")
    >();
    return {
      ...actual,
      openConfirmModal: (...args: unknown[]) => mockOpenConfirmModal(...args),
    };
  },
);

vi.mock("../data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../data")>();
  return {
    ...actual,
    importFromBackend: (...args: unknown[]) => mockImportFromBackend(...args),
  };
});

vi.mock("../data/firebase", () => ({
  loadFromFirebase: async () => null,
  saveToFirebase: () => {},
  isSavedToFirebase: () => true,
  loadFilesFromFirebase: async () => ({
    loadedFiles: [],
    erroredFiles: new Map(),
  }),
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

const waitForTabSyncWindow = () =>
  act(async () => {
    await new Promise((resolve) =>
      setTimeout(resolve, SYNC_BROWSER_TABS_TIMEOUT + 40),
    );
  });

const flushAsyncUpdates = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe("tab-sync initialization guard", () => {
  const { h } = window;

  beforeEach(() => {
    LocalData.cancelSave();
    localStorage.clear();
    resetBrowserStateVersions();
    window.history.replaceState({}, "", "/");
    mockIsTestEnv.mockReturnValue(true);
    mockOpenConfirmModal.mockReset();
    mockImportFromBackend.mockReset();
  });

  afterEach(() => {
    unmountComponent();
    LocalData.cancelSave();
    vi.restoreAllMocks();
    window.history.replaceState({}, "", "/");
    localStorage.clear();
    resetBrowserStateVersions();
  });

  it("does not trigger tab-sync before initial scene initialization finishes", async () => {
    const localRect = API.createElement({
      type: "rectangle",
      id: "local-rect",
      x: 10,
      y: 10,
      width: 100,
      height: 100,
    });
    const sharedRect = API.createElement({
      type: "rectangle",
      id: "shared-rect",
      x: 200,
      y: 200,
      width: 120,
      height: 80,
    });

    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
      JSON.stringify([localRect]),
    );
    localStorage.setItem(
      STORAGE_KEYS.VERSION_DATA_STATE,
      JSON.stringify(Date.now() - 5_000),
    );
    window.location.hash = "#json=shared-id,shared-key";

    const confirmDeferred = resolvablePromise<boolean>();
    const backendDeferred = resolvablePromise<ImportedDataState>();
    mockOpenConfirmModal.mockReturnValue(confirmDeferred);
    mockImportFromBackend.mockReturnValue(backendDeferred);

    const importSpy = vi.spyOn(localStorageModule, "importFromLocalStorage");

    await act(async () => {
      rtlRender(<ExcalidrawApp />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => {
      expect(mockOpenConfirmModal).toHaveBeenCalled();
    });

    const initialImportCalls = importSpy.mock.calls.length;

    // Enable syncData (normally skipped under isTestEnv) and fire focus/visibilitychange
    // while initial scene init is still awaiting modal confirmation + backend fetch.
    mockIsTestEnv.mockReturnValue(false);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });

    await waitForTabSyncWindow();

    expect(importSpy.mock.calls.length).toBe(initialImportCalls);

    // Confirm modal, fire another visibilitychange just before backend resolves
    // to ensure no pre-init debounced syncData timer survives across init completion.
    await act(async () => {
      confirmDeferred.resolve(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => {
      expect(mockImportFromBackend).toHaveBeenCalledWith(
        "shared-id",
        "shared-key",
      );
    });

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await act(async () => {
      backendDeferred.resolve({ elements: [sharedRect], appState: {} });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => {
      expect(h.elements.map((el) => el.id)).toEqual(["shared-rect"]);
    });

    await waitForTabSyncWindow();

    expect(h.elements.map((el) => el.id)).toEqual(["shared-rect"]);
    expect(importSpy.mock.calls.length).toBe(initialImportCalls);
  });

  it("preserves shared scene when focus/visibilitychange fires right after init before local save debounce", async () => {
    const localRect = API.createElement({
      type: "rectangle",
      id: "local-rect",
      x: 10,
      y: 10,
      width: 100,
      height: 100,
    });
    const sharedRect = API.createElement({
      type: "rectangle",
      id: "shared-rect",
      x: 200,
      y: 200,
      width: 120,
      height: 80,
    });

    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
      JSON.stringify([localRect]),
    );
    localStorage.setItem(
      STORAGE_KEYS.VERSION_DATA_STATE,
      JSON.stringify(Date.now() - 5_000),
    );
    window.location.hash = "#json=shared-id,shared-key";

    const confirmDeferred = resolvablePromise<boolean>();
    const backendDeferred = resolvablePromise<ImportedDataState>();
    mockOpenConfirmModal.mockReturnValue(confirmDeferred);
    mockImportFromBackend.mockReturnValue(backendDeferred);

    const importSpy = vi.spyOn(localStorageModule, "importFromLocalStorage");

    await act(async () => {
      rtlRender(<ExcalidrawApp />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => {
      expect(mockOpenConfirmModal).toHaveBeenCalled();
    });

    await act(async () => {
      confirmDeferred.resolve(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => {
      expect(mockImportFromBackend).toHaveBeenCalledWith(
        "shared-id",
        "shared-key",
      );
    });

    const callsBeforeResolve = importSpy.mock.calls.length;
    mockIsTestEnv.mockReturnValue(false);

    // Resolve backend scene and fire visibilitychange/focus immediately after
    // (within <150ms, before the 300ms LocalData.save debounce flushes localStorage).
    await act(async () => {
      backendDeferred.resolve({ elements: [sharedRect], appState: {} });
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => {
      expect(h.elements.map((el) => el.id)).toEqual(["shared-rect"]);
      expect(h.state.isLoading).toBe(false);
    });

    // Fire again once committed (still well before 300ms LocalData.save debounce)
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });

    await waitForTabSyncWindow();

    expect(h.elements.map((el) => el.id)).toEqual(["shared-rect"]);
    expect(importSpy.mock.calls.length).toBe(callsBeforeResolve);
  });

  it("cancels pending tab-sync and blocks sync during hashchange scene loads", async () => {
    const initialRect = API.createElement({
      type: "rectangle",
      id: "initial-rect",
      x: 0,
      y: 0,
      width: 50,
      height: 50,
    });
    const staleTabRect = API.createElement({
      type: "rectangle",
      id: "stale-tab-rect",
      x: 40,
      y: 40,
      width: 60,
      height: 60,
    });
    const hashSharedRect = API.createElement({
      type: "rectangle",
      id: "hash-shared-rect",
      x: 150,
      y: 150,
      width: 110,
      height: 90,
    });

    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
      JSON.stringify([initialRect]),
    );
    localStorage.setItem(
      STORAGE_KEYS.VERSION_DATA_STATE,
      JSON.stringify(Date.now() - 5_000),
    );

    await render(<ExcalidrawApp />);

    await waitFor(() => {
      expect(h.elements.map((el) => el.id)).toEqual(["initial-rect"]);
    });

    // Another tab wrote newer storage state right before hash navigation
    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
      JSON.stringify([staleTabRect]),
    );
    localStorage.setItem(
      STORAGE_KEYS.VERSION_DATA_STATE,
      JSON.stringify(Date.now() + 20_000),
    );

    const confirmDeferred = resolvablePromise<boolean>();
    const backendDeferred = resolvablePromise<ImportedDataState>();
    mockOpenConfirmModal.mockReturnValue(confirmDeferred);
    mockImportFromBackend.mockReturnValue(backendDeferred);

    const importSpy = vi.spyOn(localStorageModule, "importFromLocalStorage");
    mockIsTestEnv.mockReturnValue(false);

    // Schedule a pending syncData timer, then immediately start a hashchange load
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      window.location.hash = "#json=hash-id,hash-key";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => {
      expect(mockOpenConfirmModal).toHaveBeenCalled();
    });

    // initializeScene itself calls importFromLocalStorage once for hashchange
    const callsAfterHashInit = importSpy.mock.calls.length;

    // Pending pre-hash syncData must have been canceled, and new focus/visibility
    // events during hashchange loading must not run syncData.
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });

    await waitForTabSyncWindow();

    expect(importSpy.mock.calls.length).toBe(callsAfterHashInit);
    expect(h.elements.map((el) => el.id)).toEqual(["initial-rect"]);

    await act(async () => {
      confirmDeferred.resolve(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => {
      expect(mockImportFromBackend).toHaveBeenCalledWith("hash-id", "hash-key");
    });

    await act(async () => {
      backendDeferred.resolve({ elements: [hashSharedRect], appState: {} });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => {
      expect(h.elements.map((el) => el.id)).toEqual(["hash-shared-rect"]);
      expect(h.state.isLoading).toBe(false);
    });

    // Focus/visibility right after hashchange load must not clobber with staleTabRect
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });

    await waitForTabSyncWindow();

    expect(h.elements.map((el) => el.id)).toEqual(["hash-shared-rect"]);
    expect(importSpy.mock.calls.length).toBe(callsAfterHashInit);
  });

  it("syncs newer browser storage state on visibilitychange after initial init finishes", async () => {
    const initialRect = API.createElement({
      type: "rectangle",
      id: "initial-rect",
      x: 0,
      y: 0,
      width: 50,
      height: 50,
    });
    const syncedRect = API.createElement({
      type: "rectangle",
      id: "other-tab-rect",
      x: 50,
      y: 50,
      width: 90,
      height: 90,
    });

    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
      JSON.stringify([initialRect]),
    );
    localStorage.setItem(
      STORAGE_KEYS.VERSION_DATA_STATE,
      JSON.stringify(Date.now() - 5_000),
    );

    await render(<ExcalidrawApp />);

    await waitFor(() => {
      expect(h.elements.map((el) => el.id)).toEqual(["initial-rect"]);
    });

    // Simulate another tab saving newer data after this tab initialized
    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
      JSON.stringify([syncedRect]),
    );
    localStorage.setItem(
      STORAGE_KEYS.VERSION_DATA_STATE,
      JSON.stringify(Date.now() + 20_000),
    );

    mockIsTestEnv.mockReturnValue(false);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await waitForTabSyncWindow();
    await flushAsyncUpdates();

    expect(h.elements.map((el) => el.id)).toEqual(["other-tab-rect"]);
  });

  it("cancels pending debounced tab-sync on unmount", async () => {
    const initialRect = API.createElement({
      type: "rectangle",
      id: "initial-rect",
      x: 0,
      y: 0,
      width: 50,
      height: 50,
    });

    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
      JSON.stringify([initialRect]),
    );

    const { unmount } = await render(<ExcalidrawApp />);

    await waitFor(() => {
      expect(h.elements.map((el) => el.id)).toEqual(["initial-rect"]);
    });

    localStorage.setItem(
      STORAGE_KEYS.VERSION_DATA_STATE,
      JSON.stringify(Date.now() + 30_000),
    );

    const importSpy = vi.spyOn(localStorageModule, "importFromLocalStorage");
    const callsBeforeFocus = importSpy.mock.calls.length;

    mockIsTestEnv.mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });

    unmount();

    await waitForTabSyncWindow();

    expect(importSpy.mock.calls.length).toBe(callsBeforeFocus);
  });
});
