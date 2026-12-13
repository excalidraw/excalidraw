import { isTestEnv } from "@excalidraw/common";

import type { LocalPoint } from "@excalidraw/math";

import type {
  Drawable,
  Options,
  RoughGenerator,
  RoughPoint,
} from "@excalidraw/sloppy";

import { isElbowArrow, isLinearElement } from "./typeChecks";

import type { ExcalidrawElement, ExcalidrawLinearElement } from "./types";

/**
 * Split points flip the transition at a point of an arrow or line to the
 * opposite of the element's edge style. On a round element a split point is a
 * sharp corner where one curve ends and the next one begins; on a sharp
 * element it is a curved point, joining the segments on either side of it
 * into one curve. The element still has a single, continuous `points` array;
 * the split only marks the point.
 *
 * Picking an edge style applies it to every point, which removes the splits.
 *
 * Only interior points (i.e. neither the first nor the last one) can be split,
 * and only on non-elbow arrows and lines.
 *
 * A split is just the index of the point it marks, which only means something
 * against the `points` revision it was recorded with. So the two properties
 * are kept in lockstep rather than reconciled after the fact:
 *
 * - code changing which point sits at which index (inserting, deleting or
 *   duplicating points) updates the splits along with the points, see the
 *   `shiftSplitPointsOn*` helpers, and `mutateElement` reports a points
 *   update which would leave a split on another point
 * - history records `points` and `splitPoints` together whenever either one
 *   changes, so undo and redo always restore a matching pair
 * - remote updates replace whole elements, and restore only drops indices
 *   which aren't valid
 *
 * Indices which aren't interior points of the current `points` are ignored on
 * read.
 */

export const canSplitPoints = <T extends ExcalidrawElement>(
  element: T,
): element is T & ExcalidrawLinearElement =>
  isLinearElement(element) && !isElbowArrow(element);

const isInteriorPointIndex = (
  pointsLength: number,
  index: unknown,
): index is number =>
  Number.isInteger(index) &&
  (index as number) > 0 &&
  (index as number) < pointsLength - 1;

export const isValidSplitPointIndex = (
  element: ExcalidrawLinearElement,
  index: number,
) => isInteriorPointIndex(element.points.length, index);

/**
 * The interior indices of a `pointsLength` long element among `indices`,
 * sorted and deduplicated, or `null` when none is left.
 */
const normalizeSplitPoints = (
  indices: readonly unknown[],
  pointsLength: number,
): ExcalidrawLinearElement["splitPoints"] => {
  const normalized = Array.from(
    new Set(
      indices.filter((index): index is number =>
        isInteriorPointIndex(pointsLength, index),
      ),
    ),
  ).sort((a, b) => a - b);

  return normalized.length ? normalized : null;
};

/**
 * The element's splits which are valid on `points`, for the callers
 * measuring points the element does not carry (yet).
 */
export const getSplitPointsFor = (
  element: ExcalidrawElement,
  points: readonly LocalPoint[],
): readonly number[] =>
  canSplitPoints(element) && element.splitPoints?.length
    ? normalizeSplitPoints(element.splitPoints, points.length) ?? []
    : [];

export const getSplitPoints = (element: ExcalidrawElement): readonly number[] =>
  canSplitPoints(element) ? getSplitPointsFor(element, element.points) : [];

export const isSplitPoint = (element: ExcalidrawElement, index: number) =>
  getSplitPoints(element).includes(index);

/**
 * Whether the element, drawn through `points`, has any curve in it: a round
 * element always does, a sharp one only around its split (curved) points.
 */
export const hasCurvedSegments = (
  element: ExcalidrawLinearElement,
  points: readonly LocalPoint[] = element.points,
): boolean =>
  !isElbowArrow(element) &&
  (!!element.roundness || getSplitPointsFor(element, points).length > 0);

/**
 * The indices at which the drawn curve breaks into separate curves: the
 * splits of a round element, and every interior point but the splits of a
 * sharp one.
 */
export const getCurveBreaksFor = (
  element: ExcalidrawElement,
  points: readonly LocalPoint[],
): readonly number[] => {
  const splitPoints = getSplitPointsFor(element, points);

  if (element.roundness) {
    return splitPoints;
  }

  const breaks: number[] = [];

  for (let index = 1; index < points.length - 1; index++) {
    if (!splitPoints.includes(index)) {
      breaks.push(index);
    }
  }

  return breaks;
};

export const getCurveBreaks = (element: ExcalidrawLinearElement) =>
  getCurveBreaksFor(element, element.points);

/**
 * The points a line or arrow doesn't curve through, whichever its edge style:
 * the points it turns a corner at, and either end of it when the segment
 * leaving that end is straight. (The only segment of a round element of two
 * points is one it would curve along, were there more of them.)
 *
 * Elbow arrows have none: they only ever turn corners.
 */
export const getSharpPoints = (
  element: ExcalidrawLinearElement,
): readonly number[] => {
  if (!canSplitPoints(element)) {
    return [];
  }

  const breaks = getCurveBreaks(element);
  const lastIndex = element.points.length - 1;
  // a segment is straight when it runs between two points the curve breaks at
  const isStraightEnd = (neighborIndex: number) =>
    lastIndex === 1 ? !element.roundness : breaks.includes(neighborIndex);

  return [
    ...(isStraightEnd(1) ? [0] : []),
    ...breaks,
    ...(isStraightEnd(lastIndex - 1) ? [lastIndex] : []),
  ];
};

/**
 * Reports a `points` update which changes the number of points without
 * updating the splits, unless every split point is still the very same point
 * tuple at the same index (as when points are only appended, or removed after
 * the last split). Such an update has most likely shifted a split onto
 * another point: the caller has to pass the shifted `splitPoints` along.
 */
