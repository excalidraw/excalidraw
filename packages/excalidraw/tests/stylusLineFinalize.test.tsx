import React from "react";

import { KEYS, reseed } from "@excalidraw/common";

import type { ExcalidrawLinearElement } from "@excalidraw/element/types";

import { Excalidraw } from "../index";

import { Keyboard, Pointer } from "./helpers/ui";
import { act, render, unmountComponent } from "./test-utils";

const { h } = window;

const line = () =>
  h.elements.find(
    (element) => element.type === "line" && !element.isDeleted,
  ) as ExcalidrawLinearElement | undefined;

const placePenPoint = (pen: Pointer, x: number, y: number) => {
  pen.downAt(x, y);
  pen.moveTo(x + 2, y + 1);
  pen.upAt(x + 2, y + 1);
};

describe("stylus multi-point lines", () => {
  beforeEach(async () => {
    unmountComponent();
    localStorage.clear();
    reseed(7);
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    h.state.width = 1000;
    h.state.height = 1000;
  });

  it("starts a multi-point line from a stylus tap", async () => {
    act(() => {
      h.app.setActiveTool({ type: "line" });
    });

    const pen = new Pointer("pen");
    pen.clickAt(30, 30);

    expect(h.state.multiElement).not.toBeNull();
    expect(line()?.points).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  it("keeps the last stylus segment when the line is finalized", async () => {
    act(() => {
      h.app.setActiveTool({ type: "line" });
    });

    const pen = new Pointer("pen");
    pen.clickAt(30, 30);
    placePenPoint(pen, 50, 60);
    placePenPoint(pen, 100, 140);
    placePenPoint(pen, 40, 130);

    expect(line()?.points).toEqual([
      [0, 0],
      [22, 31],
      [72, 111],
      [12, 101],
    ]);

    Keyboard.keyPress(KEYS.ENTER);

    expect(h.state.multiElement).toBeNull();
    expect(line()?.points).toEqual([
      [0, 0],
      [22, 31],
      [72, 111],
      [12, 101],
    ]);
  });

  it("keeps the last stylus segment when Escape finalizes the line", async () => {
    act(() => {
      h.app.setActiveTool({ type: "line" });
    });

    const pen = new Pointer("pen");
    pen.clickAt(30, 30);
    placePenPoint(pen, 50, 60);
    placePenPoint(pen, 100, 140);

    Keyboard.keyPress(KEYS.ESCAPE);

    expect(line()?.points).toEqual([
      [0, 0],
      [22, 31],
      [72, 111],
    ]);
  });

  it("drops the stylus hover preview and keeps the placed points", async () => {
    act(() => {
      h.app.setActiveTool({ type: "line" });
    });

    const pen = new Pointer("pen");
    pen.clickAt(30, 30);
    placePenPoint(pen, 50, 60);
    placePenPoint(pen, 100, 140);
    pen.moveTo(180, 40);

    expect(line()?.points.length).toBe(4);

    Keyboard.keyPress(KEYS.ENTER);

    expect(line()?.points).toEqual([
      [0, 0],
      [22, 31],
      [72, 111],
    ]);
  });

  it("keeps the last stylus segment of an arrow when it is finalized", async () => {
    act(() => {
      h.app.setActiveTool({ type: "arrow" });
    });

    const pen = new Pointer("pen");
    pen.clickAt(30, 30);
    placePenPoint(pen, 50, 60);
    placePenPoint(pen, 100, 140);

    Keyboard.keyPress(KEYS.ENTER);

    const arrow = h.elements.find(
      (element) => element.type === "arrow" && !element.isDeleted,
    ) as ExcalidrawLinearElement | undefined;

    expect(arrow?.points).toEqual([
      [0, 0],
      [22, 31],
      [72, 111],
    ]);
  });

  it("still creates the touch-screen default line from a finger tap", async () => {
    act(() => {
      h.app.setActiveTool({ type: "line" });
    });

    const touch = new Pointer("touch");
    touch.clickAt(30, 30);

    expect(h.state.multiElement).toBeNull();
    expect(line()?.points).toEqual([
      [0, 0],
      [100, 0],
    ]);
  });

  it("still drops the mouse hover preview when a line is finalized", async () => {
    act(() => {
      h.app.setActiveTool({ type: "line" });
    });

    const mouse = new Pointer("mouse");
    mouse.clickAt(30, 30);
    mouse.moveTo(50, 60);
    mouse.downAt(50, 60);
    mouse.upAt(50, 60);
    mouse.moveTo(100, 140);
    mouse.downAt(100, 140);
    mouse.upAt(100, 140);
    mouse.moveTo(180, 40);

    Keyboard.keyPress(KEYS.ENTER);

    expect(line()?.points).toEqual([
      [0, 0],
      [20, 30],
      [70, 110],
    ]);
  });
});
