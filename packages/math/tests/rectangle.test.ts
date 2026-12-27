import { pointFrom } from "../src/point";
import {
  rectangleFromNumberSequence,
  rectangleIntersectLineSegment,
} from "../src/rectangle";
import { lineSegment } from "../src/segment";

describe("rectangleIntersectLineSegment", () => {
  it("returns each corner intersection only once", () => {
    const rect = rectangleFromNumberSequence(0, 0, 10, 10);
    const segment = lineSegment(pointFrom(-1, -1), pointFrom(11, 11));

    expect(
      rectangleIntersectLineSegment(rect, segment).map(([x, y]) => [
        Math.abs(x),
        Math.abs(y),
      ]),
    ).toEqual([pointFrom(0, 0), pointFrom(10, 10)]);
  });
});
