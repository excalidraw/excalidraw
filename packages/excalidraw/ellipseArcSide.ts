import {
  distanceToLineSegment,
  lineSegment,
  pointDistance,
  pointFrom,
  pointRotateRads,
  type GlobalPoint,
  type Radians,
} from "@excalidraw/math";

import {
  getElementBounds,
  isEllipseArcElement,
  isPointInElement,
} from "@excalidraw/element";

import type {
  ElementsMap,
  ExcalidrawEllipseArcElement,
  ExcalidrawEllipseElement,
} from "@excalidraw/element/types";

import { getRotateCursor } from "./components/App.cursor";

// How far from the centre a side is dragged from, at least: the wedge's two
// sides meet there, and a small move is a large turn.
const SIDE_INNER_MARGIN = 4;
// how far apart the sides are at the ellipse, at least, to be told apart
const SIDES_APART_DISTANCE = 24;

const RESIZE_CURSORS = ["ew", "nwse", "ns", "nesw"];

/**
 * The sides of a wedge that are dragged: the one it starts at turns the wedge
 * around the ellipse (which sets `arc.start`), and the one it ends at sets
 * how much of the ellipse the wedge is (`arc.sweep`).
 */
export type EllipseArcSide = "start" | "end";

/** a wedge's sides, each from the ellipse's centre to the ellipse */
const getEllipseArcSides = (element: ExcalidrawEllipseArcElement) => {
  const rx = element.width / 2;
  const ry = element.height / 2;
  const center = pointFrom<GlobalPoint>(element.x + rx, element.y + ry);
  const pointAt = (angle: number) =>
    pointRotateRads(
      pointFrom<GlobalPoint>(
        center[0] + rx * Math.cos(angle),
        center[1] + ry * Math.sin(angle),
      ),
      center,
      element.angle,
    );

  return {
    center,
    start: pointAt(element.arc.start),
    end: pointAt(element.arc.start + element.arc.sweep),
  };
};

/**
 * Whether the wedge's sides are too close to each other, on screen, for the
 * pointer to be on the one and not the other: those of a thin wedge, or of
 * one that's nearly the whole ellipse. Only its end is dragged then.
 */
const areEllipseArcSidesClose = (
  element: ExcalidrawEllipseArcElement,
  zoomValue: number,
) => {
  const { start, end } = getEllipseArcSides(element);

  return pointDistance(start, end) * zoomValue < SIDES_APART_DISTANCE;
};

/**
 * Whether the wedge is so thin, on screen, that there's little more to it
 * than its sides. All of it is dragged as its end side is then.
 */
export const isEllipseArcThin = (
  element: ExcalidrawEllipseArcElement,
  zoomValue: number,
) => element.arc.sweep < Math.PI && areEllipseArcSidesClose(element, zoomValue);

/**
 * The side of the wedge that the point is on, if any.
 *
 * @param hitDistance how close to a side the point is on it. It's to be what
 * the wedge itself is hit at: there'd be a strip along the side otherwise that
 * the wedge is moved by.
 */
export const getEllipseArcSideAt = (
  point: Readonly<{ x: number; y: number }>,
  element: ExcalidrawEllipseArcElement,
  zoomValue: number,
  hitDistance: number,
): EllipseArcSide | null => {
  const { center, start, end } = getEllipseArcSides(element);
  const distanceTo = (sideEnd: GlobalPoint) => {
    const length = pointDistance(center, sideEnd);
    if (!length) {
      return Infinity;
    }
    // (a third of a side that's short on screen, at most)
    const from = Math.min(
      (SIDE_INNER_MARGIN / zoomValue + hitDistance) / length,
      1 / 3,
    );

    return distanceToLineSegment(
      pointFrom<GlobalPoint>(point.x, point.y),
      lineSegment(
        pointFrom<GlobalPoint>(
          center[0] + (sideEnd[0] - center[0]) * from,
          center[1] + (sideEnd[1] - center[1]) * from,
        ),
        sideEnd,
      ),
    );
  };

  const toEnd = distanceTo(end);
  const toStart = areEllipseArcSidesClose(element, zoomValue)
    ? Infinity
    : distanceTo(start);

  // (the closer one, where the sides near each other towards the centre)
  if (toEnd <= hitDistance && toEnd <= toStart) {
    return "end";
  }
  return toStart <= hitDistance ? "start" : null;
};

/**
 * The cursor over a side, or as it's dragged: the resize cursor across the
 * wedge's end, which is the way that is dragged, and the rotate cursor at its
 * start, which the wedge is turned by.
 */
export const getEllipseArcSideCursor = (
  element: ExcalidrawEllipseArcElement,
  side: EllipseArcSide,
) => {
  const { center, start, end } = getEllipseArcSides(element);
  if (side === "start") {
    return getRotateCursor(
      Math.atan2(start[0] - center[0], center[1] - start[1]) as Radians,
    );
  }

  const across =
    Math.atan2(end[1] - center[1], end[0] - center[0]) + Math.PI / 2;
  const index = Math.round(across / (Math.PI / 4));

  return `${
    RESIZE_CURSORS[
      ((index % RESIZE_CURSORS.length) + RESIZE_CURSORS.length) %
        RESIZE_CURSORS.length
    ]
  }-resize`;
};

