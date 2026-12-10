import { hasRTLChars, isTransparent } from "@excalidraw/common";

import {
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

/**
 * What the text color picker shows when the visible ink of texts isn't
 * their `strokeColor` (range colors): `mixed` when there's more than one
 * ink, else that ink. `fallback` is what it shows today (the common
 * `strokeColor`, or null when there's none); it's kept when no range has a
 * color.
 *
 * While editing, the state is the editor's selection's. Outside editing,
 * it's over the selected texts and labels, and the other selected elements'
 * stroke colors count too.
 */
export const getTextInkPickerValue = (
  state: TextStyleToolbarState | null,
  fallback: string | null,
  elements: readonly ExcalidrawElement[],
  appState: Pick<
    AppState,
    "selectedElementIds" | "editingTextElement" | "newElement" | "activeTool"
  >,
): { color: string | null; mixed: boolean } => {
  if (!state || state.rtl) {
    return { color: fallback, mixed: false };
  }
  if (state.color.mixed) {
    return { color: null, mixed: true };
  }
  const value = state.color.value;
  if (value === undefined) {
    return { color: fallback, mixed: false };
  }
  if (appState.editingTextElement) {
    return { color: value, mixed: false };
  }
  // every character of every selected text has `value`: compare it with
  // the other selected elements' strokes
  const textIds = new Set(
    getTextStyleTargets(elements, appState).map((element) => element.id),
  );
  const others = elements.filter(
    (element) =>
      appState.selectedElementIds[element.id] &&
      !element.isDeleted &&
      hasStrokeColor(element.type) &&
      !textIds.has(element.id),
  );
  return others.every((element) => element.strokeColor === value)
    ? { color: value, mixed: false }
    : { color: null, mixed: true };
};
