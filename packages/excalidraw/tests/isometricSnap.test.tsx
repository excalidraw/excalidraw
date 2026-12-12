import React from "react";
import { act } from "@testing-library/react";

import {
  ISOMETRIC_COLUMN_WIDTH_RATIO,
  KEYS,
  getGridPoint,
} from "@excalidraw/common";
import { LinearElementEditor } from "@excalidraw/element";

import type {
  ExcalidrawArrowElement,
  ExcalidrawElement,
  ExcalidrawLinearElement,
} from "@excalidraw/element/types";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { render } from "./test-utils";

const { h } = window;
const mouse = new Pointer("mouse");

const SIZE = 20;
const COLUMN = SIZE * ISOMETRIC_COLUMN_WIDTH_RATIO;
const ISOMETRIC = { size: SIZE, type: "isometric" } as const;

/** the lattice vertex `(i × w, j × size + i × size / 2)` */
const vertex = (i: number, j: number): [number, number] => [
  i * COLUMN,
  j * SIZE + (i * SIZE) / 2,
];

const expectOnVertex = (x: number, y: number) => {
  const i = Math.round(x / COLUMN);
  const j = Math.round((y - (i * SIZE) / 2) / SIZE);
  const [vertexX, vertexY] = vertex(i, j);
  expect(x).toBeCloseTo(vertexX, 6);
  expect(y).toBeCloseTo(vertexY, 6);
};

const latest = () => h.elements[h.elements.length - 1];

