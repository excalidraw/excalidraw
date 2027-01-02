import React from "react";

import { Excalidraw } from "../index";

import { fireEvent, render } from "./test-utils";

describe("main menu trigger", () => {
  it.each(["Enter", " ", "ArrowDown"])("opens with %j", async (key) => {
    const { container } = await render(<Excalidraw />);
    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-testid="main-menu-trigger"]',
    )!;
    trigger.focus();
    fireEvent.keyDown(trigger, { key });

    expect(window.h.state.openMenu).toBe("canvas");
  });

  it("gets focus back after Escape", async () => {
    const { container } = await render(<Excalidraw />);
    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-testid="main-menu-trigger"]',
    )!;
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });

    expect(window.h.state.openMenu).toBe(null);
    expect(document.activeElement).toBe(trigger);
  });
});
