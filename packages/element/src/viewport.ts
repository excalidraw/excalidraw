// Viewport visibility checks for elements (separate from sizeHelpers so that
// module doesn't depend on element bounds).

import { viewportCoordsToSceneCoords } from "@excalidraw/common";

import type { Bounds, Zoom } from "@excalidraw/common";

import { getCommonBounds, getElementBounds } from "./bounds";

import type { ElementsMap, ExcalidrawElement } from "./types";
import type { Offsets } from "./types";

type ViewTransformations = {
  zoom: Zoom;
  offsetLeft: number;
  offsetTop: number;
  scrollX: number;
  scrollY: number;
};

/** The part of the scene that the viewport shows. */
export const getViewportSceneBounds = (
  width: number,
  height: number,
  viewTransformations: ViewTransformations,
): Bounds => {
  const { offsetLeft, offsetTop } = viewTransformations;
  const topLeft = viewportCoordsToSceneCoords(
    { clientX: offsetLeft, clientY: offsetTop },
    viewTransformations,
  );
  const bottomRight = viewportCoordsToSceneCoords(
    { clientX: offsetLeft + width, clientY: offsetTop + height },
    viewTransformations,
  );
  return [topLeft.x, topLeft.y, bottomRight.x, bottomRight.y];
};

export const isElementInViewport = (
  element: ExcalidrawElement,
  width: number,
  height: number,
  viewTransformations: ViewTransformations,
  elementsMap: ElementsMap,
) => {
  const [x1, y1, x2, y2] = getElementBounds(element, elementsMap); // scene coordinates
  const [minX, minY, maxX, maxY] = getViewportSceneBounds(
    width,
    height,
    viewTransformations,
  );

  return minX <= x2 && minY <= y2 && maxX >= x1 && maxY >= y1;
};

export const isElementCompletelyInViewport = (
  elements: ExcalidrawElement[],
  width: number,
  height: number,
  viewTransformations: {
    zoom: Zoom;
    offsetLeft: number;
    offsetTop: number;
    scrollX: number;
    scrollY: number;
  },
  elementsMap: ElementsMap,
  padding?: Offsets,
) => {
  const [x1, y1, x2, y2] = getCommonBounds(elements, elementsMap); // scene coordinates
  const topLeftSceneCoords = viewportCoordsToSceneCoords(
    {
      clientX: viewTransformations.offsetLeft + (padding?.left || 0),
      clientY: viewTransformations.offsetTop + (padding?.top || 0),
    },
    viewTransformations,
  );
  const bottomRightSceneCoords = viewportCoordsToSceneCoords(
    {
      clientX: viewTransformations.offsetLeft + width - (padding?.right || 0),
      clientY: viewTransformations.offsetTop + height - (padding?.bottom || 0),
    },
    viewTransformations,
  );

  return (
    x1 >= topLeftSceneCoords.x &&
    y1 >= topLeftSceneCoords.y &&
    x2 <= bottomRightSceneCoords.x &&
    y2 <= bottomRightSceneCoords.y
  );
};
