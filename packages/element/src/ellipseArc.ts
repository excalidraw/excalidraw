import {
  pointFrom,
  pointRotateRads,
  type GlobalPoint,
  type Radians,
} from "@excalidraw/math";

import type { EllipseArc, ExcalidrawEllipseElement } from "./types";

const FULL_TURN = Math.PI * 2;
// a sweep this close to a full turn would draw as a slit in the ellipse
const TOLERANCE = 1e-6;

/**
 * Where an arc starts unless set otherwise: at 12 o'clock, from where a
 * sweep runs as a pie chart's or a clock's does.
 */
export const DEFAULT_ELLIPSE_ARC_START = ((Math.PI * 3) / 2) as Radians;

/**
 * The arc that an ellipse draws: all of the ellipse, from the default start,
 * when it has none set.
 */
export const getEllipseArc = (element: ExcalidrawEllipseElement): EllipseArc =>
  element.arc ?? {
    start: DEFAULT_ELLIPSE_ARC_START,
    sweep: FULL_TURN as Radians,
  };

/**
 * The point of an ellipse at an angle of its arc (as the arc's angles are:
 * see `EllipseArc`), where the element's rotation has it.
 */
export const getEllipseArcPoint = (
  element: ExcalidrawEllipseElement,
  angle: number,
): GlobalPoint => {
  const rx = element.width / 2;
  const ry = element.height / 2;
  const center = pointFrom<GlobalPoint>(element.x + rx, element.y + ry);

  return pointRotateRads(
    pointFrom<GlobalPoint>(
      center[0] + rx * Math.cos(angle),
      center[1] + ry * Math.sin(angle),
    ),
    center,
    element.angle,
  );
};

/** whether the arc leaves some of its ellipse out, making it a wedge */
export const isPartialEllipseArc = (
  arc: EllipseArc | null | undefined,
): arc is EllipseArc => !!arc && arc.sweep < FULL_TURN - TOLERANCE;

/**
 * The arc with its start within a turn and its sweep within a full one, or
 * `null` when it says nothing: anything malformed, an empty sweep, and the
 * whole ellipse from the default start. (The whole ellipse from another start
 * stays, for the start not to be lost while the sweep is being changed.)
 */
export const normalizeEllipseArc = (
  arc: { start?: unknown; sweep?: unknown } | null | undefined,
): EllipseArc | null => {
  if (
    !arc ||
    typeof arc.start !== "number" ||
    typeof arc.sweep !== "number" ||
    !Number.isFinite(arc.start) ||
    !(arc.sweep > 0)
  ) {
    return null;
  }
  const start = (((arc.start % FULL_TURN) + FULL_TURN) % FULL_TURN) as Radians;
  if (arc.sweep < FULL_TURN - TOLERANCE) {
    return { start, sweep: arc.sweep as Radians };
  }
  return Math.abs(start - DEFAULT_ELLIPSE_ARC_START) < TOLERANCE
    ? null
    : { start, sweep: FULL_TURN as Radians };
};

/** the arc of an ellipse mirrored along the x and/or the y axis */
export const flipEllipseArc = (
  arc: EllipseArc,
  flipX: boolean,
  flipY: boolean,
): EllipseArc | null => {
  let { start } = arc;
  if (flipX) {
    // an angle mirrors to PI - angle, which turns the arc's end into its start
    start = (Math.PI - start - arc.sweep) as Radians;
  }
  if (flipY) {
    start = (-start - arc.sweep) as Radians;
  }
  return normalizeEllipseArc({ start, sweep: arc.sweep });
};

/**
 * Whether the arc takes in an angle (as the arc's angles: clockwise from
 * 3 o'clock, parametric).
 */
export const ellipseArcIncludesAngle = (
  arc: EllipseArc,
  angle: number,
  tolerance = 1e-9,
) => {
  const fromStart = (((angle - arc.start) % FULL_TURN) + FULL_TURN) % FULL_TURN;
  return (
    fromStart <= arc.sweep + tolerance || fromStart >= FULL_TURN - tolerance
  );
};
