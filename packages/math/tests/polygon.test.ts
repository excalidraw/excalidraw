import { pointFrom } from "../src/point";
import {
  convexHull,
  convexPolygonClipByLine,
  convexPolygonClosestPoint,
  polygonArea,
  polygonIsConvex,
  polygonSignedArea,
  simplifyConvexPolygon,
} from "../src/polygon";

import type { GlobalPoint } from "../src/types";

const square: GlobalPoint[] = [
  pointFrom(0, 0),
  pointFrom(10, 0),
  pointFrom(10, 10),
  pointFrom(0, 10),
];

describe("polygonArea", () => {
  it("measures a polygon, whichever way it winds", () => {
    expect(polygonArea(square)).toBe(100);
    expect(polygonArea([...square].reverse())).toBe(100);
  });

  it("ignores a repeated closing vertex", () => {
    expect(polygonArea([...square, square[0]])).toBe(100);
  });

  it("reports the winding direction in the sign", () => {
    expect(polygonSignedArea(square)).toBe(100);
    expect(polygonSignedArea([...square].reverse())).toBe(-100);
  });
});

describe("convexHull", () => {
  it("drops the points inside the hull", () => {
    const hull = convexHull([...square, pointFrom<GlobalPoint>(5, 5)]);

    expect(hull).toHaveLength(4);
    expect(hull).toEqual(expect.arrayContaining(square));
  });

  it("drops collinear points", () => {
    expect(convexHull([...square, pointFrom<GlobalPoint>(5, 0)])).toHaveLength(
      4,
    );
  });

  it("wraps a point cloud whatever order it arrives in", () => {
    const cloud: GlobalPoint[] = Array.from({ length: 30 }, (_, i) =>
      pointFrom(Math.cos(i * 2.4) * 10, Math.sin(i * 2.4) * 10),
    );
    const hull = convexHull(cloud);

    expect(polygonArea(hull)).toBeCloseTo(
      polygonArea(convexHull([...cloud].reverse())),
    );
    // Every point is inside or on the hull it produced.
    expect(polygonArea(hull)).toBeGreaterThan(250);
    expect(polygonArea(hull)).toBeLessThanOrEqual(Math.PI * 100);
  });

  it("returns degenerate input as-is", () => {
    const two = square.slice(0, 2);

    expect(convexHull(two)).toEqual(two);
  });
});

describe("simplifyConvexPolygon", () => {
  const circle = (n: number): GlobalPoint[] =>
    Array.from({ length: n }, (_, i) =>
      pointFrom(
        Math.cos((i * 2 * Math.PI) / n) * 100,
        Math.sin((i * 2 * Math.PI) / n) * 100,
      ),
    );

  it("keeps the corners of a polygon and drops the wobble along its sides", () => {
    // A square whose sides bulge slightly outward, as a hand-drawn one would.
    const wobbly = convexHull([
      ...square,
      pointFrom<GlobalPoint>(5, -0.2),
      pointFrom<GlobalPoint>(10.2, 5),
      pointFrom<GlobalPoint>(5, 10.2),
      pointFrom<GlobalPoint>(-0.2, 5),
    ]);

    expect(simplifyConvexPolygon(wobbly, (25 * Math.PI) / 180)).toHaveLength(4);
  });

  it("spreads an ellipse's turn over many corners", () => {
    const corners = simplifyConvexPolygon(
      convexHull(circle(64)),
      (25 * Math.PI) / 180,
    );

    // A full turn is 360°, emitted in ~25° steps.
    expect(corners.length).toBeGreaterThan(10);
    expect(corners.length).toBeLessThanOrEqual(15);
  });

  it("does not depend on where the hull happens to start", () => {
    const hull = convexHull([
      ...square,
      pointFrom<GlobalPoint>(5, -0.2),
      pointFrom<GlobalPoint>(10.2, 5),
    ]);
    const rotated = [...hull.slice(2), ...hull.slice(0, 2)];

    expect(simplifyConvexPolygon(rotated, (25 * Math.PI) / 180)).toHaveLength(
      simplifyConvexPolygon(hull, (25 * Math.PI) / 180).length,
    );
  });

  it("returns degenerate input as-is", () => {
    const two = square.slice(0, 2);

    expect(simplifyConvexPolygon(two, 0.4)).toEqual(two);
  });
});

