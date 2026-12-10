import {
  getContainerElement,
  isFrameLikeElement,
  isTextElement,
  newElementWith,
  redrawTextBoundingBox,
  refreshTextDimensions,
} from "@excalidraw/element";

import { getDefaultFrameName } from "@excalidraw/element/frame";

import type { RenderEnvironment, Scene } from "@excalidraw/element";
import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
} from "@excalidraw/element/types";

const escapeRegExp = (string: string) =>
  string.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

/** what search matches: the query anywhere, whatever its case */
const getSearchRegExp = (query: string) =>
  new RegExp(escapeRegExp(query), "gi");

/**
 * The text with matches of the query replaced (ignoring case, as search
 * does): all of them, or only the one starting at `onlyIndex`.
 */
export const replaceInText = (
  text: string,
  query: string,
  replacement: string,
  onlyIndex?: number,
): { text: string; count: number } => {
  if (!query) {
    return { text, count: 0 };
  }
  let count = 0;
  const next = text.replace(
    getSearchRegExp(query),
    (match: string, index: number) => {
      if (onlyIndex !== undefined && index !== onlyIndex) {
        return match;
      }
      count++;
      return replacement;
    },
  );
  return { text: next, count };
};

/** one match: the element it's in and where in its text it starts */
export type ReplaceTarget = { elementId: string; index: number };

const canReplaceIn = (element: ExcalidrawElement) =>
  !element.isDeleted &&
  !element.locked &&
  (isTextElement(element) || isFrameLikeElement(element));

/**
 * Replaces matches of the query in texts and frame names: everywhere, or only
 * the given match. Locked elements are left alone. Texts are rewrapped to
 * their new content; the scene and its history are the caller's.
 */
export const getReplacedElements = (
  elements: readonly ExcalidrawElement[],
  query: string,
  replacement: string,
  target?: ReplaceTarget,
  renderEnvironment?: RenderEnvironment,
) => {
  const elementsMap = new Map(elements.map((element) => [element.id, element]));
  const changedTextIds: string[] = [];
  let count = 0;

  const next = elements.map((element) => {
    if (!canReplaceIn(element) || (target && target.elementId !== element.id)) {
      return element;
    }
    if (isTextElement(element)) {
      const result = replaceInText(
        element.originalText,
        query,
        replacement,
        target?.index,
      );
      if (!result.count) {
        return element;
      }
      count += result.count;
      changedTextIds.push(element.id);
      return newElementWith(element, {
        originalText: result.text,
        ...refreshTextDimensions(
          element,
          getContainerElement(element, elementsMap),
          elementsMap,
          result.text,
          undefined,
          renderEnvironment,
        ),
      } as Partial<ExcalidrawTextElement>);
    }
    if (isFrameLikeElement(element)) {
      const result = replaceInText(
        element.name ?? getDefaultFrameName(element),
        query,
        replacement,
        target?.index,
      );
      if (!result.count) {
        return element;
      }
      count += result.count;
      return newElementWith(element, { name: result.text });
    }
    return element;
  });

  return { elements: next, count, changedTextIds };
};

/**
 * Replaces in the scene, and fits the containers of the changed texts to
 * them (e.g. a box grows for a longer label). Returns how many were replaced.
 */
export const replaceInScene = (
  scene: Scene,
  query: string,
  replacement: string,
  target?: ReplaceTarget,
  renderEnvironment?: RenderEnvironment,
) => {
  const result = getReplacedElements(
    scene.getElementsIncludingDeleted(),
    query,
    replacement,
    target,
    renderEnvironment,
  );
  if (!result.count) {
    return 0;
  }
  scene.replaceAllElements(result.elements);
  const elementsMap = scene.getNonDeletedElementsMap();
  for (const id of result.changedTextIds) {
    const text = elementsMap.get(id);
    if (text && isTextElement(text) && text.containerId) {
      redrawTextBoundingBox(
        text,
        getContainerElement(text, elementsMap),
        scene,
        renderEnvironment,
      );
    }
  }
  return result.count;
};
