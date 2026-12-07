import { pointFrom, pointsEqual } from "@excalidraw/math";

import type { LocalPoint } from "@excalidraw/math";

import type {
  Drawable,
  Options,
  RoughGenerator,
  RoughPoint,
} from "@excalidraw/sloppy";

import { isElbowArrow, isLinearElement } from "./typeChecks";

import type {
  ExcalidrawElement,
  ExcalidrawLinearElement,
  SplitPoint,
} from "./types";

/**
 * Split points flip the transition at a point of an arrow or line to the
 * opposite of the element's edge style. On a round element a split point is a
 * sharp corner where one curve ends and the next one begins; on a sharp
 * element it is a curved point, joining the segments on either side of it
 * into one curve. The element still has a single, continuous `points` array;
 * the split only marks the point.
 *
 * Changing the edge style keeps the splits, so every point's transition flips
 * with it and changing it back restores the element exactly.
 *
 * Only interior points (i.e. neither the first nor the last one) can be split,
 * and only on non-elbow arrows and lines.
 *
 * A split records the marked point's local coordinates next to its index,
 * because `points` and `splitPoints` are independent properties which can be
 * updated on their own: an undo, a remote update or a restored file can bring
 * back a `points` array that a stored index was never recorded against. The
 * coordinates are what a split is anchored to — the same way an elbow arrow's
 * `fixedSegments` are anchored to their `start`/`end` coordinates — so a stale
 * index is re-anchored on read instead of silently marking another corner.
 */

export const canSplitPoints = <T extends ExcalidrawElement>(
  element: T,
): element is T & ExcalidrawLinearElement =>
  isLinearElement(element) && !isElbowArrow(element);

const isInteriorPointIndex = (
  points: readonly LocalPoint[],
  index: number,
): boolean => Number.isInteger(index) && index > 0 && index < points.length - 1;

export const isValidSplitPointIndex = (
  element: ExcalidrawLinearElement,
  index: number,
) => isInteriorPointIndex(element.points, index);

/**
 * The interior point of `points` sharing `point`'s coordinates and sitting
 * closest to `preferredIndex` (duplicated points can share coordinates), or
 * `-1` when the marked point is not part of `points` at all.
 */
const findAnchoredPointIndex = (
  points: readonly LocalPoint[],
  point: LocalPoint,
  preferredIndex: number,
): number => {
  let found = -1;

  for (let index = 1; index < points.length - 1; index++) {
    if (
      pointsEqual(points[index], point) &&
      (found === -1 ||
        Math.abs(index - preferredIndex) < Math.abs(found - preferredIndex))
    ) {
      found = index;
    }
  }

  return found;
};

/**
 * Resolves stored splits against `points`, which may well be a different
 * revision of the array they were recorded against.
 */
const resolveSplitPointIndices = (
  points: readonly LocalPoint[],
  splitPoints: readonly SplitPoint[],
): readonly number[] => {
  const anchored = splitPoints.map(({ point, index }) =>
    isInteriorPointIndex(points, index) && pointsEqual(points[index], point)
      ? index
      : findAnchoredPointIndex(points, point, index),
  );

  // a marked point that is nowhere to be found means the points were moved
  // (a resize, a point drag, ...) rather than reindexed, in which case the
  // stored indices are the better reference — and resolving some splits
  // against the points and the rest against the indices would pair up two
  // revisions of the element
  return anchored.includes(-1)
    ? splitPoints
        .map(({ index }) => index)
        .filter((index) => isInteriorPointIndex(points, index))
    : anchored;
};

const normalizeSplitPoints = (
  splitPoints: readonly SplitPoint[],
  pointsLength: number,
): ExcalidrawLinearElement["splitPoints"] => {
  const byIndex = new Map<number, SplitPoint>();

  for (const splitPoint of splitPoints) {
    if (
      Number.isInteger(splitPoint.index) &&
      splitPoint.index > 0 &&
      splitPoint.index < pointsLength - 1
    ) {
      byIndex.set(splitPoint.index, splitPoint);
    }
  }

  const normalized = Array.from(byIndex.values()).sort(
    (a, b) => a.index - b.index,
  );

  return normalized.length ? normalized : null;
};

/**
 * Anchors split indices on the points they mark.
 */
export const splitPointsFromIndices = (
  points: readonly LocalPoint[],
  indices: readonly number[],
): ExcalidrawLinearElement["splitPoints"] =>
  normalizeSplitPoints(
    indices
      .filter((index) => isInteriorPointIndex(points, index))
      .map((index) => ({ point: points[index], index })),
    points.length,
  );

/**
 * Splits resolved against `points` and re-anchored on the points they ended
 * up marking.
 */
const anchorSplitPointsOn = (
  points: readonly LocalPoint[],
  splitPoints: readonly SplitPoint[],
): ExcalidrawLinearElement["splitPoints"] =>
  splitPointsFromIndices(points, resolveSplitPointIndices(points, splitPoints));

/**
 * The element's splits, resolved against its current points.
 */
