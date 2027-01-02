import { arrayToMap } from "@excalidraw/common";
import { pointFrom } from "@excalidraw/math";

import { mutateElement } from "../src/mutateElement";
import { newFreeDrawElement } from "../src/newElement";

describe("mutateElement", () => {
  it("applies a change to the first point and skips an identical update", () => {
    const element = newFreeDrawElement({
      type: "freedraw",
      simulatePressure: true,
      x: 0,
      y: 0,
      points: [pointFrom(0, 0), pointFrom(100, 0)],
    });
    const elements = arrayToMap([element]);

    mutateElement(element, elements, {
      points: [pointFrom(50, 0), pointFrom(100, 0)],
    });
    expect(element.points).toEqual([pointFrom(50, 0), pointFrom(100, 0)]);

    const version = element.version;
    mutateElement(element, elements, {
      points: [pointFrom(50, 0), pointFrom(100, 0)],
    });
    expect(element.version).toBe(version);
  });
});
