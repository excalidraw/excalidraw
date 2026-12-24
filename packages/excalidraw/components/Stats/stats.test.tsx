import { degreesToRadians, pointFrom, pointRotateRads } from "@excalidraw/math";
import { act, fireEvent, queryByTestId } from "@testing-library/react";
import React from "react";
import { vi } from "vitest";

import { KEYS, setDateTimeForTests, reseed } from "@excalidraw/common";

import { convertToExcalidrawElements, isInGroup } from "@excalidraw/element";
import { distanceToElement, LinearElementEditor } from "@excalidraw/element";

import { isTextElement } from "@excalidraw/element";


import type { Degrees, Radians } from "@excalidraw/math";


import type {
  ExcalidrawArrowElement,
  ExcalidrawElement,
  ExcalidrawImageElement,
  ExcalidrawLinearElement,
  ExcalidrawEllipseElement,
  ExcalidrawTextElement,
  ImageCrop,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import { Excalidraw, getCommonBounds } from "../../index";
import { actionGroup } from "../../actions";
import { t } from "../../i18n";
import * as StaticScene from "../../renderer/staticScene";
import { API } from "../../tests/helpers/api";
import { Keyboard, Pointer, UI } from "../../tests/helpers/ui";
import { getTextEditor, updateTextEditor } from "../../tests/queries/dom";
import {
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
} from "../../tests/test-utils";
import { GlobalTestState } from "../../tests/testState";

import { getStepSizedValue } from "./utils";

const { h } = window;
const mouse = new Pointer("mouse");
const renderStaticScene = vi.spyOn(StaticScene, "renderStaticScene");
let stats: HTMLElement | null = null;
let elementStats: HTMLElement | null | undefined = null;

const testInputProperty = (
  element: ExcalidrawElement,
  property: "x" | "y" | "width" | "height" | "angle" | "fontSize",
  label: string,
  initialValue: number,
  nextValue: number,
) => {
  const input = UI.queryStatsProperty(label)?.querySelector(
    ".drag-input",
  ) as HTMLInputElement;
  expect(input).toBeDefined();
  expect(input.value).toBe(initialValue.toString());
  UI.updateInput(input, String(nextValue));
  if (property === "angle") {
    expect(element[property]).toBe(
      degreesToRadians(Number(nextValue) as Degrees),
    );
  } else if (property === "fontSize" && isTextElement(element)) {
    expect(element[property]).toBe(Number(nextValue));
  } else if (property !== "fontSize") {
    expect(element[property]).toBe(Number(nextValue));
  }
};

describe("step sized value", () => {
  it("should return edge values correctly", () => {
    const steps = [10, 15, 20, 25, 30];
    const values = [10, 15, 20, 25, 30];

    steps.forEach((step, idx) => {
      expect(getStepSizedValue(values[idx], step)).toEqual(values[idx]);
    });
  });

  it("step sized value lies in the middle", () => {
    let stepSize = 15;
    let values = [7.5, 9, 12, 14.99, 15, 22.49];

    values.forEach((value) => {
      expect(getStepSizedValue(value, stepSize)).toEqual(15);
    });

    stepSize = 10;
    values = [-5, 4.99, 0, 1.23];
    values.forEach((value) => {
      expect(getStepSizedValue(value, stepSize)).toEqual(0);
    });

    // below zero as above it
    expect(getStepSizedValue(-3, 5)).toEqual(-5);
    expect(getStepSizedValue(-8, 15)).toEqual(-15);
    expect(getStepSizedValue(-2, 5)).toEqual(0);
  });
});

describe("binding with linear elements", () => {
  beforeEach(async () => {
    localStorage.clear();
    renderStaticScene.mockClear();
    reseed(19);
    setDateTimeForTests("201933152653");

    await render(<Excalidraw handleKeyboardGlobally={true} />);

    API.setElements([]);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 1,
      clientY: 1,
    });
    const contextMenu = UI.queryContextMenu();
    fireEvent.click(queryByTestId(contextMenu!, "stats")!);
    stats = UI.queryStats();

    UI.clickTool("rectangle");
    mouse.down();
    mouse.up(200, 100);

    UI.clickTool("arrow");
    mouse.down(-5, 0);
    mouse.up(300, 50);

    elementStats = stats?.querySelector("#elementStats");
  });

  beforeAll(() => {
    mockBoundingClientRect();
  });

  afterAll(() => {
    restoreOriginalGetBoundingClientRect();
  });

  it("should remain bound to linear element on small position change", async () => {
    const linear = h.elements[1] as ExcalidrawLinearElement;
    const inputX = UI.queryStatsProperty("X")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(linear.startBinding).not.toBe(null);
    expect(inputX).not.toBeNull();
    UI.updateInput(inputX, String("184"));
    expect(linear.startBinding).not.toBe(null);
  });

  it("should unbind linear element on large position change", async () => {
    const linear = h.elements[1] as ExcalidrawLinearElement;
    const inputX = UI.queryStatsProperty("X")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;

    expect(linear.startBinding).not.toBe(null);
    expect(inputX).not.toBeNull();
    UI.updateInput(inputX, String("254"));
    expect(linear.startBinding).toBe(null);
  });
});

