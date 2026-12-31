import { RoughGenerator } from "../src";

import type { RoughPoint } from "../src";

describe("pattern fills", () => {
  // Excalidraw passes an element's own points to `polygon()`
  it("leave the caller's points untouched", () => {
    const points: RoughPoint[] = [
      [0, 0],
      [150, -40],
      [120, 130],
      [-60, 90],
    ];
    const before = JSON.stringify(points);
    const generator = new RoughGenerator();

    for (const fillStyle of ["hachure", "cross-hatch", "zigzag", "dashed"]) {
      generator.polygon(points, { seed: 1, fill: "red", fillStyle });
    }

    expect(JSON.stringify(points)).toBe(before);
  });
});
