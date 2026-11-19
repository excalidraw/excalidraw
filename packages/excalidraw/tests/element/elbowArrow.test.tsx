import { ARROW_TYPE, DEFAULT_ZOOM, KEYS, arrayToMap } from "@excalidraw/common";
import { pointFrom } from "@excalidraw/math";

import {
  bindBindingElement,
  getBindingGap,
  updateElbowArrowPoints,
  updateElbowArrowRoute,
  validateElbowPoints,
  Scene,
} from "@excalidraw/element";

import type { LocalPoint } from "@excalidraw/math";

import type {
  ExcalidrawArrowElement,
  ExcalidrawBindableElement,
  ExcalidrawElbowArrowElement,
  FixedPoint,
  NonDeleted,
  NonDeletedSceneElementsMap,
} from "@excalidraw/element/types";

import { Excalidraw } from "../../index";
import { actionSelectAll } from "../../actions/index";
import { actionChangeArrowhead } from "../../actions/actionProperties";
import { actionDuplicateSelection } from "../../actions/actionDuplicateSelection";
import { API } from "../helpers/api";
import { Keyboard, Pointer, UI } from "../helpers/ui";
import { act, fireEvent, queryByTestId, render } from "../test-utils";
import { GlobalTestState } from "../test-utils";

const { h } = window;

const mouse = new Pointer("mouse");

