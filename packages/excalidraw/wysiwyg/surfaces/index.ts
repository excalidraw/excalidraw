import { RichSurface } from "./richSurface";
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
      return new RichSurface(ownerDocument);
    case "textarea":
      return new TextareaSurface(ownerDocument);
  }
};
