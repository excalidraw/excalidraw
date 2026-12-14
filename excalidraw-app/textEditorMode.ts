import { setTextEditorMode } from "@excalidraw/excalidraw";

import type { TextEditorMode } from "@excalidraw/excalidraw";

import { STORAGE_KEYS } from "./app_constants";

/** the URL parameter that picks the text editor: `?textEditor=rich` */
export const TEXT_EDITOR_URL_PARAM = "textEditor";

const parseTextEditorMode = (
  value: string | null | undefined,
): TextEditorMode | null =>
  value === "rich" || value === "textarea" ? value : null;

/**
 * Picks the text editor for this app, ahead of the library's default (the
 * textarea): `?textEditor=rich` or `?textEditor=textarea` in the URL, which
 * is also remembered in localStorage (`excalidraw-text-editor`) for the
 * loads after it, and any other value (`?textEditor=default`) forgets it.
 * Setting the key by hand does the same:
 *
 *   localStorage.setItem("excalidraw-text-editor", "rich")
 *
 * then reload. The mode applies to the editors opened from then on.
 */
export const applyTextEditorModeOverride = (
  location: Pick<Location, "search"> = window.location,
) => {
  const param = new URLSearchParams(location.search).get(TEXT_EDITOR_URL_PARAM);
  let mode = parseTextEditorMode(param);
  try {
    if (param !== null) {
      if (mode) {
        localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_TEXT_EDITOR, mode);
      } else {
        localStorage.removeItem(STORAGE_KEYS.LOCAL_STORAGE_TEXT_EDITOR);
      }
    } else {
      mode = parseTextEditorMode(
        localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_TEXT_EDITOR),
      );
    }
  } catch {
    // (storage unavailable: the URL's choice still holds for this load)
  }
  if (mode) {
    setTextEditorMode(mode);
  }
  return mode;
};