describe("elbow arrow segment move", () => {
  beforeEach(async () => {
    localStorage.clear();
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("can move the second segment of a fully connected elbow arrow", () => {
    UI.createElement("rectangle", {
      x: -100,
      y: -50,
      width: 100,
      height: 100,
    });
    UI.createElement("rectangle", {
      x: 200,
      y: 150,
      width: 100,
      height: 100,
    });

    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");

    mouse.reset();
    mouse.moveTo(0, 0);
    mouse.click();
    mouse.moveTo(200, 200);
    mouse.click();

    mouse.reset();
    mouse.moveTo(100, 100);
    mouse.down();
    mouse.moveTo(115, 100);
    mouse.up();

    const arrow = h.scene.getSelectedElements(
      h.state,
    )[0] as ExcalidrawElbowArrowElement;

    expect(h.state.selectedElementIds).toEqual({ [arrow.id]: true });
    expect(arrow.fixedSegments?.length).toBe(1);

    // the moved segment is where it was dragged to
    expect(arrow.x + arrow.points[1][0]).toBeCloseTo(115);
    expect(arrow.points).toCloselyEqualPoints([
      [0, 0],
      [109, 0],
      [109, 200],
      [188, 200],
    ]);

    mouse.reset();
    mouse.moveTo(105, 74.275);
    mouse.doubleClick();

    expect(arrow.points).toCloselyEqualPoints([
      [0, 0],
      [109, 0],
      [109, 200],
      [188, 200],
    ]);
  });

  it("can move the second segment of an unconnected elbow arrow", () => {
    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");

    mouse.reset();
    mouse.moveTo(0, 0);
    mouse.click();
    mouse.moveTo(250, 200);
    mouse.click();

    mouse.reset();
    mouse.moveTo(125, 100);
    mouse.down();
    mouse.moveTo(130, 100);
    mouse.up();

    const arrow = h.scene.getSelectedElements(
      h.state,
    )[0] as ExcalidrawArrowElement;

    expect(arrow.points).toCloselyEqualPoints([
      [0, 0],
      [130, 0],
      [130, 200],
      [250, 200],
    ]);

    mouse.reset();
    mouse.moveTo(130, 100);
    mouse.doubleClick();

    expect(arrow.points).toCloselyEqualPoints([
      [0, 0],
      [125, 0],
      [125, 200],
      [250, 200],
    ]);
  });
});

describe("elbow arrow routing", () => {
  beforeEach(async () => {
    localStorage.clear();
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("can properly generate orthogonal arrow points", () => {
    const scene = new Scene();
    const arrow = API.createElement({
      type: "arrow",
      elbowed: true,
    }) as NonDeleted<ExcalidrawElbowArrowElement>;
    scene.insertElement(arrow);
    h.app.scene.mutateElement(arrow, {
      points: [
        pointFrom<LocalPoint>(-45 - arrow.x, -100.1 - arrow.y),
        pointFrom<LocalPoint>(45 - arrow.x, 99.9 - arrow.y),
      ],
    });
    expect(arrow.points).toEqual([
      [0, 0],
      [0, 100],
      [90, 100],
      [90, 200],
    ]);
    expect(arrow.x).toEqual(-45);
    expect(arrow.y).toEqual(-100.1);
    expect(arrow.width).toEqual(90);
    expect(arrow.height).toEqual(200);
  });

  it("can move an elbow arrow to the origin while routing it", () => {
    const arrow = API.createElement({
      type: "arrow",
      elbowed: true,
      x: 5,
      y: 5,
      points: [pointFrom(0, 0), pointFrom(100, 0)],
    }) as NonDeleted<ExcalidrawElbowArrowElement>;
    API.setElements([arrow]);

    h.scene.mutateElement(arrow, { x: 0, y: 0, points: arrow.points });

    expect([arrow.x, arrow.y]).toEqual([0, 0]);
  });

  it("can generate proper points for bound elbow arrow", () => {
    const rectangle1 = API.createElement({
      type: "rectangle",
      x: -150,
      y: -150,
      width: 100,
      height: 100,
    }) as NonDeleted<ExcalidrawBindableElement>;
    const rectangle2 = API.createElement({
      type: "rectangle",
      x: 50,
      y: 50,
      width: 100,
      height: 100,
    }) as NonDeleted<ExcalidrawBindableElement>;
    const arrow = API.createElement({
      type: "arrow",
      elbowed: true,
      x: -45,
      y: -100.1,
      width: 90,
      height: 200,
      points: [pointFrom(0, 0), pointFrom(90, 200)],
    }) as NonDeleted<ExcalidrawElbowArrowElement>;
    API.setElements([rectangle1, rectangle2, arrow]);

    bindBindingElement(
      arrow,
      rectangle1,
      "orbit",
      "start",
      h.scene,
      DEFAULT_ZOOM,
    );
    bindBindingElement(
      arrow,
      rectangle2,
      "orbit",
      "end",
      h.scene,
      DEFAULT_ZOOM,
    );

    expect(arrow.startBinding).not.toBe(null);
    expect(arrow.endBinding).not.toBe(null);

    h.scene.mutateElement(arrow, {
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(90, 200)],
    });

    expect(arrow.points).toCloselyEqualPoints([
      [0, 0],
      [44, 0],
      [44, 200],
      [88, 200],
    ]);
  });
});

describe("elbow arrow ui", () => {
  const endOf = (arrow: ExcalidrawArrowElement) => {
    const end = arrow.points[arrow.points.length - 1];
    return [[arrow.x + end[0], arrow.y + end[1]]];
  };

  beforeEach(async () => {
    localStorage.clear();
    await render(<Excalidraw handleKeyboardGlobally={true} />);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 1,
      clientY: 1,
    });
    const contextMenu = UI.queryContextMenu();
    fireEvent.click(queryByTestId(contextMenu!, "stats")!);
  });

  it("can follow bound shapes", async () => {
    UI.createElement("rectangle", {
      x: -150,
      y: -150,
      width: 100,
      height: 100,
    });
    UI.createElement("rectangle", {
      x: 50,
      y: 50,
      width: 100,
      height: 100,
    });

    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");

    expect(h.state.currentItemArrowType).toBe(ARROW_TYPE.elbow);

    mouse.reset();
    mouse.moveTo(-53, -99);
    mouse.click();
    mouse.moveTo(53, 99);
    mouse.click();

    const arrow = h.scene.getSelectedElements(
      h.state,
    )[0] as ExcalidrawArrowElement;

    expect(arrow.type).toBe("arrow");
    expect(arrow.elbowed).toBe(true);
    expect(arrow.points).toCloselyEqualPoints([
      [0, 0],
      [44, 0],
      [44, 200],
      [88, 200],
    ]);
  });

  it("can follow bound rotated shapes", async () => {
    UI.createElement("rectangle", {
      x: -150,
      y: -150,
      width: 100,
      height: 100,
    });
    UI.createElement("rectangle", {
      x: 50,
      y: 50,
      width: 100,
      height: 100,
    });

    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");

    mouse.reset();
    mouse.moveTo(-53, -99);
    mouse.click();
    mouse.moveTo(53, 99);
    mouse.click();

    const arrow = h.scene.getSelectedElements(
      h.state,
    )[0] as ExcalidrawArrowElement;

    mouse.click(51, 51);

    const inputAngle = UI.queryStatsProperty("A")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    UI.updateInput(inputAngle, String("40"));

    expect(arrow.points.map((point) => point.map(Math.round))).toEqual([
      [0, 0],
      [51, 0],
      [51, 164],
      [101, 164],
    ]);
  });

  it("binds to the outline without Alt held", async () => {
    const rect = UI.createElement("rectangle", {
      x: 200,
      y: 0,
      width: 100,
      height: 100,
    });

    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");

    mouse.reset();
    mouse.downAt(0, 50);
    mouse.moveTo(240, 40);
    mouse.up();

    const arrow = h.scene.getSelectedElements(
      h.state,
    )[0] as ExcalidrawElbowArrowElement;

    expect(arrow.endBinding?.elementId).toBe(rect.id);
    expect(arrow.endBinding?.mode).toBe("orbit");
    // the end is snapped onto the outline, not left where it was dropped
    const end = arrow.points[arrow.points.length - 1];
    expect(arrow.y + end[1]).toBeLessThan(0);
  });

  it("enters the side its end snaps to while dragged deep inside the element", async () => {
    UI.createElement("rectangle", {
      x: 0,
      y: 0,
      width: 300,
      height: 200,
    });
    UI.createElement("rectangle", {
      x: 300,
      y: 600,
      width: 300,
      height: 200,
    });

    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");

    mouse.reset();
    mouse.downAt(305, 100);
    mouse.moveTo(450, 400);
    // 20px under the top edge, beyond the binding distance, near the top
    // right corner: the end snaps onto the top edge, so the arrow comes down
    // into it rather than going past the element's right side and back
    // along its top edge
    mouse.moveTo(565, 620);

    const arrow = h.elements[
      h.elements.length - 1
    ] as ExcalidrawElbowArrowElement;
    const route = () =>
      arrow.points.map((point) => [
        Math.round(arrow.x + point[0]),
        Math.round(arrow.y + point[1]),
      ]);

    const expected = [
      [306, 100],
      [565, 100],
      [565, 594],
    ];
    expect(route()).toEqual(expected);

    mouse.up();

    // the same as the route once it's dropped there
    expect(route()).toEqual(expected);
  });

  it("binds inside the element with Alt held", async () => {
    const rect = UI.createElement("rectangle", {
      x: 200,
      y: 0,
      width: 100,
      height: 100,
    });

    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");

    mouse.reset();
    Keyboard.withModifierKeys({ alt: true }, () => {
      mouse.downAt(0, 50);
      mouse.moveTo(240, 40);
      mouse.up();
    });

    const arrow = h.scene.getSelectedElements(
      h.state,
    )[0] as ExcalidrawElbowArrowElement;

    expect(arrow.endBinding?.elementId).toBe(rect.id);
    expect(arrow.endBinding?.mode).toBe("inside");
    expect(arrow.endBinding?.fixedPoint[0]).toBeCloseTo(0.4);
    expect(arrow.endBinding?.fixedPoint[1]).toBeCloseTo(0.4);
    expect(rect.boundElements).toContainEqual({ id: arrow.id, type: "arrow" });

    const end = arrow.points[arrow.points.length - 1];
    expect([[arrow.x + end[0], arrow.y + end[1]]]).toCloselyEqualPoints([
      [240, 40],
    ]);
    expect(validateElbowPoints(arrow.points)).toBe(true);

    // follows the element, staying inside it where it was bound
    UI.clickTool("selection");
    mouse.reset();
    mouse.downAt(200, 80);
    mouse.moveTo(300, 180);
    mouse.up();

    expect(rect.x).toBe(300);
    expect(arrow.endBinding?.mode).toBe("inside");
    const movedEnd = arrow.points[arrow.points.length - 1];
    expect([
      [arrow.x + movedEnd[0], arrow.y + movedEnd[1]],
    ]).toCloselyEqualPoints([[340, 140]]);
    expect(validateElbowPoints(arrow.points)).toBe(true);
  });

  it("keeps an inside bound end inside while dragged within the same element, and snaps to outline in the gap", async () => {
    const rect = UI.createElement("rectangle", {
      x: 200,
      y: 0,
      width: 100,
      height: 100,
    });

    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");

    mouse.reset();
    Keyboard.withModifierKeys({ alt: true }, () => {
      mouse.downAt(0, 50);
      mouse.moveTo(240, 40);
      mouse.up();
    });

    const arrow = h.scene.getSelectedElements(
      h.state,
    )[0] as ExcalidrawElbowArrowElement;
    expect(arrow.endBinding?.mode).toBe("inside");
    const endOf = () => {
      const end = arrow.points[arrow.points.length - 1];
      return [[arrow.x + end[0], arrow.y + end[1]]];
    };

    UI.clickTool("selection");
    mouse.reset();
    mouse.downAt(240, 40);
    mouse.moveTo(250, 30);

    // Staying inside the element keeps it inside-bound without needing Alt
    expect(arrow.endBinding?.mode).toBe("inside");
    expect(h.state.suggestedBinding?.element.id).toBe(rect.id);
    expect(h.state.suggestedBinding?.inside).toBe(true);
    expect(endOf()).toCloselyEqualPoints([[250, 30]]);

    // Moving into the outer binding gap snaps onto the outline
    mouse.moveTo(250, -5);
    expect(h.state.suggestedBinding?.element.id).toBe(rect.id);
    expect(h.state.suggestedBinding?.inside).toBe(false);
    const [[previewX, previewY]] = endOf();
    expect(previewY).toBeLessThan(0);

    mouse.up();

    expect(arrow.endBinding?.elementId).toBe(rect.id);
    expect(arrow.endBinding?.mode).toBe("orbit");
    expect(endOf()).toCloselyEqualPoints([[previewX, previewY]]);
  });

  it("switches between inside and outline binding as Alt is pressed and released without moving", async () => {
    const rect = UI.createElement("rectangle", {
      x: 200,
      y: 0,
      width: 100,
      height: 100,
    });

    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");

    mouse.reset();
    mouse.downAt(0, 50);
    mouse.moveTo(240, 40);

    const arrow = h.state.newElement as ExcalidrawElbowArrowElement;
    const endOf = () => {
      const end = arrow.points[arrow.points.length - 1];
      return [[arrow.x + end[0], arrow.y + end[1]]];
    };

    expect(endOf()[0][1]).toBeLessThan(0);

    Keyboard.withModifierKeys({ alt: true }, () => {
      Keyboard.keyDown(KEYS.ALT);
    });

    expect(endOf()).toCloselyEqualPoints([[240, 40]]);
    // no midpoint indicators while binding inside
    expect(h.state.suggestedBinding?.element.id).toBe(rect.id);
    expect(h.state.suggestedBinding?.inside).toBe(true);
    expect(h.state.suggestedBinding?.midPoint).toBeUndefined();
    // bound only on drop
    expect(arrow.endBinding).toBe(null);
    expect(rect.boundElements ?? []).toEqual([]);

    Keyboard.keyUp(KEYS.ALT);

    expect(endOf()[0][1]).toBeLessThan(0);
    expect(h.state.suggestedBinding?.element.id).toBe(rect.id);
    expect(h.state.suggestedBinding?.inside).toBe(false);

    mouse.up();

    expect(arrow.endBinding?.elementId).toBe(rect.id);
    expect(arrow.endBinding?.mode).toBe("orbit");
  });

  it("moves the click-to-place preview inside when Alt is pressed without moving", async () => {
    const rect = UI.createElement("rectangle", {
      x: 200,
      y: 0,
      width: 100,
      height: 100,
    });

    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");

    mouse.reset();
    mouse.moveTo(0, 50);
    mouse.click();
    mouse.moveTo(240, 40);

    const arrow = h.state.multiElement as ExcalidrawElbowArrowElement;
    const endOf = () => {
      const end = arrow.points[arrow.points.length - 1];
      return [arrow.x + end[0], arrow.y + end[1]];
    };

    expect(endOf()[1]).toBeLessThan(0);

    Keyboard.withModifierKeys({ alt: true }, () => {
      Keyboard.keyDown(KEYS.ALT);
    });

    // the preview already shows where the click will put the end, which
    // binds it
    expect(endOf()[0]).toBeCloseTo(240);
    expect(endOf()[1]).toBeCloseTo(40);
    expect(h.state.suggestedBinding?.element.id).toBe(rect.id);
    expect(h.state.suggestedBinding?.inside).toBe(true);
    expect(arrow.endBinding).toBe(null);
    expect(rect.boundElements ?? []).toEqual([]);

    Keyboard.withModifierKeys({ alt: true }, () => {
      mouse.click();
    });

    expect(h.state.multiElement).toBe(null);
    expect(arrow.endBinding?.elementId).toBe(rect.id);
    expect(arrow.endBinding?.mode).toBe("inside");
    expect(endOf()[0]).toBeCloseTo(240);
    expect(endOf()[1]).toBeCloseTo(40);
    expect(validateElbowPoints(arrow.points)).toBe(true);
  });

  it("moves the click-to-place preview onto the outline when Alt is released without moving", async () => {
    const rect = UI.createElement("rectangle", {
      x: 200,
      y: 0,
      width: 100,
      height: 100,
    });

    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");

    mouse.reset();
    mouse.moveTo(0, 50);
    mouse.click();
    Keyboard.withModifierKeys({ alt: true }, () => {
      mouse.moveTo(240, 40);
    });

    const arrow = h.state.multiElement as ExcalidrawElbowArrowElement;
    const endOf = () => {
      const end = arrow.points[arrow.points.length - 1];
      return [arrow.x + end[0], arrow.y + end[1]];
    };

    expect(endOf()[0]).toBeCloseTo(240);
    expect(endOf()[1]).toBeCloseTo(40);

    Keyboard.keyUp(KEYS.ALT);

    // the preview already shows where the click will put the end
    const [previewX, previewY] = endOf();
    expect(previewY).toBeLessThan(0);

    mouse.click();

    expect(h.state.multiElement).toBe(null);
    expect(arrow.endBinding?.elementId).toBe(rect.id);
    expect(arrow.endBinding?.mode).toBe("orbit");
    expect(endOf()[0]).toBeCloseTo(previewX);
    expect(endOf()[1]).toBeCloseTo(previewY);
    expect(validateElbowPoints(arrow.points)).toBe(true);
  });

  describe("finishing click-to-place before the end is placed", () => {
    const isDeleted = (id: string) =>
      h.elements.find((element) => element.id === id)?.isDeleted;

    it.each([
      ["Escape", "straight", KEYS.ESCAPE, [250, 50]],
      ["Enter", "straight", KEYS.ENTER, [250, 50]],
      ["Escape", "bent", KEYS.ESCAPE, [240, 140]],
      ["Enter", "bent", KEYS.ENTER, [240, 140]],
    ] as const)(
      "discards the arrow on %s with a %s route",
      (_key, _route, key, [x, y]) => {
        UI.clickTool("arrow");
        UI.clickOnTestId("elbow-arrow");

        mouse.reset();
        mouse.moveTo(0, 50);
        mouse.click();
        mouse.moveTo(x, y);

        const arrow = h.state.multiElement as ExcalidrawElbowArrowElement;
        expect(arrow.points.length).toBe(x === 250 ? 2 : 4);

        Keyboard.keyPress(key);

        expect(h.state.multiElement).toBe(null);
        expect(isDeleted(arrow.id)).toBe(true);
      },
    );

    it("drops the discarded arrow from the element its start was bound to", () => {
      const start = UI.createElement("rectangle", {
        x: -100,
        y: 0,
        width: 80,
        height: 100,
      });
      const end = UI.createElement("rectangle", {
        x: 200,
        y: 0,
        width: 100,
        height: 100,
      });

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");

      mouse.reset();
      mouse.moveTo(-15, 50);
      mouse.click();
      Keyboard.withModifierKeys({ alt: true }, () => {
        mouse.moveTo(240, 40);
      });

      const arrow = h.state.multiElement as ExcalidrawElbowArrowElement;
      expect(arrow.startBinding?.elementId).toBe(start.id);
      expect(start.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);
      // the end is only previewed inside, it binds on the click
      expect(h.state.suggestedBinding?.element.id).toBe(end.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);
      expect(arrow.endBinding).toBe(null);

      Keyboard.keyPress(KEYS.ESCAPE);

      expect(h.state.multiElement).toBe(null);
      expect(isDeleted(arrow.id)).toBe(true);
      expect(start.boundElements ?? []).toEqual([]);
      expect(end.boundElements ?? []).toEqual([]);
    });
  });

  describe("retargeting a bound end", () => {
    // An elbow arrow bound to `from`, with `to` below it, and the arrow's end
    // ready to be dragged
    const setup = () => {
      const from = UI.createElement("rectangle", {
        x: 200,
        y: 0,
        width: 100,
        height: 100,
      });
      const to = UI.createElement("rectangle", {
        x: 200,
        y: 300,
        width: 100,
        height: 100,
      });

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");
      mouse.reset();
      mouse.downAt(0, 50);
      mouse.moveTo(240, 40);
      mouse.up();

      const arrow = h.scene.getSelectedElements(
        h.state,
      )[0] as ExcalidrawElbowArrowElement;
      expect(arrow.endBinding?.elementId).toBe(from.id);
      expect(from.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);

      UI.clickTool("selection");
      const end = arrow.points[arrow.points.length - 1];
      mouse.reset();
      mouse.downAt(arrow.x + end[0], arrow.y + end[1]);

      const endOf = () => {
        const end = arrow.points[arrow.points.length - 1];
        return [[arrow.x + end[0], arrow.y + end[1]]];
      };

      return { from, to, arrow, endOf };
    };

    it("drops the arrow from the original element when dropped on the canvas", () => {
      const { from, to, arrow, endOf } = setup();

      Keyboard.withModifierKeys({ alt: true }, () => {
        mouse.moveTo(240, 340);

        // while inside the other element, it's only shown bound there, the
        // bindings are changed on drop
        expect(endOf()).toCloselyEqualPoints([[240, 340]]);
        expect(h.state.suggestedBinding?.element.id).toBe(to.id);
        expect(h.state.suggestedBinding?.inside).toBe(true);
        expect(arrow.endBinding?.elementId).toBe(from.id);
        expect(from.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);
        expect(to.boundElements ?? []).toEqual([]);

        mouse.moveTo(600, 600);
        mouse.up();
      });

      expect(arrow.endBinding).toBe(null);
      expect(from.boundElements ?? []).toEqual([]);
      expect(to.boundElements ?? []).toEqual([]);
    });

    it("moves the arrow from the original element to the one its end is dropped on without Alt", () => {
      const { from, to, arrow } = setup();

      mouse.moveTo(240, 340);
      mouse.up();

      expect(arrow.endBinding?.elementId).toBe(to.id);
      expect(arrow.endBinding?.mode).toBe("orbit");
      expect(from.boundElements ?? []).toEqual([]);
      expect(to.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);
    });

    it("moves the arrow from the original element to the one dropped in", () => {
      const { from, to, arrow } = setup();

      Keyboard.withModifierKeys({ alt: true }, () => {
        mouse.moveTo(240, 340);
        mouse.up();
      });

      expect(arrow.endBinding?.elementId).toBe(to.id);
      expect(arrow.endBinding?.mode).toBe("inside");
      expect(from.boundElements ?? []).toEqual([]);
      expect(to.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);
    });

    it("keeps the arrow on the original element when dragged back onto it", () => {
      const { from, to, arrow } = setup();

      Keyboard.withModifierKeys({ alt: true }, () => {
        mouse.moveTo(240, 340);
        mouse.moveTo(260, 60);
        mouse.up();
      });

      expect(arrow.endBinding?.elementId).toBe(from.id);
      expect(arrow.endBinding?.mode).toBe("inside");
      expect(from.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);
      expect(to.boundElements ?? []).toEqual([]);
    });
  });

  describe("changing the arrow type of an inside bound arrow", () => {
    // A straight arrow from the canvas into `rect`, its end bound inside at
    // [0.54, 0.35]
    const setup = (elbowed = false) => {
      const rect = API.createElement({
        type: "rectangle",
        id: "rect",
        x: 200,
        y: 0,
        width: 100,
        height: 100,
        boundElements: [{ id: "arrow", type: "arrow" }],
      });
      const arrow = API.createElement({
        type: "arrow",
        id: "arrow",
        x: 0,
        y: 50,
        elbowed,
        points: elbowed
          ? [
              pointFrom<LocalPoint>(0, 0),
              pointFrom<LocalPoint>(127, 0),
              pointFrom<LocalPoint>(127, -15),
              pointFrom<LocalPoint>(254, -15),
            ]
          : [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(254, -15)],
        endBinding: {
          elementId: rect.id,
          mode: "inside",
          fixedPoint: [0.54, 0.35],
        },
      });
      API.setElements([rect, arrow]);
      API.setSelectedElements([arrow]);

      return {
        rect: h.elements[0] as ExcalidrawBindableElement,
        arrow: () => h.elements[1] as ExcalidrawArrowElement,
      };
    };

    it("keeps the inside anchor when changed to elbow", () => {
      const { rect, arrow } = setup();

      UI.clickOnTestId("elbow-arrow");

      expect(arrow().elbowed).toBe(true);
      expect(arrow().endBinding?.elementId).toBe(rect.id);
      expect(arrow().endBinding?.mode).toBe("inside");
      expect(arrow().endBinding?.fixedPoint[0]).toBeCloseTo(0.54);
      expect(arrow().endBinding?.fixedPoint[1]).toBeCloseTo(0.35);
      expect(endOf(arrow())).toCloselyEqualPoints([[254, 35]]);
      expect(validateElbowPoints(arrow().points)).toBe(true);
    });

    it("keeps the inside anchor when changed from elbow", () => {
      const { rect, arrow } = setup(true);

      UI.clickOnTestId("sharp-arrow");

      expect(arrow().elbowed).toBe(false);
      expect(arrow().endBinding?.elementId).toBe(rect.id);
      expect(arrow().endBinding?.mode).toBe("inside");
      expect(arrow().endBinding?.fixedPoint[0]).toBeCloseTo(0.54);
      expect(arrow().endBinding?.fixedPoint[1]).toBeCloseTo(0.35);
      expect(endOf(arrow())).toCloselyEqualPoints([[254, 35]]);
    });

    it("keeps the inside anchor when changed to round", () => {
      const { rect, arrow } = setup();

      UI.clickOnTestId("round-arrow");

      expect(arrow().roundness).not.toBe(null);
      expect(arrow().endBinding?.elementId).toBe(rect.id);
      expect(arrow().endBinding?.mode).toBe("inside");
      expect(arrow().endBinding?.fixedPoint[0]).toBeCloseTo(0.54);
      expect(arrow().endBinding?.fixedPoint[1]).toBeCloseTo(0.35);
      expect(endOf(arrow())).toCloselyEqualPoints([[254, 35]]);
    });
  });

  describe("starting an elbow arrow inside an element", () => {
    const startOf = (arrow: ExcalidrawElbowArrowElement) => [
      [arrow.x + arrow.points[0][0], arrow.y + arrow.points[0][1]],
    ];

    it("binds inside while dragging within the start element and drops inside", () => {
      const rect = UI.createElement("rectangle", {
        x: 100,
        y: 100,
        width: 200,
        height: 200,
      });

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");

      mouse.reset();
      mouse.downAt(220, 200);
      const arrow = h.state.newElement as ExcalidrawElbowArrowElement;
      expect(startOf(arrow)).toCloselyEqualPoints([[220, 200]], 1);

      mouse.moveTo(260, 220);

      expect(startOf(arrow)).toCloselyEqualPoints([[220, 200]], 1);
      expect(endOf(arrow)).toCloselyEqualPoints([[260, 220]]);
      expect(h.state.suggestedBinding?.element.id).toBe(rect.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);
      expect(h.state.suggestedBinding?.midPoint).toBeUndefined();

      mouse.up();

      expect(arrow.startBinding?.elementId).toBe(rect.id);
      expect(arrow.startBinding?.mode).toBe("inside");
      expect(arrow.endBinding?.elementId).toBe(rect.id);
      expect(arrow.endBinding?.mode).toBe("inside");
      expect(startOf(arrow)).toCloselyEqualPoints([[220, 200]], 1);
      expect(endOf(arrow)).toCloselyEqualPoints([[260, 220]]);
      expect(validateElbowPoints(arrow.points)).toBe(true);
    });

    it("switches to orbit outside the start element, restores inside if re-entered before release, and orbits on a later drag", () => {
      const rect = UI.createElement("rectangle", {
        x: 100,
        y: 100,
        width: 200,
        height: 200,
      });

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");

      mouse.reset();
      mouse.downAt(140, 200);
      mouse.moveTo(220, 200);

      const arrow = h.state.newElement as ExcalidrawElbowArrowElement;
      expect(startOf(arrow)).toCloselyEqualPoints([[140, 200]], 1);
      expect(endOf(arrow)).toCloselyEqualPoints([[220, 200]]);

      // Leaving rect switches start to orbit on rect's outline
      mouse.moveTo(380, 200);
      expect(startOf(arrow)[0][0]).toBeLessThan(100);
      expect(endOf(arrow)).toCloselyEqualPoints([[380, 200]]);

      // Re-entering rect before releasing returns both ends to inside-binding
      mouse.moveTo(240, 200);
      expect(h.state.suggestedBinding?.element.id).toBe(rect.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);
      expect(startOf(arrow)).toCloselyEqualPoints([[140, 200]], 1);
      expect(endOf(arrow)).toCloselyEqualPoints([[240, 200]]);

      // Drop outside rect so the creation gesture finishes
      mouse.moveTo(380, 200);
      mouse.up();

      expect(arrow.startBinding?.elementId).toBe(rect.id);
      expect(arrow.startBinding?.mode).toBe("orbit");
      expect(arrow.endBinding).toBe(null);

      // Starting a new drag from outside rect and moving back in orbit-binds rect
      UI.clickTool("selection");
      mouse.reset();
      mouse.downAt(380, 200);
      mouse.moveTo(260, 130);
      expect(h.state.suggestedBinding?.element.id).toBe(rect.id);
      expect(h.state.suggestedBinding?.inside).toBe(false);
      expect(endOf(arrow)[0][1]).toBeLessThan(100);
      mouse.up();

      expect(arrow.endBinding?.elementId).toBe(rect.id);
      expect(arrow.endBinding?.mode).toBe("orbit");
    });

    it("keeps enclosing outer shape P inside-bound across leaving and re-entering P until release", () => {
      const outer = API.createElement({
        type: "rectangle",
        x: 0,
        y: 0,
        width: 600,
        height: 400,
      });
      // Opaque inner shape A inside outer shape P
      const innerA = API.createElement({
        type: "rectangle",
        x: 60,
        y: 100,
        width: 120,
        height: 120,
        backgroundColor: "#a5d8ff",
      });
      // Sibling shape C inside P, does not enclose A
      const siblingC = API.createElement({
        type: "rectangle",
        x: 360,
        y: 100,
        width: 120,
        height: 120,
      });
      API.setElements([outer, innerA, siblingC]);

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");

      mouse.reset();
      mouse.downAt(110, 160);
      mouse.moveTo(150, 160);

      const arrow = h.state.newElement as ExcalidrawElbowArrowElement;
      // Still inside A: both ends stay inside A
      expect(startOf(arrow)).toCloselyEqualPoints([[110, 160]], 1);
      expect(endOf(arrow)).toCloselyEqualPoints([[150, 160]]);
      expect(h.state.suggestedBinding?.element.id).toBe(innerA.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);

      // Move out of A into enclosing P: start orbits A, end stays inside P
      mouse.moveTo(260, 160);
      expect(startOf(arrow)[0][0]).toBeLessThan(60);
      expect(endOf(arrow)).toCloselyEqualPoints([[260, 160]]);
      expect(h.state.suggestedBinding?.element.id).toBe(outer.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);

      // Move into sibling C (does not enclose start): end orbit-binds C
      mouse.moveTo(410, 160);
      expect(h.state.suggestedBinding?.element.id).toBe(siblingC.id);
      expect(h.state.suggestedBinding?.inside).toBe(false);
      expect(endOf(arrow)[0][0]).toBeLessThan(360);

      // Move back from C into P: end goes back to inside P
      mouse.moveTo(260, 160);
      expect(h.state.suggestedBinding?.element.id).toBe(outer.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);
      expect(endOf(arrow)).toCloselyEqualPoints([[260, 160]]);

      // Move outside P onto canvas and back into P before release: still inside P
      mouse.moveTo(700, 160);
      mouse.moveTo(560, 160);
      expect(h.state.suggestedBinding?.element.id).toBe(outer.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);
      expect(endOf(arrow)).toCloselyEqualPoints([[560, 160]]);

      // Drop outside P, then drag the end back into P in a new gesture: orbit-binds P
      mouse.moveTo(700, 160);
      mouse.up();
      expect(arrow.endBinding).toBe(null);

      UI.clickTool("selection");
      mouse.reset();
      mouse.downAt(700, 160);
      mouse.moveTo(560, 160);
      expect(h.state.suggestedBinding?.element.id).toBe(outer.id);
      expect(h.state.suggestedBinding?.inside).toBe(false);
      expect(endOf(arrow)[0][0]).toBeGreaterThan(600);
      mouse.up();

      expect(arrow.startBinding?.elementId).toBe(innerA.id);
      expect(arrow.startBinding?.mode).toBe("orbit");
      expect(arrow.endBinding?.elementId).toBe(outer.id);
      expect(arrow.endBinding?.mode).toBe("orbit");
    });

    it("keeps dragging an existing arrow end inside-bound to P when it starts inside P (inside-bound or unbound)", () => {
      const outer = API.createElement({
        type: "rectangle",
        x: 0,
        y: 0,
        width: 600,
        height: 400,
      });
      const innerA = API.createElement({
        type: "rectangle",
        x: 60,
        y: 100,
        width: 120,
        height: 120,
      });
      // Existing elbow arrow: start orbiting A's right edge, end unbound inside P
      const arrow = API.createElement({
        type: "arrow",
        elbowed: true,
        x: 186,
        y: 160,
        width: 114,
        height: 0,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(114, 0)],
        startBinding: {
          elementId: innerA.id,
          mode: "orbit",
          fixedPoint: [1.05, 0.5],
        },
        endBinding: null,
      }) as NonDeleted<ExcalidrawElbowArrowElement>;
      API.setElements([outer, innerA, arrow]);

      // Drag the unbound end inside P -> binds inside P
      UI.clickTool("selection");
      mouse.reset();
      mouse.clickAt(240, 160);
      mouse.downAt(300, 160);
      mouse.moveTo(360, 220);

      expect(h.state.suggestedBinding?.element.id).toBe(outer.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);
      expect(endOf(arrow)).toCloselyEqualPoints([[360, 220]]);

      // Dragging out of P and back in during the same drag keeps it inside P
      mouse.moveTo(700, 220);
      mouse.moveTo(420, 220);
      expect(h.state.suggestedBinding?.element.id).toBe(outer.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);
      expect(endOf(arrow)).toCloselyEqualPoints([[420, 220]]);

      mouse.up();

      expect(arrow.endBinding?.elementId).toBe(outer.id);
      expect(arrow.endBinding?.mode).toBe("inside");
      expect(endOf(arrow)).toCloselyEqualPoints([[420, 220]]);

      // Dragging the now inside-bound end again keeps it inside P, while entering A orbits A
      mouse.reset();
      mouse.downAt(420, 220);
      mouse.moveTo(480, 260);
      expect(h.state.suggestedBinding?.element.id).toBe(outer.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);
      expect(endOf(arrow)).toCloselyEqualPoints([[480, 260]]);

      mouse.moveTo(120, 160);
      expect(h.state.suggestedBinding?.element.id).toBe(innerA.id);
      expect(h.state.suggestedBinding?.inside).toBe(false);

      mouse.moveTo(480, 260);
      mouse.up();

      expect(arrow.endBinding?.elementId).toBe(outer.id);
      expect(arrow.endBinding?.mode).toBe("inside");
      expect(endOf(arrow)).toCloselyEqualPoints([[480, 260]]);
    });

    it("orbit-binds a shape touching the bound shape when dragging an orbiting end onto it", () => {
      const rectB = API.createElement({
        type: "rectangle",
        x: 60,
        y: 100,
        width: 120,
        height: 120,
      });
      // C touches B's right edge, so the start orbiting B (in the binding
      // gap) is inside C
      const rectC = API.createElement({
        type: "rectangle",
        x: 180,
        y: 60,
        width: 200,
        height: 200,
      });
      const arrow = API.createElement({
        type: "arrow",
        elbowed: true,
        x: 186,
        y: 160,
        width: 314,
        height: 0,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(314, 0)],
        startBinding: {
          elementId: rectB.id,
          mode: "orbit",
          fixedPoint: [1.05, 0.5],
        },
        endBinding: null,
      }) as NonDeleted<ExcalidrawElbowArrowElement>;
      API.setElements([rectB, rectC, arrow]);

      UI.clickTool("selection");
      mouse.reset();
      mouse.clickAt(450, 160);
      mouse.downAt(186, 160);
      mouse.moveTo(280, 230);

      expect(h.state.suggestedBinding?.element.id).toBe(rectC.id);
      expect(h.state.suggestedBinding?.inside).toBe(false);

      mouse.up();

      expect(arrow.startBinding?.elementId).toBe(rectC.id);
      expect(arrow.startBinding?.mode).toBe("orbit");
      // Snapped onto C's bottom outline (plus the binding gap), not left at
      // the drop point
      expect(startOf(arrow)[0][1]).toBeCloseTo(266);
    });

    describe("started where a filled shape covers part of another shape", () => {
      // Filled A sits on top of N and covers part of it, but isn't inside it
      const setup = () => {
        const shapeN = API.createElement({
          type: "rectangle",
          x: 100,
          y: 100,
          width: 200,
          height: 200,
        });
        const shapeA = API.createElement({
          type: "rectangle",
          x: 0,
          y: 150,
          width: 160,
          height: 100,
          backgroundColor: "#a5d8ff",
        });
        API.setElements([shapeN, shapeA]);

        UI.clickTool("arrow");
        UI.clickOnTestId("elbow-arrow");
        mouse.reset();

        return { shapeN, shapeA };
      };

      // Drags the end into the visible part of N, close to its right edge
      const dragEndIntoN = (shapeN: ReturnType<typeof setup>["shapeN"]) => {
        mouse.moveTo(285, 130);
        const arrow = h.state.newElement as ExcalidrawElbowArrowElement;
        expect(h.state.suggestedBinding?.element.id).toBe(shapeN.id);
        expect(h.state.suggestedBinding?.inside).toBe(false);
        mouse.up();

        expect(arrow.endBinding?.elementId).toBe(shapeN.id);
        expect(arrow.endBinding?.mode).toBe("orbit");
        // On N's right outline plus the binding gap, not at the drop point
        expect(endOf(arrow)[0][0]).toBeCloseTo(300 + getBindingGap(shapeN));

        return arrow;
      };

      it("orbit-binds N when the start is inside the filled shape on top", () => {
        const { shapeN, shapeA } = setup();

        mouse.downAt(130, 200);
        const arrow = dragEndIntoN(shapeN);

        expect(arrow.startBinding?.elementId).toBe(shapeA.id);
        expect(arrow.startBinding?.mode).toBe("orbit");
      });

      it("orbit-binds N when the start is unbound because Ctrl was held", () => {
        const { shapeN } = setup();

        Keyboard.withModifierKeys({ ctrl: true }, () => {
          Keyboard.keyDown(KEYS.CTRL_OR_CMD);
          mouse.downAt(130, 200);
        });
        Keyboard.keyUp(KEYS.CTRL_OR_CMD);
        const arrow = dragEndIntoN(shapeN);

        expect(arrow.startBinding).toBe(null);
      });
    });

    it("inside-binds the container enclosing the bound shape when dragging an orbiting end within it", () => {
      const outer = API.createElement({
        type: "rectangle",
        x: 0,
        y: 0,
        width: 600,
        height: 400,
      });
      const innerA = API.createElement({
        type: "rectangle",
        x: 60,
        y: 100,
        width: 120,
        height: 120,
      });
      const arrow = API.createElement({
        type: "arrow",
        elbowed: true,
        x: 186,
        y: 160,
        width: 114,
        height: 0,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(114, 0)],
        startBinding: {
          elementId: innerA.id,
          mode: "orbit",
          fixedPoint: [1.05, 0.5],
        },
        endBinding: null,
      }) as NonDeleted<ExcalidrawElbowArrowElement>;
      API.setElements([outer, innerA, arrow]);

      UI.clickTool("selection");
      mouse.reset();
      mouse.clickAt(240, 160);
      mouse.downAt(186, 160);
      mouse.moveTo(250, 300);

      expect(h.state.suggestedBinding?.element.id).toBe(outer.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);

      mouse.up();

      expect(arrow.startBinding?.elementId).toBe(outer.id);
      expect(arrow.startBinding?.mode).toBe("inside");
      expect(startOf(arrow)[0][0]).toBeCloseTo(250, 1);
      expect(startOf(arrow)[0][1]).toBeCloseTo(300, 1);
    });

    it("drops with start orbiting A and end inside enclosing shape B", () => {
      const outer = API.createElement({
        type: "rectangle",
        x: 0,
        y: 0,
        width: 500,
        height: 400,
      });
      const innerA = API.createElement({
        type: "rectangle",
        x: 60,
        y: 100,
        width: 120,
        height: 120,
        backgroundColor: "#a5d8ff",
      });
      API.setElements([outer, innerA]);

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");

      mouse.reset();
      mouse.downAt(110, 160);
      mouse.moveTo(280, 160);
      mouse.up();

      const arrow = h.scene.getSelectedElements(
        h.state,
      )[0] as ExcalidrawElbowArrowElement;
      expect(arrow.startBinding?.elementId).toBe(innerA.id);
      expect(arrow.startBinding?.mode).toBe("orbit");
      expect(arrow.endBinding?.elementId).toBe(outer.id);
      expect(arrow.endBinding?.mode).toBe("inside");
      expect(endOf(arrow)).toCloselyEqualPoints([[280, 160]]);
      expect(validateElbowPoints(arrow.points)).toBe(true);
    });

    it("works in click-to-place mode when starting inside an element", () => {
      const rect = UI.createElement("rectangle", {
        x: 100,
        y: 100,
        width: 200,
        height: 200,
      });

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");

      mouse.reset();
      mouse.moveTo(160, 160);
      mouse.click();
      mouse.moveTo(240, 220);

      const arrow = h.state.multiElement as ExcalidrawElbowArrowElement;
      expect(startOf(arrow)).toCloselyEqualPoints([[160, 160]]);
      expect(endOf(arrow)).toCloselyEqualPoints([[240, 220]]);
      expect(h.state.suggestedBinding?.element.id).toBe(rect.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);

      mouse.click();

      expect(h.state.multiElement).toBe(null);
      expect(arrow.startBinding?.elementId).toBe(rect.id);
      expect(arrow.startBinding?.mode).toBe("inside");
      expect(arrow.endBinding?.elementId).toBe(rect.id);
      expect(arrow.endBinding?.mode).toBe("inside");
      expect(startOf(arrow)).toCloselyEqualPoints([[160, 160]]);
      expect(endOf(arrow)).toCloselyEqualPoints([[240, 220]]);
    });

    it("keeps start bound inside when Alt was explicitly held at start", () => {
      const rect = UI.createElement("rectangle", {
        x: 100,
        y: 100,
        width: 200,
        height: 200,
      });

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");

      mouse.reset();
      Keyboard.withModifierKeys({ alt: true }, () => {
        mouse.downAt(160, 160);
      });
      mouse.moveTo(400, 160);
      mouse.up();

      const arrow = h.scene.getSelectedElements(
        h.state,
      )[0] as ExcalidrawElbowArrowElement;
      expect(arrow.startBinding?.elementId).toBe(rect.id);
      expect(arrow.startBinding?.mode).toBe("inside");
      expect(startOf(arrow)).toCloselyEqualPoints([[160, 160]]);
      expect(endOf(arrow)).toCloselyEqualPoints([[400, 160]]);
    });

    it("orbit-binds a nested child C when starting in its enclosing container B", () => {
      const outer = API.createElement({
        type: "rectangle",
        x: 0,
        y: 0,
        width: 500,
        height: 400,
      });
      const childC = API.createElement({
        type: "rectangle",
        x: 260,
        y: 120,
        width: 120,
        height: 120,
      });
      API.setElements([outer, childC]);

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");

      mouse.reset();
      mouse.downAt(80, 180);
      mouse.moveTo(310, 180);

      const arrow = h.state.newElement as ExcalidrawElbowArrowElement;
      expect(startOf(arrow)).toCloselyEqualPoints([[80, 180]]);
      expect(h.state.suggestedBinding?.element.id).toBe(childC.id);
      expect(h.state.suggestedBinding?.inside).toBe(false);
      expect(endOf(arrow)[0][0]).toBeLessThan(260);

      mouse.up();

      expect(arrow.startBinding?.elementId).toBe(outer.id);
      expect(arrow.startBinding?.mode).toBe("inside");
      expect(arrow.endBinding?.elementId).toBe(childC.id);
      expect(arrow.endBinding?.mode).toBe("orbit");
      expect(startOf(arrow)).toCloselyEqualPoints([[80, 180]]);
      expect(endOf(arrow)[0][0]).toBeLessThan(260);
    });

    it("uses the grid-snapped start point for enclosing-shape lookup", () => {
      const rect = API.createElement({
        type: "rectangle",
        x: 115,
        y: 100,
        width: 200,
        height: 200,
      });
      API.setElements([rect]);
      h.app.setState({ gridModeEnabled: true, gridSize: 20 });

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");

      // Raw pointer (112, 200) is just outside rect (x=115), but snaps to
      // grid point (120, 200) inside rect
      mouse.reset();
      mouse.downAt(112, 200);
      mouse.moveTo(200, 200);

      const arrow = h.state.newElement as ExcalidrawElbowArrowElement;
      expect(h.state.suggestedBinding?.element.id).toBe(rect.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);
      expect(startOf(arrow)).toCloselyEqualPoints([[120, 200]], 1);
      expect(endOf(arrow)).toCloselyEqualPoints([[200, 200]]);

      mouse.up();

      expect(arrow.startBinding?.elementId).toBe(rect.id);
      expect(arrow.startBinding?.mode).toBe("inside");
      expect(arrow.endBinding?.elementId).toBe(rect.id);
      expect(arrow.endBinding?.mode).toBe("inside");
    });

    it("switches start to orbit when dragging into the frame-clipped region of the start shape", () => {
      const frame = API.createElement({
        type: "frame",
        x: 0,
        y: 0,
        width: 200,
        height: 200,
      });
      // Child extends past the frame's right edge (x=200..300 is clipped)
      const child = API.createElement({
        type: "rectangle",
        x: 100,
        y: 50,
        width: 200,
        height: 100,
        frameId: frame.id,
      });
      API.setElements([frame, child]);

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");

      mouse.reset();
      mouse.downAt(140, 100);
      // Drag outside the frame into child's clipped-off area
      mouse.moveTo(250, 100);
      mouse.up();

      const arrow = h.scene.getSelectedElements(
        h.state,
      )[0] as ExcalidrawElbowArrowElement;
      expect(arrow.startBinding?.elementId).toBe(child.id);
      expect(arrow.startBinding?.mode).toBe("orbit");
      expect(arrow.endBinding).toBe(null);
    });

    it("keeps start orbiting when Ctrl is held after dragging outside the start shape", () => {
      const rect = UI.createElement("rectangle", {
        x: 100,
        y: 100,
        width: 200,
        height: 200,
      });
      UI.createElement("rectangle", {
        x: 350,
        y: 100,
        width: 100,
        height: 200,
      });

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");

      mouse.reset();
      mouse.downAt(140, 200);
      mouse.moveTo(390, 200);

      const arrow = h.state.newElement as ExcalidrawElbowArrowElement;
      expect(startOf(arrow)[0][0]).toBeLessThan(100);

      // Holding Ctrl while over another shape disables binding for the dragged
      // end while keeping start on rect's outline and saving start as orbit
      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyDown(KEYS.CTRL_OR_CMD);
        expect(h.state.isBindingEnabled).toBe(false);
        expect(startOf(arrow)[0][0]).toBeLessThan(100);
        mouse.moveTo(400, 200);
        expect(startOf(arrow)[0][0]).toBeLessThan(100);
        mouse.up();
      });
      Keyboard.keyUp(KEYS.CTRL_OR_CMD);

      expect(arrow.startBinding?.elementId).toBe(rect.id);
      expect(arrow.startBinding?.mode).toBe("orbit");
      expect(arrow.endBinding).toBe(null);
      expect(startOf(arrow)[0][0]).toBeLessThan(100);
    });

    it("keeps the orbiting start on the start shape's outline when a neighboring shape is closer to it", () => {
      const rect = UI.createElement("rectangle", {
        x: 100,
        y: 100,
        width: 200,
        height: 200,
      });
      // A neighbor a few px away, so the start snapped onto rect's outline
      // (plus the binding gap) is closer to the neighbor's outline
      UI.createElement("rectangle", {
        x: 0,
        y: 100,
        width: 97,
        height: 200,
      });

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");

      mouse.reset();
      mouse.downAt(140, 200);
      mouse.moveTo(380, 200);

      const arrow = h.state.newElement as ExcalidrawElbowArrowElement;
      const globalPoints = () =>
        arrow.points.map((p) => [arrow.x + p[0], arrow.y + p[1]]);
      const [[startX, startY]] = startOf(arrow);
      expect(startX).toBeLessThan(100);

      // The start stays put on rect's outline while the end keeps moving
      for (const y of [205, 210, 215]) {
        mouse.moveTo(380, y);
        expect(startOf(arrow)[0][0]).toBeCloseTo(startX);
        expect(startOf(arrow)[0][1]).toBeCloseTo(startY);
      }
      const previewPoints = globalPoints();

      mouse.up();

      expect(arrow.startBinding?.elementId).toBe(rect.id);
      expect(arrow.startBinding?.mode).toBe("orbit");
      // The dropped route is the one previewed on the last frame (up to the
      // fixed point's rounding)
      const droppedPoints = globalPoints();
      expect(droppedPoints.length).toBe(previewPoints.length);
      droppedPoints.forEach(([x, y], i) => {
        expect(x).toBeCloseTo(previewPoints[i][0], 1);
        expect(y).toBeCloseTo(previewPoints[i][1], 1);
      });
    });

    it("snaps the orbiting start to the start shape's outline when dropped outside it with Ctrl held and no move outside before", () => {
      // Drags from inside rect to (220, 200) inside it, then releases at
      // (380, 200) outside it, with or without a move there first
      const drawArrow = (moveOutsideFirst: boolean) => {
        API.setElements([]);
        const rect = UI.createElement("rectangle", {
          x: 100,
          y: 100,
          width: 200,
          height: 200,
        });

        UI.clickTool("arrow");
        UI.clickOnTestId("elbow-arrow");

        mouse.reset();
        mouse.downAt(140, 200);
        mouse.moveTo(220, 200);
        const arrow = h.state.newElement as ExcalidrawElbowArrowElement;
        expect(arrow.startBinding?.mode).toBe("inside");

        Keyboard.withModifierKeys({ ctrl: true }, () => {
          Keyboard.keyDown(KEYS.CTRL_OR_CMD);
          expect(h.state.isBindingEnabled).toBe(false);
          if (moveOutsideFirst) {
            mouse.moveTo(380, 200);
          }
          mouse.upAt(380, 200);
        });
        Keyboard.keyUp(KEYS.CTRL_OR_CMD);

        return { rect, arrow };
      };

      const reference = drawArrow(true);
      const referenceFixedPoint = reference.arrow.startBinding!.fixedPoint;
      const [[referenceX, referenceY]] = startOf(reference.arrow);

      const { rect, arrow } = drawArrow(false);

      expect(arrow.startBinding?.elementId).toBe(rect.id);
      expect(arrow.startBinding?.mode).toBe("orbit");
      expect(arrow.endBinding).toBe(null);
      // On rect's left outline plus the binding gap, not at the inside origin
      const [[startX, startY]] = startOf(arrow);
      expect(startX).toBeCloseTo(100 - getBindingGap(rect), 1);
      expect(startY).toBeCloseTo(200, 0);
      expect(arrow.startBinding!.fixedPoint[0]).toBeLessThan(0);
      // The same as when the pointer moved outside rect before the release
      expect(startX).toBeCloseTo(referenceX, 1);
      expect(startY).toBeCloseTo(referenceY, 1);
      expect(arrow.startBinding!.fixedPoint[0]).toBeCloseTo(
        referenceFixedPoint[0],
      );
      expect(arrow.startBinding!.fixedPoint[1]).toBeCloseTo(
        referenceFixedPoint[1],
      );
    });

    it("still binds inside when starting with Ctrl held and releasing Ctrl inside the same shape", () => {
      const rect = UI.createElement("rectangle", {
        x: 100,
        y: 100,
        width: 200,
        height: 200,
      });

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");

      mouse.reset();
      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyDown(KEYS.CTRL_OR_CMD);
        mouse.downAt(140, 200);
      });
      Keyboard.keyUp(KEYS.CTRL_OR_CMD);
      mouse.moveTo(240, 200);

      const arrow = h.state.newElement as ExcalidrawElbowArrowElement;
      expect(h.state.suggestedBinding?.element.id).toBe(rect.id);
      expect(h.state.suggestedBinding?.inside).toBe(true);
      expect(endOf(arrow)).toCloselyEqualPoints([[240, 200]]);

      mouse.up();

      expect(arrow.startBinding).toBe(null);
      expect(arrow.endBinding?.elementId).toBe(rect.id);
      expect(arrow.endBinding?.mode).toBe("inside");
      expect(endOf(arrow)).toCloselyEqualPoints([[240, 200]], 1);
    });
  });

  it("keeps arrow shape when the whole set of arrow and bindables are duplicated", async () => {
    UI.createElement("rectangle", {
      x: -150,
      y: -150,
      width: 100,
      height: 100,
    });
    UI.createElement("rectangle", {
      x: 50,
      y: 50,
      width: 100,
      height: 100,
    });

    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");

    mouse.reset();
    mouse.moveTo(-53, -99);
    mouse.click();
    mouse.moveTo(53, 99);
    mouse.click();

    const arrow = h.scene.getSelectedElements(
      h.state,
    )[0] as ExcalidrawArrowElement;
    const originalArrowId = arrow.id;

    expect(arrow.startBinding).not.toBe(null);
    expect(arrow.endBinding).not.toBe(null);

    act(() => {
      h.app.actionManager.executeAction(actionSelectAll);
    });

    act(() => {
      h.app.actionManager.executeAction(actionDuplicateSelection);
    });

    expect(h.elements.length).toEqual(6);

    const duplicatedArrow = h.scene.getSelectedElements(
      h.state,
    )[2] as ExcalidrawArrowElement;

    expect(duplicatedArrow.id).not.toBe(originalArrowId);
    expect(duplicatedArrow.type).toBe("arrow");
    expect(duplicatedArrow.elbowed).toBe(true);
    expect(duplicatedArrow.points).toCloselyEqualPoints([
      [0, 0],
      [44, 0],
      [44, 200],
      [88, 200],
    ]);
    expect(arrow.startBinding).not.toBe(null);
    expect(arrow.endBinding).not.toBe(null);
  });

  it("changes arrow shape to unbind variant if only the connected elbow arrow is duplicated", async () => {
    UI.createElement("rectangle", {
      x: -150,
      y: -150,
      width: 100,
      height: 100,
    });
    UI.createElement("rectangle", {
      x: 50,
      y: 50,
      width: 100,
      height: 100,
    });

    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");

    mouse.reset();
    mouse.moveTo(-53, -99);
    mouse.click();
    mouse.moveTo(53, 99);
    mouse.click();

    const arrow = h.scene.getSelectedElements(
      h.state,
    )[0] as ExcalidrawArrowElement;
    const originalArrowId = arrow.id;

    expect(arrow.startBinding).not.toBe(null);
    expect(arrow.endBinding).not.toBe(null);

    act(() => {
      h.app.actionManager.executeAction(actionDuplicateSelection);
    });

    expect(h.elements.length).toEqual(4);

    const duplicatedArrow = h.scene.getSelectedElements(
      h.state,
    )[0] as ExcalidrawArrowElement;

    expect(duplicatedArrow.id).not.toBe(originalArrowId);
    expect(duplicatedArrow.type).toBe("arrow");
    expect(duplicatedArrow.elbowed).toBe(true);
    expect(duplicatedArrow.points).toCloselyEqualPoints([
      [0, 0],
      [0, 100],
      [88, 100],
      [88, 200],
    ]);
  });
});

