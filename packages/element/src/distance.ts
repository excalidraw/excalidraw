import {
  curvePointDistance,
  distanceToLineSegment,
  lineSegment,
  lineSegmentsDistance,
  pointFrom,
  pointRotateRads,
  polygonIncludesPointNonZero,
} from "@excalidraw/math";

import { ellipse, ellipseDistanceFromPoint } from "@excalidraw/math/ellipse";

import type { GlobalPoint, LineSegment, Radians } from "@excalidraw/math";

import {
  deconstructDiamondElement,
  deconstructEllipseArcElement,
  deconstructLinearOrFreeDrawElement,
  deconstructRectanguloidElement,
} from "./utils";

import { elementCenterPoint } from "./bounds";
import { getDistanceToStroke } from "./freedrawStroke";
import { freedrawConfig, getFreedrawStroke } from "./shape";
import { getTextElementWithAccuratePosition } from "./textElement";
import { isEllipseArcElement } from "./typeChecks";

import type {
  ElementsMap,
  ExcalidrawDiamondElement,
  ExcalidrawElement,
  ExcalidrawEllipseElement,
  ExcalidrawFreeDrawElement,
  ExcalidrawLinearElement,
  ExcalidrawRectanguloidElement,
} from "./types";

export const distanceToElement = (
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
  p: GlobalPoint,
): number => {
  switch (element.type) {
    case "text":
      return distanceToRectanguloidElement(
        getTextElementWithAccuratePosition(element, elementsMap),
        elementsMap,
        p,
      );
    case "selection":
    case "rectangle":
    case "stickynote":
    case "image":
    case "iframe":
    case "embeddable":
    case "frame":
    case "magicframe":
      return distanceToRectanguloidElement(element, elementsMap, p);
    case "diamond":
      return distanceToDiamondElement(element, elementsMap, p);
    case "ellipse":
      return isEllipseArcElement(element)
        ? distanceToOutline(
            element,
            elementsMap,
            deconstructEllipseArcElement(element),
            p,
          )
        : distanceToEllipseElement(element, elementsMap, p);
    case "line":
    case "arrow":
      return distanceToLinearOrFreeDraElement(element, elementsMap, p);
    case "freedraw":
      return distanceToFreeDrawElement(element, elementsMap, p);
  }
};

/**
 * Returns the distance of a point and the provided rectangular-shaped element,
 * accounting for roundness and rotation
 *
 * @param element The rectanguloid element
 * @param p The point to consider
 * @returns The eucledian distance to the outline of the rectanguloid element
 */
const distanceToRectanguloidElement = (
  element: ExcalidrawRectanguloidElement,
  elementsMap: ElementsMap,
  p: GlobalPoint,
) => {
  const center = elementCenterPoint(element, elementsMap);
  // To emulate a rotated rectangle we rotate the point in the inverse angle
  // instead. It's all the same distance-wise.
  const rotatedPoint = pointRotateRads(p, center, -element.angle as Radians);

  // Get the element's building components we can test against
  const [sides, corners] = deconstructRectanguloidElement(element);

  return Math.min(
    ...sides.map((s) => distanceToLineSegment(rotatedPoint, s)),
    ...corners.map((a) => curvePointDistance(a, rotatedPoint)),
  );
};

/**
 * Returns the distance of a point and the provided diamond element, accounting
 * for roundness and rotation
 *
 * @param element The diamond element
 * @param p The point to consider
 * @returns The eucledian distance to the outline of the diamond
 */
const distanceToDiamondElement = (
  element: ExcalidrawDiamondElement,
  elementsMap: ElementsMap,
  p: GlobalPoint,
): number =>
  distanceToOutline(
    element,
    elementsMap,
    deconstructDiamondElement(element),
    p,
  );

/**
 * The distance of a point from an element's outline given as lines and curves
 * (as the `deconstruct*Element()` functions return it, not rotated yet).
 */
