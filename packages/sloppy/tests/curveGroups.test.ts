import { RoughGenerator } from "../src";

import type { Op, RoughPoint } from "../src";

// the one thing `curve()` does that roughjs 4.6.4 doesn't
describe("curve groups", () => {
  const groups = (): RoughPoint[][] => [
    [
      [0, 0],
      [100, 0],
    ],
    [
      [100, 0],
      [150, 80],
      [100, 160],
    ],
    [
      [100, 160],
      [0, 160],
    ],
  ];
  const generator = new RoughGenerator();
  const ops = (
    drawable: { sets: { type: string; ops: Op[] }[] },
    type: string,
  ) =>
    drawable.sets.filter((set) => set.type === type).flatMap((set) => set.ops);
  const end = (op: Op) => op.data.slice(-2);

  it("draws the groups as one stroke through their shared points", () => {
    const stroke = ops(generator.curve(groups(), { seed: 1 }), "path");

    // two stroke passes of four segments each
    expect(stroke.map((op) => op.op)).toEqual([
      "move",
      ...Array(4).fill("bcurveTo"),
      "move",
      ...Array(4).fill("bcurveTo"),
    ]);

    for (const pass of [stroke.slice(0, 5), stroke.slice(5)]) {
      expect(end(pass[1])).toEqual([100, 0]);
      expect(end(pass[3])).toEqual([100, 160]);
      // the other points are offset as on any other curve
      expect(end(pass[0])).not.toEqual([0, 0]);
      expect(end(pass[2])).not.toEqual([150, 80]);
      expect(end(pass[4])).not.toEqual([0, 160]);
    }
  });

  it("draws a group of two points as a line", () => {
    const options = {
      seed: 1,
      disableMultiStroke: true,
      preserveVertices: true,
    };
    const stroke = ops(generator.curve(groups(), options), "path");

    expect(stroke.slice(0, 2)).toEqual(
      ops(generator.line(0, 0, 100, 0, options), "path"),
    );
  });

  it("is a plain curve when there is a single group", () => {
    const points = groups()[1];

    expect(generator.curve([points], { seed: 1 }).sets).toEqual(
      generator.curve(points, { seed: 1 }).sets,
    );
  });

  it("fills the outline it strokes", () => {
    const drawable = generator.curve(groups(), {
      seed: 1,
      roughness: 0,
      fill: "red",
      fillStyle: "solid",
    });
    const fill = ops(drawable, "fillPath");
    const stroke = ops(drawable, "path").slice(0, 5);

    expect(fill.map(end)).toEqual(stroke.map(end));
    // the curve in the middle, control points included (those of a line vary
    // along it)
    expect(fill.slice(2, 4)).toEqual(stroke.slice(2, 4));
  });

  it("pattern fills a curve of three points up to its middle point", () => {
    const sketch = ops(
      generator.curve(groups(), {
        seed: 1,
        roughness: 0,
        fill: "red",
        fillStyle: "hachure",
      }),
      "fillSketch",
    );
    const maxX = Math.max(
      ...sketch.flatMap((op) => op.data.filter((_, idx) => idx % 2 === 0)),
    );

    // the curve bulges out to x = 150
    expect(maxX).toBeGreaterThan(140);
    expect(maxX).toBeLessThan(151);
  });

  it("leaves the caller's points untouched", () => {
    const points = groups();
    const before = JSON.stringify(points);

    for (const fillStyle of ["hachure", "cross-hatch", "zigzag", "dashed"]) {
      generator.curve(points, { seed: 1, fill: "red", fillStyle });
    }

    expect(JSON.stringify(points)).toBe(before);
  });
});
