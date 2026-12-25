import { findCurlStart } from "../penLift";

import type { PenSample } from "../penLift";

/** Goes from point to point, and stops for a moment at each unless told not to. */
const draw = (
  points: [x: number, y: number, pressure: number][],
  { interval = 4, step = 2, stops = true } = {},
) => {
  const samples: PenSample[] = [];
  points.forEach(([x, y, pressure], i) => {
    const from = points[i - 1];
    const steps = from
      ? Math.max(1, Math.round(Math.hypot(x - from[0], y - from[1]) / step))
      : 1;
    for (let k = 1; k <= steps; k++) {
      const share = k / steps;
      const way = stops ? (1 - Math.cos(share * Math.PI)) / 2 : share;
      samples.push({
        time: samples.length * interval,
        x: from ? from[0] + (x - from[0]) * way : x,
        y: from ? from[1] + (y - from[1]) * way : y,
        pressure: from ? from[2] + (pressure - from[2]) * share : pressure,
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

  it('isn\'t taken for one if the pen keeps moving, like for an "e"', () => {
    // comes down the back of the letter, and lifts on its way out to the right
    const round = Array.from(
      { length: 9 },
      (_, i): [x: number, y: number, pressure: number] => {
        const angle = Math.PI + (i / 8) * -0.9 * Math.PI;
        return [
          4 + 4 * Math.cos(angle),
          20 + 4 * Math.sin(angle),
          0.14 * (1 - i / 8),
        ];
      },
    );
    const samples = draw([[0, -10, 0.15], [0, 19, 0.15], ...round.slice(1)], {
      stops: false,
    });
    expect(findCurlStart(samples)).toBe(null);
  });

  it("isn't guessed from too few samples", () => {
    const line: [x: number, y: number, pressure: number][] = [
      [0, 0, 0.15],
      [0, 40, 0.14],
    ];
    // (the same curl, reported at every step and only at its end)
    const curl = draw(
      [
        [0, 40, 0.14],
        [2, 34, 0],
      ],
      { step: 1.5 },
    ).slice(1);
    const samples = draw(line, { step: 1.5 });
    const end = samples[samples.length - 1].time;
    const withCurl = (parts: PenSample[]) => [
      ...samples,
      ...parts.map((part) => ({ ...part, time: end + part.time })),
    ];

    expect(findCurlStart(withCurl(curl))).toMatchObject({ x: 0, y: 40 });
    expect(findCurlStart(withCurl(curl.slice(-2)))).toBe(null);
  });
});