const getStoredSplitPoints = (
  element: ExcalidrawElement,
): readonly SplitPoint[] =>
  canSplitPoints(element) && element.splitPoints?.length
    ? anchorSplitPointsOn(element.points, element.splitPoints) ?? []
    : [];

/**
 * Split indices resolved against an explicit `points` array, for the callers
 * measuring points the element does not carry (yet).
 */
export const getSplitPointsFor = (
  element: ExcalidrawElement,
  points: readonly LocalPoint[],
): readonly number[] =>
  canSplitPoints(element) && element.splitPoints?.length
    ? (anchorSplitPointsOn(points, element.splitPoints) ?? []).map(
        ({ index }) => index,
      )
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
 * The indices at which the drawn curve breaks into separate curves, resolved
 * against `points`: the splits of a round element, and every interior point
 * but the splits of a sharp one.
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

const splitPointsEqual = (
  a: ExcalidrawLinearElement["splitPoints"],
  b: ExcalidrawLinearElement["splitPoints"],
): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.length === b.length &&
    a.every(
      (splitPoint, idx) =>
        splitPoint.index === b[idx].index &&
        splitPoint.point[0] === b[idx].point[0] &&
        splitPoint.point[1] === b[idx].point[1],
    ));

/**
 * Re-anchors the stored splits on `nextPoints`, or `undefined` when there is
 * nothing to re-anchor (so the caller can skip the mutation).
 *
 * Only same length updates are handled here: those move the points without
 * changing which point sits at which index (a drag, a resize, a flip, ...).
 * A caller changing the topology owns the split update itself, and anything
 * that bypasses `mutateElement` altogether — history, remote updates — is
 * caught by the anchors on read.
 */
export const reanchorSplitPoints = (
  element: ExcalidrawElement,
  nextPoints: readonly LocalPoint[],
): ExcalidrawLinearElement["splitPoints"] | undefined => {
  if (
    !canSplitPoints(element) ||
    !element.splitPoints?.length ||
    nextPoints.length !== element.points.length
  ) {
    return undefined;
  }

  const next = normalizeSplitPoints(
    getStoredSplitPoints(element).map(({ index }) => ({
      point: nextPoints[index],
      index,
    })),
    nextPoints.length,
  );

  return splitPointsEqual(element.splitPoints, next) ? undefined : next;
};

/**
 * Rebuilds the splits of an untrusted element (a restored file, the
 * programmatic API), accepting both anchored splits and bare point indices.
 */
export const restoreSplitPoints = (
  points: readonly LocalPoint[],
  splitPoints: unknown,
): ExcalidrawLinearElement["splitPoints"] => {
  if (!Array.isArray(splitPoints)) {
    return null;
  }

  const anchored: SplitPoint[] = [];

  for (const splitPoint of splitPoints) {
    if (isInteriorPointIndex(points, splitPoint)) {
      anchored.push({ point: points[splitPoint], index: splitPoint });
    } else if (
      splitPoint &&
      typeof splitPoint === "object" &&
      Number.isInteger(splitPoint.index) &&
      Array.isArray(splitPoint.point) &&
      splitPoint.point.length === 2 &&
      splitPoint.point.every((coord: unknown) => Number.isFinite(coord))
    ) {
      anchored.push({
        point: pointFrom<LocalPoint>(splitPoint.point[0], splitPoint.point[1]),
        index: splitPoint.index,
      });
    }
  }

  return anchorSplitPointsOn(points, anchored);
};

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

  const current = getStoredSplitPoints(element).map(
    (splitPoint) => splitPoint.index,
  );

  return splitPointsFromIndices(
    element.points,
    current.includes(index)
      ? current.filter((idx) => idx !== index)
      : [...current, index],
  );
};

/**
 * Keeps splits on the same points after `count` points have been inserted at
 * `insertIndex`. Only the indices shift; the marked points stay where they
 * are.
 */
export const shiftSplitPointsOnInsert = (
  element: ExcalidrawElement,
  insertIndex: number,
  count = 1,
): ExcalidrawLinearElement["splitPoints"] | undefined => {
  const current = getStoredSplitPoints(element);

  if (!current.length) {
    return undefined;
  }

  return normalizeSplitPoints(
    current.map(({ point, index }) => ({
      point,
      index: index >= insertIndex ? index + count : index,
    })),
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
  const current = getStoredSplitPoints(element);

  if (!current.length || !duplicatedIndices.length) {
    return undefined;
  }

  const duplicated = Array.from(new Set(duplicatedIndices));

  return normalizeSplitPoints(
    current.map(({ point, index }) => ({
      point,
      index: index + duplicated.filter((dupIndex) => dupIndex < index).length,
    })),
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
  const current = getStoredSplitPoints(element);

  if (!current.length) {
    return undefined;
  }

  const deleted = Array.from(new Set(deletedIndices));

  return normalizeSplitPoints(
    current
      .filter(({ index }) => !deleted.includes(index))
      .map(({ point, index }) => ({
        point,
        index: index - deleted.filter((delIndex) => delIndex < index).length,
      })),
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
