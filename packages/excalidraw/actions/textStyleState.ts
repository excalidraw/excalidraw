import { hasRTLChars } from "@excalidraw/common";

import {
  getListToggleState,
  getToggleState,
  getValueState,
  isTextElement,
} from "@excalidraw/element";

import type {
  StyleToggleState,
  StyleValueState,
  TextStyleToggleKey,
  TextStyleValueKey,
} from "@excalidraw/element";

import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
  NonDeletedExcalidrawElement,
  TextRunStyle,
} from "@excalidraw/element/types";

import { editorJotaiStore, textEditorStyleStateAtom } from "../editor-jotai";
import { getTargetElements } from "../scene";

import type { TextEditorStyleState } from "../wysiwyg/richTextSession";
import type { AppClassProperties, AppState } from "../types";

/**
 * What the text style controls show: `TextEditorStyleState` without what
 * only the editor has, the edited element's id and the selection (outside
 * editing, it's over every selected text).
 */
export type TextStyleToolbarState = Omit<
  TextEditorStyleState,
  "elementId" | "partialSelection"
>;

type TargetAppState = Pick<
  AppState,
  "selectedElementIds" | "editingTextElement" | "newElement" | "activeTool"
>;

/**
 * The texts a style action applies to: the edited text, or the selected
 * texts and the labels of the selected containers.
 */
export const getTextStyleTargets = (
  elements: readonly ExcalidrawElement[],
  appState: TargetAppState,
): ExcalidrawTextElement[] =>
  (
    getTargetElements(elements, appState) as NonDeletedExcalidrawElement[]
  ).filter(isTextElement);

/** whether a text style action (or its shortcut) has a text to style */
export const hasStylableTextTarget = (
  appState: TargetAppState,
  elements: readonly ExcalidrawElement[],
) =>
  !!appState.editingTextElement ||
  getTextStyleTargets(elements, appState).length > 0;

const TOGGLE_KEYS: readonly TextStyleToggleKey[] = [
  "bold",
  "italic",
  "underline",
  "strikethrough",
];

const combineToggles = (
  a: StyleToggleState | null,
  b: StyleToggleState,
): StyleToggleState => (a === null || a === b ? b : "mixed");

const combineValues = <T>(
  a: StyleValueState<T> | null,
  b: StyleValueState<T>,
): StyleValueState<T> =>
  a === null
    ? b
    : a.mixed || b.mixed || a.value !== b.value
    ? { mixed: true }
    : a;

/**
 * The controls' state over all of each of `targets`: "on" when every
 * character of every text has the style, "off" when none has, else "mixed".
 * Text with RTL characters can't be styled, so it doesn't count; `rtl` is
 * set when that leaves nothing. The list toggles count every text: lists are
 * plain text. Null without targets.
 *
 * (Not `getFormValue`: it swallows `false`, and reads the stale editing
 * element.)
 */
export const getTextStyleStateOfElements = (
  targets: readonly ExcalidrawTextElement[],
): TextStyleToolbarState | null => {
  if (!targets.length) {
    return null;
  }
  // (lists are plain text: RTL text has them too)
  let bulletList: StyleToggleState | null = null;
  let numberedList: StyleToggleState | null = null;
  let checklist: StyleToggleState | null = null;
  for (const { originalText } of targets) {
    bulletList = combineToggles(
      bulletList,
      getListToggleState(originalText, "bullet", null),
    );
    numberedList = combineToggles(
      numberedList,
      getListToggleState(originalText, "numbered", null),
    );
    checklist = combineToggles(
      checklist,
      getListToggleState(originalText, "checklist", null),
    );
  }
  const lists = {
    bulletList: bulletList!,
    numberedList: numberedList!,
    checklist: checklist!,
  };

  const stylable = targets.filter(
    (element) => !hasRTLChars(element.originalText),
  );
  if (!stylable.length) {
    return {
      bold: "off",
      italic: "off",
      underline: "off",
      strikethrough: "off",
      color: { mixed: false, value: undefined },
      highlight: { mixed: false, value: undefined },
      fontScale: { mixed: false, value: undefined },
      link: { mixed: false, value: undefined },
      ...lists,
      rtl: true,
    };
  }

  const toggles: Record<TextStyleToggleKey, StyleToggleState | null> = {
    bold: null,
    italic: null,
    underline: null,
    strikethrough: null,
  };
  let color: StyleValueState<string> | null = null;
  let highlight: StyleValueState<string> | null = null;
  let fontScale: StyleValueState<number> | null = null;
  let link: StyleValueState<string> | null = null;

  for (const { textStyles, originalText } of stylable) {
    const end = originalText.length;
    for (const key of TOGGLE_KEYS) {
      toggles[key] = combineToggles(
        toggles[key],
        getToggleState(textStyles, originalText, 0, end, key),
      );
    }
    const value = <K extends TextStyleValueKey>(key: K) =>
      getValueState(textStyles, originalText, 0, end, key) as StyleValueState<
        NonNullable<TextRunStyle[K]>
      >;
    color = combineValues(color, value("color"));
    highlight = combineValues(highlight, value("highlight"));
    fontScale = combineValues(fontScale, value("fontScale"));
    link = combineValues(link, value("link"));
  }

  return {
    bold: toggles.bold!,
    italic: toggles.italic!,
    underline: toggles.underline!,
    strikethrough: toggles.strikethrough!,
    color: color!,
    highlight: highlight!,
    fontScale: fontScale!,
    link: link!,
    ...lists,
    rtl: false,
  };
};

/**
 * The state of the text style controls (§10): while editing, the editor
 * session's (published to `textEditorStyleStateAtom`, so pass the value a
 * component subscribed to); otherwise over the selected texts and labels.
 * Null when there's no text to style.
 */
export const getTextStyleToolbarState = (
  app: AppClassProperties,
  editorStyleState: TextEditorStyleState | null = editorJotaiStore.get(
    textEditorStyleStateAtom,
  ),
): TextStyleToolbarState | null => {
  const { editingTextElement } = app.state;
  if (editingTextElement) {
    if (editorStyleState?.elementId === editingTextElement.id) {
      return editorStyleState;
    }
    // (not published yet: the editor opened with the caret at the end)
    const latest = app.scene.getElement(editingTextElement.id);
    return getTextStyleStateOfElements(
      latest && isTextElement(latest) ? [latest] : [],
    );
  }
  return getTextStyleStateOfElements(
    getTextStyleTargets(app.scene.getElementsIncludingDeleted(), app.state),
  );
};

/**
 * The editor session a range-only style control (text color, font size)
 * styles the selection through (§10, §11): while editing, with part of the
 * text selected, in text that can show styles. Otherwise the control acts
 * on the whole element: at a collapsed caret, and with all of the text
 * selected (as the editor opens).
 */
export const getRangeStyleSession = (app: AppClassProperties) => {
  const session = app.text.textEditorSession;
  if (!session || !session.hasPartialSelection()) {
    return null;
  }
  return hasRTLChars(session.text) ? null : session;
};
