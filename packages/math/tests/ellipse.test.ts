import {
  ellipse,
  ellipseDistanceFromPoint,
  ellipseSegmentInterceptPoints,
  ellipseIncludesPoint,
  ellipseTouchesPoint,
  ellipseLineIntersectionPoints,
} from "../src/ellipse";
import { line } from "../src/line";
import { pointFrom } from "../src/point";
import { lineSegment } from "../src/segment";

import type { Ellipse, GlobalPoint } from "../src/types";

describe("point and ellipse", () => {
  it("point on ellipse", () => {
    const target: Ellipse<GlobalPoint> = ellipse(pointFrom(1, 2), 2, 1);
    [
      pointFrom(1, 3),
      pointFrom(1, 1),
      pointFrom(3, 2),
      pointFrom(-1, 2),
    ].forEach((p) => {
      expect(ellipseTouchesPoint(p, target)).toBe(true);
    });
    expect(ellipseTouchesPoint(pointFrom(-0.4, 2.7), target, 0.1)).toBe(true);
    expect(ellipseTouchesPoint(pointFrom(-0.4, 2.71), target, 0.01)).toBe(true);

    expect(ellipseTouchesPoint(pointFrom(2.4, 2.7), target, 0.1)).toBe(true);
    expect(ellipseTouchesPoint(pointFrom(2.4, 2.71), target, 0.01)).toBe(true);

    expect(ellipseTouchesPoint(pointFrom(2, 1.14), target, 0.1)).toBe(true);
    expect(ellipseTouchesPoint(pointFrom(2, 1.14), target, 0.01)).toBe(true);

    expect(ellipseTouchesPoint(pointFrom(0, 1.14), target, 0.1)).toBe(true);
    expect(ellipseTouchesPoint(pointFrom(0, 1.14), target, 0.01)).toBe(true);

    expect(ellipseTouchesPoint(pointFrom(0, 2.8), target)).toBe(false);
    expect(ellipseTouchesPoint(pointFrom(2, 1.2), target)).toBe(false);
  });

  it("point in ellipse", () => {
    const target: Ellipse<GlobalPoint> = ellipse(pointFrom(0, 0), 2, 1);
    [
      pointFrom(0, 1),
      pointFrom(0, -1),
      pointFrom(2, 0),
      pointFrom(-2, 0),
    ].forEach((p) => {
      expect(ellipseIncludesPoint(p, target)).toBe(true);
    });

    expect(ellipseIncludesPoint(pointFrom(-1, 0.8), target)).toBe(true);
    expect(ellipseIncludesPoint(pointFrom(1, -0.8), target)).toBe(true);

    // Point on outline
    expect(ellipseIncludesPoint(pointFrom(2, 0), target)).toBe(true);

    expect(ellipseIncludesPoint(pointFrom(-1, 1), target)).toBe(false);
    expect(ellipseIncludesPoint(pointFrom(-1.4, 0.8), target)).toBe(false);
  });
});