describe("isometric grid snapping", () => {
  beforeEach(async () => {
    localStorage.clear();
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    API.setAppState({
      gridModeEnabled: true,
      gridSnapEnabled: true,
      gridSize: SIZE,
      gridStyle: "isometric",
    });
    mouse.reset();
  });

  it("is the grid to snap to", () => {
    expect(h.app.getEffectiveSnapGrid()).toEqual(ISOMETRIC);
    // other styles snap to the square grid
    API.setAppState({ gridStyle: "dots" });
    expect(h.app.getEffectiveSnapGrid()).toEqual({
      size: SIZE,
      type: "square",
    });
  });

  it("puts a new shape's corners on lattice vertices near the pointer", () => {
    const start = vertex(2, 1);
    const end = vertex(5, 3);
    UI.clickTool("rectangle");
    mouse.downAt(start[0] + 3, start[1] - 4);
    mouse.moveTo(end[0] - 2, end[1] + 3);
    mouse.up();
    const rectangle = latest();
    expect(rectangle.x).toBeCloseTo(start[0], 6);
    expect(rectangle.y).toBeCloseTo(start[1], 6);
    expect(rectangle.x + rectangle.width).toBeCloseTo(end[0], 6);
    expect(rectangle.y + rectangle.height).toBeCloseTo(end[1], 6);
  });

  it("is bypassed with Ctrl/Cmd", () => {
    UI.clickTool("rectangle");
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      mouse.downAt(41, 33);
      mouse.moveTo(97, 81);
      mouse.up();
    });
    expect(latest()).toMatchObject({ x: 41, y: 33, width: 56, height: 48 });
  });

  it("drags a shape onto a lattice vertex", () => {
    const rectangle = API.createElement({
      type: "rectangle",
      x: vertex(2, 1)[0],
      y: vertex(2, 1)[1],
      width: 50,
      height: 50,
      // hit inside
      backgroundColor: "#ffc9c9",
      fillStyle: "solid",
    });
    API.setElements([rectangle]);
    const { x, y } = rectangle;
    mouse.reset();
    mouse.downAt(x + 10, y + 10);
    mouse.moveTo(x + 10 + 47, y + 10 + 23);
    mouse.up();
    const moved = latest();
    expectOnVertex(moved.x, moved.y);
    // the vertex nearest to where the drag put the corner
    const [expectedX, expectedY] = getGridPoint(x + 47, y + 23, ISOMETRIC);
    expect(expectedX).not.toBeCloseTo(x, 0);
    expect(moved.x).toBeCloseTo(expectedX, 6);
    expect(moved.y).toBeCloseTo(expectedY, 6);
  });

  it("resizes a shape to a lattice vertex", () => {
    const [x, y] = vertex(2, 1);
    const rectangle = API.createElement({
      type: "rectangle",
      x,
      y,
      width: 4 * COLUMN,
      height: 3 * SIZE,
    });
    API.setElements([rectangle]);
    API.setSelectedElements([rectangle]);
    UI.resize(rectangle, "se", [13, 9]);
    const resized = latest();
    expect(resized.x).toBeCloseTo(x, 6);
    expect(resized.y).toBeCloseTo(y, 6);
    expectOnVertex(resized.x + resized.width, resized.y + resized.height);
  });

  it("puts linear element points on lattice vertices, also when editing them", () => {
    const start = vertex(1, 2);
    const end = vertex(6, 1);
    UI.clickTool("line");
    mouse.downAt(start[0] - 3, start[1] + 2);
    mouse.moveTo(end[0] + 4, end[1] - 3);
    mouse.up();
    const line = latest() as ExcalidrawLinearElement;
    const elementsMap = h.app.scene.getNonDeletedElementsMap();
    for (const index of [0, 1]) {
      const [px, py] = LinearElementEditor.getPointAtIndexGlobalCoordinates(
        line,
        index,
        elementsMap,
      );
      expect(px).toBeCloseTo(index ? end[0] : start[0], 6);
      expect(py).toBeCloseTo(index ? end[1] : start[1], 6);
    }

    // edit the line, dragging its end point near another vertex
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.ENTER);
    });
    expect(h.state.selectedLinearElement?.isEditing).toBe(true);
    const target = vertex(7, 3);
    mouse.reset();
    mouse.downAt(end[0], end[1]);
    mouse.moveTo(target[0] - 4, target[1] + 3);
    mouse.up();
    const edited = h.app.scene.getElement(line.id) as ExcalidrawLinearElement;
    const [ex, ey] = LinearElementEditor.getPointAtIndexGlobalCoordinates(
      edited,
      1,
      h.app.scene.getNonDeletedElementsMap(),
    );
    expect(ex).toBeCloseTo(target[0], 6);
    expect(ey).toBeCloseTo(target[1], 6);
  });

  it("keeps elbow arrows on the square grid", () => {
    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");
    mouse.downAt(47, 33);
    mouse.moveTo(171, 129);
    mouse.up();
    const arrow = latest() as ExcalidrawArrowElement;
    expect(arrow.elbowed).toBe(true);
    const elementsMap = h.app.scene.getNonDeletedElementsMap();
    for (const index of [0, arrow.points.length - 1]) {
      const [px, py] = LinearElementEditor.getPointAtIndexGlobalCoordinates(
        arrow,
        index,
        elementsMap,
      );
      expect(px / SIZE).toBeCloseTo(Math.round(px / SIZE), 6);
      expect(py / SIZE).toBeCloseTo(Math.round(py / SIZE), 6);
    }
  });

  it("nudges a shape from vertex to vertex with the arrow keys", () => {
    const [x, y] = vertex(2, 1);
    const rectangle = API.createElement({
      type: "rectangle",
      x,
      y,
      width: 50,
      height: 50,
    });
    API.setElements([rectangle]);
    API.setSelectedElements([rectangle]);
    const position = () => {
      const { x, y } = latest() as ExcalidrawElement;
      return [x, y];
    };
    act(() => {
      Keyboard.keyPress(KEYS.ARROW_RIGHT);
    });
    expect(position()[0]).toBeCloseTo(x + 2 * COLUMN, 6);
    expectOnVertex(position()[0], position()[1]);
    act(() => {
      Keyboard.keyPress(KEYS.ARROW_DOWN);
    });
    expect(position()[1]).toBeCloseTo(y + SIZE, 6);
    expectOnVertex(position()[0], position()[1]);
  });
});
