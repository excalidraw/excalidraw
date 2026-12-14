import { setTextEditorMode } from "@excalidraw/excalidraw";

import type { TextEditorMode } from "@excalidraw/excalidraw";

import { STORAGE_KEYS } from "./app_constants";

/** the URL parameter that picks the text editor: `?textEditor=rich` */
export const TEXT_EDITOR_URL_PARAM = "textEditor";

const parseTextEditorMode = (
  value: string | null | undefined,
): TextEditorMode | null =>
  value === "rich" || value === "textarea" ? value : null;

/** the app's own default, ahead of the library's (the textarea) */
export const APP_DEFAULT_TEXT_EDITOR_MODE: TextEditorMode = "rich";

/**
 * Picks the text editor for this app. The app uses the rich editor unless
 * told otherwise: `?textEditor=textarea` or `?textEditor=rich` in the URL,
 * which is also remembered in localStorage (`excalidraw-text-editor`) for
 * the loads after it, and any other value (`?textEditor=default`) forgets it.
 * Setting the key by hand does the same:
 *
 *   localStorage.setItem("excalidraw-text-editor", "textarea")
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
  mode = mode ?? APP_DEFAULT_TEXT_EDITOR_MODE;
  setTextEditorMode(mode);
  return mode;
};
