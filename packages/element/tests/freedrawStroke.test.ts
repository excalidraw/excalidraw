import { pointFrom, polygonIncludesPointNonZero } from "@excalidraw/math";

import type { GlobalPoint } from "@excalidraw/math";

import {
  getDistanceToStroke,
  getStrokeCenterline,
  getStrokeContours,
  getStrokePolygons,
  getStrokeSvgPath,
} from "../src/freedrawStroke";

type Points = [x: number, y: number][];

const variable = {
  size: 4.25,
  streamline: 0.5,
  smoothing: "fitted",
  pressures: null,
} as const;

/** deterministic numbers between 0 and 1 */
const createRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const createScribble = (random: () => number): Points => {
  const points: Points = [[0, 0]];
  let angle = 0;
  for (let i = 0; i < 40; i++) {
    angle += (random() - 0.5) * 2 * Math.PI;
    const step = random() * 8;
    const [x, y] = points[points.length - 1];
    points.push([x + step * Math.cos(angle), y + step * Math.sin(angle)]);
  }
  return points;
};

describe("freedraw stroke", () => {
  it("leaves no holes in the ink, however sharp the turns", () => {
    const random = createRandom(1);

    for (let i = 0; i < 100; i++) {
      const points = createScribble(random);
      const centerline = getStrokeCenterline(points, {
        ...variable,
        pressures: points.map(() => random()),
      });
      const polygons = getStrokePolygons(getStrokeContours(centerline)).map(
        (polygon) => polygon.map(([x, y]) => pointFrom<GlobalPoint>(x, y)),
      );

      for (const { x, y } of centerline) {
        // the contours are filled as one path, but wound the same way each of
        // them can only add ink
        expect(
          polygons.some((polygon) =>
            polygonIncludesPointNonZero(pointFrom<GlobalPoint>(x, y), polygon),
          ),
        ).toBe(true);
      }
    }
  });

  it("keeps corners and reaches the release point", () => {
    const zigzag: Points = [];
    for (const [fromX, fromY, toX, toY] of [
      [0, 0, 30, 0],
      [30, 0, 0, 30],
    ]) {
      for (let i = zigzag.length ? 1 : 0; i <= 6; i++) {
        zigzag.push([
          fromX + ((toX - fromX) * i) / 6,
          fromY + ((toY - fromY) * i) / 6,
        ]);
      }
    }
    const centerline = getStrokeCenterline(zigzag, {
      radius: 1.4,
      streamline: 0.5,
      smoothing: "fitted",
      pressures: null,
    });

    expect(getDistanceToStroke(centerline, [30, 0])).toBe(0);
    expect(getDistanceToStroke(centerline, [0, 30])).toBe(0);
  });

  it("draws round loops with a mouse, without making them smaller", () => {
    const random = createRandom(3);
    const radius = 100;
    const points: Points = [];
    // a mouse reports whole pixels, and not as often as the screen is updated:
    // one or two reports per point
    for (let report = 0; report < 75; report += report % 3 ? 2 : 1) {
      const angle = report * 0.08;
      const jitter = () => (random() - 0.5) * 1.5;
      points.push([
        Math.round(radius * Math.cos(angle) + jitter()),
        Math.round(radius * Math.sin(angle) + jitter()),
      ]);
    }
    const centerline = getStrokeCenterline(points, {
      radius: 1.4,
      streamline: 0.5,
      smoothing: "fitted",
      pressures: null,
    });

    // goes around the center rather than in straight pieces: how much the
    // direction is off, on average along the way (RMS)
    let length = 0;
    let slants = 0;
    let radii = 0;
    const middle = centerline.slice(15, -15);
    for (let i = 1; i < middle.length; i++) {
      const { x, y } = middle[i];
      const dx = x - middle[i - 1].x;
      const dy = y - middle[i - 1].y;
      const step = Math.hypot(dx, dy);
      const slant = Math.asin((x * dx + y * dy) / (Math.hypot(x, y) * step));
      length += step;
      slants += slant * slant * step;
      radii += Math.hypot(x, y) * step;
    }
    expect((Math.sqrt(slants / length) * 180) / Math.PI).toBeLessThan(3);
    expect(Math.abs(radii / length - radius)).toBeLessThan(1);
  });

  it("keeps a zigzag with a single point per turn", () => {
    const points = Array.from({ length: 21 }, (_, i): [number, number] => [
      i * 8,
      (i % 2) * 20,
    ]);
    const centerline = getStrokeCenterline(points, {
      radius: 1.4,
      streamline: 0.5,
      smoothing: "fitted",
      pressures: null,
    });

    for (const point of points) {
      expect(getDistanceToStroke(centerline, point)).toBe(0);
    }
  });

  it("smooths out the pixel steps of a stroke drawn zoomed out", () => {
    // a straight line at 10% zoom, in whole screen pixels
    const points = Array.from({ length: 60 }, (_, i): [number, number] => [
      i * 10,
      Math.round(i / 3) * 10,
    ]);
    const centerline = getStrokeCenterline(points, {
      radius: 1.4,
      streamline: 0.5,
      smoothing: "fitted",
      pressures: null,
    });

    const getMaxDeviation = (path: { x: number; y: number }[]) =>
      Math.max(...path.map(({ x, y }) => Math.abs(y - x / 3)));
    expect(
      getMaxDeviation(centerline.filter(({ x }) => x > 50 && x < 540)),
    ).toBeLessThan(getMaxDeviation(points.map(([x, y]) => ({ x, y }))) / 2);
  });

  it("keeps a start that turns right away", () => {
    // the top of a small "s", as an Apple Pencil reported it: the first move
    // comes late, so there is a single point before the turn
    const points: Points = [
      [0, 0],
      [-1.31, 0.75],
      [-1.5, 1.31],
      [-1.31, 1.68],
      [-0.37, 2.06],
      [0.94, 2.43],
      [2.06, 3.18],
      [2.43, 4.31],
      [2.25, 5.62],
    ];
    const centerline = getStrokeCenterline(points, {
      size: 2.125,
      streamline: 0.2,
      smoothing: "fitted",
      pressures: points.map(() => 0.15),
    });

    expect(centerline[0]).toMatchObject({ x: 0, y: 0 });
  });

  it("leaves no knobs where a pen lands and lifts", () => {
    // the stem of a small "t", as an Apple Pencil reported it: it goes back
    // for a bit where it lands, and again where it lifts
    const points: Points = [
      [0, 0],
      [-0.82, -0.82],
      [-0.82, -1.1],
      [-0.27, -0.55],
      [1.37, 1.37],
      [3.57, 3.85],
      [5.5, 6.32],
      [6.04, 7.42],
      [5.5, 7.15],
    ];
    const centerline = getStrokeCenterline(points, {
      size: 2.125,
      streamline: 0.2,
      smoothing: "fitted",
      pressures: [0.08, 0.05, 0.06, 0.1, 0.12, 0.12, 0.11, 0.08, 0],
    });

    // starts and ends where the pen did, and never turns back on the way
    expect(centerline[0]).toMatchObject({ x: 0, y: 0 });
    expect(centerline[centerline.length - 1]).toMatchObject({
      x: 5.5,
      y: 7.15,
    });
    for (let i = 1; i < centerline.length; i++) {
      expect(centerline[i].y).toBeGreaterThan(centerline[i - 1].y);
    }
  });

  it("draws a dot for a tap during which the pen moved a little", () => {
    // the dot of an "i"
    const points: Points = [
      [0, 0],
      [-0.55, -0.27],
      [-0.82, -0.27],
      [-1.1, 0],
      [-0.82, 1.1],
      [-0.55, 1.1],
      [-0.27, 1.65],
    ];

    expect(
      getStrokeCenterline(points, {
        size: 2.125,
        streamline: 0.2,
        smoothing: "fitted",
        pressures: points.map(() => 0.08),
      }),
    ).toHaveLength(1);
  });

  it("doesn't take a turn next to the start for a corner", () => {
    const points: Points = [
      [0, 0],
      [-14, -4],
      [-24, 15],
      [-26, 31],
      [-26, 50],
      [-24, 68],
    ];
    const [, turn] = points;
    const centerline = getStrokeCenterline(points, {
      radius: 1.4,
      streamline: 0.2,
      smoothing: "fitted",
      pressures: null,
    });

    const getTurnAt = (i: number) => {
      const [a, b, c] = centerline.slice(i - 1, i + 2);
      return Math.abs(
        Math.atan2(
          (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x),
          (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y),
        ),
      );
    };
    const near = centerline.flatMap(({ x, y }, i) =>
      i > 0 &&
      i < centerline.length - 1 &&
      Math.hypot(x - turn[0], y - turn[1]) < 5
        ? [getTurnAt(i)]
        : [],
    );
    // the stroke bends over several steps rather than at a single one
    expect(near.length).toBeGreaterThan(3);
    expect(Math.max(...near)).toBeLessThan(Math.PI / 4);
  });

  it("doesn't get thinner when a pen reports a pressure above 1", () => {
    const points: Points = [
      [0, 0],
      [10, 0],
      [20, 0],
      [30, 0],
    ];
    const getRadii = (pressure: number) =>
      getStrokeCenterline(points, {
        ...variable,
        pressures: points.map(() => pressure),
      }).map(({ r }) => r);

    expect(getRadii(4.5)).toEqual(getRadii(1));
  });

  it("writes coordinates next to zero as numbers without an exponent", () => {
    const path = getStrokeSvgPath(
      getStrokeContours(
        getStrokeCenterline(
          [
            [0, 0],
            [0, 10],
            [1e-9, 20],
          ],
          variable,
        ),
      ),
    );

    expect(path).toMatch(/^M/);
    expect(path).not.toMatch(/e|NaN|-0(?!\.)/);
  });

  it("keeps the shape of strokes from before `smoothing`", () => {
    const points: Points = [
      [0, 0],
      [10, 0],
      [20, 0],
      [20, 10],
      [20, 20],
    ];
    const getEnd = (options: { radius: number } | { size: number }) => {
      const centerline = getStrokeCenterline(points, {
        streamline: 0.5,
        smoothing: "trailing",
        pressures: null,
        ...options,
      });
      const { x, y } = centerline[centerline.length - 1];
      // the corner is cut off
      expect(getDistanceToStroke(centerline, [20, 0])).toBeGreaterThan(2);
      return [x, y];
    };

    // constant width trails behind the pointer, variable width reaches it
    expect(getEnd({ radius: 1.4 })).toEqual([18.125, 12.5]);
    expect(getEnd({ size: 2 })).toEqual([20, 20]);
  });

  it("draws a dot for a single point", () => {
    expect(
      getStrokeSvgPath(
        getStrokeContours(getStrokeCenterline([[5, 5]], variable)),
      ),
    ).toMatch(/^M.*A.*A.*Z$/);
  });
});
