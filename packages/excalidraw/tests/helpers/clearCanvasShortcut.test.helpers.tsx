// The clear-canvas shortcut suite for two editors (#7798), shared by
// multipleEditors.keyboard.test.tsx (default platform, Ctrl) and
// multipleEditors.keyboard.mac.test.tsx (MacIntel, Meta).
import { KEYS, isDarwin } from "@excalidraw/common";

import { act, fireEvent } from "../test-utils";

import {
  renderTwoEditors,
  resetLeftoverConfirmDialogs,
} from "./twoEditors.test.helpers";

import type { EditorName } from "./twoEditors.test.helpers";

export const describeClearCanvasShortcutWithTwoEditors = () => {
  /** "ctrlKey", or "metaKey" on macOS */
  const MODIFIER = KEYS.CTRL_OR_CMD;

  beforeEach(async () => {
    await resetLeftoverConfirmDialogs();
  });

  describe(`clear canvas shortcut with two editors (${MODIFIER}, isDarwin=${isDarwin})`, () => {
    const press = (target: Element | Document, key: string = KEYS.DELETE) =>
      act(() => {
        fireEvent.keyDown(target, { key, [MODIFIER]: true });
      });

    it.each<[EditorName, string]>([
      ["A", KEYS.DELETE],
      ["B", KEYS.DELETE],
      ["A", KEYS.BACKSPACE],
      ["B", KEYS.BACKSPACE],
    ])(
      "R7: %s's container, %s -> one dialog, Confirm clears that editor only",
      async (name, key) => {
        const t = await renderTwoEditors();
        const other: EditorName = name === "A" ? "B" : "A";

        t.container(name).focus();
        press(t.container(name), key);
        expect(t.modals()).toHaveLength(1);

        t.clickIn(t.modals()[0], /confirm/i);
        expect(t.modals()).toHaveLength(0);
        expect(t.scene(name)).toBe("");
        expect(t.scene(other)).toBe(`rect${other}`);
      },
    );

    it("R7: Escape closes the focused editor's dialog without clearing", async () => {
      const t = await renderTwoEditors();

      press(t.container("B"));
      expect(t.modals()).toHaveLength(1);
      act(() => {
        fireEvent.keyDown(t.modals()[0], { key: KEYS.ESCAPE });
      });
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("A")).toBe("rectA");
      expect(t.scene("B")).toBe("rectB");
    });

    it("S7: a keydown on document with handleKeyboardGlobally=false opens nothing", async () => {
      const t = await renderTwoEditors();

      press(document);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("A")).toBe("rectA");
      expect(t.scene("B")).toBe("rectB");
    });

    it("R10: handleKeyboardGlobally=true on both -> one dialog per editor, each acting on its owner only", async () => {
      const t = await renderTwoEditors({ handleKeyboardGlobally: true });

      press(document);
      // both editors listen on document, so each opens its own confirmation
      expect(t.modals()).toHaveLength(2);

      // [0] is A's, [1] (on top) is B's
      t.clickIn(t.modals()[1], /confirm/i);
      expect(t.scene("B")).toBe("");
      expect(t.scene("A")).toBe("rectA");
      expect(t.modals()).toHaveLength(1);

      t.clickIn(t.modals()[0], /cancel/i);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("A")).toBe("rectA");
    });

    it("R10: handleKeyboardGlobally=true, pressed outside both editors, confirming A's (bottom) dialog first", async () => {
      const t = await renderTwoEditors({ handleKeyboardGlobally: true });

      // from the host page, not from inside an editor: a key pressed inside
      // an editor is routed to that editor only (#12908)
      t.pageHeading().focus();
      press(t.pageHeading());
      expect(t.modals()).toHaveLength(2);

      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.scene("A")).toBe("");
      expect(t.scene("B")).toBe("rectB");
      expect(t.modals()).toHaveLength(1);

      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("B")).toBe("");
    });
  });
};
