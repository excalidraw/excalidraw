import { getSizeFromPoints } from "@excalidraw/common";
import {
  bezierEquation,
  curveCatmullRomCubicApproxPoints,
  pointFrom,
  pointRotateRads,
  type GlobalPoint,
  type LocalPoint,
  type Radians,
} from "@excalidraw/math";

import { getElementAbsoluteCoords } from "./bounds";
import {
  isElbowArrow,
  isFreeDrawElement,
  isLinearElement,
  isTextElement,
} from "./typeChecks";

import type {
  ElementsMap,
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
  ExcalidrawLinearElement,
  ExcalidrawTextElement,
} from "./types";

/** Copies of text being typed out, with how many characters show. */
const typedTextLengths = new WeakMap<ExcalidrawTextElement, number>();

/**
 * How many characters of the text show, if it's a copy being typed out (see
 * {@link getPartlyDrawnElement}); the rest of each line stays where it would
 * be, so lines don't shift as they're typed.
 */
export const getTypedTextLength = (element: ExcalidrawTextElement) =>
  typedTextLengths.get(element);

/** Samples per curved segment, for measuring and splitting it. */
const CURVE_STEPS = 16;

const getLength = (points: readonly LocalPoint[]) => {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(
      points[i][0] - points[i - 1][0],
      points[i][1] - points[i - 1][1],
    );
  }
  return length;
};

/** The point `distance` along the polyline (its last point past its end). */
const getPointAlong = (points: readonly LocalPoint[], distance: number) => {
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const length = Math.hypot(x1 - x0, y1 - y0);
    if (walked + length >= distance) {
      const t = length ? (distance - walked) / length : 1;
      return pointFrom<LocalPoint>(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
    }
    walked += length;
  }
  return points[points.length - 1];
};

/**
 * The points of a stroke drawn `progress` of the way along it: the points it
 * has passed and where it has got to, with each point's share of the
 * segment it ends (for interpolating per-point values like pressure).
 */
const trimStroke = (
  points: readonly LocalPoint[],
  progress: number,
  isCurved: boolean,
) => {
  // a round line's segments sampled along its curve, the way it's drawn
  const curves = isCurved
    ? curveCatmullRomCubicApproxPoints([...points])
    : undefined;
  const segments = points
    .slice(1)
    .map((_, index) =>
      curves
        ? Array.from({ length: CURVE_STEPS + 1 }, (_, step) =>
            bezierEquation(curves[index], step / CURVE_STEPS),
          )
        : [points[index], points[index + 1]],
    );
  const lengths = segments.map(getLength);
  let remaining = progress * lengths.reduce((sum, length) => sum + length, 0);
  const trimmed: LocalPoint[] = [points[0]];
  for (const [index, segment] of segments.entries()) {
    if (remaining <= lengths[index]) {
      trimmed.push(getPointAlong(segment, remaining));
      return {
        points: trimmed,
        lastShare: lengths[index] ? remaining / lengths[index] : 1,
      };
    }
    trimmed.push(points[index + 1]);
    remaining -= lengths[index];
  }
  return { points: trimmed, lastShare: 1 };
};

/**
 * A copy of the stroke with `points` (local to the element) in place of its
 * own. A turned element turns about the center of its points, which moves as
 * they change, so its points are turned into place instead.
 */
const withPoints = <
  TElement extends ExcalidrawLinearElement | ExcalidrawFreeDrawElement,
>(
  element: TElement,
  points: readonly LocalPoint[],
  elementsMap: ElementsMap,
): TElement => {
  let origin = { x: element.x, y: element.y };
  let placed = points;
  if (element.angle) {
    const [, , , , cx, cy] = getElementAbsoluteCoords(element, elementsMap);
    const center = pointFrom<GlobalPoint>(cx, cy);
    const turned = points.map(([x, y]) =>
      pointRotateRads(
        pointFrom<GlobalPoint>(element.x + x, element.y + y),
        center,
        element.angle,
      ),
    );
    origin = { x: turned[0][0], y: turned[0][1] };
    placed = turned.map(([x, y]) =>
      pointFrom<LocalPoint>(x - origin.x, y - origin.y),
    );
  }
  return {
    ...element,
    ...origin,
    ...getSizeFromPoints(placed),
    angle: 0 as Radians,
    points: placed,
  };
};

/**
 * A copy of the element drawn `progress` (0..1) of the way, for rendering:
 * lines, arrows and freedraw strokes up to that far along their path (an
 * arrowhead at where the stroke has got to), and text with that share of its
 * characters typed out. Null while none of it shows yet. Other elements, and
 * any element at 1, are returned as they are.
 */
export const getPartlyDrawnElement = <TElement extends ExcalidrawElement>(
  element: TElement,
  progress: number,
  elementsMap: ElementsMap,
): TElement | null => {
  if (progress >= 1) {
    return element;
  }
  if (isTextElement(element)) {
    const length = [...element.text.replace(/\r?\n/g, "")].length;
    const typed = Math.floor(progress * length);
    if (typed <= 0) {
      return null;
    }
    const copy = { ...element };
    typedTextLengths.set(copy, typed);
    return copy;
  }
  if (
    (!isLinearElement(element) && !isFreeDrawElement(element)) ||
    element.points.length < 2
  ) {
    return element;
  }
  if (progress <= 0) {
    return null;
  }
  const isCurved =
    isLinearElement(element) && !!element.roundness && !isElbowArrow(element);
  const { points, lastShare } = trimStroke(element.points, progress, isCurved);
  const copy = withPoints(element, points, elementsMap);
  if (isFreeDrawElement(element) && element.pressures.length) {
    const { pressures } = element;
    const last = points.length - 1;
    const before = pressures[last - 1] ?? 0.5;
    const after = pressures[last] ?? before;
    return {
      ...copy,
      pressures: [
        ...pressures.slice(0, last),
        before + (after - before) * lastShare,
      ],
    };
  }
  return copy;
};