const distanceToOutline = (
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
  [lines, curves]: ReturnType<typeof deconstructDiamondElement>,
  p: GlobalPoint,
): number => {
  const center = elementCenterPoint(element, elementsMap);

  // Rotate the point to the inverse direction instead of the outline. It's
  // all the same distance-wise.
  const rotatedPoint = pointRotateRads(p, center, -element.angle as Radians);

  return Math.min(
    ...lines.map((s) => distanceToLineSegment(rotatedPoint, s)),
    ...curves.map((a) => curvePointDistance(a, rotatedPoint)),
  );
};

/**
 * Returns the distance of a point and the provided ellipse element, accounting
 * for roundness and rotation
 *
 * @param element The ellipse element
 * @param p The point to consider
 * @returns The eucledian distance to the outline of the ellipse
 */
const distanceToEllipseElement = (
  element: ExcalidrawEllipseElement,
  elementsMap: ElementsMap,
  p: GlobalPoint,
): number => {
  const center = elementCenterPoint(element, elementsMap);
  return ellipseDistanceFromPoint(
    // Instead of rotating the ellipse, rotate the point to the inverse angle
    pointRotateRads(p, center, -element.angle as Radians),
    ellipse(center, element.width / 2, element.height / 2),
  );
};

const distanceToLinearOrFreeDraElement = (
  element: ExcalidrawLinearElement | ExcalidrawFreeDrawElement,
  elementsMap: ElementsMap,
  p: GlobalPoint,
) => {
  const [lines, curves] = deconstructLinearOrFreeDrawElement(
    element,
    elementsMap,
  );
  return Math.min(
    ...lines.map((s) => distanceToLineSegment(p, s)),
    ...curves.map((a) => curvePointDistance(a, p)),
  );
};

/** From scene coordinates to the ones the stroke is computed in. */
const toFreedrawCoords = (
  element: ExcalidrawFreeDrawElement,
  elementsMap: ElementsMap,
  point: GlobalPoint,
) => {
  const [x, y] = pointRotateRads(
    point,
    elementCenterPoint(element, elementsMap),
    -element.angle as Radians,
  );
  return pointFrom<GlobalPoint>(x - element.x, y - element.y);
};

/** Whether a line passes over the ink of a freedraw element, or close to it. */
export const isLineSegmentNearFreedraw = (
  element: ExcalidrawFreeDrawElement,
  elementsMap: ElementsMap,
  segment: LineSegment<GlobalPoint>,
  tolerance: number,
) => {
  const line = lineSegment(
    toFreedrawCoords(element, elementsMap, segment[0]),
    toFreedrawCoords(element, elementsMap, segment[1]),
  );
  const { centerline } = getFreedrawStroke(element);

  return centerline.some((from, index) => {
    // (a dot is a segment of no length)
    const to = centerline[index + 1] ?? from;
    return (
      lineSegmentsDistance(
        lineSegment(
          pointFrom<GlobalPoint>(from.x, from.y),
          pointFrom<GlobalPoint>(to.x, to.y),
        ),
        line,
      ) <=
      tolerance + Math.max(from.r, to.r)
    );
  });
};

/**
 * Returns the distance of a point to a freedraw element.
 *
 * @param element The freedraw element
 * @param p The point to consider
 * @returns 0 if the point is within the inked area, otherwise the euclidean
 * distance to the stroke outline
 */
const distanceToFreeDrawElement = (
  element: ExcalidrawFreeDrawElement,
  elementsMap: ElementsMap,
  p: GlobalPoint,
) => {
  if (freedrawConfig.engine === "new") {
    return getDistanceToStroke(
      getFreedrawStroke(element).centerline,
      toFreedrawCoords(element, elementsMap, p),
    );
  }

  const [lines] = deconstructLinearOrFreeDrawElement(element, elementsMap);

  if (lines.length === 0) {
    return Infinity;
  }

  const polygon = lines.map((line) => line[0]);
  if (polygonIncludesPointNonZero(p, polygon)) {
    return 0;
  }

  return Math.min(...lines.map((s) => distanceToLineSegment(p, s)));
};