// single element
describe("stats for a generic element", () => {
  beforeEach(async () => {
    localStorage.clear();
    renderStaticScene.mockClear();
    reseed(7);
    setDateTimeForTests("201933152653");

    await render(<Excalidraw handleKeyboardGlobally={true} />);

    API.setElements([]);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 1,
      clientY: 1,
    });
    const contextMenu = UI.queryContextMenu();
    fireEvent.click(queryByTestId(contextMenu!, "stats")!);
    stats = UI.queryStats();

    UI.clickTool("rectangle");
    mouse.down();
    mouse.up(200, 100);
    elementStats = stats?.querySelector("#elementStats");
  });

  beforeAll(() => {
    mockBoundingClientRect();
  });

  afterAll(() => {
    restoreOriginalGetBoundingClientRect();
  });

  it("should open stats", () => {
    expect(stats).toBeDefined();
    expect(elementStats).toBeDefined();

    // title
    const title = elementStats?.querySelector("h3");
    expect(title?.lastChild?.nodeValue)?.toBe(t("stats.elementProperties"));

    // element type
    const elementType = queryByTestId(elementStats!, "stats-element-type");
    expect(elementType).toBeDefined();
    expect(elementType?.lastChild?.nodeValue).toBe(t("element.rectangle"));

    // properties
    ["X", "Y", "W", "H", "A"].forEach((label) => () => {
      expect(
        stats!.querySelector?.(`.drag-input-container[data-testid="${label}"]`),
      ).toBeDefined();
    });
  });

  it("should be able to edit all properties for a general element", () => {
    const rectangle = h.elements[0];
    const initialX = rectangle.x;
    const initialY = rectangle.y;

    testInputProperty(rectangle, "width", "W", 200, 100);
    testInputProperty(rectangle, "height", "H", 100, 200);
    testInputProperty(rectangle, "x", "X", initialX, 230);
    testInputProperty(rectangle, "y", "Y", initialY, 220);
    testInputProperty(rectangle, "angle", "A", 0, 45);
  });

  it("should keep only two decimal places", () => {
    const rectangle = h.elements[0];
    const rectangleId = rectangle.id;

    const input = UI.queryStatsProperty("W")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(input).toBeDefined();
    expect(input.value).toBe(rectangle.width.toString());
    UI.updateInput(input, "123.123");
    expect(h.elements.length).toBe(1);
    expect(rectangle.id).toBe(rectangleId);
    expect(input.value).toBe("123.12");
    expect(rectangle.width).toBe(123.12);

    UI.updateInput(input, "88.98766");
    expect(input.value).toBe("88.99");
    expect(rectangle.width).toBe(88.99);
  });

  it("should reject non-finite values", () => {
    const rectangle = h.elements[0];

    const input = UI.queryStatsProperty("W")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(input).toBeDefined();

    UI.updateInput(input, "100");
    expect(rectangle.width).toBe(100);

    for (const garbage of ["Infinity", "-Infinity", "1e999"]) {
      UI.updateInput(input, garbage);
      expect(rectangle.width).toBe(100);
      expect(input.value).toBe("100");
    }
  });

  it("should update input x and y when angle is changed", () => {
    const rectangle = h.elements[0];
    const [cx, cy] = [
      rectangle.x + rectangle.width / 2,
      rectangle.y + rectangle.height / 2,
    ];
    const [topLeftX, topLeftY] = pointRotateRads(
      pointFrom(rectangle.x, rectangle.y),
      pointFrom(cx, cy),
      rectangle.angle,
    );

    const xInput = UI.queryStatsProperty("X")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;

    const yInput = UI.queryStatsProperty("Y")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;

    expect(xInput.value).toBe(topLeftX.toString());
    expect(yInput.value).toBe(topLeftY.toString());

    testInputProperty(rectangle, "angle", "A", 0, 45);

    let [newTopLeftX, newTopLeftY] = pointRotateRads(
      pointFrom(rectangle.x, rectangle.y),
      pointFrom(cx, cy),
      rectangle.angle,
    );

    expect(newTopLeftX.toString()).not.toEqual(xInput.value);
    expect(newTopLeftY.toString()).not.toEqual(yInput.value);

    testInputProperty(rectangle, "angle", "A", 45, 66);

    [newTopLeftX, newTopLeftY] = pointRotateRads(
      pointFrom(rectangle.x, rectangle.y),
      pointFrom(cx, cy),
      rectangle.angle,
    );
    expect(newTopLeftX.toString()).not.toEqual(xInput.value);
    expect(newTopLeftY.toString()).not.toEqual(yInput.value);
  });

  it("should fix top left corner when width or height is changed", () => {
    const rectangle = h.elements[0];

    testInputProperty(rectangle, "angle", "A", 0, 45);
    let [cx, cy] = [
      rectangle.x + rectangle.width / 2,
      rectangle.y + rectangle.height / 2,
    ];
    const [topLeftX, topLeftY] = pointRotateRads(
      pointFrom(rectangle.x, rectangle.y),
      pointFrom(cx, cy),
      rectangle.angle,
    );
    testInputProperty(rectangle, "width", "W", rectangle.width, 400);
    [cx, cy] = [
      rectangle.x + rectangle.width / 2,
      rectangle.y + rectangle.height / 2,
    ];
    let [currentTopLeftX, currentTopLeftY] = pointRotateRads(
      pointFrom(rectangle.x, rectangle.y),
      pointFrom(cx, cy),
      rectangle.angle,
    );
    expect(currentTopLeftX).toBeCloseTo(topLeftX, 4);
    expect(currentTopLeftY).toBeCloseTo(topLeftY, 4);

    testInputProperty(rectangle, "height", "H", rectangle.height, 400);
    [cx, cy] = [
      rectangle.x + rectangle.width / 2,
      rectangle.y + rectangle.height / 2,
    ];
    [currentTopLeftX, currentTopLeftY] = pointRotateRads(
      pointFrom(rectangle.x, rectangle.y),
      pointFrom(cx, cy),
      rectangle.angle,
    );

    expect(currentTopLeftX).toBeCloseTo(topLeftX, 4);
    expect(currentTopLeftY).toBeCloseTo(topLeftY, 4);
  });
});

