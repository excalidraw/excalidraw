import { t } from "@excalidraw/excalidraw/i18n";
import { render, waitFor } from "@excalidraw/excalidraw/tests/test-utils";
import { vi } from "vitest";

import ExcalidrawApp from "../App";
import { STORAGE_KEYS } from "../app_constants";
import { isBrowserStorageStateNewer } from "../data/tabSync";

const { h } = window;

// Browsers throw on the mere access when all cookies are blocked. Hoisted so
// that storage is already blocked when the app's modules load.
const { blockLocalStorage, unblockLocalStorage } = vi.hoisted(() => {
  const original = Object.getOwnPropertyDescriptor(window, "localStorage")!;
  const blockLocalStorage = () => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get: () => {
        throw new DOMException("Access is denied.", "SecurityError");
      },
    });
  };
  blockLocalStorage();
  return {
    blockLocalStorage,
    unblockLocalStorage: () =>
      Object.defineProperty(window, "localStorage", original),
  };
});

describe("when the browser blocks localStorage", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    blockLocalStorage();
  });

  afterEach(() => {
    unblockLocalStorage();
    vi.restoreAllMocks();
  });

  it("loads the editor and warns that changes won't be saved", async () => {
    await render(<ExcalidrawApp />);
    await waitFor(() => expect(h.state.isLoading).toBe(false));

    expect(document.querySelector(".alert--danger")?.textContent).toBe(
      t("alerts.localStorageBlocked"),
    );
  });

  it("doesn't warn once localStorage is accessible", async () => {
    unblockLocalStorage();
    await render(<ExcalidrawApp />);
    await waitFor(() => expect(h.state.isLoading).toBe(false));

    expect(document.querySelector(".alert--danger")).toBe(null);
  });

  it("doesn't treat unreadable browser state as newer", () => {
    expect(isBrowserStorageStateNewer(STORAGE_KEYS.VERSION_DATA_STATE)).toBe(
      false,
    );
  });
});
