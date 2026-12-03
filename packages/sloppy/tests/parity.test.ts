// The port must produce exactly what roughjs 4.6.4 produces for the same
// seed and options: every existing drawing's look depends on the exact
// sequence of random draws. Remove this test (in favour of snapshots) once we
// deliberately change the output.
//
// Each side gets its own copy of the input points (roughjs's pattern fills
// rotate a polygon's points in place and back, which leaves float drift in
// them) and the same `Math.random` sequence (the dots filler, and the hachure
// skip offset when no seeded randomizer exists yet, call it).

import { RoughCanvas as UpstreamCanvas } from "roughjs/bin/canvas";
import { RoughGenerator as UpstreamGenerator } from "roughjs/bin/generator";
import { RoughSVG as UpstreamSVG } from "roughjs/bin/svg";

import { Random } from "@excalidraw/math";

import { RoughCanvas, RoughGenerator, RoughSVG } from "../src";

import type { Drawable, Options, RoughPoint } from "../src";

type Shape = {
  name: string;
  draw: (generator: RoughGenerator, options: Options) => Drawable;
};

const random = new Random(42);
const num = (min: number, max: number) => min + random.next() * (max - min);
const points = (count: number, size: number): RoughPoint[] =>
  Array.from({ length: count }, () => [num(-size, size), num(-size, size)]);

const copy = (pts: RoughPoint[]) => pts.map(([x, y]): RoughPoint => [x, y]);

let mathRandom = new Random(99);

/** runs `fn` with `Math.random` restarted at a fixed sequence */
const isolated = <T>(fn: () => T): T => {
  mathRandom = new Random(99);
  return fn();
};

const PATH_POINTS = points(6, 150);
const POLYGON_POINTS = points(7, 150);
const CURVE_POINTS_2 = points(2, 100);
const CURVE_POINTS_3 = points(3, 100);
const CURVE_POINTS_12 = points(12, 200);

const SHAPES: Shape[] = [
  {
    name: "line",
    draw: (g, o) => g.line(0, 0, 120, 40, o),
  },
  {
    name: "long line",
    draw: (g, o) => g.line(-300, 10, 400, 380, o),
  },
  {
    name: "rectangle",
    draw: (g, o) => g.rectangle(10, 20, 200, 120, o),
  },
  {
    // a cross-hatch scan line lands on a boundary here, so float drift in
    // the points between the two passes changes the number of hachure lines
    name: "rectangle on a scan-line boundary",
    draw: (g, o) => g.rectangle(0, 0, 10, 33.7075484089997, o),
  },
  {
    name: "negative rectangle",
    draw: (g, o) => g.rectangle(10, 20, -80, -60, o),
  },
  {
    name: "ellipse",
    draw: (g, o) => g.ellipse(100, 60, 200, 120, o),
  },
  {
    name: "large ellipse",
    draw: (g, o) => g.ellipse(0, 0, 900, 300, o),
  },
  {
    name: "circle",
    draw: (g, o) => g.circle(50, 50, 80, o),
  },
  {
    name: "linearPath",
    draw: (g, o) => g.linearPath(copy(PATH_POINTS), o),
  },
  {
    name: "polygon",
    draw: (g, o) => g.polygon(copy(POLYGON_POINTS), o),
  },
  {
    name: "curve (2 points)",
    draw: (g, o) => g.curve(copy(CURVE_POINTS_2), o),
  },
  {
    name: "curve (3 points)",
    draw: (g, o) => g.curve(copy(CURVE_POINTS_3), o),
  },
  {
    name: "curve (12 points)",
    draw: (g, o) => g.curve(copy(CURVE_POINTS_12), o),
  },
  {
    name: "open arc",
    draw: (g, o) => g.arc(100, 100, 200, 160, 0.3, 2.1, false, o),
  },
  {
    name: "closed arc",
    draw: (g, o) => g.arc(100, 100, 200, 160, -1, Math.PI * 1.4, true, o),
  },
  {
    name: "full arc",
    draw: (g, o) => g.arc(0, 0, 300, 300, 0, Math.PI * 3, true, o),
  },
  {
    name: "reversed arc",
    draw: (g, o) => g.arc(0, 0, 300, 300, 2, 1, true, o),
  },
  {
    // the shape of an Excalidraw rounded rectangle
    name: "path (rounded rectangle)",
    draw: (g, o) =>
      g.path(
        "M 32 0 L 168 0 Q 200 0 200 32 L 200 88 Q 200 120 168 120 L 32 120 Q 0 120 0 88 L 0 32 Q 0 0 32 0",
        o,
      ),
  },
  {
    name: "path (relative commands)",
    draw: (g, o) =>
      g.path(
        "m10 10 h80 v40 c10 10 20 10 30 0 s20 -10 30 0 q10 20 20 0 t20 0 l-40 60 z",
        o,
      ),
  },
  {
    name: "path (arcs)",
    draw: (g, o) =>
      g.path(
        "M0 0 L100 0 A100 80 0 0 1 0 80 Z M150 0 a50 50 0 1 0 100 0 a50 50 0 1 0 -100 0",
        o,
      ),
  },
  {
    name: "path (subpaths, packed numbers)",
    draw: (g, o) =>
      g.path(
        "M0,0L-.5.5,10e1,20H150V-20ZM200 200C210,180-5e-1 160 230 200z",
        o,
      ),
  },
];