describe("stats for a non-generic element", () => {
  beforeEach(async () => {
    localStorage.clear();
    renderStaticScene.mockClear();
    reseed(7);
    setDateTimeForTests("201933152653");

    await render(<Excalidraw handleKeyboardGlobally={true} />);

    API.setElements([]);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 1,
      clientY: 1,
    });
    const contextMenu = UI.queryContextMenu();
    fireEvent.click(queryByTestId(contextMenu!, "stats")!);
    stats = UI.queryStats();
  });

  beforeAll(() => {
    mockBoundingClientRect();
  });

  afterAll(() => {
    restoreOriginalGetBoundingClientRect();
  });

  it("ellipse arc", () => {
    const ellipse = API.createElement({
      type: "ellipse",
      width: 200,
      height: 100,
    });
    API.setElements([ellipse]);
    API.setSelectedElements([ellipse]);

    const input = (label: string) =>
      UI.queryStatsProperty(label)?.querySelector(
        ".drag-input",
      ) as HTMLInputElement | null;
    const arc = () => (h.elements[0] as ExcalidrawEllipseElement).arc;

    // the whole ellipse: all of it, with no start to set
    expect(input("Sweep")!.value).toBe("100");
    expect(input("Start")).toBeFalsy();

    // a start of 0% is at 12 o'clock, which the element counts as 3π/2
    UI.updateInput(input("Sweep")!, "25");
    expect(arc()).toEqual({ start: (Math.PI * 3) / 2, sweep: Math.PI / 2 });
    expect(input("Start")!.value).toBe("0");
    // the units show next to the values, without being part of them
    const unit = (label: string) =>
      UI.queryStatsProperty(label)?.querySelector(".drag-input-unit");
    expect(unit("Sweep")).toHaveTextContent("25%");
    expect(unit("Start")).toHaveTextContent("0%");

    // the start is in percent of a turn too, clockwise: the next wedge of a
    // pie starts at this one's start plus sweep
    UI.updateInput(input("Start")!, "25");
    expect(arc()!.start).toBeCloseTo(0);
    UI.updateInput(input("Start")!, "-25");
    expect(arc()!.start).toBeCloseTo(Math.PI);
    expect(input("Start")!.value).toBe("75");
    expect(arc()!.sweep).toBe(Math.PI / 2);

    // a click on either icon has both count in degrees instead
    const clickIcon = (label: string) => {
      fireEvent.pointerDown(
        UI.queryStatsProperty(label)!.querySelector(".drag-input-label")!,
      );
      fireEvent.pointerUp(window);
    };
    // (which their tooltips say)
    vi.useFakeTimers();
    fireEvent.pointerEnter(
      UI.queryStatsProperty("Sweep")!.querySelector(".drag-input-label")!,
    );
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    expect(document.querySelector(".excalidraw-tooltip")).toHaveTextContent(
      "Sweep (click for degrees)",
    );
    clickIcon("Start");
    expect(unit("Sweep")).toHaveTextContent("90°");
    expect(unit("Start")).toHaveTextContent("270°");
    UI.updateInput(input("Sweep")!, "180");
    expect(arc()!.sweep).toBe(Math.PI);
    clickIcon("Sweep");
    expect(unit("Sweep")).toHaveTextContent("50%");
    UI.updateInput(input("Sweep")!, "25");

    // there's always some sweep
    UI.updateInput(input("Sweep")!, "0");
    expect(input("Sweep")!.value).toBe("0.01");
    // and all of it once the input is emptied
    fireEvent.change(input("Sweep")!, { target: { value: "" } });
    fireEvent.keyDown(input("Sweep")!, { key: "Enter" });
    expect(arc()!.sweep).toBe(Math.PI * 2);
    UI.updateInput(input("Sweep")!, "0");
    // sweeping all of the ellipse hides the start, but keeps it...
    UI.updateInput(input("Sweep")!, "120");
    expect(arc()).toEqual({ start: Math.PI, sweep: Math.PI * 2 });
    expect(input("Start")).toBeFalsy();
    UI.updateInput(input("Sweep")!, "50");
    expect(input("Start")!.value).toBe("75");
    // ...unless it's at 12 o'clock, when there's nothing to keep
    UI.updateInput(input("Start")!, "0");
    UI.updateInput(input("Sweep")!, "100");
    expect(arc()).toBe(null);
  });

  it("ellipse arc: a label follows the arc, and is inside a whole ellipse", () => {
    const [ellipse, label] = convertToExcalidrawElements([
      {
        type: "ellipse",
        x: 0,
        y: 0,
        width: 200,
        height: 200,
        label: { text: "A label" },
      },
    ]);
    API.setElements([ellipse, label]);
    API.setSelectedElements([ellipse]);

    const input = (name: string) =>
      UI.queryStatsProperty(name)!.querySelector(
        ".drag-input",
      ) as HTMLInputElement;
    const center = () => {
      const text = h.elements[1];
      return [text.x + text.width / 2, text.y + text.height / 2];
    };

    // the right half: its label is to the right of the ellipse
    UI.updateInput(input("Sweep"), "50");
    expect(center()[0] - h.elements[1].width / 2).toBeGreaterThan(200);
    expect(center()[1]).toBeCloseTo(100);

    // the bottom half: under it
    UI.updateInput(input("Start"), "25");
    expect(center()[0]).toBeCloseTo(100);
    expect(h.elements[1].y).toBeGreaterThan(200);

    // turned by a quarter, the bottom half is the left one. The label goes
    // there with it, and stays upright
    UI.updateInput(input("A"), "90");
    expect(h.elements[1].x + h.elements[1].width).toBeLessThan(0);
    expect(center()[1]).toBeCloseTo(100);
    expect(h.elements[1].angle).toBe(0);

    // it turns with a whole ellipse, which it's in
    UI.updateInput(input("Sweep"), "100");
    expect(center()[0]).toBeCloseTo(100, 0);
    expect(center()[1]).toBeCloseTo(100, 0);
    expect(h.elements[1].angle).toBeCloseTo(Math.PI / 2);
  });

  it("ellipse arc: bound arrows move to what's left of the outline", () => {
    const ellipse = API.createElement({
      type: "ellipse",
      width: 200,
      height: 200,
      backgroundColor: "#ffc9c9",
    });
    API.setElements([ellipse]);
    // an arrow ending in the ellipse's top left quarter
    UI.clickTool("arrow");
    mouse.reset();
    mouse.down(-100, -100);
    mouse.up(145, 145);
    const arrow = h.elements[1] as ExcalidrawLinearElement;
    expect(arrow.endBinding?.elementId).toBe(ellipse.id);
    const end = () =>
      LinearElementEditor.getPointAtIndexGlobalCoordinates(
        arrow,
        -1,
        h.app.scene.getNonDeletedElementsMap(),
      );
    expect(end()[0]).toBeLessThan(80);

    // cut the ellipse down to its top right quarter
    API.setSelectedElements([ellipse]);
    const input = UI.queryStatsProperty("Sweep")!.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    UI.updateInput(input, "25");

    // the arrow now ends at the closest of what's left: across, on the
    // wedge's edge running up from the centre
    expect(end()[0]).toBeGreaterThan(85);
    expect(end()[1]).toBeLessThan(60);
  });

  it("ellipse arc: an elbow arrow moves to what's left of the outline", () => {
    const ellipse = API.createElement({
      type: "ellipse",
      width: 200,
      height: 200,
    });
    API.setElements([ellipse]);
    // an elbow arrow from the left to the ellipse's bottom left quarter
    API.setAppState({ currentItemArrowType: "elbow" });
    UI.clickTool("arrow");
    mouse.reset();
    mouse.downAt(-150, 174);
    mouse.moveTo(29, 172);
    mouse.upAt();
    const arrow = h.elements[1] as ExcalidrawLinearElement;
    expect(arrow.endBinding?.elementId).toBe(ellipse.id);

    // cut the ellipse down to its top right quarter
    API.setSelectedElements([ellipse]);
    UI.updateInput(
      UI.queryStatsProperty("Sweep")!.querySelector(".drag-input")!,
      "25",
    );

    const elementsMap = h.app.scene.getNonDeletedElementsMap();
    expect(
      distanceToElement(
        ellipse,
        elementsMap,
        LinearElementEditor.getPointAtIndexGlobalCoordinates(
          arrow,
          -1,
          elementsMap,
        ),
      ),
    ).toBeLessThan(12);
  });

  it("ellipse arc: a sweep dragged back leaves bound arrows as they were", () => {
    const ellipse = API.createElement({
      type: "ellipse",
      width: 200,
      height: 200,
      boundElements: [{ id: "arrow", type: "arrow" }],
    });
    const arrow = API.createElement({
      id: "arrow",
      type: "arrow",
      x: -110,
      y: 150,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(170, 0)],
      endBinding: {
        elementId: ellipse.id,
        fixedPoint: [0.3, 0.75],
        mode: "inside",
      },
    });
    API.setElements([ellipse, arrow]);
    API.setSelectedElements([ellipse]);
    const fixedPoint = () =>
      (h.elements[1] as ExcalidrawArrowElement).endBinding!.fixedPoint;

    // drag the sweep down to a quarter, and back, in one go
    const label =
      UI.queryStatsProperty("Sweep")!.querySelector(".drag-input-label")!;
    const pointer = { pointerType: "mouse", clientY: 100, buttons: 1 };
    fireEvent.pointerDown(label, { ...pointer, clientX: 200 });
    fireEvent.pointerMove(window, { ...pointer, clientX: 200 });
    fireEvent.pointerMove(window, { ...pointer, clientX: 125 });
    expect((h.elements[0] as ExcalidrawEllipseElement).arc).not.toBe(null);
    expect(fixedPoint()).not.toEqual([0.3, 0.75]);
    fireEvent.pointerMove(window, { ...pointer, clientX: 200 });
    fireEvent.pointerUp(window, { ...pointer, clientX: 200, buttons: 0 });

    expect((h.elements[0] as ExcalidrawEllipseElement).arc).toBe(null);
    expect(fixedPoint()).toEqual([0.3, 0.75]);
  });

  it("ellipse arc: a sweep dragged back leaves an elbow arrow where it was", () => {
    const ellipse = API.createElement({
      type: "ellipse",
      width: 200,
      height: 200,
    });
    API.setElements([ellipse]);
    API.setAppState({ currentItemArrowType: "elbow" });
    UI.clickTool("arrow");
    mouse.reset();
    mouse.downAt(-150, 174);
    mouse.moveTo(29, 172);
    mouse.upAt();
    const arrow = h.elements[1] as ExcalidrawLinearElement;
    const end = () =>
      LinearElementEditor.getPointAtIndexGlobalCoordinates(
        arrow,
        -1,
        h.app.scene.getNonDeletedElementsMap(),
      );
    const [startX, startY] = end();

    // drag the sweep down to a quarter, which moves the arrow, and back
    API.setSelectedElements([ellipse]);
    const label =
      UI.queryStatsProperty("Sweep")!.querySelector(".drag-input-label")!;
    const pointer = { pointerType: "mouse", clientY: 100, buttons: 1 };
    fireEvent.pointerDown(label, { ...pointer, clientX: 200 });
    fireEvent.pointerMove(window, { ...pointer, clientX: 200 });
    fireEvent.pointerMove(window, { ...pointer, clientX: 125 });
    expect(Math.hypot(end()[0] - startX, end()[1] - startY)).toBeGreaterThan(
      20,
    );
    fireEvent.pointerMove(window, { ...pointer, clientX: 200 });
    fireEvent.pointerUp(window, { ...pointer, clientX: 200, buttons: 0 });

    expect(end()[0]).toBeCloseTo(startX, 1);
    expect(end()[1]).toBeCloseTo(startY, 1);

    // where the arrow ends at a sweep doesn't depend on the sweeps before:
    // down to a half, on to a quarter, and back to a half
    fireEvent.pointerDown(label, { ...pointer, clientX: 200 });
    fireEvent.pointerMove(window, { ...pointer, clientX: 200 });
    fireEvent.pointerMove(window, { ...pointer, clientX: 150 });
    const atHalf = [...end()];
    fireEvent.pointerMove(window, { ...pointer, clientX: 125 });
    fireEvent.pointerMove(window, { ...pointer, clientX: 150 });
    expect(end()[0]).toBeCloseTo(atHalf[0], 1);
    expect(end()[1]).toBeCloseTo(atHalf[1], 1);
    fireEvent.pointerUp(window, { ...pointer, clientX: 150, buttons: 0 });
  });

  it("ellipse arc: a sweep drag leaves an arrow's other end alone", () => {
    const rectangle = API.createElement({
      id: "rectangle",
      type: "rectangle",
      x: -200,
      y: 90,
      boundElements: [{ id: "arrow", type: "arrow" }],
    });
    const ellipse = API.createElement({
      type: "ellipse",
      width: 200,
      height: 200,
      boundElements: [{ id: "arrow", type: "arrow" }],
    });
    const arrow = API.createElement({
      id: "arrow",
      type: "arrow",
      x: -150,
      y: 150,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(210, 0)],
      startBinding: {
        elementId: rectangle.id,
        fixedPoint: [0.5, 0.6],
        mode: "inside",
      },
      endBinding: {
        elementId: ellipse.id,
        fixedPoint: [0.3, 0.75],
        mode: "inside",
      },
    });
    API.setElements([rectangle, ellipse, arrow]);
    API.setSelectedElements([ellipse]);

    const label =
      UI.queryStatsProperty("Sweep")!.querySelector(".drag-input-label")!;
    const pointer = { pointerType: "mouse", clientY: 100, buttons: 1 };
    fireEvent.pointerDown(label, { ...pointer, clientX: 200 });
    fireEvent.pointerMove(window, { ...pointer, clientX: 200 });
    fireEvent.pointerMove(window, { ...pointer, clientX: 125 });
    // the arrow's start is unbound meanwhile, as a collaborator might
    API.updateScene({
      elements: [
        { ...rectangle, version: rectangle.version + 1, boundElements: [] },
        ellipse,
        { ...arrow, version: arrow.version + 1, startBinding: null },
      ],
    });
    fireEvent.pointerMove(window, { ...pointer, clientX: 126 });
    fireEvent.pointerUp(window, { ...pointer, clientX: 126, buttons: 0 });

    const dragged = h.elements[2] as ExcalidrawArrowElement;
    expect(dragged.startBinding).toBe(null);
    expect(dragged.endBinding?.elementId).toBe(ellipse.id);
  });

  it("text element", async () => {
    UI.clickTool("text");
    mouse.clickAt(20, 30);
    const editor = await getTextEditor();
    updateTextEditor(editor, "Hello!");
    Keyboard.exitTextEditor(editor);

    const text = h.elements[0] as ExcalidrawTextElement;
    API.setSelectedElements([text] as NonDeletedExcalidrawElement[]);

    elementStats = stats?.querySelector("#elementStats");

    // can change font size
    const input = UI.queryStatsProperty("F")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(input).toBeDefined();
    expect(input.value).toBe(text.fontSize.toString());
    UI.updateInput(input, "36");
    expect(text.fontSize).toBe(36);

    // can change width or height
    const width = UI.queryStatsProperty("W")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(width).toBeDefined();
    const height = UI.queryStatsProperty("H")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(height).toBeDefined();

    const textHeightBeforeWrapping = text.height;
    const textBeforeWrapping = text.text;
    const originalTextBeforeWrapping = textBeforeWrapping;
    UI.updateInput(width, "30");
    expect(text.height).toBeGreaterThan(textHeightBeforeWrapping);
    expect(text.text).not.toBe(textBeforeWrapping);
    expect(text.originalText).toBe(originalTextBeforeWrapping);

    // min font size is 4
    UI.updateInput(input, "0");
    expect(text.fontSize).not.toBe(0);
    expect(text.fontSize).toBe(4);
  });

  it("frame element", () => {
    const frame = API.createElement({
      id: "id0",
      type: "frame",
      x: 150,
      width: 150,
    });
    API.setElements([frame]);
    API.setAppState({
      selectedElementIds: {
        [frame.id]: true,
      },
    });

    elementStats = stats?.querySelector("#elementStats");

    expect(elementStats).toBeDefined();

    // cannot change angle
    const angle = UI.queryStatsProperty("A")?.querySelector(".drag-input");
    expect(angle).toBeUndefined();

    // can change width or height
    testInputProperty(frame, "width", "W", frame.width, 250);
    testInputProperty(frame, "height", "H", frame.height, 500);
  });

  it("image element", () => {
    const image = API.createElement({ type: "image", width: 200, height: 100 });
    API.setElements([image]);
    mouse.clickOn(image);
    API.setAppState({
      selectedElementIds: {
        [image.id]: true,
      },
    });
    elementStats = stats?.querySelector("#elementStats");
    expect(elementStats).toBeDefined();
    const widthToHeight = image.width / image.height;

    // when width or height is changed, the aspect ratio is preserved
    testInputProperty(image, "width", "W", image.width, 400);
    expect(image.width).toBe(400);
    expect(image.width / image.height).toBe(widthToHeight);

    testInputProperty(image, "height", "H", image.height, 80);
    expect(image.height).toBe(80);
    expect(image.width / image.height).toBe(widthToHeight);
  });

  it("should display fontSize for bound text", () => {
    const container = API.createElement({
      type: "rectangle",
      width: 200,
      height: 100,
    });
    const text = API.createElement({
      type: "text",
      width: 200,
      height: 100,
      containerId: container.id,
      fontSize: 20,
    });
    h.app.scene.mutateElement(container, {
      boundElements: [{ type: "text", id: text.id }],
    });
    API.setElements([container, text]);

    API.setSelectedElements([container]);
    const fontSize = UI.queryStatsProperty("F")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(fontSize).toBeDefined();

    UI.updateInput(fontSize, "40");

    expect(text.fontSize).toBe(40);
  });
});