describe("point distance to ellipse outline", () => {
  const center = pointFrom<GlobalPoint>(0, 0);

  it("is the radius at a circle's center", () => {
    const circle = ellipse(center, 100, 100);

    expect(ellipseDistanceFromPoint(center, circle)).toBe(100);
    expect(ellipseDistanceFromPoint(pointFrom(1, 0), circle)).toBe(99);
    expect(ellipseDistanceFromPoint(pointFrom(30, 40), circle)).toBe(50);
  });

  it("treats an ellipse with one zero radius as a line segment", () => {
    const vertical = ellipse(pointFrom<GlobalPoint>(10, 20), 0, 5);
    const horizontal = ellipse(pointFrom<GlobalPoint>(10, 20), 5, 0);

    expect(ellipseDistanceFromPoint(pointFrom(10, 23), vertical)).toBe(0);
    expect(ellipseDistanceFromPoint(pointFrom(13, 24), vertical)).toBe(3);
    expect(ellipseDistanceFromPoint(pointFrom(7, 11), vertical)).toBe(5);
    expect(ellipseDistanceFromPoint(pointFrom(19, 23), horizontal)).toBe(5);
    expect(ellipseTouchesPoint(pointFrom(8, 20), horizontal)).toBe(true);
    expect(ellipseIncludesPoint(pointFrom(5, 20), horizontal)).toBe(true);
    expect(ellipseIncludesPoint(pointFrom(4, 20), horizontal)).toBe(false);
  });

  it("treats an ellipse with two zero radii as a point", () => {
    const point = ellipse(center, 0, 0);

    expect(ellipseIncludesPoint(center, point)).toBe(true);
    expect(ellipseIncludesPoint(pointFrom(1, 0), point)).toBe(false);
    expect(ellipseDistanceFromPoint(pointFrom(3, 4), point)).toBe(5);
  });

  it("measures points on the axes of a non-circular ellipse", () => {
    const wide = ellipse(center, 200, 50);

    // closest to the top/bottom of the outline, not to the long axis
    expect(ellipseDistanceFromPoint(center, wide)).toBeCloseTo(50);
    expect(ellipseDistanceFromPoint(pointFrom(10, 0), wide)).toBeCloseTo(
      49.93,
      1,
    );
    expect(ellipseDistanceFromPoint(pointFrom(-150, 0), wide)).toBeCloseTo(
      31.62,
      1,
    );
    expect(ellipseDistanceFromPoint(pointFrom(0, 10), wide)).toBeCloseTo(40);
    expect(ellipseDistanceFromPoint(pointFrom(250, 0), wide)).toBeCloseTo(50);
  });
});

describe("segment and ellipse", () => {
  it("detects outside segment", () => {
    const e = ellipse(pointFrom(0, 0), 2, 2);

    expect(
      ellipseSegmentInterceptPoints(
        e,
        lineSegment<GlobalPoint>(pointFrom(-100, 0), pointFrom(-10, 0)),
      ),
    ).toEqual([]);
    expect(
      ellipseSegmentInterceptPoints(
        e,
        lineSegment<GlobalPoint>(pointFrom(-10, 0), pointFrom(10, 0)),
      ),
    ).toEqual([pointFrom(-2, 0), pointFrom(2, 0)]);
    expect(
      ellipseSegmentInterceptPoints(
        e,
        lineSegment<GlobalPoint>(pointFrom(-10, -2), pointFrom(10, -2)),
      ),
    ).toEqual([pointFrom(0, -2)]);
    expect(
      ellipseSegmentInterceptPoints(
        e,
        lineSegment<GlobalPoint>(pointFrom(0, -1), pointFrom(0, 1)),
      ),
    ).toEqual([]);
  });
});

describe("line and ellipse", () => {
  const e = ellipse(pointFrom(0, 0), 2, 2);

  it("detects outside line", () => {
    expect(
      ellipseLineIntersectionPoints(
        e,
        line<GlobalPoint>(pointFrom(-10, -10), pointFrom(10, -10)),
      ),
    ).toEqual([]);
  });
  it("detects line intersecting ellipse", () => {
    expect(
      ellipseLineIntersectionPoints(
        e,
        line<GlobalPoint>(pointFrom(0, -1), pointFrom(0, 1)),
      ),
    ).toEqual([pointFrom(0, 2), pointFrom(0, -2)]);
    expect(
      ellipseLineIntersectionPoints(
        e,
        line<GlobalPoint>(pointFrom(-100, 0), pointFrom(-10, 0)),
      ).map(([x, y]) => pointFrom(Math.round(x), Math.round(y))),
    ).toEqual([pointFrom(2, 0), pointFrom(-2, 0)]);
  });
  it("detects line touching ellipse", () => {
    expect(
      ellipseLineIntersectionPoints(
        e,
        line<GlobalPoint>(pointFrom(-2, -2), pointFrom(2, -2)),
      ),
    ).toEqual([pointFrom(0, -2)]);
  });
});
