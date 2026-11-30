import {
  CaptureUpdateAction,
  isTextElement,
  newElementWith,
  redrawTextBoundingBox,
} from "@excalidraw/element";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { getSelectedElements } from "../scene";

import { changeProperty } from "./actionProperties";
import { register } from "./register";

import type { ActionName } from "./types";
import type { AppState } from "../types";

export const toTitleCase = (text: string) =>
  text
    .toLowerCase()
    .replace(
      /(^|\s)(\p{L})/gu,
      (_, separator, letter) => `${separator}${letter.toUpperCase()}`,
    );

/** whether the selection has a text, including one bound to a container */
const hasSelectedText = (
  elements: readonly ExcalidrawElement[],
  appState: AppState,
) =>
  getSelectedElements(elements, appState, {
    includeBoundTextElement: true,
  }).some(isTextElement);

const createTextCaseAction = (
  name: ActionName,
  label: string,
  convert: (text: string) => string,
) =>
  register({
    name,
    label,
    icon: null,
    trackEvent: { category: "element" },
    predicate: (elements, appState) => hasSelectedText(elements, appState),
    perform: (elements, appState, _, app) => ({
      elements: changeProperty(
        elements,
        appState,
        (element) => {
          if (!isTextElement(element)) {
            return element;
          }
          const nextElement = newElementWith(element, {
            text: convert(element.text),
            originalText: convert(element.originalText),
          });
          // the new text can be wider (or wrap differently), so re-measure it,
          // growing its container if it no longer fits
          redrawTextBoundingBox(
            nextElement,
            app.scene.getContainerElement(element),
            app.scene,
            app.renderEnvironment,
          );
          return nextElement;
        },
        true,
      ),
      appState,
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    }),
  });

export const actionTextToUpperCase = createTextCaseAction(
  "textToUpperCase",
  "labels.textToUpperCase",
  (text) => text.toUpperCase(),
);

export const actionTextToLowerCase = createTextCaseAction(
  "textToLowerCase",
  "labels.textToLowerCase",
  (text) => text.toLowerCase(),
);

export const actionTextToTitleCase = createTextCaseAction(
  "textToTitleCase",
  "labels.textToTitleCase",
  toTitleCase,
);
