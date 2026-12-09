// Ported from points-on-curve@0.2.0 (src/curve-to-bezier.ts): https://github.com/pshihn/bezier-points
// MIT License, Copyright (c) 2020 Preet Shihn. See LICENSE.

import type { Point } from "./pointsOnCurve";

function clone(p: Point): Point {
  return [...p] as Point;
}

/**
 * @param throughEveryPoint a curve of exactly three points comes out as a
 * single bezier that only bends towards the middle one, unlike the curve
 * drawn for them (and unlike any longer curve). Pass `true` for the curve
 * through all three.
 */
export function curveToBezier(
  pointsIn: Point[],
  curveTightness = 0,
  throughEveryPoint = false,
): Point[] {
  const len = pointsIn.length;
  if (len < 3) {
    throw new Error("A curve must have at least three points.");
  }
  const out: Point[] = [];
  if (len === 3 && !throughEveryPoint) {
    out.push(
      clone(pointsIn[0]),
      clone(pointsIn[1]),
      clone(pointsIn[2]),
      clone(pointsIn[2]),
    );
  } else {
    const points: Point[] = [];
    points.push(pointsIn[0], pointsIn[0]);
    for (let i = 1; i < pointsIn.length; i++) {
      points.push(pointsIn[i]);
      if (i === pointsIn.length - 1) {
        points.push(pointsIn[i]);
      }
    }
    const b: Point[] = [];
    const s = 1 - curveTightness;
    out.push(clone(points[0]));
    for (let i = 1; i + 2 < points.length; i++) {
      const cachedVertArray = points[i];
      b[0] = [cachedVertArray[0], cachedVertArray[1]];
      b[1] = [
        cachedVertArray[0] + (s * points[i + 1][0] - s * points[i - 1][0]) / 6,
        cachedVertArray[1] + (s * points[i + 1][1] - s * points[i - 1][1]) / 6,
      ];
      b[2] = [
        points[i + 1][0] + (s * points[i][0] - s * points[i + 2][0]) / 6,
        points[i + 1][1] + (s * points[i][1] - s * points[i + 2][1]) / 6,
      ];
      b[3] = [points[i + 1][0], points[i + 1][1]];
      out.push(b[1], b[2], b[3]);
    }
  }
  return out;
}
