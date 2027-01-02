import { pointFrom, pointRotateRads } from "@excalidraw/math";

import {
  getBoundTextElement,
  getNonDeletedElements,
  getSelectedGroupForElement,
  isBindingElement,
  isNonDeletedElement,
  unbindBindingElement,
} from "@excalidraw/element";
import { isFrameLikeElement, isSpreadsheetElement } from "@excalidraw/element";

import { getFrameChildren } from "@excalidraw/element";

import {
  getFrameArrowIdsToReattach,
  moveFrameArrows,
  removeArrowsWithoutEndInFrame,
  updateBindings,
} from "@excalidraw/element";
import { DRAGGING_THRESHOLD } from "@excalidraw/common";

import type { Radians } from "@excalidraw/math";

import type {
  ElementsMap,
  ExcalidrawElement,
  GroupId,
  NonDeletedExcalidrawElement,
  NonDeletedSceneElementsMap,
} from "@excalidraw/element/types";

import type { RenderEnvironment, Scene } from "@excalidraw/element";

import type { AppState } from "../../types";

export type StatsInputProperty =
  | "x"
  | "y"
  | "width"
  | "height"
  | "angle"
  | "arcSweep"
  | "arcStart"
  | "fontSize"
  | "gridStep";

export const SMALLEST_DELTA = 0.01;
export const STEP_SIZE = 10;

export const isPropertyEditable = (
  element: ExcalidrawElement,
  property: keyof ExcalidrawElement,
) => {
  if (
    property === "angle" &&
    (isFrameLikeElement(element) || isSpreadsheetElement(element))
  ) {
    return false;
  }
  return true;
};

/** the multiple of the step that's closest to the value (the larger of two) */
export const getStepSizedValue = (value: number, stepSize: number) =>
  Math.floor((value + stepSize / 2) / stepSize) * stepSize;

export type AtomicUnit = [
  NonDeletedExcalidrawElement,
  ...NonDeletedExcalidrawElement[],
];
export const getElementsInAtomicUnit = (
  atomicUnit: AtomicUnit,
  elementsMap: NonDeletedSceneElementsMap,
  originalElementsMap: ElementsMap,
) =>
  atomicUnit.flatMap(({ id }) => {
    const original = originalElementsMap.get(id);
    const latest = elementsMap.get(id);
    return original && isNonDeletedElement(original) && latest
      ? [{ original, latest }]
      : [];
  });

export const newOrigin = (
  x1: number,
  y1: number,
  w1: number,
  h1: number,
  w2: number,
  h2: number,
  angle: number,
) => {
  /**
   * The formula below is the result of solving
   *   rotate(x1, y1, cx1, cy1, angle) = rotate(x2, y2, cx2, cy2, angle)
   * where rotate is the function defined in math.ts
   *
   * This is so that the new origin (x2, y2),
   * when rotated against the new center (cx2, cy2),
   * coincides with (x1, y1) rotated against (cx1, cy1)
   *
   * The reason for doing this computation is so the element's top left corner
   * on the canvas remains fixed after any changes in its dimension.
   */

  return {
    x:
      x1 +
      (w1 - w2) / 2 +
      ((w2 - w1) / 2) * Math.cos(angle) +
      ((h1 - h2) / 2) * Math.sin(angle),
    y:
      y1 +
      (h1 - h2) / 2 +
      ((w2 - w1) / 2) * Math.sin(angle) +
      ((h2 - h1) / 2) * Math.cos(angle),
  };
};

