import { KEYS, matchKey } from "@excalidraw/common";
import { useEffect } from "react";

/** browser shortcuts that would open a dialog, or zoom the page */
const BLOCKED_BROWSER_SHORTCUTS = ["s", "o", "p", "f", "d", "+", "-", "=", "0"];

const block = (event: Event) => {
  event.preventDefault();
  event.stopPropagation();
};

/**
 * Turns off what kids can trigger without a button: the editor's shortcuts,
 * right-click, copy and paste, and dropping files. Undo still works.
 */
export const useKidsModeInputLock = () => {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isUndo =
        event[KEYS.CTRL_OR_CMD] && matchKey(event, KEYS.Z) && !event.shiftKey;
      if (isUndo) {
        return;
      }
      event.stopPropagation();
      if (
        event[KEYS.CTRL_OR_CMD] &&
        BLOCKED_BROWSER_SHORTCUTS.includes(event.key.toLowerCase())
      ) {
        event.preventDefault();
      }
    };

    const controller = new AbortController();
    const { signal } = controller;

    // On body, once our own buttons and dialogs got the key, and before the
    // editor, which listens on document.
    document.body.addEventListener("keydown", onKeyDown, { signal });

    for (const type of [
      "contextmenu",
      "copy",
      "cut",
      "paste",
      "dragenter",
      "dragover",
      "drop",
    ]) {
      window.addEventListener(type, block, { capture: true, signal });
    }
    return () => controller.abort();
  }, []);
};
