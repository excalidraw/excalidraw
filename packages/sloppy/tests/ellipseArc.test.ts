import { RoughGenerator } from "../src";

import type { Op, Options } from "../src";

const CX = 300;
const CY = 200;
const WIDTH = 400;
const HEIGHT = 240;
const START = 0.4;
const SWEEP = 2.2;

const onEllipse = (angle: number) => [
  CX + (WIDTH / 2) * Math.cos(angle),
  CY + (HEIGHT / 2) * Math.sin(angle),
];

const generator = new RoughGenerator();

const strokeOps = (options: Options, sweep = SWEEP) =>
  generator
    .ellipseArc(CX, CY, WIDTH, HEIGHT, START, sweep, options)
    .sets.find((set) => set.type === "path")!.ops;

/** the ops of each stroke: a `move` and what follows it */
const strokes = (ops: Op[]) =>
  ops.reduce((all: Op[][], op) => {
    if (op.op === "move") {
      all.push([]);
    }
    all[all.length - 1].push(op);
    return all;
  }, []);

const startOf = (stroke: Op[]) => stroke[0].data;
const endOf = (stroke: Op[]) => stroke[stroke.length - 1].data.slice(-2);

/** how far (px) the curves of a stroke get from the ellipse */
const distanceFromEllipse = (stroke: Op[]) => {
  let max = 0;
  let [x0, y0] = startOf(stroke);
  for (const { data } of stroke.slice(1)) {
    const [x1, y1, x2, y2, x3, y3] = data;
    for (let t = 0; t <= 1; t += 0.05) {
      const u = 1 - t;
      const x =
        u * u * u * x0 +
        3 * u * u * t * x1 +
        3 * u * t * t * x2 +
        t * t * t * x3;
      const y =
        u * u * u * y0 +
        3 * u * u * t * y1 +
        3 * u * t * t * y2 +
        t * t * t * y3;
      const radius = Math.hypot(
        (x - CX) / (WIDTH / 2),
        (y - CY) / (HEIGHT / 2),
      );
      max = Math.max(max, Math.abs(radius - 1) * (HEIGHT / 2));
    }
    [x0, y0] = [x3, y3];
  }
  return max;
};

