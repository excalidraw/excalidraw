import { exportScene } from "../../../excalidraw/scene/export";

import { newElement } from "../newElement";
import { ShapeCache, getElementShape } from "../shape";

import type {
  ExcalidrawHexagonElement,
  NonDeletedExcalidrawElement,
} from "../types";

const hexagon = newElement({
  type: "hexagon",
  x: 10,
  y: 20,
  width: 100,
  height: 50,
}) as ExcalidrawHexagonElement;

describe("hexagon shape", () => {
  it("generates a roughjs drawable", () => {
    expect(ShapeCache.generateElementShape(hexagon, null)).toBeDefined();
  });

  it("returns a 6 point polygon geometric shape", () => {
    const shape = getElementShape(hexagon, new Map());
    expect(shape.type).toBe("polygon");
    // polygon() closes the ring by repeating the first point (like diamond)
    const data = (shape as any).data as unknown[];
    expect(data).toHaveLength(7);
    expect(data[0]).toEqual(data[6]);
  });

  it("exports to svg with a path", async () => {
    const svg = await exportScene({
      type: "svg",
      data: { elements: [hexagon as NonDeletedExcalidrawElement], files: {} },
      config: { canvasBackgroundColor: false },
    });
    expect(svg.querySelector("path")).not.toBeNull();
  });
});
