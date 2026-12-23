import { findCurlStart } from "../penLift";

import type { PenSample } from "../penLift";

/** Goes through the points at a steady pace. */
const draw = (
  points: [x: number, y: number, pressure: number][],
  { interval = 4, step = 2 } = {},
) => {
  const samples: PenSample[] = [];
  points.forEach(([x, y, pressure], i) => {
    const from = points[i - 1];
    const steps = from
      ? Math.max(1, Math.round(Math.hypot(x - from[0], y - from[1]) / step))
      : 1;
    for (let k = 1; k <= steps; k++) {
      const share = k / steps;
      const mix = (a: number, b: number) => a + (b - a) * share;
      samples.push({
        time: samples.length * interval,
        x: from ? mix(from[0], x) : x,
        y: from ? mix(from[1], y) : y,
        pressure: from ? mix(from[2], pressure) : pressure,
      });
    }
  });
  return samples;
};

describe("the curl a pen leaves on its way up", () => {
  it("is found where a line turns back while the pen lifts", () => {
    const samples = draw(
      [
        [0, 0, 0.15],
        [0, 40, 0.14],
        [3, 33, 0],
      ],
      { step: 1.5 },
    );
    expect(findCurlStart(samples)).toMatchObject({ x: 0, y: 40 });
  });

  it('isn\'t taken for one if the pen presses on, like for an "a"', () => {
    const samples = draw([
      [20, 0, 0.15],
      [0, 10, 0.15],
      [20, 0, 0.15],
      // the stem goes back down, and the pen only lifts at its end
      [20, 12, 0.15],
      [20, 14, 0],
    ]);
    expect(findCurlStart(samples)).toBe(null);
  });

  it('isn\'t taken for one if it goes sideways, like the arm of an "r"', () => {
    const samples = draw([
      [0, 20, 0.15],
      [0, 0, 0.14],
      [8, 1, 0],
    ]);
    expect(findCurlStart(samples)).toBe(null);
  });

  it("isn't taken for one if it's as long as the rest, like for a \"v\"", () => {
    const samples = draw([
      [0, 0, 0.15],
      [4, 12, 0.14],
      [8, 0, 0],
    ]);
    expect(findCurlStart(samples)).toBe(null);
  });

  it("isn't guessed from too few samples", () => {
    const samples = draw(
      [
        [0, 0, 0.15],
        [0, 40, 0.14],
        [3, 33, 0],
      ],
      { interval: 16, step: 6 },
    );
    expect(findCurlStart(samples)).toBe(null);
  });
});
