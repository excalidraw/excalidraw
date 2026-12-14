import { TextareaSurface } from "./textareaSurface";

import type { TextEditorMode } from "../textEditorMode";
import type { TextEditorSurface } from "./types";

/** the surface an editor in `mode` types into */
export const createTextEditorSurface = (
  ownerDocument: Document,
  mode: TextEditorMode,
): TextEditorSurface => {
  switch (mode) {
    case "rich":
      // the rich surface lands with its rendering (Tier 4 commit 4); until
      // then the textarea stands in for it
      return new TextareaSurface(ownerDocument);
    case "textarea":
      return new TextareaSurface(ownerDocument);
  }
};
