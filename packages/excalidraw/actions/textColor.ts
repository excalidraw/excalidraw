import { hasRTLChars, isTransparent } from "@excalidraw/common";

import {
  getRangeInks,
  hasStrokeColor,
  hasTextStyles,
  isTextElement,
  newElementWith,
  setRangeStyle,
  textStylesUpdate,
} from "@excalidraw/element";

import type {
  ElementsMap,
  ExcalidrawElement,
  ExcalidrawTextElement,
} from "@excalidraw/element/types";

import { getTextStyleTargets } from "./textStyleState";

import type { TextStyleToolbarState } from "./textStyleState";
import type { AppClassProperties, AppState } from "../types";
import type { RichTextSession } from "../wysiwyg/richTextSession";

/**
 * The editor session a text color pick styles a range of (§10): while
 * editing, with part of the text selected, in text that can show styles.
 * Otherwise a pick colors the whole element: at a collapsed caret, and with
 * all of the text selected (as the editor opens), where a range color would
 * only be a whole color that a note's ink and footer don't follow.
 */
export const getRangeColorSession = (app: AppClassProperties) => {
  const session = app.text.textEditorSession;
  if (!session || !session.hasPartialSelection()) {
    return null;
  }
  return hasRTLChars(session.text) ? null : session;
};

/** the range style a picked color sets: transparent clears it */
export const toRangeColor = (color: string) =>
  isTransparent(color) ? null : color;

/**
 * I8: the update that drops a text's range colors when its whole color is
 * set (empty for anything else, or a text without range colors).
 */
export const getRangeColorStripUpdate = (
  element: ExcalidrawElement,
): { textStyles?: ExcalidrawTextElement["textStyles"] } => {
  if (!isTextElement(element) || !hasTextStyles(element.textStyles)) {
    return {};
  }
  const textStyles = setRangeStyle(
    element.textStyles,
    element.originalText,
    0,
    element.originalText.length,
    { color: null },
  );
  return textStyles === element.textStyles ? {} : textStylesUpdate(textStyles);
};

/**
 * I8: a text whose `strokeColor` changed loses its range colors, as the
 * whole element's color wins over them. Covers every text a pick recolored,
 * including a note's label that took the note's ink. Returns the same
 * array when nothing changed.
 */
export const stripRangeColorsOfRecoloredTexts = <T extends ExcalidrawElement>(
  elements: readonly T[],
  prevElementsMap: ElementsMap,
): readonly T[] => {
  let changed = false;
  const next = elements.map((element) => {
    if (prevElementsMap.get(element.id)?.strokeColor === element.strokeColor) {
      return element;
    }
    const update = getRangeColorStripUpdate(element);
    if (!("textStyles" in update)) {
      return element;
    }
    changed = true;
    return newElementWith(
      element as ExcalidrawTextElement,
      update,
    ) as ExcalidrawElement as T;
  });
  return changed ? next : elements;
};

type InkPickerValue = { color: string | null; mixed: boolean };

const MIXED_INK: InkPickerValue = { color: null, mixed: true };

const toInkPickerValue = (inks: ReadonlySet<string>): InkPickerValue =>
  inks.size === 1
    ? { color: inks.values().next().value!, mixed: false }
    : MIXED_INK;

/**
 * What the text color picker shows when the visible ink of texts isn't
 * their `strokeColor` (range colors): `mixed` when there's more than one
 * ink, else that ink. A character's ink is its range color, else its
 * text's `strokeColor` (as drawn). `fallback` is what it shows today (the
 * common `strokeColor`, or null when there's none); it's kept when no range
 * has a color.
 *
 * While editing, the state is the editor's selection's (`session` has its
 * text). Outside editing, it's over the selected texts and labels, and the
 * other selected elements' stroke colors count too.
 */
export const getTextInkPickerValue = (
  state: TextStyleToolbarState | null,
  fallback: string | null,
  elements: readonly ExcalidrawElement[],
  appState: Pick<
    AppState,
    "selectedElementIds" | "editingTextElement" | "newElement" | "activeTool"
  >,
  session: Pick<
    RichTextSession,
    "elementId" | "text" | "textStyles" | "selection"
  > | null,
): InkPickerValue => {
  if (!state || state.rtl) {
    return { color: fallback, mixed: false };
  }
  const { editingTextElement } = appState;
  if (editingTextElement) {
    if (!state.color.mixed) {
      const { value } = state.color;
      return { color: value === undefined ? fallback : value, mixed: false };
    }
    // the selection's range colors differ: an uncolored character may
    // still show the same ink, the text's stroke
    const edited = elements.find(
      (element) => element.id === editingTextElement.id,
    );
    if (!edited || session?.elementId !== edited.id) {
      return MIXED_INK;
    }
    const inks = getRangeInks(
      session.textStyles,
      session.text,
      Math.min(session.selection.start, session.selection.end),
      Math.max(session.selection.start, session.selection.end),
      edited.strokeColor,
    );
    return inks.size ? toInkPickerValue(inks) : MIXED_INK;
  }
  if (!state.color.mixed && state.color.value === undefined) {
    // no range has a color
    return { color: fallback, mixed: false };
  }
  const inks = new Set<string>();
  const textIds = new Set<string>();
  for (const text of getTextStyleTargets(elements, appState)) {
    textIds.add(text.id);
    // (text with RTL characters is drawn without its ranges)
    const ranged = !hasRTLChars(text.originalText);
    for (const ink of getRangeInks(
      ranged ? text.textStyles : null,
      text.originalText,
      0,
      text.originalText.length,
      text.strokeColor,
    )) {
      inks.add(ink);
    }
  }
  for (const element of elements) {
    if (
      appState.selectedElementIds[element.id] &&
      !element.isDeleted &&
      hasStrokeColor(element.type) &&
      !textIds.has(element.id)
    ) {
      inks.add(element.strokeColor);
    }
  }
  return inks.size ? toInkPickerValue(inks) : { color: fallback, mixed: false };
};