export const validateSplitPointsOnPointsUpdate = (
  element: ExcalidrawElement,
  nextPoints: readonly LocalPoint[],
) => {
  if (
    !canSplitPoints(element) ||
    !element.splitPoints?.length ||
    nextPoints.length === element.points.length ||
    element.splitPoints.every(
      (index) => nextPoints[index] === element.points[index],
    )
  ) {
    return;
  }

  const message = `Element "${element.id}" changed its number of points without updating its split points`;

  if (isTestEnv()) {
    throw new Error(message);
  }

  console.error(message);
};

/**
 * Sanitizes untrusted splits against `points`: those of a restored element,
 * and those passed to `newLinearElement`/`newArrowElement` (e.g. from
 * `convertToExcalidrawElements` skeletons).
 */
export const restoreSplitPoints = (
  points: readonly LocalPoint[],
  splitPoints: unknown,
): ExcalidrawLinearElement["splitPoints"] =>
  Array.isArray(splitPoints)
    ? normalizeSplitPoints(
        splitPoints.map((splitPoint) =>
          // splits used to be stored as `{ index, point }` objects
          splitPoint && typeof splitPoint === "object"
            ? (splitPoint as { index?: unknown }).index
            : splitPoint,
        ),
        points.length,
      )
    : null;

/**
 * Returns the next `splitPoints` value with `index` toggled, or `undefined` if
 * the point cannot be split (so the caller can skip the mutation).
 */
export const toggleSplitPoint = (
  element: ExcalidrawLinearElement,
  index: number,
): ExcalidrawLinearElement["splitPoints"] | undefined => {
  if (!canSplitPoints(element) || !isValidSplitPointIndex(element, index)) {
    return undefined;
  }

  const current = getSplitPoints(element);

  return normalizeSplitPoints(
    current.includes(index)
      ? current.filter((idx) => idx !== index)
      : [...current, index],
    element.points.length,
  );
};

/**
 * Keeps splits on the same points after `count` points have been inserted at
 * `insertIndex`.
 */
export const shiftSplitPointsOnInsert = (
  element: ExcalidrawElement,
  insertIndex: number,
  count = 1,
): ExcalidrawLinearElement["splitPoints"] | undefined => {
  const current = getSplitPoints(element);

  if (!current.length) {
    return undefined;
  }

  return normalizeSplitPoints(
    current.map((index) => (index >= insertIndex ? index + count : index)),
    (element as ExcalidrawLinearElement).points.length + count,
  );
};

/**
 * Keeps splits on the same points after a copy of each point in
 * `duplicatedIndices` has been inserted directly after it (as `Cmd+D` does in
 * the line editor). A split on a duplicated point stays on the original.
 */
export const shiftSplitPointsOnDuplicate = (
  element: ExcalidrawElement,
  duplicatedIndices: readonly number[],
): ExcalidrawLinearElement["splitPoints"] | undefined => {
  const current = getSplitPoints(element);

  if (!current.length || !duplicatedIndices.length) {
    return undefined;
  }

  const duplicated = Array.from(new Set(duplicatedIndices));

  return normalizeSplitPoints(
    current.map(
      (index) =>
        index + duplicated.filter((dupIndex) => dupIndex < index).length,
    ),
    (element as ExcalidrawLinearElement).points.length + duplicated.length,
  );
};

/**
 * Keeps splits on the same points after the points at `deletedIndices` have
 * been removed. Splits on deleted points are dropped.
 */
export const shiftSplitPointsOnDelete = (
  element: ExcalidrawElement,
  deletedIndices: readonly number[],
): ExcalidrawLinearElement["splitPoints"] | undefined => {
  const current = getSplitPoints(element);

  if (!current.length) {
    return undefined;
  }

  const deleted = Array.from(new Set(deletedIndices));

  return normalizeSplitPoints(
    current
      .filter((index) => !deleted.includes(index))
      .map(
        (index) =>
          index - deleted.filter((delIndex) => delIndex < index).length,
      ),
    (element as ExcalidrawLinearElement).points.length - deleted.length,
  );
};

/**
 * Splits `points` into overlapping groups — the split point is both the last
 * point of the preceding group and the first point of the following one, so
 * the resulting curves meet exactly at that point.
 */
export const getSplitPointGroups = <P>(
  points: readonly P[],
  splitPoints: readonly number[],
): readonly (readonly P[])[] => {
  if (!splitPoints.length || points.length < 3) {
    return [points];
  }

  const groups: P[][] = [];
  let start = 0;

  for (const index of splitPoints) {
    if (index <= start || index >= points.length - 1) {
      continue;
    }

    groups.push(points.slice(start, index + 1));
    start = index;
  }

  groups.push(points.slice(start));

  return groups;
};

/**
 * Draws the element's curves — one per split group — as a single continuous
 * stroke meeting in a corner at every break, so a split element is one shape
 * for rendering, bounds and hit-testing alike. A group of two points is a
 * straight line.
 */
export const generateSplitCurves = <P extends readonly [number, number]>(
  generator: RoughGenerator,
  points: readonly P[],
  splitPoints: readonly number[],
  options: Options,
): Drawable => {
  const groups = getSplitPointGroups(points, splitPoints);

  return generator.curve(
    // SAFETY: point pairs are finite [x, y] numbers, exactly the shape
    // rough.js consumes; the cast only drops readonly
    (groups.length === 1 ? points : groups) as unknown as
      | RoughPoint[]
      | RoughPoint[][],
    options,
  );
};
