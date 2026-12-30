// Stacking arrows above the elements they bind to.

import { isTextElement } from "./typeChecks";
import { getBoundTextElement, getContainerElement } from "./boundText";

import type { Scene } from "./Scene";
import type {
  ExcalidrawArrowElement,
  NonDeletedExcalidrawElement,
} from "./types";

/**
 * Moves the arrow element above the bindable element it hovers over (and its
 * label or container).
 */
export const moveArrowAboveBindable = (
  arrow: ExcalidrawArrowElement,
  hoveredElement: NonDeletedExcalidrawElement,
  scene: Scene,
) => {
  const elementsMap = scene.getNonDeletedElementsMap();
  // the scene's own list, deleted elements included: the reordered list
  // replaces it, and what it lacks is gone from the scene
  const elements = scene.getElementsIncludingDeleted();

  const boundTextElement = getBoundTextElement(hoveredElement, elementsMap);
  const containerElement = isTextElement(hoveredElement)
    ? getContainerElement(hoveredElement, elementsMap)
    : null;

  const bindableIds = [
    hoveredElement.id,
    boundTextElement?.id,
    containerElement?.id,
  ].filter((id): id is NonDeletedExcalidrawElement["id"] => !!id);
  const bindableIdx = elements.findIndex((el) => bindableIds.includes(el.id));
  const arrowIdx = elements.findIndex((el) => el.id === arrow.id);

  if (arrowIdx !== -1 && bindableIdx !== -1 && arrowIdx < bindableIdx) {
    const updatedElements = Array.from(elements);
    const arrow = updatedElements.splice(arrowIdx, 1)[0];
    updatedElements.splice(bindableIdx, 0, arrow);

    scene.replaceAllElements(updatedElements);
  }
};
