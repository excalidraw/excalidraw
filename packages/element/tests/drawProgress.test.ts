import { pointFrom, type LocalPoint, type Radians } from "@excalidraw/math";
import { arrayToMap, ROUNDNESS } from "@excalidraw/common";

import { getElementAbsoluteCoords } from "../src/bounds";
import {
  getDrawPasses,
  getPartlyDrawnElement,
  getTypedTextLength,
} from "../src/drawProgress";
import {
  newArrowElement,
  newElement,
  newFreeDrawElement,
  newImageElement,
  newTextElement,
} from "../src/newElement";

import type {
  ExcalidrawFreeDrawElement,
  ExcalidrawLinearElement,
} from "../src/types";

const points = (...pairs: [number, number][]) =>
  pairs.map(([x, y]) => pointFrom<LocalPoint>(x, y));

const arrow = (fields: Partial<ExcalidrawLinearElement> = {}) =>
  ({
    ...newArrowElement({
      type: "arrow",
      x: 100,
      y: 100,
      points: points([0, 0], [100, 0], [100, 100]),
    }),
    ...fields,
  } as ExcalidrawLinearElement);

/** A 100×100 shape at the origin. */
const shape = (
  type: "rectangle" | "diamond" | "ellipse",
  fields: Partial<Parameters<typeof newElement>[0]> = {},
) => newElement({ type, x: 0, y: 0, width: 100, height: 100, ...fields });

const draw = <T extends Parameters<typeof getPartlyDrawnElement>[0]>(
  element: T,
  progress: number,
) => getPartlyDrawnElement(element, progress, arrayToMap([element]));

describe("getPartlyDrawnElement", () => {
  it("draws a stroke along its path up to where it has got to", () => {
    const element = arrow({ roundness: null });

    expect(draw(element, 0.25)?.points).toEqual(points([0, 0], [50, 0]));
    expect(draw(element, 0.75)?.points).toEqual(
      points([0, 0], [100, 0], [100, 50]),
    );
    expect(draw(element, 0)).toBeNull();
    expect(draw(element, 1)).toBe(element);
  });

  it("keeps a turned stroke where it is drawn", () => {
    const element = arrow({ roundness: null, angle: Math.PI as Radians });
    const partial = draw(element, 0.75)!;
    const [, , , , cx, cy] = getElementAbsoluteCoords(
      element,
      arrayToMap([element]),
    );

    // turned half way round the center, with the points turned instead
    expect(partial.angle).toBe(0);
    expect(partial.x).toBeCloseTo(2 * cx - 100);
    expect(partial.y).toBeCloseTo(2 * cy - 100);
    const [endX, endY] = partial.points[partial.points.length - 1];
    expect(partial.x + endX).toBeCloseTo(2 * cx - 200);
    expect(partial.y + endY).toBeCloseTo(2 * cy - 150);
  });

  it("follows the curve of a round line", () => {
    const element = arrow({
      roundness: { type: ROUNDNESS.PROPORTIONAL_RADIUS },
    });
    const partial = draw(element, 0.3)!;
    const [, endY] = partial.points[partial.points.length - 1];

    // the curve into the corner bulges above the straight segment
    expect(partial.points).toHaveLength(2);
    expect(endY).toBeLessThan(0);
  });

  it("draws freehand strokes with their pressures", () => {
    const element: ExcalidrawFreeDrawElement = newFreeDrawElement({
      type: "freedraw",
      x: 0,
      y: 0,
      points: points([0, 0], [10, 0], [20, 0]),
      pressures: [0.2, 0.4, 0.8],
      simulatePressure: false,
    });
    const partial = draw(element, 0.75)!;

    expect(partial.points).toEqual(points([0, 0], [10, 0], [15, 0]));
    expect(partial.pressures.slice(0, 2)).toEqual([0.2, 0.4]);
    expect(partial.pressures[2]).toBeCloseTo(0.6);
  });

  it("types text out by characters, leaving its layout alone", () => {
    const element = newTextElement({ x: 0, y: 0, text: "ab\ncd" });

    expect(draw(element, 0.1)).toBeNull();
    const partial = draw(element, 0.75)!;
    expect(partial).not.toBe(element);
    expect(partial.text).toBe(element.text);
    expect(getTypedTextLength(partial)).toBe(3);
    expect(getTypedTextLength(element)).toBeUndefined();
  });

  it("draws other elements whole", () => {
    const image = newImageElement({ type: "image", x: 0, y: 0 });
    expect(draw(image, 0.5)).toBe(image);
  });
});

describe("getDrawPasses", () => {
  const passes = <T extends Parameters<typeof getDrawPasses>[0]>(
    element: T,
    progress: number,
  ) => getDrawPasses(element, progress, arrayToMap([element]));

  it("draws a shape's outline round from its top-left corner", () => {
    const element = shape("rectangle", { width: 200 });
    // 250 of 600 round: the top edge and half the right one
    const [outline] = passes(element, 5 / 12);

    expect(outline.element.backgroundColor).toBe("transparent");
    expect(outline.sweep?.from).toBeCloseTo(Math.atan2(-50, -100));
    expect(outline.sweep?.to).toBeCloseTo(Math.atan2(0, 100));
    expect(passes(element, 0)).toEqual([]);
    expect(passes(element, 1)).toEqual([{ element, opacity: 1, sweep: null }]);
  });

  it("starts an ellipse at its top and turns with the shape", () => {
    const element = shape("ellipse", { angle: (Math.PI / 2) as Radians });
    const [outline] = passes(element, 0.5);

    expect(outline.sweep?.from).toBeCloseTo(0);
    expect(outline.sweep?.to).toBeCloseTo(Math.PI);
  });

  it("fades a fill in once the outline is round", () => {
    const element = shape("diamond", { backgroundColor: "#ffc9c9" });

    expect(passes(element, 0.35)).toHaveLength(1);
    const [fill, outline] = passes(element, 0.85);
    expect(fill.element.strokeColor).toBe("transparent");
    expect(fill.element.backgroundColor).toBe("#ffc9c9");
    expect(fill.opacity).toBeCloseTo(0.5);
    expect(outline.sweep).toBeNull();
  });

  it("draws any element whole, as it is, once drawn in", () => {
    for (const element of [
      shape("rectangle", { backgroundColor: "red" }),
      arrow({ roundness: null }),
    ]) {
      expect(passes(element, 1)).toEqual([
        { element, opacity: 1, sweep: null },
      ]);
      expect(passes(element, 1)[0].element).toBe(element);
    }
  });
});