// multiple elements
describe("stats for multiple elements", () => {
  beforeEach(async () => {
    mouse.reset();
    localStorage.clear();
    renderStaticScene.mockClear();
    reseed(7);
    setDateTimeForTests("201933152653");

    await render(<Excalidraw handleKeyboardGlobally={true} />);

    API.setElements([]);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 1,
      clientY: 1,
    });
    const contextMenu = UI.queryContextMenu();
    fireEvent.click(queryByTestId(contextMenu!, "stats")!);
    stats = UI.queryStats();
  });

  beforeAll(() => {
    mockBoundingClientRect();
  });

  afterAll(() => {
    restoreOriginalGetBoundingClientRect();
  });

  it("should display MIXED for elements with different values", () => {
    UI.clickTool("rectangle");
    mouse.down();
    mouse.up(200, 100);

    UI.clickTool("ellipse");
    mouse.down(50, 50);
    mouse.up(100, 100);

    UI.clickTool("diamond");
    mouse.down(-100, -100);
    mouse.up(125, 145);

    API.setAppState({
      selectedElementIds: h.elements.reduce((acc, el) => {
        acc[el.id] = true;
        return acc;
      }, {} as Record<string, true>),
    });

    elementStats = stats?.querySelector("#elementStats");

    const width = UI.queryStatsProperty("W")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(width?.value).toBe("Mixed");
    const height = UI.queryStatsProperty("H")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(height?.value).toBe("Mixed");
    const angle = UI.queryStatsProperty("A")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(angle.value).toBe("0");

    UI.updateInput(width, "250");
    h.elements.forEach((el) => {
      expect(el.width).toBe(250);
    });

    UI.updateInput(height, "450");
    h.elements.forEach((el) => {
      expect(el.height).toBe(450);
    });
  });

  it("should display a property when one of the elements is editable for that property", async () => {
    // text, rectangle, frame
    UI.clickTool("text");
    mouse.clickAt(20, 30);
    const editor = await getTextEditor();
    updateTextEditor(editor, "Hello!");
    act(() => {
      editor.blur();
    });

    UI.clickTool("rectangle");
    mouse.down();
    mouse.up(200, 100);

    const frame = API.createElement({
      type: "frame",
      x: 150,
      width: 150,
    });

    API.setElements([...h.elements, frame]);

    const text = h.elements.find((el) => el.type === "text");
    const rectangle = h.elements.find((el) => el.type === "rectangle");

    API.setAppState({
      selectedElementIds: h.elements.reduce((acc, el) => {
        acc[el.id] = true;
        return acc;
      }, {} as Record<string, true>),
    });

    elementStats = stats?.querySelector("#elementStats");

    const width = UI.queryStatsProperty("W")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(width).toBeDefined();
    expect(width.value).toBe("Mixed");

    const height = UI.queryStatsProperty("H")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(height).toBeDefined();
    expect(height.value).toBe("Mixed");

    const angle = UI.queryStatsProperty("A")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(angle).toBeDefined();
    expect(angle.value).toBe("0");

    const fontSize = UI.queryStatsProperty("F")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(fontSize).toBeDefined();

    UI.updateInput(width, "200");

    expect(rectangle?.width).toBe(200);
    expect(frame.width).toBe(200);
    expect(text?.width).toBe(200);

    UI.updateInput(angle, "40");

    const angleInRadian = degreesToRadians(40 as Degrees);
    expect(rectangle?.angle).toBeCloseTo(angleInRadian, 4);
    expect(text?.angle).toBeCloseTo(angleInRadian, 4);
    expect(frame.angle).toBe(0);
  });

  it("measures the current elements when a previous group is still marked selected", () => {
    const previous = [0, 100].map((x) =>
      API.createElement({ type: "rectangle", x, groupIds: ["previous"] }),
    );
    const current = [300, 450].map((x) =>
      API.createElement({ type: "rectangle", x, y: 80, width: 60, height: 30 }),
    );
    API.setElements([...previous, ...current]);
    act(() => h.app.selection.select(previous[0]));
    expect(h.state.selectedGroupIds).toEqual({ previous: true });

    act(() =>
      h.app.updateScene({
        appState: {
          selectedElementIds: { [current[0].id]: true, [current[1].id]: true },
        },
      }),
    );

    const value = (label: string) =>
      UI.queryStatsProperty(label)?.querySelector("input")?.value;
    expect(value("X")).toBe("Mixed");
    expect(value("Y")).toBe("80");
    expect(value("W")).toBe("60");
    expect(value("H")).toBe("30");
  });

  it("measures members individually when switching to a deep selection of the same group", () => {
    const members = [0, 100].map((x) =>
      API.createElement({
        type: "rectangle",
        x,
        width: 40,
        groupIds: ["group"],
      }),
    );
    API.setElements(members);
    act(() => h.app.selection.select(members));
    const width = UI.queryStatsProperty("W")?.querySelector("input");
    expect(width?.value).toBe("140");

    act(() => h.app.selection.select(members, { deep: true }));
    expect(width?.value).toBe("40");
  });

  it("should treat groups as single units", () => {
    const createAndSelectGroup = () => {
      UI.clickTool("rectangle");
      mouse.down();
      mouse.up(100, 100);

      UI.clickTool("rectangle");
      mouse.down(0, 0);
      mouse.up(100, 100);

      mouse.reset();
      Keyboard.withModifierKeys({ shift: true }, () => {
        mouse.moveTo(10, 0);
        mouse.click();
      });

      API.executeAction(actionGroup);
    };

    createAndSelectGroup();

    const elementsInGroup = h.elements.filter((el) => isInGroup(el));
    let [x1, y1, x2, y2] = getCommonBounds(elementsInGroup);

    elementStats = stats?.querySelector("#elementStats");

    const x = UI.queryStatsProperty("X")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;

    expect(x).toBeDefined();
    expect(Number(x.value)).toBe(x1);

    UI.updateInput(x, "300");

    expect(h.elements[0].x).toBe(300);
    expect(h.elements[1].x).toBe(400);
    expect(x.value).toBe("300");

    const y = UI.queryStatsProperty("Y")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;

    expect(y).toBeDefined();
    expect(Number(y.value)).toBe(y1);

    UI.updateInput(y, "200");

    expect(h.elements[0].y).toBe(200);
    expect(h.elements[1].y).toBe(300);
    expect(y.value).toBe("200");

    const width = UI.queryStatsProperty("W")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(width).toBeDefined();
    expect(Number(width.value)).toBe(200);

    const height = UI.queryStatsProperty("H")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(height).toBeDefined();
    expect(Number(height.value)).toBe(200);

    UI.updateInput(width, "400");

    [x1, y1, x2, y2] = getCommonBounds(elementsInGroup);
    let newGroupWidth = x2 - x1;

    expect(newGroupWidth).toBeCloseTo(400, 4);

    UI.updateInput(width, "300");

    [x1, y1, x2, y2] = getCommonBounds(elementsInGroup);
    newGroupWidth = x2 - x1;
    expect(newGroupWidth).toBeCloseTo(300, 4);

    UI.updateInput(height, "500");

    [x1, y1, x2, y2] = getCommonBounds(elementsInGroup);
    const newGroupHeight = y2 - y1;
    expect(newGroupHeight).toBeCloseTo(500, 4);
  });
});

