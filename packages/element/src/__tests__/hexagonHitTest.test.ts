import { pointFrom } from "@excalidraw/math";

import { arrayToMap } from "@excalidraw/common";

import type { GlobalPoint } from "@excalidraw/math";

import { API } from "../../../excalidraw/tests/helpers/api";

import { hitElementItself } from "../collision";
import { distanceToElement } from "../distance";
import { getElementBounds } from "../bounds";

const createHexagon = (angle = 0) =>
  API.createElement({
    type: "hexagon",
    x: 0,
    y: 0,
    width: 100,
    height: 50,
    angle,
    backgroundColor: "red",
    fillStyle: "solid",
  });

const hit = (element: ReturnType<typeof createHexagon>, p: [number, number]) =>
  hitElementItself({
    point: pointFrom<GlobalPoint>(p[0], p[1]),
    element,
    threshold: 1,
    elementsMap: arrayToMap([element]),
  });

describe("hexagon hit-testing and bounds", () => {
  it("hits the center of a filled hexagon", () => {
    expect(hit(createHexagon(), [50, 25])).toBe(true);
  });

  it("hits just inside the slanted edge at angle 0", () => {
    expect(hit(createHexagon(0), [30, 5])).toBe(true);
  });

  it("does not hit the clipped corner at angle 0", () => {
    expect(hit(createHexagon(0), [2, 2])).toBe(false);
  });

  it("does not hit the clipped corner at angle PI/6", () => {
    expect(hit(createHexagon(Math.PI / 6), [2, 2])).toBe(false);
  });

  it("measures ~0 distance to the top edge", () => {
    const element = createHexagon();
    const d = distanceToElement(
      element,
      arrayToMap([element]),
      pointFrom<GlobalPoint>(50, 0),
    );
    expect(d).toBeCloseTo(0, 5);
  });

  it("has bounds [0,0,100,50] at angle 0", () => {
    const element = createHexagon(0);
    const [x1, y1, x2, y2] = getElementBounds(element, arrayToMap([element]));
    expect([x1, y1, x2, y2].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([
      0, 0, 100, 50,
    ]);
  });

  it("has same-center swapped-size bounds at angle PI/2", () => {
    const element = createHexagon(Math.PI / 2);
    const [x1, y1, x2, y2] = getElementBounds(element, arrayToMap([element]));
    expect([x1, y1, x2, y2].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([
      25, -25, 75, 75,
    ]);
  });
});
