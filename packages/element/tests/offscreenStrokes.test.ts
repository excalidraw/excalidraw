import { COLOR_PALETTE, THEME } from "@excalidraw/common";

import { API } from "@excalidraw/excalidraw/tests/helpers/api";

import { ShapeCache } from "../src";
import {
  canvasInUserSpace,
  setsReaching,
  visibleDrawable,
} from "../src/offscreenStrokes";

import type { ExcalidrawRectangleElement } from "../src/types";

import type { Drawable } from "roughjs/bin/core";

const renderConfig = {
  isExporting: true,
  canvasBackgroundColor: COLOR_PALETTE.white,
  embedsValidationStatus: new Map(),
  theme: THEME.LIGHT,
};

// The card a deep zoom starts from: a rounded rectangle with a stroke, and a
// path of frames, each ten times smaller, sinking into its middle.
const card = () =>
  ShapeCache.generateElementShape(
    API.createElement({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 392,
      height: 490,
      strokeWidth: 2,
      roughness: 0,
      roundness: { type: 3 },
      backgroundColor: "#f8f5ee",
      fillStyle: "solid",
    }) as ExcalidrawRectangleElement,
    renderConfig,
  ) as Drawable;

/** where the sixth frame down sits in the card, a few ten-thousandths wide */
const DEEP = { x: 235.6, y: 193.8 };

const types = (d: Drawable) => d.sets.map((s) => s.type);

type Matrix = {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
};

const matrix = ([a, b, c, d, e, f]: number[]): Matrix => ({ a, b, c, d, e, f });

/** a context whose canvas is `size` px square, its transform `m` */
const contextWith = (m: Matrix, size = 1200) =>
  ({
    canvas: { width: size, height: size },
    getTransform: () => m,
  } as unknown as CanvasRenderingContext2D);

describe("setsReaching", () => {
  it("leaves out the stroke of a card whose middle fills the view", () => {
    const shape = card();
    expect(types(shape)).toContain("path");

    const kept = setsReaching(shape, {
      minX: DEEP.x,
      minY: DEEP.y,
      maxX: DEEP.x + 0.0012,
      maxY: DEEP.y + 0.0008,
    });

    expect(types(kept)).toEqual(["fillPath"]);
    expect(kept.sets[0]).toBe(shape.sets[0]);
  });

  it("keeps only the strokes near a corner the view looks at", () => {
    const shape = card();
    const stroke = shape.sets.find((s) => s.type === "path")!;
    const corner = setsReaching(shape, {
      minX: 3,
      minY: 3,
      maxX: 3.001,
      maxY: 3.001,
    });
    const kept = corner.sets.find((s) => s.type === "path")!;
    expect(kept.ops.length).toBeGreaterThan(0);
    expect(kept.ops.length).toBeLessThan(stroke.ops.length);
    // every kept run starts where its first segment did
    expect(kept.ops[0].op).toBe("move");
  });

  it("keeps a stroke whole when every segment may show", () => {
    const shape = card();
    expect(
      setsReaching(shape, { minX: -10, minY: -10, maxX: 500, maxY: 600 }),
    ).toBe(shape);
  });

  it("keeps or drops a dashed stroke whole, so its dashes never restart", () => {
    const shape = card();
    const dashedCard: Drawable = {
      ...shape,
      options: { ...shape.options, strokeLineDash: [8, 8] },
    };
    const corner = setsReaching(dashedCard, {
      minX: 3,
      minY: 3,
      maxX: 3.001,
      maxY: 3.001,
    });
    const stroke = dashedCard.sets.find((s) => s.type === "path");
    expect(corner.sets.find((s) => s.type === "path")).toBe(stroke);
  });

  it("keeps a stroke the view only meets in its width", () => {
    const shape = card();
    // a band one unit wide: the stroke reaches half its width past the edge
    const outside = setsReaching(shape, {
      minX: -0.9,
      minY: 200,
      maxX: -0.8,
      maxY: 200.1,
    });
    expect(types(outside)).toContain("path");

    const beyond = setsReaching(shape, {
      minX: -5,
      minY: 200,
      maxX: -4,
      maxY: 201,
    });
    expect(types(beyond)).toEqual([]);
  });
});

describe("canvasInUserSpace", () => {
  it("takes the canvas back through the transform", () => {
    const zoom = 1_000_000;
    const box = canvasInUserSpace(
      contextWith(matrix([zoom, 0, 0, zoom, -DEEP.x * zoom, -DEEP.y * zoom])),
    )!;
    expect(box.scale).toBeCloseTo(zoom);
    expect(box.minX).toBeCloseTo(DEEP.x, 5);
    expect(box.maxX).toBeCloseTo(DEEP.x + 1200 / zoom, 5);
  });

  it("holds the whole canvas when the transform rotates", () => {
    const box = canvasInUserSpace(
      contextWith(
        matrix([Math.SQRT1_2, Math.SQRT1_2, -Math.SQRT1_2, Math.SQRT1_2, 0, 0]),
        100,
      ),
    )!;
    // a 100px square turned 45° spans its diagonal
    expect(box.maxX - box.minX).toBeGreaterThan(141);
    expect(box.maxY - box.minY).toBeGreaterThan(141);
  });

  it("gives up on a transform that cannot be inverted", () => {
    expect(
      canvasInUserSpace(contextWith(matrix([0, 0, 0, 0, 0, 0]))),
    ).toBeNull();
  });
});

describe("visibleDrawable", () => {
  it("draws everything at ordinary zooms", () => {
    const shape = card();
    expect(
      visibleDrawable(shape, contextWith(matrix([2, 0, 0, 2, 0, 0])), 490),
    ).toBe(shape);
  });

  it("drops the stroke a million times closer", () => {
    const zoom = 1_000_000;
    const kept = visibleDrawable(
      card(),
      contextWith(matrix([zoom, 0, 0, zoom, -DEEP.x * zoom, -DEEP.y * zoom])),
      490,
    );
    expect(types(kept)).toEqual(["fillPath"]);
  });
});
