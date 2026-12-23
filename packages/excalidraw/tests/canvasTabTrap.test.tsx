import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { fireEvent, render } from "./test-utils";

describe("Tab on the focused canvas", () => {
  it("is not blocked when nothing is selected", async () => {
    const { container } = await render(<Excalidraw />);
    const canvas = container.querySelector<HTMLDivElement>(
      ".excalidraw-container",
    )!;
    canvas.focus();

    // fireEvent returns false if preventDefault() was called
    expect(fireEvent.keyDown(canvas, { key: KEYS.TAB })).toBe(true);
    expect(fireEvent.keyDown(canvas, { key: KEYS.TAB, shiftKey: true })).toBe(
      true,
    );
  });

  it("still converts a selected rectangle", async () => {
    const { container } = await render(<Excalidraw />);
    const canvas = container.querySelector<HTMLDivElement>(
      ".excalidraw-container",
    )!;
    const rectangle = API.createElement({ type: "rectangle" });
    API.setElements([rectangle]);
    API.setSelectedElements([rectangle]);
    canvas.focus();

    // first Tab opens the panel, second Tab changes the shape
    expect(fireEvent.keyDown(canvas, { key: KEYS.TAB })).toBe(false);
    expect(fireEvent.keyDown(canvas, { key: KEYS.TAB })).toBe(false);
    expect(window.h.elements.find((el) => !el.isDeleted)!.type).not.toBe(
      "rectangle",
    );
  });
});
