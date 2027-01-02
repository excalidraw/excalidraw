import React from "react";
import { vi } from "vitest";

import { KEYS, POINTER_BUTTON, reseed } from "@excalidraw/common";

import type { ExcalidrawLinearElement } from "@excalidraw/element/types";

import { Excalidraw } from "../index";

import * as InteractiveCanvas from "../renderer/interactiveScene";
import * as StaticScene from "../renderer/staticScene";

import { render, fireEvent, unmountComponent } from "./test-utils";

unmountComponent();

const renderInteractiveScene = vi.spyOn(
  InteractiveCanvas,
  "renderInteractiveScene",
);
const renderStaticScene = vi.spyOn(StaticScene, "renderStaticScene");

beforeEach(() => {
  localStorage.clear();
  renderInteractiveScene.mockClear();
  renderStaticScene.mockClear();
  reseed(7);
});

const { h } = window;

describe("multi point mode in linear elements", () => {
  it("arrow", async () => {
    const { getByToolName, container } = await render(<Excalidraw />);
    // select tool
    const tool = getByToolName("arrow");
    fireEvent.click(tool);

    const canvas = container.querySelector("canvas.interactive")!;
    // first point is added on pointer down
    fireEvent.pointerDown(canvas, { clientX: 30, clientY: 30 });

    // second point, enable multi point
    fireEvent.pointerUp(canvas, { clientX: 30, clientY: 30 });
    fireEvent.pointerMove(canvas, { clientX: 50, clientY: 60 });

    // third point
    fireEvent.pointerDown(canvas, { clientX: 50, clientY: 60 });
    fireEvent.pointerUp(canvas);
    fireEvent.pointerMove(canvas, { clientX: 100, clientY: 140 });

    // done
    fireEvent.pointerDown(canvas);
    fireEvent.pointerUp(canvas);
    fireEvent.keyDown(document, {
      key: KEYS.ENTER,
    });

    expect(renderInteractiveScene.mock.calls.length).toMatchInlineSnapshot(
      `11`,
    );
    expect(renderStaticScene.mock.calls.length).toMatchInlineSnapshot(`6`);
    expect(h.elements.length).toEqual(1);

    const element = h.elements[0] as ExcalidrawLinearElement;

    expect(element.type).toEqual("arrow");
    expect(element.x).toEqual(30);
    expect(element.y).toEqual(30);
    expect(element.points).toEqual([
      [0, 0],
      [20, 30],
      [70, 110],
    ]);

    h.elements.forEach((element) => expect(element).toMatchSnapshot());
  });

  it("line", async () => {
    const { getByToolName, container } = await render(<Excalidraw />);
    // select tool
    const tool = getByToolName("line");
    fireEvent.click(tool);

    const canvas = container.querySelector("canvas.interactive")!;
    // first point is added on pointer down
    fireEvent.pointerDown(canvas, { clientX: 30, clientY: 30 });

    // second point, enable multi point
    fireEvent.pointerUp(canvas, { clientX: 30, clientY: 30 });
    fireEvent.pointerMove(canvas, { clientX: 50, clientY: 60 });

    // third point
    fireEvent.pointerDown(canvas, { clientX: 50, clientY: 60 });
    fireEvent.pointerUp(canvas);
    fireEvent.pointerMove(canvas, { clientX: 100, clientY: 140 });

    // done
    fireEvent.pointerDown(canvas);
    fireEvent.pointerUp(canvas);
    fireEvent.keyDown(document, {
      key: KEYS.ENTER,
    });
    expect(renderInteractiveScene.mock.calls.length).toMatchInlineSnapshot(
      `11`,
    );
    expect(renderStaticScene.mock.calls.length).toMatchInlineSnapshot(`6`);
    expect(h.elements.length).toEqual(1);

    const element = h.elements[0] as ExcalidrawLinearElement;

    expect(element.type).toEqual("line");
    expect(element.x).toEqual(30);
    expect(element.y).toEqual(30);
    expect(element.points).toEqual([
      [0, 0],
      [20, 30],
      [70, 110],
    ]);

    h.elements.forEach((element) => expect(element).toMatchSnapshot());
  });

  it("prevents switching to eraser while creating a multi-point line", async () => {
    const { getByToolName, container } = await render(<Excalidraw />);
    // select tool
    const tool = getByToolName("line");
    fireEvent.click(tool);

    const canvas = container.querySelector("canvas.interactive")!;
    // first point is added on pointer down
    fireEvent.pointerDown(canvas, { clientX: 30, clientY: 30 });

    // second point, enable multi point
    fireEvent.pointerUp(canvas, { clientX: 30, clientY: 30 });
    fireEvent.pointerMove(canvas, { clientX: 50, clientY: 60 });

    expect(h.state.activeTool.type).toEqual("line");

    // try to switch to eraser
    fireEvent.keyDown(canvas, {
      key: KEYS.E,
    });

    expect(h.state.activeTool.type).toEqual("line");

    // third point should still be added to the line instead of erasing
    fireEvent.pointerDown(canvas, { clientX: 50, clientY: 60 });
    fireEvent.pointerUp(canvas);
    fireEvent.pointerMove(canvas, { clientX: 100, clientY: 140 });

    // done
    fireEvent.pointerDown(canvas);
    fireEvent.pointerUp(canvas);
    fireEvent.keyDown(document, {
      key: KEYS.ENTER,
    });

    expect(renderInteractiveScene.mock.calls.length).toMatchInlineSnapshot(
      `11`,
    );
    expect(renderStaticScene.mock.calls.length).toMatchInlineSnapshot(`6`);
    expect(h.elements.length).toEqual(1);
  });

  it.each([
    ["line", "touch"],
    ["arrow", "touch"],
    ["line", "pen"],
    ["arrow", "pen"],
  ] as const)(
    "%s taps add points to a multi-point element (%s)",
    async (toolName, pointerType) => {
      const { getByToolName, container } = await render(<Excalidraw />);
      fireEvent.click(getByToolName(toolName));

      const canvas = container.querySelector("canvas.interactive")!;
      const tap = (clientX: number, clientY: number) => {
        const pointer = {
          clientX,
          clientY,
          pointerId: 1,
          pointerType,
          button: POINTER_BUTTON.MAIN,
        };
        fireEvent.pointerDown(canvas, { ...pointer, buttons: 1 });
        fireEvent.pointerUp(canvas, { ...pointer, buttons: 0 });
      };

      // the first tap starts the multi-point line instead of finalizing a
      // short straight one
      tap(30, 30);
      expect(h.state.multiElement).not.toBe(null);
      expect(h.elements.length).toBe(1);

      // further taps place points; tapping the last point finishes the line
      tap(50, 60);
      tap(100, 140);
      tap(100, 140);

      expect(h.state.multiElement).toBe(null);
      expect(h.elements.length).toBe(1);

      const element = h.elements[0] as ExcalidrawLinearElement;
      expect(element.type).toBe(toolName);
      expect(element.x).toBe(30);
      expect(element.y).toBe(30);
      expect(element.points).toEqual([
        [0, 0],
        [20, 30],
        [70, 110],
      ]);
    },
  );

  it.each(["line", "arrow"] as const)(
    "touch drag still draws a single %s",
    async (toolName) => {
      const { getByToolName, container } = await render(<Excalidraw />);
      fireEvent.click(getByToolName(toolName));

      const canvas = container.querySelector("canvas.interactive")!;
      const pointer = {
        pointerId: 1,
        pointerType: "touch",
        button: POINTER_BUTTON.MAIN,
      };
      fireEvent.pointerDown(canvas, {
        ...pointer,
        clientX: 30,
        clientY: 20,
        buttons: 1,
      });
      fireEvent.pointerMove(canvas, {
        ...pointer,
        clientX: 80,
        clientY: 90,
        buttons: 1,
      });
      fireEvent.pointerUp(canvas, {
        ...pointer,
        clientX: 80,
        clientY: 90,
        buttons: 0,
      });

      expect(h.state.multiElement).toBe(null);
      expect(h.state.activeTool.type).toBe("selection");
      expect(h.elements.length).toBe(1);

      const element = h.elements[0] as ExcalidrawLinearElement;
      expect(element.type).toBe(toolName);
      expect(element.points).toEqual([
        [0, 0],
        [50, 70],
      ]);
    },
  );
});