describe("ellipseArc", () => {
  it("follows the ellipse exactly at roughness 0, in single strokes", () => {
    const [arc, ...edges] = strokes(strokeOps({ seed: 1, roughness: 0 }));

    expect(edges.length).toBe(2);
    expect(distanceFromEllipse(arc)).toBeLessThan(0.01);
    expect(startOf(arc)).toEqual(onEllipse(START));
    expect(endOf(arc)).toEqual(onEllipse(START + SWEEP));
  });

  it("joins the arc and the two edges at the ends of the arc", () => {
    const all = strokes(
      strokeOps({ seed: 7, roughness: 1, preserveVertices: true }),
    );
    // two strokes each for the arc and both edges
    expect(all.length).toBe(6);
    const [arc, arcOverlay, startEdge, , endEdge] = all;

    expect(startOf(startEdge)).toEqual([CX, CY]);
    expect(endOf(endEdge)).toEqual([CX, CY]);
    for (const stroke of [arc, arcOverlay]) {
      expect(startOf(stroke)).toEqual(endOf(startEdge));
      expect(endOf(stroke)).toEqual(startOf(endEdge));
    }
  });

  it("keeps what's drawn as it is when the sweep grows", () => {
    const options = { seed: 7, roughness: 2 };
    const drawn = (sweep: number) => {
      const [arc, arcOverlay, startEdge] = strokes(strokeOps(options, sweep));
      // the start edge, and the beginning of both strokes of the arc
      return [startEdge, arc.slice(0, 5), arcOverlay.slice(0, 5)];
    };

    expect(drawn(SWEEP + 0.01)).toEqual(drawn(SWEEP));
    expect(drawn(SWEEP + 1.5)).toEqual(drawn(SWEEP));
  });

  it("grows without a jump, however little the sweep grows by", () => {
    // points along the arc's first stroke
    const sampled = (options: Options, sweep: number) => {
      const [arc] = strokes(strokeOps(options, sweep));
      const points: number[][] = [];
      let [x0, y0] = startOf(arc);
      for (const { data } of arc.slice(1)) {
        const [x1, y1, x2, y2, x3, y3] = data;
        for (let i = 0; i <= 100; i++) {
          const t = i / 100;
          const u = 1 - t;
          points.push([
            u * u * u * x0 +
              3 * u * u * t * x1 +
              3 * u * t * t * x2 +
              t * t * t * x3,
            u * u * u * y0 +
              3 * u * u * t * y1 +
              3 * u * t * t * y2 +
              t * t * t * y3,
          ]);
        }
        [x0, y0] = [x3, y3];
      }
      return points;
    };
    // how far any point of one stroke is from the other stroke
    const apart = (a: number[][], b: number[][]) =>
      Math.max(
        ...a.map(([x, y]) =>
          Math.min(...b.map(([bx, by]) => Math.hypot(x - bx, y - by))),
        ),
      );

    for (const options of [
      { seed: 7, roughness: 1, preserveVertices: true },
      { seed: 7, roughness: 2, preserveVertices: false },
    ]) {
      // the sweeps at which the arc gets another point (a whole number of
      // the steps `generateEllipseParams()` takes), and some between them
      const step =
        (Math.PI * 2) /
        Math.ceil(
          (9 / Math.sqrt(200)) *
            Math.sqrt(
              Math.PI *
                2 *
                Math.sqrt(((WIDTH / 2) ** 2 + (HEIGHT / 2) ** 2) / 2),
            ),
        );
      for (const steps of [0.4, 1, 1.5, 2, 3, 3.7, 8, 9]) {
        const before = sampled(options, steps * step - 5e-8);
        const after = sampled(options, steps * step + 5e-8);
        expect(apart(before, after)).toBeLessThan(0.01);
        expect(apart(after, before)).toBeLessThan(0.01);
      }
    }
  });

  it("stays between the ends of an arc however short", () => {
    for (const sweep of [0.0000063, 0.001, 0.02]) {
      const [arc] = strokes(
        strokeOps({ seed: 7, roughness: 1, preserveVertices: true }, sweep),
      );
      const [fromX, fromY] = startOf(arc);
      const [toX, toY] = endOf(arc);
      const length = Math.hypot(toX - fromX, toY - fromY);
      for (const { data } of arc.slice(1)) {
        // the curve's handles don't reach further than the arc is long
        expect(Math.hypot(data[0] - fromX, data[1] - fromY)).toBeLessThan(
          length,
        );
        expect(Math.hypot(data[2] - toX, data[3] - toY)).toBeLessThan(length);
      }
    }
  });

  it.each(["solid", "hachure", "cross-hatch", "zigzag"])(
    "draws a seeded %s fill without Math.random",
    (fillStyle) => {
      const random = vi.spyOn(Math, "random");
      const drawable = generator.ellipseArc(
        CX,
        CY,
        WIDTH,
        HEIGHT,
        START,
        SWEEP,
        { seed: 3, roughness: 1, fill: "red", fillStyle },
      );

      expect(drawable.sets[0].type).toBe(
        fillStyle === "solid" ? "fillPath" : "fillSketch",
      );
      expect(drawable.sets[0].ops.length).toBeGreaterThan(2);
      expect(random).not.toHaveBeenCalled();
      random.mockRestore();
    },
  );

  it("closes the solid fill through the centre", () => {
    const fill = generator.ellipseArc(CX, CY, WIDTH, HEIGHT, START, SWEEP, {
      seed: 3,
      roughness: 0,
      fill: "red",
      fillStyle: "solid",
    }).sets[0].ops;

    expect(fill[0].data).toEqual(onEllipse(START));
    expect(fill[fill.length - 1]).toEqual({ op: "lineTo", data: [CX, CY] });
  });

  it("meets its end edge with a curve of any tightness", () => {
    const [arc, , endEdge] = strokes(
      strokeOps({
        seed: 7,
        roughness: 1,
        curveTightness: 1,
        disableMultiStroke: true,
        preserveVertices: true,
      }),
    );

    expect(endOf(arc)).toEqual(startOf(endEdge));
  });

  it.each([0, -1, Math.PI * 5])("copes with a sweep of %s", (sweep) => {
    const [arc] = strokes(strokeOps({ seed: 1, roughness: 0 }, sweep));

    expect(distanceFromEllipse(arc)).toBeLessThan(0.01);
  });
});
