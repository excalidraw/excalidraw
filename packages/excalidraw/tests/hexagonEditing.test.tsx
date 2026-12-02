import React from "react";

import { getHexagonVertices } from "@excalidraw/element/hexagon";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { UI, Pointer, Keyboard } from "./helpers/ui";
import { render, unmountComponent } from "./test-utils";

unmountComponent();

const { h } = window;
const mouse = new Pointer("mouse");

const createFilledHexagon = () => {
  const el = UI.createElement("hexagon", {
    x: 0,
    y: 0,
    width: 100,
    height: 50,
  });
  // update the live scene element: `el` can be a stale copy once the scene
  // has re-created the element, so a fill applied to it never takes effect
  API.updateElement(h.elements[0], {
    backgroundColor: "red",
    fillStyle: "solid",
  } as any);
  return el;
};

beforeEach(async () => {
  localStorage.clear();
  mouse.reset();
  // needed so Keyboard.undo() reaches the editor
  await render(<Excalidraw handleKeyboardGlobally={true} />);
});

describe("hexagon editing", () => {
  it("selects a filled hexagon by clicking its center", () => {
    const hexagon = createFilledHexagon();
    API.clearSelection();
    mouse.clickAt(50, 25);
    expect(h.state.selectedElementIds[hexagon.id]).toBe(true);
  });

  it("does not select an unfilled hexagon by clicking the clipped corner", () => {
    const hexagon = UI.createElement("hexagon", {
      x: 0,
      y: 0,
      width: 100,
      height: 50,
    });
    API.clearSelection();
    mouse.clickAt(2, 2);
    expect(h.state.selectedElementIds[hexagon.id]).toBeFalsy();
  });

  it("moves by dragging", () => {
    const hexagon = createFilledHexagon();
    mouse.downAt(50, 25);
    mouse.moveTo(90, 55);
    mouse.up();
    expect(hexagon.x).toBe(40);
    expect(hexagon.y).toBe(30);
  });

  it("resizes from the east handle", () => {
    const hexagon = createFilledHexagon();
    UI.resize(hexagon, "e", [50, 0]);
    expect(hexagon.width).toBe(150);
  });

  it("keeps positive width and ordered vertices when flipping via the west handle", () => {
    const hexagon = createFilledHexagon();
    UI.resize(hexagon, "w", [200, 0]);
    expect(hexagon.width).toBeGreaterThan(0);
    const v = getHexagonVertices(hexagon);
    expect(v[5][0]).toBeLessThan(v[0][0]);
    expect(v[0][0]).toBeLessThan(v[1][0]);
    expect(v[1][0]).toBeLessThan(v[2][0]);
  });

  it("rotates", () => {
    const hexagon = createFilledHexagon();
    UI.rotate(hexagon, [60, -10], { shift: true });
    expect(hexagon.angle).toBeCloseTo(Math.PI / 4, 5);
  });

  it("restores position on undo after a move", () => {
    const hexagon = createFilledHexagon();
    mouse.downAt(50, 25);
    mouse.moveTo(90, 55);
    mouse.up();
    expect(hexagon.x).toBe(40);
    Keyboard.undo();
    expect(h.elements[0].x).toBe(0);
    expect(h.elements[0].y).toBe(0);
  });
});