describe("frame resizing behavior", () => {
  beforeEach(async () => {
    localStorage.clear();
    renderStaticScene.mockClear();
    reseed(7);
    setDateTimeForTests("201933152653");

    await render(<Excalidraw handleKeyboardGlobally={true} />);

    API.setElements([]);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 1,
      clientY: 1,
    });
    const contextMenu = UI.queryContextMenu();
    fireEvent.click(queryByTestId(contextMenu!, "stats")!);
    stats = UI.queryStats();
  });

  beforeAll(() => {
    mockBoundingClientRect();
  });

  afterAll(() => {
    restoreOriginalGetBoundingClientRect();
  });

  it("should add multiple shapes when frame encompasses them through height resize", () => {
    const frame = API.createElement({
      type: "frame",
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    });

    const rectangle1 = API.createElement({
      type: "rectangle",
      x: 50,
      y: 150,
      width: 50,
      height: 50,
    });

    const rectangle2 = API.createElement({
      type: "rectangle",
      x: 100,
      y: 180,
      width: 40,
      height: 40,
    });

    API.setElements([frame, rectangle1, rectangle2]);

    // Initially, rectangles should not be in the frame
    expect(rectangle1.frameId).toBe(null);
    expect(rectangle2.frameId).toBe(null);

    // Select the frame
    API.setAppState({
      selectedElementIds: {
        [frame.id]: true,
      },
    });

    elementStats = stats?.querySelector("#elementStats");

    // Resize frame height to encompass both rectangles
    const heightInput = UI.queryStatsProperty("H")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;

    // Resize frame to height 250, which should encompass both rectangles
    UI.updateInput(heightInput, "250");

    // After resizing, both rectangles should now be part of the frame
    expect(h.elements.find((el) => el.id === rectangle1.id)?.frameId).toBe(
      frame.id,
    );
    expect(h.elements.find((el) => el.id === rectangle2.id)?.frameId).toBe(
      frame.id,
    );
  });

  it("should not affect shapes that remain outside frame after resize", () => {
    const frame = API.createElement({
      type: "frame",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });

    const insideRect = API.createElement({
      type: "rectangle",
      x: 120,
      y: 50,
      width: 30,
      height: 30,
    });

    const outsideRect = API.createElement({
      type: "rectangle",
      x: 300,
      y: 50,
      width: 30,
      height: 30,
    });

    API.setElements([frame, insideRect, outsideRect]);

    // Initially, both rectangles should not be in the frame
    expect(insideRect.frameId).toBe(null);
    expect(outsideRect.frameId).toBe(null);

    // Select the frame
    API.setAppState({
      selectedElementIds: {
        [frame.id]: true,
      },
    });

    elementStats = stats?.querySelector("#elementStats");

    // Resize frame width to 200, which should only encompass insideRect
    const widthInput = UI.queryStatsProperty("W")?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;

    UI.updateInput(widthInput, "200");

    // After resizing, only insideRect should be in the frame
    expect(h.elements.find((el) => el.id === insideRect.id)?.frameId).toBe(
      frame.id,
    );
    expect(h.elements.find((el) => el.id === outsideRect.id)?.frameId).toBe(
      null,
    );
  });
});