// how far off the wedge's outline its sweep's label is, in it or by its side
const SWEEP_LABEL_MARGIN = 4;
// How far along the wedge's centre line the label is, and along the side it's
// next to otherwise. (It's at the one place in the wedge or not in it at all:
// moving it to where a thinner wedge still has room has it jump about as the
// sweep is dragged.)
const SWEEP_LABEL_RATIO = 0.6;
// how much the label's being off that place along the side counts, next to
// its reaching out of the ellipse's box (which the label is kept in)
const SWEEP_LABEL_PLACE_WEIGHT = 0.03;

/**
 * Where the label of an ellipse's sweep is centred, as the sweep is dragged:
 * in the wedge if it fits there, and otherwise next to the dragged side (the
 * one the wedge ends at), outside of the wedge, where the rest of the ellipse
 * would be.
 */
export const getEllipseArcSweepLabelPosition = (
  element: ExcalidrawEllipseElement,
  elementsMap: ElementsMap,
  size: Readonly<{ width: number; height: number }>,
  zoomValue: number,
): GlobalPoint => {
  if (!isEllipseArcElement(element)) {
    // all of the ellipse
    return pointFrom<GlobalPoint>(
      element.x + element.width / 2,
      element.y + element.height / 2,
    );
  }

  const margin = SWEEP_LABEL_MARGIN / zoomValue;
  const { center, end } = getEllipseArcSides(element);
  const along = (to: GlobalPoint, ratio: number) =>
    pointFrom<GlobalPoint>(
      center[0] + (to[0] - center[0]) * ratio,
      center[1] + (to[1] - center[1]) * ratio,
    );

  const rx = element.width / 2;
  const ry = element.height / 2;
  const middleAngle = element.arc.start + element.arc.sweep / 2;
  const middle = pointRotateRads(
    pointFrom<GlobalPoint>(
      center[0] + rx * Math.cos(middleAngle),
      center[1] + ry * Math.sin(middleAngle),
    ),
    center,
    element.angle,
  );
  const [insideX, insideY] = along(middle, SWEEP_LABEL_RATIO);
  const fits = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].every(([horizontal, vertical]) =>
    isPointInElement(
      pointFrom<GlobalPoint>(
        insideX + horizontal * (size.width / 2 + margin),
        insideY + vertical * (size.height / 2 + margin),
      ),
      element,
      elementsMap,
    ),
  );
  if (fits) {
    return pointFrom<GlobalPoint>(insideX, insideY);
  }

  // across the side, on from the wedge (the way a larger sweep takes it)
  const sideLength = pointDistance(center, end) || 1;
  const acrossX = -(end[1] - center[1]) / sideLength;
  const acrossY = (end[0] - center[0]) / sideLength;
  const distance =
    margin +
    (Math.abs(acrossX) * size.width) / 2 +
    (Math.abs(acrossY) * size.height) / 2;
  const offset = [acrossX * distance, acrossY * distance];

  // As far along the side as in the wedge, unless the label reaches out of
  // the ellipse's box there, which it does on a small ellipse: it's further
  // in or out along the side then, as far as that helps.
  //
  // (It's weighed up rather than ruled, for the label not to jump as the
  // side is dragged: leaving the box counts for much more than leaving the
  // place along the side, but the latter counts too, which settles where the
  // label is when nowhere along the side has all of it in the box.)
  const bounds = getElementBounds(element, elementsMap);
  const cost = (ratio: number) =>
    [size.width, size.height].reduce((sum, extent, axis) => {
      const at =
        center[axis] + (end[axis] - center[axis]) * ratio + offset[axis];
      const outOfBox = Math.max(
        0,
        bounds[axis] + extent / 2 - at,
        at - (bounds[axis + 2] - extent / 2),
      );
      return sum + outOfBox ** 2;
    }, SWEEP_LABEL_PLACE_WEIGHT * (sideLength * (ratio - SWEEP_LABEL_RATIO)) ** 2);

  // (the cost has one lowest point along the side: it's convex)
  let from = 0;
  let to = 1;
  for (let step = 0; step < 40; step++) {
    const third = (to - from) / 3;
    if (cost(from + third) < cost(to - third)) {
      to -= third;
    } else {
      from += third;
    }
  }
  const [x, y] = along(end, (from + to) / 2);

  return pointFrom<GlobalPoint>(x + offset[0], y + offset[1]);
};

/**
 * The angle of the ellipse's arc that a wedge's side through the point is at
 * (as `arc.start` is counted: a side at that angle runs through the point).
 */
export const getEllipseArcAngleAt = (
  element: ExcalidrawEllipseElement,
  point: Readonly<{ x: number; y: number }>,
) => {
  const rx = element.width / 2;
  const ry = element.height / 2;
  const center = pointFrom<GlobalPoint>(element.x + rx, element.y + ry);
  const [x, y] = pointRotateRads(
    pointFrom<GlobalPoint>(point.x, point.y),
    center,
    -element.angle as Radians,
  );

  return Math.atan2(
    (y - center[1]) / (ry || 1),
    (x - center[0]) / (rx || 1),
  ) as Radians;
};