export const moveElement = (
  newTopLeftX: number,
  newTopLeftY: number,
  originalElement: NonDeletedExcalidrawElement,
  scene: Scene,
  appState: AppState,
  originalElementsMap: ElementsMap,
  shouldInformMutation = true,
  /** measures the labels of the bound arrows the move moves */
  renderEnvironment?: RenderEnvironment,
) => {
  if (
    isBindingElement(originalElement) &&
    (originalElement.startBinding || originalElement.endBinding)
  ) {
    if (
      Math.abs(newTopLeftX - originalElement.x) < DRAGGING_THRESHOLD &&
      Math.abs(newTopLeftY - originalElement.y) < DRAGGING_THRESHOLD
    ) {
      return;
    }

    unbindBindingElement(originalElement, "start", scene);
    unbindBindingElement(originalElement, "end", scene);
  }

  const elementsMap = scene.getNonDeletedElementsMap();
  const latestElement = elementsMap.get(originalElement.id);
  if (!latestElement) {
    return;
  }
  const [cx, cy] = [
    originalElement.x + originalElement.width / 2,
    originalElement.y + originalElement.height / 2,
  ];
  const [topLeftX, topLeftY] = pointRotateRads(
    pointFrom(originalElement.x, originalElement.y),
    pointFrom(cx, cy),
    originalElement.angle,
  );

  const changeInX = newTopLeftX - topLeftX;
  const changeInY = newTopLeftY - topLeftY;

  const [x, y] = pointRotateRads(
    pointFrom(newTopLeftX, newTopLeftY),
    pointFrom(cx + changeInX, cy + changeInY),
    -originalElement.angle as Radians,
  );

  scene.mutateElement(
    latestElement,
    {
      x,
      y,
    },
    { informMutation: shouldInformMutation, isDragging: false },
  );
  updateBindings(latestElement, scene, appState, { renderEnvironment });

  const boundTextElement = getBoundTextElement(
    originalElement,
    originalElementsMap,
  );
  if (boundTextElement) {
    const latestBoundTextElement = elementsMap.get(boundTextElement.id);
    latestBoundTextElement &&
      scene.mutateElement(
        latestBoundTextElement,
        {
          x: boundTextElement.x + changeInX,
          y: boundTextElement.y + changeInY,
        },
        { informMutation: shouldInformMutation, isDragging: false },
      );
  }

  if (isFrameLikeElement(originalElement)) {
    const originalChildren = getFrameChildren(
      originalElementsMap,
      originalElement.id,
    );
    const frameArrowIds = getFrameArrowIdsToReattach([
      originalElement,
      ...originalChildren,
    ]);
    originalChildren.forEach((child) => {
      const latestChildElement = elementsMap.get(child.id);

      // moved with their frame once the rest has (below)
      if (!latestChildElement || frameArrowIds.has(child.id)) {
        return;
      }

      const [childCX, childCY] = [
        child.x + child.width / 2,
        child.y + child.height / 2,
      ];
      const [childTopLeftX, childTopLeftY] = pointRotateRads(
        pointFrom(child.x, child.y),
        pointFrom(childCX, childCY),
        child.angle,
      );

      const childNewTopLeftX = Math.round(childTopLeftX + changeInX);
      const childNewTopLeftY = Math.round(childTopLeftY + changeInY);

      const [childX, childY] = pointRotateRads(
        pointFrom(childNewTopLeftX, childNewTopLeftY),
        pointFrom(childCX + changeInX, childCY + changeInY),
        -child.angle as Radians,
      );

      scene.mutateElement(
        latestChildElement,
        {
          x: childX,
          y: childY,
        },
        { informMutation: shouldInformMutation, isDragging: false },
      );
      updateBindings(latestChildElement, scene, appState, {
        simultaneouslyUpdated: getNonDeletedElements(originalChildren),
        renderEnvironment,
      });
    });
    moveFrameArrows(frameArrowIds, { x: changeInX, y: changeInY }, scene, {
      originalElements: originalElementsMap,
      renderEnvironment,
    });
  }

  // a moved arrow's ends may have left its frame
  removeArrowsWithoutEndInFrame(
    [latestElement],
    scene.getNonDeletedElementsMap(),
  );
};

export const getAtomicUnits = (
  targetElements: readonly NonDeletedExcalidrawElement[],
  appState: AppState,
): AtomicUnit[] => {
  const groups = new Map<GroupId, AtomicUnit>();
  const individuals: AtomicUnit[] = [];
  for (const element of targetElements) {
    const groupId = getSelectedGroupForElement(appState, element);
    if (!groupId) {
      individuals.push([element]);
      continue;
    }
    const members = groups.get(groupId);
    if (members) {
      members.push(element);
    } else {
      groups.set(groupId, [element]);
    }
  }
  return [...groups.values(), ...individuals];
};