const FILL_STYLES = [
  "hachure",
  "solid",
  "zigzag",
  "cross-hatch",
  "dots",
  "dashed",
  "zigzag-line",
];

const OPTION_SETS: Options[] = [
  {},
  { roughness: 0 },
  { roughness: 0.5, bowing: 2 },
  { roughness: 2 },
  { roughness: 2.8, maxRandomnessOffset: 4 },
  { disableMultiStroke: true },
  { preserveVertices: true },
  { roughness: 0, preserveVertices: true },
  { curveFitting: 1 },
  { curveFitting: 0.8, curveStepCount: 14 },
  { curveTightness: 0.6 },
  { strokeLineDash: [8, 4], strokeLineDashOffset: 2, strokeWidth: 2.5 },
  { simplification: 0.6 },
  { fixedDecimalPlaceDigits: 2 },
  ...FILL_STYLES.map((fillStyle) => ({
    fill: "#a5d8ff",
    fillStyle,
    fillWeight: 1,
    // Excalidraw doesn't use these three, and they're expensive with a dense gap
    hachureGap: ["dots", "dashed", "zigzag-line"].includes(fillStyle) ? 24 : 8,
  })),
  {
    fill: "red",
    fillStyle: "hachure",
    hachureAngle: 30,
    hachureGap: 5,
    roughness: 0,
  },
  { fill: "red", fillStyle: "cross-hatch", roughness: 0, strokeWidth: 2 },
  { fill: "red", fillStyle: "solid", fillShapeRoughnessGain: 1.2 },
  { fill: "red", fillStyle: "dashed", dashOffset: 6, dashGap: 3 },
  { fill: "red", fillStyle: "zigzag-line", zigzagOffset: 3 },
  {
    fill: "red",
    fillStyle: "hachure",
    disableMultiStrokeFill: true,
    fillLineDash: [4, 2],
    fillLineDashOffset: 1,
  },
  { fill: "red", stroke: "none" },
  // what Excalidraw passes for a dashed, hachure-filled shape
  {
    strokeLineDash: [8, 12],
    disableMultiStroke: true,
    strokeWidth: 2.5,
    fillWeight: 1,
    hachureGap: 8,
    roughness: 1,
    stroke: "#1e1e1e",
    preserveVertices: false,
    fillStyle: "hachure",
    fill: "#ffc9c9",
    curveFitting: 1,
  },
];

const SEEDS = [1, 7, 1337, 2 ** 31 - 2];

const CASES = SHAPES.flatMap((shape) =>
  OPTION_SETS.flatMap((options, optionsIndex) =>
    SEEDS.map((seed) => ({
      name: `${shape.name} / options[${optionsIndex}] / seed ${seed}`,
      shape,
      options: { ...options, seed },
    })),
  ),
);

/** records every call and property assignment made on a 2D context */
const recordingCanvas = () => {
  const log: unknown[] = [];
  const ctx = new Proxy(
    {},
    {
      get:
        (_, prop) =>
        (...args: unknown[]) =>
          log.push([prop, ...args]),
      set: (_, prop, value) => {
        log.push(["set", prop, value]);
        return true;
      },
    },
  );
  const canvas = { getContext: () => ctx } as unknown as HTMLCanvasElement;
  return { canvas, log };
};

