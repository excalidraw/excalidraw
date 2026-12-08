import {
  distanceToLineSegment,
  lineSegment,
  pointDistance,
  pointFrom,
  pointRotateRads,
  type GlobalPoint,
  type Radians,
} from "@excalidraw/math";

import { getEllipseArcPoint } from "@excalidraw/element";

import type {
  ExcalidrawEllipseArcElement,
  ExcalidrawEllipseElement,
} from "@excalidraw/element/types";

import { getRotateCursor } from "./components/App.cursor";

// How far from the centre a side is dragged from, at least: the wedge's two
// sides meet there, and a small move is a large turn.
const SIDE_INNER_MARGIN = 4;
// how far apart the sides are, at least, to be told apart: at the ellipse, on
// screen, or else by the angle between them
const SIDES_APART_DISTANCE = 24;
const SIDES_APART_ANGLE = Math.PI / 6;

const RESIZE_CURSORS = ["ew", "nwse", "ns", "nesw"];

/**
 * The sides of a wedge that are dragged: the one it starts at turns the wedge
 * around the ellipse (which sets `arc.start`), and the one it ends at sets
 * how much of the ellipse the wedge is (`arc.sweep`).
 */
export type EllipseArcSide = "start" | "end";

/** a wedge's sides, each from the ellipse's centre to the ellipse */
const getEllipseArcSides = (element: ExcalidrawEllipseArcElement) => ({
  center: pointFrom<GlobalPoint>(
    element.x + element.width / 2,
    element.y + element.height / 2,
  ),
  start: getEllipseArcPoint(element, element.arc.start),
  end: getEllipseArcPoint(element, element.arc.start + element.arc.sweep),
});

/**
 * Whether the wedge's sides are too close to each other, on screen, for the
 * pointer to be on the one and not the other: those of a thin wedge, or of
 * one that's nearly the whole ellipse. Only its end is dragged then.
 *
 * (All along, that is, with a small angle between them. A small pie's sides
 * are as close at the ellipse, but they're only as long as they're apart.)
 */
const areEllipseArcSidesClose = (
  element: ExcalidrawEllipseArcElement,
  zoomValue: number,
) => {
  const { center, start, end } = getEllipseArcSides(element);
  // (the angle as it's seen, which isn't the sweep's on a flat ellipse)
  const angle = Math.abs(
    Math.atan2(
      (start[0] - center[0]) * (end[1] - center[1]) -
        (start[1] - center[1]) * (end[0] - center[0]),
      (start[0] - center[0]) * (end[0] - center[0]) +
        (start[1] - center[1]) * (end[1] - center[1]),
    ),
  );

  return (
    angle < SIDES_APART_ANGLE &&
    pointDistance(start, end) * zoomValue < SIDES_APART_DISTANCE
  );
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
    // (none of a side that's that short, of a wedge that's small on screen:
    // what's hit of it would reach the centre otherwise)
    const from = (SIDE_INNER_MARGIN / zoomValue + hitDistance) / length;
    if (!length || from >= 1) {
      return Infinity;
    }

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
