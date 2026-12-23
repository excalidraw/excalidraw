import { pointFrom } from "@excalidraw/math";

import type { LocalPoint } from "@excalidraw/math";

import { newFreeDrawElement } from "../src/newElement";
import { getFreedrawOutlinePoints } from "../src/shape";

const wave = Array.from({ length: 40 }, (_, i) =>
  pointFrom<LocalPoint>(i * 10, Math.sin(i / 4) * 30),
);

const penStroke = (pressure: number) =>
  newFreeDrawElement({
    type: "freedraw",
    x: 0,
    y: 0,
    strokeWidth: 2,
    simulatePressure: false,
    points: wave,
    pressures: wave.map(() => pressure),
  });

describe("freedraw pen pressure above 1", () => {
  it("draws like full pressure instead of vanishing", () => {
    // Some pen digitizers report PointerEvent.pressure above 1 (spec: 0..1).
    for (const pressure of [1.5, 3, 4.5, 5.4]) {
      expect(getFreedrawOutlinePoints(penStroke(pressure))).toEqual(
        getFreedrawOutlinePoints(penStroke(1)),
      );
    }
  });

  it("leaves in-range pressures unchanged", () => {
    expect(getFreedrawOutlinePoints(penStroke(0.4))).not.toEqual(
      getFreedrawOutlinePoints(penStroke(1)),
    );
  });
});
