import { pointFrom } from "@excalidraw/math";

import type { GlobalPoint } from "@excalidraw/math";

import type { ExcalidrawHexagonElement } from "./types";

/**
 * Vertices of a flat-top hexagon (unrotated, absolute coordinates),
 * clockwise starting from the top-left vertex.
 */
export const getHexagonVertices = (
  element: Pick<ExcalidrawHexagonElement, "x" | "y" | "width" | "height">,
): readonly [
  GlobalPoint,
  GlobalPoint,
  GlobalPoint,
  GlobalPoint,
  GlobalPoint,
  GlobalPoint,
] => {
  const { x, y, width: w, height: h } = element;
  return [
    pointFrom<GlobalPoint>(x + w / 4, y),
    pointFrom<GlobalPoint>(x + (3 * w) / 4, y),
    pointFrom<GlobalPoint>(x + w, y + h / 2),
    pointFrom<GlobalPoint>(x + (3 * w) / 4, y + h),
    pointFrom<GlobalPoint>(x + w / 4, y + h),
    pointFrom<GlobalPoint>(x, y + h / 2),
  ];
};
