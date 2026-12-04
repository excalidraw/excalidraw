import { CURSOR_TYPE } from "@excalidraw/common";
import {
  distanceToLineSegment,
  lineSegment,
  pointDistance,
  pointFrom,
  pointRotateRads,
  type GlobalPoint,
  type Radians,
} from "@excalidraw/math";

import type {
  ExcalidrawEllipseArcElement,
  ExcalidrawEllipseElement,
} from "@excalidraw/element/types";

// how close to a side the pointer is on it
const SIDE_HIT_DISTANCE = 6;
// The ends of a side that aren't a part of what's dragged: at the centre the
// wedge's two sides meet (and a move there is a large turn), and by the
// ellipse the selection's border and its transform handles are.
const SIDE_INNER_MARGIN = 10;
const SIDE_OUTER_MARGIN = 8;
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

/** The side of the wedge that the point is on, if any. */
export const getEllipseArcSideAt = (
  point: Readonly<{ x: number; y: number }>,
  element: ExcalidrawEllipseArcElement,
  zoomValue: number,
): EllipseArcSide | null => {
  const { center, start, end } = getEllipseArcSides(element);
  const distanceTo = (sideEnd: GlobalPoint) => {
    const length = pointDistance(center, sideEnd);
    if (!length) {
      return Infinity;
    }
    // (a third of a side that's short on screen, at most)
    const from = Math.min(SIDE_INNER_MARGIN / zoomValue / length, 1 / 3);
    const to = 1 - Math.min(SIDE_OUTER_MARGIN / zoomValue / length, 1 / 3);
    const along = (ratio: number) =>
      pointFrom<GlobalPoint>(
        center[0] + (sideEnd[0] - center[0]) * ratio,
        center[1] + (sideEnd[1] - center[1]) * ratio,
      );

    return distanceToLineSegment(
      pointFrom<GlobalPoint>(point.x, point.y),
      lineSegment(along(from), along(to)),
    );
  };

  const hitDistance = SIDE_HIT_DISTANCE / zoomValue;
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
 * wedge's end, which is the way that is dragged, and a hand at its start,
 * which the wedge is turned by.
 */
export const getEllipseArcSideCursor = (
  element: ExcalidrawEllipseArcElement,
  side: EllipseArcSide,
  isDragging = false,
) => {
  if (side === "start") {
    return isDragging ? CURSOR_TYPE.GRABBING : CURSOR_TYPE.GRAB;
  }

  const { center, end } = getEllipseArcSides(element);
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
