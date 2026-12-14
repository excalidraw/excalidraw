/**
 * Which surface the text editor types into: the textarea (one font: styles
 * show on the canvas once submitted), or our own contentEditable, which
 * draws the text as the canvas does (Tier 4).
 */
export type TextEditorMode = "textarea" | "rich";

// A module of its own rather than a `FEATURE_FLAGS` entry (D17): a stored
// flags object without the key would read `undefined`, and the tests, which
// drive a textarea, pin it here (setupTests.ts).
let textEditorMode: TextEditorMode = "textarea";

/** the mode asked for (see `resolveTextEditorMode` for the one used) */
export const getTextEditorMode = (): TextEditorMode => textEditorMode;

/** the surface editors opened from now on use */
export const setTextEditorMode = (mode: TextEditorMode) => {
  textEditorMode = mode;
};

/** the rich surface edits through `beforeinput`: without it, the textarea */
export const supportsRichTextEditor = (ownerDocument: Document) =>
  "onbeforeinput" in ownerDocument.createElement("div");

/** the surface an editor opened in `ownerDocument` now gets */
export const resolveTextEditorMode = (
  ownerDocument: Document,
): TextEditorMode =>
  textEditorMode === "rich" && supportsRichTextEditor(ownerDocument)
    ? "rich"
    : "textarea";
