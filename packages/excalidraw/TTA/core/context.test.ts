import { arrayToMap } from "@excalidraw/common";
import { convertToExcalidrawElements } from "@excalidraw/element";

import { toCanvasContext } from "./context";

describe("toCanvasContext", () => {
  it("folds labels into their containers and lists arrow bindings", () => {
    const elements = convertToExcalidrawElements(
      [
        {
          type: "rectangle",
          id: "a",
          x: 0,
          y: 0,
          width: 100,
          height: 50,
          label: { text: "Start" },
        },
        { type: "ellipse", id: "b", x: 300, y: 0, width: 100, height: 50 },
        {
          type: "arrow",
          id: "ab",
          x: 100,
          y: 25,
          start: { id: "a" },
          end: { id: "b" },
        },
        { type: "text", id: "t", x: 0, y: 100, text: "note" },
      ],
      { regenerateIds: false },
    );
    const { elements: canvas } = toCanvasContext(
      elements,
      arrayToMap(elements),
    );
    expect(canvas.map((element) => element.id)).toEqual(["a", "b", "ab", "t"]);
    expect(canvas[0]).toMatchObject({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 100,
      height: 50,
      text: "Start",
    });
    expect(canvas[1]).not.toHaveProperty("text");
    expect(canvas[2]).toMatchObject({ type: "arrow", start: "a", end: "b" });
    expect(canvas[3]).toMatchObject({ type: "text", text: "note" });
  });
});
