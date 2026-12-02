import React from "react";

import { Excalidraw } from "../index";

import { UI, Pointer } from "./helpers/ui";
import { render, unmountComponent } from "./test-utils";

unmountComponent();

const { h } = window;
const mouse = new Pointer("mouse");

beforeEach(async () => {
  localStorage.clear();
  mouse.reset();
  await render(<Excalidraw />);
});

describe("hexagon tool", () => {
  it("renders a toolbar button", () => {
    expect(
      document.querySelector("[data-testid='toolbar-hexagon']"),
    ).not.toBeNull();
  });

  it("activates the hexagon tool when clicked", () => {
    UI.clickTool("hexagon");
    expect(h.state.activeTool.type).toBe("hexagon");
  });

  it("creates a hexagon by dragging", () => {
    UI.clickTool("hexagon");
    mouse.down(30, 20);
    mouse.up(100, 50);

    expect(h.elements.length).toBe(1);
    expect(h.elements[0]).toMatchObject({
      type: "hexagon",
      x: 30,
      y: 20,
      width: 100,
      height: 50,
    });
  });

  it("creates no element when released without moving", () => {
    UI.clickTool("hexagon");
    mouse.down(30, 20);
    mouse.up(0, 0);

    expect(h.elements.length).toBe(0);
  });
});