describe("image cropping position stats", () => {
  const getSceneImage = (id: string) =>
    h.elements.find((el) => el.id === id) as ExcalidrawImageElement;

  const getCropInput = (label: "X" | "Y") => {
    const input = UI.queryStatsProperty(label)?.querySelector(
      ".drag-input",
    ) as HTMLInputElement;
    expect(input).not.toBeNull();
    return input;
  };

  const commitByEnter = (input: HTMLInputElement, value: string | number) => {
    act(() => {
      input.focus();
      fireEvent.change(input, { target: { value: String(value) } });
      fireEvent.keyDown(input, { key: KEYS.ENTER });
    });
  };

  const setupCroppedImage = ({
    crop,
    scale = [1, 1],
    width = 200,
    height = 100,
    angle = 0,
  }: {
    crop: ImageCrop;
    scale?: [number, number];
    width?: number;
    height?: number;
    angle?: number;
  }) => {
    const image: ExcalidrawImageElement = {
      ...API.createElement({
        type: "image",
        x: 100,
        y: 100,
        width,
        height,
        angle: angle as Radians,
        scale,
      }),
      crop,
    };

    API.setElements([image]);
    API.setAppState({
      selectedElementIds: {
        [image.id]: true,
      },
      croppingElementId: image.id,
    });

    elementStats = stats?.querySelector("#elementStats");
    expect(elementStats).not.toBeNull();
    return image.id;
  };

  beforeEach(async () => {
    localStorage.clear();
    renderStaticScene.mockClear();
    reseed(7);
    setDateTimeForTests("201933152653");

    await render(<Excalidraw handleKeyboardGlobally={true} />);

    API.setElements([]);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 1,
      clientY: 1,
    });
    const contextMenu = UI.queryContextMenu();
    fireEvent.click(queryByTestId(contextMenu!, "stats")!);
    stats = UI.queryStats();
  });

  beforeAll(() => {
    mockBoundingClientRect();
  });

  afterAll(() => {
    restoreOriginalGetBoundingClientRect();
  });

  it("updates crop.y accurately for vertically flipped images via Enter", () => {
    const imageId = setupCroppedImage({
      crop: {
        x: 0,
        y: 30,
        width: 200,
        height: 100,
        naturalWidth: 400,
        naturalHeight: 200,
      },
      scale: [1, -1],
    });

    const inputY = getCropInput("Y");
    expect(inputY.value).toBe("70");

    commitByEnter(inputY, 0);
    expect(getSceneImage(imageId).crop?.y).toBe(100);
    expect(getCropInput("Y").value).toBe("0");

    commitByEnter(getCropInput("Y"), 25);
    expect(getSceneImage(imageId).crop?.y).toBe(75);
    expect(getCropInput("Y").value).toBe("25");

    commitByEnter(getCropInput("Y"), 100);
    expect(getSceneImage(imageId).crop?.y).toBe(0);
    expect(getCropInput("Y").value).toBe("100");
  });

  it("scales numeric Crop Y inversely on resized vertically flipped images", () => {
    const imageId = setupCroppedImage({
      width: 100,
      height: 50,
      crop: {
        x: 0,
        y: 30,
        width: 200,
        height: 100,
        naturalWidth: 400,
        naturalHeight: 200,
      },
      scale: [1, -1],
    });

    const inputY = getCropInput("Y");
    expect(inputY.value).toBe("35");

    UI.updateInput(inputY, 15);
    expect(getSceneImage(imageId).crop?.y).toBe(70);
    expect(getCropInput("Y").value).toBe("15");
  });

  it("maintains consistent visual X and Y semantics when flipped on both axes", () => {
    const imageId = setupCroppedImage({
      crop: {
        x: 40,
        y: 20,
        width: 200,
        height: 100,
        naturalWidth: 400,
        naturalHeight: 200,
      },
      scale: [-1, -1],
    });

    expect(getCropInput("X").value).toBe("160");
    expect(getCropInput("Y").value).toBe("80");

    UI.updateInput(getCropInput("X"), 25);
    expect(getSceneImage(imageId).crop?.x).toBe(175);
    expect(getSceneImage(imageId).crop?.y).toBe(20);
    expect(getCropInput("X").value).toBe("25");

    UI.updateInput(getCropInput("Y"), 25);
    expect(getSceneImage(imageId).crop?.y).toBe(75);
    expect(getSceneImage(imageId).crop?.x).toBe(175);
    expect(getCropInput("Y").value).toBe("25");
  });

  it.each([
    {
      label: "unscaled",
      width: 200,
      height: 100,
      initialY: 0,
      expectedInitialValue: "0",
      inputValue: 30,
      expectedCropY: 30,
    },
    {
      label: "resized",
      width: 100,
      height: 50,
      initialY: 30,
      expectedInitialValue: "15",
      inputValue: 20,
      expectedCropY: 40,
    },
  ])(
    "preserves unflipped Crop Y behavior ($label)",
    ({
      width,
      height,
      initialY,
      expectedInitialValue,
      inputValue,
      expectedCropY,
    }) => {
      const imageId = setupCroppedImage({
        width,
        height,
        crop: {
          x: 0,
          y: initialY,
          width: 200,
          height: 100,
          naturalWidth: 400,
          naturalHeight: 200,
        },
        scale: [1, 1],
      });

      const inputY = getCropInput("Y");
      expect(inputY.value).toBe(expectedInitialValue);

      UI.updateInput(inputY, inputValue);
      expect(getSceneImage(imageId).crop?.y).toBe(expectedCropY);
      expect(getCropInput("Y").value).toBe(String(inputValue));
    },
  );

  it("keeps horizontal flip on X without affecting vertical Crop Y input", () => {
    const imageId = setupCroppedImage({
      crop: {
        x: 40,
        y: 20,
        width: 200,
        height: 100,
        naturalWidth: 400,
        naturalHeight: 200,
      },
      scale: [-1, 1],
    });

    expect(getCropInput("X").value).toBe("160");
    expect(getCropInput("Y").value).toBe("20");

    UI.updateInput(getCropInput("X"), 25);
    expect(getSceneImage(imageId).crop?.x).toBe(175);
    expect(getSceneImage(imageId).crop?.y).toBe(20);
    expect(getCropInput("X").value).toBe("25");

    UI.updateInput(getCropInput("Y"), 35);
    expect(getSceneImage(imageId).crop?.y).toBe(35);
    expect(getSceneImage(imageId).crop?.x).toBe(175);
    expect(getCropInput("Y").value).toBe("35");
  });

  it("clamps negative and oversized numeric Y values for vertically flipped images", () => {
    const imageId = setupCroppedImage({
      crop: {
        x: 0,
        y: 50,
        width: 200,
        height: 100,
        naturalWidth: 400,
        naturalHeight: 200,
      },
      scale: [1, -1],
    });

    expect(getCropInput("Y").value).toBe("50");

    UI.updateInput(getCropInput("Y"), -20);
    expect(getSceneImage(imageId).crop?.y).toBe(100);
    expect(getCropInput("Y").value).toBe("0");

    UI.updateInput(getCropInput("Y"), 250);
    expect(getSceneImage(imageId).crop?.y).toBe(0);
    expect(getCropInput("Y").value).toBe("100");
  });

  it("commits rotated vertically flipped Crop Y via both Enter and blur", () => {
    const imageId = setupCroppedImage({
      angle: Math.PI / 4,
      crop: {
        x: 0,
        y: 30,
        width: 200,
        height: 100,
        naturalWidth: 400,
        naturalHeight: 200,
      },
      scale: [1, -1],
    });

    expect(getCropInput("Y").value).toBe("70");

    commitByEnter(getCropInput("Y"), 25);
    expect(getSceneImage(imageId).crop?.y).toBe(75);
    expect(getCropInput("Y").value).toBe("25");

    UI.updateInput(getCropInput("Y"), 10);
    expect(getSceneImage(imageId).crop?.y).toBe(90);
    expect(getCropInput("Y").value).toBe("10");
  });
});
