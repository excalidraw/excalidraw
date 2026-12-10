import { hasRTLChars } from "@excalidraw/common";

import {
  applyTextEdit,
  diffText,
  getInsertStyle,
  hasTextStyles,
  isNFC,
  isTextElement,
  newElementWith,
  redrawTextBoundingBox,
  setRangeStyle,
  textStylesUpdate,
  updateBoundElements,
} from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
  NonDeleted,
  TextStylePatch,
} from "@excalidraw/element/types";

import {
  changeProperty,
  offsetElementAfterFontResize,
} from "./actionProperties";
import {
  getTextStyleStateOfElements,
  getTextStyleTargets,
} from "./textStyleState";

import type { TextStyleToolbarState } from "./textStyleState";
import type { AppClassProperties, AppState } from "../types";
import type { ActionResult } from "./types";

export type TextStylePatchMaker = (
  state: TextStyleToolbarState | null,
  targets: readonly ExcalidrawTextElement[],
) => TextStylePatch;

/** keys whose change re-lays the text out (bold, italic, size) */
const METRIC_KEYS: readonly (keyof TextStylePatch)[] = [
  "bold",
  "italic",
  "fontScale",
];

export const isMetricTextStylePatch = (patch: TextStylePatch) =>
  METRIC_KEYS.some((key) => key in patch);

/**
 * The text and styles of `element` with `patch` applied over all of it, or
 * null when that changes nothing. Text that isn't NFC is normalized first
 * (styled text is NFC, I4), as an edit the styles are re-keyed through.
 */
const getStyledElementUpdate = (
  element: ExcalidrawTextElement,
  patch: TextStylePatch,
) => {
  const { originalText } = element;
  const next = setRangeStyle(
    element.textStyles,
    originalText,
    0,
    originalText.length,
    patch,
  );
  if (
    next === element.textStyles ||
    // (unstyled stays without the key, I6)
    (!hasTextStyles(next) && !hasTextStyles(element.textStyles))
  ) {
    return null;
  }
  if (isNFC(originalText)) {
    return { ...textStylesUpdate(next), textChanged: false };
  }

  const nfc = originalText.normalize("NFC");
  const edit = diffText(originalText, nfc);
  const textStyles = edit
    ? applyTextEdit(
        element.textStyles,
        originalText,
        nfc,
        edit,
        getInsertStyle(element.textStyles, originalText, edit),
      )
    : element.textStyles;
  return {
    ...textStylesUpdate(setRangeStyle(textStyles, nfc, 0, nfc.length, patch)),
    originalText: nfc,
    // (re-wrapped below when it's wrapped)
    text: element.text.normalize("NFC"),
    textChanged: true,
  };
};

/**
 * Applies a text style patch (§10). While editing, it goes through the
 * editor's session, which styles the selection (or sets the caret's typing
 * style) and writes the element without a history entry: submit records
 * the edit as one step. Otherwise it styles all of every selected text and
 * label (but text with RTL characters, which can't show styles), re-laying
 * them out when the patch changes their metrics.
 */
export const applyTextStyleAction = (
  elements: readonly ExcalidrawElement[],
  appState: AppState,
  app: AppClassProperties,
  makePatch: TextStylePatchMaker,
): ActionResult => {
  const session = app.text.textEditorSession;
  if (session) {
    const latest = app.scene.getElement(session.elementId);
    if (!latest || !isTextElement(latest)) {
      return false;
    }
    const state = session.getStyleState();
    if (state.rtl) {
      return false;
    }
    session.applyStylePatch(makePatch(state, [latest]));
    return false;
  }

  const targets = getTextStyleTargets(elements, appState).filter(
    (element) => !hasRTLChars(element.originalText),
  );
  if (!targets.length) {
    return false;
  }
  const patch = makePatch(getTextStyleStateOfElements(targets), targets);
  const relayout = isMetricTextStylePatch(patch);
  const targetIds = new Set(targets.map((element) => element.id));
  const changed: NonDeleted<ExcalidrawTextElement>[] = [];

  const nextElements = changeProperty(
    elements,
    appState,
    (element) => {
      if (!isTextElement(element) || !targetIds.has(element.id)) {
        return element;
      }
      const update = getStyledElementUpdate(element, patch);
      if (!update) {
        return element;
      }
      const { textChanged, ...elementUpdate } = update;
      let nextElement: ExcalidrawTextElement = newElementWith(
        element,
        elementUpdate,
      );
      if (relayout || textChanged) {
        redrawTextBoundingBox(
          nextElement,
          app.scene.getContainerElement(element),
          app.scene,
          app.renderEnvironment,
        );
        nextElement = offsetElementAfterFontResize(
          element,
          nextElement,
          app.scene,
        );
      }
      changed.push(nextElement as NonDeleted<ExcalidrawTextElement>);
      return nextElement;
    },
    true,
  );

  if (!changed.length) {
    return false;
  }

  // arrows bound to the texts follow their new size
  if (relayout) {
    for (const element of changed) {
      updateBoundElements(element, app.scene, {
        renderEnvironment: app.renderEnvironment,
      });
    }
  }

  return {
    elements: nextElements,
    appState: { ...appState },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  };
};