const svgElement = () =>
  document.createElementNS("http://www.w3.org/2000/svg", "svg");

// a few thousand cases each, which takes a few seconds
describe("parity with roughjs 4.6.4", () => {
  const generator = new RoughGenerator();
  let drawables: Drawable[] = [];

  beforeAll(() => {
    vi.spyOn(Math, "random").mockImplementation(() => mathRandom.next());
    drawables = CASES.map(({ shape, options }) =>
      isolated(() => shape.draw(generator, options)),
    );
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it("generates identical drawables and paths", () => {
    const upstream = new UpstreamGenerator();
    const mismatches: string[] = [];

    for (const [index, { name, shape, options }] of CASES.entries()) {
      const ours = drawables[index];
      const theirs = isolated(() =>
        shape.draw(upstream as unknown as RoughGenerator, options),
      );
      if (JSON.stringify(ours) !== JSON.stringify(theirs)) {
        mismatches.push(`drawable: ${name}`);
        continue;
      }
      if (
        JSON.stringify(generator.toPaths(ours)) !==
        JSON.stringify(upstream.toPaths(theirs as any))
      ) {
        mismatches.push(`toPaths: ${name}`);
      }
      for (const set of ours.sets) {
        if (generator.opsToPath(set, 3) !== upstream.opsToPath(set, 3)) {
          mismatches.push(`opsToPath: ${name}`);
          break;
        }
      }
    }

    expect(mismatches).toEqual([]);
  }, 30_000);

  it("draws identically to a canvas", () => {
    const mismatches: string[] = [];

    for (const [index, { name }] of CASES.entries()) {
      const drawable = drawables[index];
      const ours = recordingCanvas();
      const theirs = recordingCanvas();
      new RoughCanvas(ours.canvas).draw(drawable);
      new UpstreamCanvas(theirs.canvas).draw(drawable as any);
      if (JSON.stringify(ours.log) !== JSON.stringify(theirs.log)) {
        mismatches.push(name);
      }
    }

    expect(mismatches).toEqual([]);
  }, 30_000);

  it("draws identically to an SVG", () => {
    const mismatches: string[] = [];

    for (const [index, { name }] of CASES.entries()) {
      const drawable = drawables[index];
      const ours = new RoughSVG(svgElement()).draw(drawable).outerHTML;
      const theirs = new UpstreamSVG(svgElement()).draw(
        drawable as any,
      ).outerHTML;
      if (ours !== theirs) {
        mismatches.push(name);
      }
    }

    expect(mismatches).toEqual([]);
  }, 30_000);

  it("generates identically through the canvas and SVG shortcuts", () => {
    const options = { seed: 3, fill: "blue", fillStyle: "cross-hatch" };
    const pts = points(5, 100);

    const ours = recordingCanvas();
    const theirs = recordingCanvas();
    const rc = new RoughCanvas(ours.canvas, { options: { roughness: 1.5 } });
    const urc = new UpstreamCanvas(theirs.canvas, {
      options: { roughness: 1.5 },
    });
    for (const rough of [rc, urc] as unknown as RoughCanvas[]) {
      isolated(() => {
        rough.line(0, 0, 50, 50, options);
        rough.rectangle(0, 0, 50, 50, options);
        rough.ellipse(0, 0, 50, 30, options);
        rough.circle(0, 0, 40, options);
        rough.linearPath(copy(pts), options);
        rough.polygon(copy(pts), options);
        rough.arc(0, 0, 80, 60, 0, 2, true, options);
        rough.curve(copy(pts), options);
        rough.path("M0 0 Q 50 50 100 0 T 200 0", options);
      });
    }
    expect(ours.log).toEqual(theirs.log);
    expect(rc.getDefaultOptions()).toEqual(urc.getDefaultOptions());

    const svg = new RoughSVG(svgElement());
    const usvg = new UpstreamSVG(svgElement());
    expect(svg.polygon(copy(pts), options).outerHTML).toBe(
      usvg.polygon(copy(pts), options).outerHTML,
    );
    expect(svg.path("M0 0 C 10 40 60 40 70 0", options).outerHTML).toBe(
      usvg.path("M0 0 C 10 40 60 40 70 0", options).outerHTML,
    );
  });
});