describe("elbow arrow routes with one or two corners", () => {
  beforeEach(async () => {
    localStorage.clear();
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  const connect = (diamondY: number) => {
    // the rectangle's right side's middle is at y = 127.5
    UI.createElement("rectangle", { x: 0, y: 100, width: 120, height: 55 });
    UI.createElement("diamond", {
      x: 220,
      y: diamondY,
      width: 200,
      height: 124,
    });
    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");
    mouse.reset();
    mouse.moveTo(120, 127.5);
    mouse.click();
    mouse.moveTo(320, diamondY);
    mouse.click();

    return h.elements.find(
      (element) => element.type === "arrow",
    ) as ExcalidrawElbowArrowElement;
  };

  it("connects elements closer than the padding with a single corner", () => {
    // 40px from the rectangle's side to the diamond's top: no step to the
    // padding around the diamond on the way
    const arrow = connect(167.5);

    expect(arrow.points).toCloselyEqualPoints([
      [0, 0],
      [195, 0],
      [195, 34.15],
    ]);
  });

  it("routes around the elements when a single corner doesn't fit", () => {
    const arrow = connect(167.5);

    // the rectangle below the diamond's top: the corner would be inside it
    UI.clickTool("selection");
    mouse.reset();
    mouse.moveTo(60, 100);
    mouse.down();
    mouse.moveTo(60, 180);
    mouse.up();

    expect(arrow.points.length).toBeGreaterThan(3);
  });

  it("doesn't put the arrowhead on a leg too short for it", () => {
    // 25px from the rectangle's side to the diamond's top
    const arrow = connect(152.5);

    expect(arrow.points.length).toBeGreaterThan(3);
  });

  it("routes again to fit an arrowhead added to a short leg", () => {
    API.setAppState({ currentItemEndArrowhead: null });
    // about 10px from the rectangle's side to the diamond's top
    const arrow = connect(143.5);
    expect(arrow.points).toCloselyEqualPoints([
      [0, 0],
      [195, 0],
      [195, 10.15],
    ]);

    act(() => {
      h.app.actionManager.executeAction(actionChangeArrowhead, "ui", {
        position: "end",
        type: "arrow",
      });
    });

    const updated = h.elements.find(
      (element) => element.id === arrow.id,
    ) as ExcalidrawElbowArrowElement;
    const [corner, end] = updated.points.slice(-2);
    expect(updated.endArrowhead).toBe("arrow");
    expect(end[1] - corner[1]).toBeGreaterThanOrEqual(25);
  });

  it("doesn't route a leg too short to keep its corner", () => {
    // the arrow leaves the box above at x = 134, and enters the one below
    // at x = 139, a leg too short to round its corner
    UI.createElement("rectangle", { x: 0, y: 0, width: 128, height: 100 });
    UI.createElement("rectangle", { x: 100, y: 200, width: 128, height: 100 });
    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");
    mouse.reset();
    mouse.moveTo(128, 50);
    mouse.click();
    mouse.moveTo(139, 200);
    mouse.click();

    const arrow = h.elements.find(
      (element) => element.type === "arrow",
    ) as ExcalidrawElbowArrowElement;
    expect(arrow.points.length).toBeGreaterThan(3);
    expect(validateElbowPoints(arrow.points)).toBe(true);
  });

  it("keeps clear of an element by its binding gap, thick strokes included", () => {
    const connectEllipse = (strokeWidth: number) => {
      API.setAppState({ currentItemEndArrowhead: null });
      // the ellipse's top is 12px below the rectangle's side's middle, and
      // the arrow enters its upper left, below its top
      UI.createElement("rectangle", { x: 0, y: 100, width: 120, height: 55 });
      UI.createElement("ellipse", {
        x: 220,
        y: 139.5,
        width: 200,
        height: 124,
      });
      API.updateElement(h.elements[1], { strokeWidth });
      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");
      mouse.reset();
      mouse.moveTo(120, 127.5);
      mouse.click();
      mouse.moveTo(260, 151.9);
      mouse.click();

      return h.elements.find(
        (element) => element.type === "arrow",
      ) as ExcalidrawElbowArrowElement;
    };

    // a binding gap of 6px: the corner above the ellipse fits
    expect(connectEllipse(2).points.length).toBe(3);

    API.setElements([]);
    // 15px: the first leg would run over the stroke
    expect(connectEllipse(20).points.length).toBeGreaterThan(3);
  });

  it("connects elements with a single corner when a fixed segment lines up with the start", () => {
    const arrow = connect(167.5);

    // a step down, the arrow is routed around the diamond, and the segment
    // above it is fixed at the rectangle's previous middle
    UI.clickTool("selection");
    mouse.reset();
    mouse.moveTo(0, 120);
    mouse.down();
    mouse.moveTo(0, 140);
    mouse.up();
    h.app.scene.mutateElement(arrow, {
      fixedSegments: [
        {
          index: 3,
          start: pointFrom<LocalPoint>(44, -20),
          end: pointFrom<LocalPoint>(195, -20),
        },
      ],
    });
    expect(arrow.points).toCloselyEqualPoints([
      [0, 0],
      [44, 0],
      [44, -20],
      [195, -20],
      [195, 14.15],
    ]);

    // and back up, the first leg lines up with the fixed segment
    mouse.reset();
    mouse.moveTo(0, 140);
    mouse.down();
    mouse.moveTo(0, 120);
    mouse.up();

    expect(arrow.fixedSegments ?? []).toEqual([]);
    expect(arrow.points).toCloselyEqualPoints([
      [0, 0],
      [195, 0],
      [195, 34.15],
    ]);
  });

  // a box, and another one `gap` px below and to the right of it, connected
  // from the bottom of one to the top of the other
  const connectBelow = (gap: number) => {
    UI.createElement("rectangle", { x: 0, y: 0, width: 278, height: 135 });
    UI.createElement("rectangle", {
      x: 518,
      y: 135 + gap,
      width: 278,
      height: 135,
    });
    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");
    mouse.reset();
    mouse.moveTo(139, 135);
    mouse.click();
    mouse.moveTo(657, 135 + gap);
    mouse.click();

    return h.elements.find(
      (element) => element.type === "arrow",
    ) as ExcalidrawElbowArrowElement;
  };

  it("connects elements closer than the padding with two corners, turning halfway", () => {
    API.setAppState({ currentItemEndArrowhead: null });
    const arrow = connectBelow(84);

    expect(arrow.points).toCloselyEqualPoints([
      [0, 0],
      [0, 36],
      [518, 36],
      [518, 72],
    ]);
  });

  it("turns closer to the end without an arrowhead to leave the arrowhead the padding", () => {
    const arrow = connectBelow(84);

    // 72px apart: the leg to the arrowhead gets the padding, and the other
    // leg the rest, still enough to round its corner
    expect(arrow.points).toCloselyEqualPoints([
      [0, 0],
      [0, 32],
      [518, 32],
      [518, 72],
    ]);
  });

  it("turns halfway as on the grid when there's room", () => {
    const arrow = connectBelow(120);

    expect(arrow.points).toCloselyEqualPoints([
      [0, 0],
      [0, 54],
      [518, 54],
      [518, 108],
    ]);
  });

  it("doesn't put the arrowhead on a half too short for it", () => {
    const arrow = connectBelow(40);

    expect(arrow.points.length).toBeGreaterThan(4);
  });
});

describe("elbow arrow updates with unchanged bindings", () => {
  const binding = (element: { id: string }, fixedPoint: [number, number]) => ({
    elementId: element.id,
    fixedPoint: fixedPoint as FixedPoint,
    mode: "orbit" as const,
  });

  /** Two elements side by side, connected by a straight elbow arrow */
  const setup = () => {
    const start = API.createElement({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });
    const end = API.createElement({
      type: "rectangle",
      x: 300,
      y: 0,
      width: 100,
      height: 100,
    });
    const elementsMap = arrayToMap([start, end]) as NonDeletedSceneElementsMap;
    let arrow = API.createElement({
      type: "arrow",
      elbowed: true,
      x: 100,
      y: 50,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(200, 0)],
      startBinding: binding(start, [1, 0.5]),
      endBinding: binding(end, [0, 0.5]),
    }) as unknown as ExcalidrawElbowArrowElement;
    arrow = {
      ...arrow,
      ...updateElbowArrowRoute(arrow, elementsMap),
    };

    return { start, end, elementsMap, arrow };
  };

  it("does nothing when only the same bindings are set again", () => {
    const { arrow, elementsMap } = setup();

    expect(
      updateElbowArrowPoints(arrow, elementsMap, {
        startBinding: arrow.startBinding,
        endBinding: arrow.endBinding,
      }),
    ).toEqual({});
  });

  it("follows a moved element when its endpoints are given with the same bindings", () => {
    const { start, end, arrow } = setup();
    expect(arrow.points.length).toBe(2);

    const movedEnd = { ...end, y: 200 };
    const update = updateElbowArrowPoints(
      arrow,
      arrayToMap([start, movedEnd]) as NonDeletedSceneElementsMap,
      {
        points: [arrow.points[0], arrow.points[arrow.points.length - 1]],
        startBinding: arrow.startBinding,
        endBinding: arrow.endBinding,
      },
    );

    const points = update.points!;
    // the arrow now ends on the middle of the moved element's left side
    expect(update.y! + points[points.length - 1][1]).toBeCloseTo(250, 1);
  });

  it("moves its end onto its first corner", () => {
    const arrow = API.createElement({
      type: "arrow",
      elbowed: true,
      x: 0,
      y: 0,
      points: [
        pointFrom<LocalPoint>(0, 0),
        pointFrom<LocalPoint>(100, 0),
        pointFrom<LocalPoint>(100, 100),
      ],
    }) as unknown as ExcalidrawElbowArrowElement;

    // (an unrelated element, as there's nothing to route with no elements)
    const elementsMap = arrayToMap([
      API.createElement({ type: "rectangle", x: 500, y: 500 }),
    ]) as NonDeletedSceneElementsMap;

    const update = updateElbowArrowPoints(arrow, elementsMap, {
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(100, 0)],
      startBinding: null,
      endBinding: null,
    });

    expect(update.points).toEqual([
      [0, 0],
      [100, 0],
    ]);
  });

  it("fixes a moved segment when the same bindings are given along", () => {
    const { start, arrow: straightArrow } = setup();
    // move the end element below and to the right, so the route bends
    const end = API.createElement({
      type: "rectangle",
      x: 300,
      y: 300,
      width: 100,
      height: 100,
    });
    const elementsMap = arrayToMap([start, end]) as NonDeletedSceneElementsMap;
    let arrow = {
      ...straightArrow,
      endBinding: binding(end, [0, 0.5]),
    } as ExcalidrawElbowArrowElement;
    arrow = { ...arrow, ...updateElbowArrowRoute(arrow, elementsMap) };
    expect(arrow.points.length).toBe(4);

    // move the middle (vertical) segment 20px to the right
    const [, a, b] = arrow.points;
    const update = updateElbowArrowPoints(arrow, elementsMap, {
      fixedSegments: [
        {
          index: 2,
          start: pointFrom<LocalPoint>(a[0] + 20, a[1]),
          end: pointFrom<LocalPoint>(b[0] + 20, b[1]),
        },
      ],
      startBinding: arrow.startBinding,
      endBinding: arrow.endBinding,
    });

    expect(update.fixedSegments).toHaveLength(1);
    expect(update.points![1][0]).toBeCloseTo(a[0] + 20);
  });
});

