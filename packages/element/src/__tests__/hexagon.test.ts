import { pointDistance } from "@excalidraw/math";
import { pointFrom } from "@excalidraw/math";

import type { GlobalPoint } from "@excalidraw/math";

import { getHexagonVertices } from "../hexagon";

describe("getHexagonVertices", () => {
  it("returns flat-top vertices clockwise from top-left", () => {
    expect(
      getHexagonVertices({ x: 10, y: 20, width: 100, height: 50 }),
    ).toEqual([
      pointFrom<GlobalPoint>(35, 20),
      pointFrom<GlobalPoint>(85, 20),
      pointFrom<GlobalPoint>(110, 45),
      pointFrom<GlobalPoint>(85, 70),
      pointFrom<GlobalPoint>(35, 70),
      pointFrom<GlobalPoint>(10, 45),
    ]);
  });

  it("is regular when height = sqrt(3)/2 * width", () => {
    const v = getHexagonVertices({
      x: 0,
      y: 0,
      width: 200,
      height: Math.sqrt(3) * 100,
    });
    for (let i = 0; i < 6; i++) {
      expect(pointDistance(v[i], v[(i + 1) % 6])).toBeCloseTo(100, 9);
    }
  });
});
