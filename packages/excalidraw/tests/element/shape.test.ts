import { pointFrom } from "@excalidraw/math";

import {
  ELBOW_ARROW_CORNER_RADIUS,
  generateElbowArrowShape,
  getFreedrawFillPolygon,
  getFreedrawOutlinePoints,
  ShapeCache,
} from "@excalidraw/element";

import type { LocalPoint } from "@excalidraw/math";

import type { Op } from "@excalidraw/sloppy";

import { API } from "../helpers/api";

describe("arrowhead shapes", () => {
  it.each(["triangle", "diamond_outline", "circle"] as const)(
    "fills %s arrowheads along their outline",
    (arrowhead) => {
      const arrow = API.createElement({
        type: "arrow",
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(100, 0)],
        endArrowhead: arrowhead,
        roughness: 2,
      });
      const [, head] = ShapeCache.generateElementShape(arrow, null);
      const [fill, outline] = head.sets;
      const getCurves = (ops: Op[]) =>
        ops.filter((op) => op.op === "bcurveTo").map((op) => op.data);

      expect(fill.type).toBe("fillPath");
      expect(outline.type).toBe("path");
      // the fill only joins up the outline's curves
      expect(getCurves(fill.ops)).toEqual(getCurves(outline.ops));
    },
  );
});

describe("elbow arrow shapes", () => {
  const getCorners = (points: [number, number][]) =>
    generateElbowArrowShape(
      points.map(([x, y]) => pointFrom<LocalPoint>(x, y)),
      ELBOW_ARROW_CORNER_RADIUS,
    ).match(/Q/g)?.length ?? 0;

  it("draws a jog too short to see straight", () => {
    // a fixed segment lined up with the first one, while dragging
    expect(
      getCorners([
        [0, 0],
        [44, 0],
        [44, -1e-12],
        [195, -1e-12],
        [195, 34],
      ]),
    ).toBe(1);
  });

  it("keeps the corners of short segments in a row", () => {
    expect(
      getCorners([
        [0, 0],
        [100, 0],
        [100, 0.5],
        [100.5, 0.5],
        [100.5, 100],
      ]),
    ).toBe(3);
  });

  it("keeps a short U-turn", () => {
    expect(
      getCorners([
        [0, 0],
        [100, 0],
        [100, 0.5],
        [0, 0.5],
        [0, 50],
      ]),
    ).toBe(3);
  });
});

describe("freedraw fill shapes", () => {
  const zigzagPoints = [
    pointFrom<LocalPoint>(0, 0),
    pointFrom<LocalPoint>(200, 40),
    pointFrom<LocalPoint>(0, 80),
    pointFrom<LocalPoint>(200, 120),
    pointFrom<LocalPoint>(0, 160),
    pointFrom<LocalPoint>(0, 0),
  ];

  it.each(["variable", "constant"] as const)(
    "follows the streamline-smoothed %s stroke rather than raw corners for solid and hachure fills",
    (variability) => {
      for (const fillStyle of ["solid", "hachure"] as const) {
        const element = API.createElement({
          type: "freedraw",
          points: zigzagPoints,
          strokeWidth: 2,
          roughness: 0,
          backgroundColor: "#ffc9c9",
          fillStyle,
          strokeOptions: { variability, streamline: 0.5 },
        });

        const [fillShape] = ShapeCache.generateElementShape(element, null);
        expect(typeof fillShape).not.toBe("string");
        if (typeof fillShape === "string") {
          throw new Error("Expected a Drawable fill shape");
        }

        const strokeMaxX = Math.max(
          ...getFreedrawOutlinePoints(element).map(([x]) => x),
        );
        const fillOpsMaxX = Math.max(
          ...fillShape.sets.flatMap((set) =>
            set.ops.flatMap((op) => {
              const xs: number[] = [];
              for (let i = 0; i < op.data.length; i += 2) {
                xs.push(op.data[i]);
              }
              return xs;
            }),
          ),
        );
        const fillPolyMaxX = Math.max(
          ...getFreedrawFillPolygon(element).map(([x]) => x),
        );

        expect(strokeMaxX).toBeLessThan(150);
        expect(fillOpsMaxX).toBeLessThanOrEqual(strokeMaxX);
        expect(fillPolyMaxX).toBeLessThanOrEqual(strokeMaxX);
      }
    },
  );
});
