import React from "react";

import { pointFrom, type LocalPoint } from "@excalidraw/math";

import {
  elementWithCanvasCache,
  getArrowheadPoints,
  ShapeCache,
} from "@excalidraw/element";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { render, waitFor } from "./test-utils";

describe("thick arrow rendering", () => {
  beforeEach(async () => {
    await render(<Excalidraw />);
    // jsdom gives the editor no size, which culls every element
    API.setAppState({ width: 800, height: 600 });
  });

  it.each([4, 20, 40])(
    "leaves room in the cached bitmap for the arrowhead of a %ipx stroke",
    async (strokeWidth) => {
      // horizontal, so the bitmap's height is all padding
      const arrow = API.createElement({
        type: "arrow",
        x: 100,
        y: 100,
        width: 400,
        height: 0,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(400, 0)],
        endArrowhead: "triangle",
        roughness: 0,
        strokeWidth,
      });
      API.setElements([arrow]);

      const canvas = await waitFor(() => {
        const cached = elementWithCanvasCache.get(arrow);
        expect(cached).toBeDefined();
        return cached!;
      });

      const [, , , y1, , y2] = getArrowheadPoints(
        arrow,
        ShapeCache.generateElementShape(arrow, null),
        "end",
        "triangle",
      )!;
      // the arrowhead's sides plus the stroke drawn around them
      const reach = Math.max(Math.abs(y1), Math.abs(y2)) + strokeWidth / 2;

      expect(canvas.canvas.height / canvas.scale / 2).toBeGreaterThanOrEqual(
        reach,
      );
    },
  );
});