describe("polygonIsConvex", () => {
  it("accepts a convex polygon, whichever way it winds", () => {
    expect(polygonIsConvex(square)).toBe(true);
    expect(polygonIsConvex([...square].reverse())).toBe(true);
  });

  it("accepts collinear vertices", () => {
    expect(
      polygonIsConvex([
        pointFrom<GlobalPoint>(0, 0),
        pointFrom<GlobalPoint>(5, 0),
        pointFrom<GlobalPoint>(10, 0),
        pointFrom<GlobalPoint>(10, 10),
        pointFrom<GlobalPoint>(0, 10),
      ]),
    ).toBe(true);
  });

  it("rejects a polygon with a notch", () => {
    expect(
      polygonIsConvex([
        pointFrom<GlobalPoint>(0, 0),
        pointFrom<GlobalPoint>(10, 0),
        pointFrom<GlobalPoint>(5, 5),
        pointFrom<GlobalPoint>(10, 10),
        pointFrom<GlobalPoint>(0, 10),
      ]),
    ).toBe(false);
  });
});

describe("convexPolygonClipByLine", () => {
  // the square winds so that its inside is on the inner side of its edges:
  // that of its left edge, from (0, 10) to (0, 0), is x > 0

  it("keeps the part on the inner side of the line", () => {
    const clipped = convexPolygonClipByLine(
      square,
      pointFrom<GlobalPoint>(5, 10),
      pointFrom<GlobalPoint>(5, 0),
    );

    expect(polygonArea(clipped)).toBeCloseTo(50);
    // (by up to the tolerance, which widens the inner side)
    expect(clipped.every(([x]) => x >= 5 - 1e-3)).toBe(true);
  });

  it("keeps all of the polygon on the inner side", () => {
    expect(
      polygonArea(
        convexPolygonClipByLine(
          square,
          pointFrom<GlobalPoint>(-10, 10),
          pointFrom<GlobalPoint>(-10, 0),
        ),
      ),
    ).toBeCloseTo(100);
  });

  it("leaves nothing of the polygon on the outer side", () => {
    expect(
      convexPolygonClipByLine(
        square,
        pointFrom<GlobalPoint>(20, 10),
        pointFrom<GlobalPoint>(20, 0),
      ),
    ).toEqual([]);
  });

  describe("on the line", () => {
    // the line through (0, 0) and (10, 10), its inner side y > x: slanted, so
    // that where the polygon's edges cross it, a vertex on it and those
    // crossings are within the tolerance of each other on both axes
    const a = pointFrom<GlobalPoint>(-5, -5);
    const b = pointFrom<GlobalPoint>(5, 5);

    it("keeps the vertex of a polygon touching the line", () => {
      const clipped = convexPolygonClipByLine(
        [
          pointFrom<GlobalPoint>(0, 0),
          pointFrom<GlobalPoint>(8, -10),
          pointFrom<GlobalPoint>(10, -8),
        ],
        a,
        b,
      );

      expect(clipped).toHaveLength(1);
      expect(clipped[0][0]).toBeCloseTo(0);
      expect(clipped[0][1]).toBeCloseTo(0);
    });

    it("keeps the ends of a polygon's edge on the line", () => {
      const clipped = convexPolygonClipByLine(
        [
          pointFrom<GlobalPoint>(0, 0),
          pointFrom<GlobalPoint>(5, -5),
          pointFrom<GlobalPoint>(15, 5),
          pointFrom<GlobalPoint>(10, 10),
        ],
        a,
        b,
      );

      expect(clipped).toHaveLength(2);
      const [first, second] = [...clipped].sort((p, q) => p[0] - q[0]);
      expect(first[0]).toBeCloseTo(0);
      expect(first[1]).toBeCloseTo(0);
      expect(second[0]).toBeCloseTo(10);
      expect(second[1]).toBeCloseTo(10);
    });
  });
});

describe("convexPolygonClosestPoint", () => {
  it("leaves a point in the polygon where it is", () => {
    expect(
      convexPolygonClosestPoint(pointFrom<GlobalPoint>(3, 4), square),
    ).toEqual(pointFrom(3, 4));
  });

  it("moves a point outside the polygon onto its outline", () => {
    expect(
      convexPolygonClosestPoint(pointFrom<GlobalPoint>(15, 4), square),
    ).toEqual(pointFrom(10, 4));
    expect(
      convexPolygonClosestPoint(
        pointFrom<GlobalPoint>(-5, -5),
        [...square].reverse(),
      ),
    ).toEqual(pointFrom(0, 0));
  });
});