describe("elbow arrow routing between close diagonal elements", () => {
  // the binding gap: BASE_BINDING_GAP + strokeWidth / 2
  const GAP = 6;

  /**
   * Routes an arrow from the bottom of `start` to the top of `end`, with the
   * scene mirrored vertically if `mirrored`, and returns its global points
   * mirrored back
   */
  const route = (mirrored: boolean) => {
    const flipY = (y: number, height: number) => (mirrored ? -(y + height) : y);
    const start = API.createElement({
      type: "rectangle",
      x: 0,
      y: flipY(0, 109),
      width: 156,
      height: 109,
    });
    const end = API.createElement({
      type: "rectangle",
      x: 173,
      y: flipY(158, 150),
      width: 119,
      height: 150,
    });
    const startFixedPoint: FixedPoint = [0.8, 1 + GAP / 109];
    const endFixedPoint: FixedPoint = [0.2, -GAP / 150];
    const flip = ([x, y]: FixedPoint): FixedPoint =>
      mirrored ? [x, 1 - y] : [x, y];
    const elementsMap = arrayToMap([start, end]) as NonDeletedSceneElementsMap;
    const arrow = API.createElement({
      type: "arrow",
      elbowed: true,
      x: 0,
      y: 0,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(100, 100)],
      startBinding: {
        elementId: start.id,
        fixedPoint: flip(startFixedPoint),
        mode: "orbit",
      },
      endBinding: {
        elementId: end.id,
        fixedPoint: flip(endFixedPoint),
        mode: "orbit",
      },
      endArrowhead: "arrow",
    }) as unknown as ExcalidrawElbowArrowElement;

    const update = updateElbowArrowRoute(arrow, elementsMap);

    return update.points!.map(([x, y]) => [
      update.x! + x,
      mirrored ? -(update.y! + y) : update.y! + y,
    ]);
  };

  it("routes the same way when the start is to the bottom-left of the end as when it is to the top-left", () => {
    const topLeft = route(false);
    const bottomLeft = route(true);

    // between the elements across the wider (vertical) gap, with two corners
    expect(topLeft).toHaveLength(4);
    expect(bottomLeft).toCloselyEqualPoints(topLeft as [number, number][]);
  });
});

describe("elbow arrow endpoints exactly on the bound element's outline", () => {
  it("leaves the side the endpoint is on", () => {
    const start = API.createElement({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 200,
      height: 40,
    });
    const end = API.createElement({
      type: "rectangle",
      x: -300,
      y: -300,
      width: 100,
      height: 100,
    });
    const arrow = API.createElement({
      type: "arrow",
      elbowed: true,
      // exactly on the top edge, 10% along it (where the element's center
      // is further to the side than below)
      x: 20,
      y: 0,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(-270, -194)],
      startBinding: {
        elementId: start.id,
        fixedPoint: [0.1, -6 / 40],
        mode: "orbit",
      },
      endBinding: {
        elementId: end.id,
        fixedPoint: [0.5001, 1 + 6 / 100],
        mode: "orbit",
      },
    }) as unknown as ExcalidrawElbowArrowElement;

    const { points } = updateElbowArrowRoute(
      arrow,
      arrayToMap([start, end]) as NonDeletedSceneElementsMap,
    );

    // up out of the top edge, not along it
    expect(points![1][0]).toBeCloseTo(points![0][0]);
    expect(points![1][1]).toBeLessThan(points![0][1]);
  });
});
