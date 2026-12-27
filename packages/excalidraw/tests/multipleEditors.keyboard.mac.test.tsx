// R8: the same assertions as multipleEditors.keyboard.test.tsx with macOS
// key semantics. `KEYS.CTRL_OR_CMD` is fixed when @excalidraw/common loads,
// so the platform has to be set before any import.
import { vi } from "vitest";

import { KEYS, isDarwin } from "@excalidraw/common";

import { act, fireEvent } from "./test-utils";
import { describeClearCanvasShortcutWithTwoEditors } from "./helpers/clearCanvasShortcut.test.helpers";
import {
  renderTwoEditors,
  resetLeftoverConfirmDialogs,
} from "./helpers/twoEditors.test.helpers";

// vitest hoists this above the imports
vi.hoisted(() => {
  Object.defineProperty(window.navigator, "platform", {
    value: "MacIntel",
    configurable: true,
  });
});

// R8: R7, S7 and R10 again, with Meta as the shortcut modifier
describeClearCanvasShortcutWithTwoEditors();

describe("R8: macOS key semantics", () => {
  beforeEach(async () => {
    await resetLeftoverConfirmDialogs();
  });

  it("runs with Meta as the shortcut modifier", () => {
    expect(isDarwin).toBe(true);
    expect(KEYS.CTRL_OR_CMD).toBe("metaKey");
  });

  it("Ctrl+Delete on macOS opens nothing (safeguard)", async () => {
    const t = await renderTwoEditors();
    act(() => {
      fireEvent.keyDown(t.container("A"), {
        key: KEYS.DELETE,
        ctrlKey: true,
      });
    });
    expect(t.modals()).toHaveLength(0);
  });
});
