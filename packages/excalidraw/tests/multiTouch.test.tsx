import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Pointer, UI } from "./helpers/ui";
import { render } from "./test-utils";

const { h } = window;

const finger1 = new Pointer("touch", 1);
const finger2 = new Pointer("touch", 2);

/** starts drawing with finger1, then pinches with a second finger */
const drawThenPinch = (dx: number, dy: number) => {
  finger1.downAt(100, 100);
  finger1.moveTo(100 + dx, 100 + dy);
  finger2.downAt(300, 300);
  finger1.moveTo(100 + dx - 20, 100 + dy - 20);
  finger2.moveTo(320, 320);
  finger1.upAt();
  finger2.upAt();
};

const nonDeleted = () => h.elements.filter((element) => !element.isDeleted);

describe("a second finger while drawing", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  // #5176
  it.each(["rectangle", "ellipse", "diamond", "arrow", "line"] as const)(
    "should discard a %s just started by the first finger of a pinch",
    (tool) => {
      UI.clickTool(tool);
      drawThenPinch(10, 5);

      expect(nonDeleted()).toHaveLength(0);
      expect(h.state.newElement).toBe(null);
    },
  );

  it("should keep a shape drawn on purpose before a second finger touches", () => {
    UI.clickTool("rectangle");
    drawThenPinch(200, 150);

    expect(nonDeleted()).toHaveLength(1);
    expect(nonDeleted()[0].type).toBe("rectangle");
  });

  it("should discard an arrow just started from a shape without leaving it bound to it", () => {
    const rectangle = API.createElement({
      type: "rectangle",
      x: 50,
      y: 50,
      width: 100,
      height: 100,
    });
    API.setElements([rectangle]);
    UI.clickTool("arrow");
    drawThenPinch(10, 5);

    expect(nonDeleted().map((element) => element.id)).toEqual([rectangle.id]);
    const boundIds = (
      h.elements.find((element) => element.id === rectangle.id)!
        .boundElements ?? []
    ).map(({ id }) => id);
    expect(
      boundIds.every((id) =>
        h.elements.some((element) => element.id === id && !element.isDeleted),
      ),
    ).toBe(true);
  });

  it("should still discard a freedraw spike", () => {
    UI.clickTool("freedraw");
    drawThenPinch(10, 5);

    expect(nonDeleted()).toHaveLength(0);
  });
});
