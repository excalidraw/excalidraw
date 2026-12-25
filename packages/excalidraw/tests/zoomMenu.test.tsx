import React from "react";

import { Excalidraw } from "../index";

import {
  act,
  fireEvent,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  waitFor,
} from "./test-utils";

const { h } = window;

const getTrigger = () =>
  document.querySelector<HTMLElement>("[data-testid='zoom-menu-trigger']")!;
const getMenu = () => document.querySelector<HTMLElement>(".zoom-menu");

describe("zoom menu", () => {
  beforeEach(() => {
    mockBoundingClientRect({
      top: 0,
      left: 0,
      bottom: 1080,
      right: 1920,
      width: 1920,
      height: 1080,
      x: 0,
      y: 0,
    });
  });

  afterEach(() => {
    restoreOriginalGetBoundingClientRect();
  });

  it("lists zoom actions with shortcuts and stays open across selections", async () => {
    const { container } = await render(<Excalidraw />);

    expect(getTrigger().textContent).toBe("100%");
    expect(getMenu()).toBe(null);

    fireEvent.click(getTrigger());
    expect(
      [...getMenu()!.querySelectorAll("button")].map((item) =>
        item.getAttribute("data-testid"),
      ),
    ).toEqual([
      "zoom-menu-zoomIn",
      "zoom-menu-zoomOut",
      "zoom-menu-zoomToFit",
      "zoom-menu-zoomToFitSelectionInViewport",
      "zoom-menu-resetZoom",
    ]);
    const getItem = (name: string) =>
      getMenu()!.querySelector(`[data-testid='zoom-menu-${name}']`)!;
    expect(getItem("zoomToFit").textContent).toBe("Zoom to fitShift+1");
    expect(getItem("zoomToFitSelectionInViewport").textContent).toBe(
      "Zoom to selectionShift+2",
    );
    expect(getItem("resetZoom").textContent).toBe("Reset zoomShift+0");

    fireEvent.click(getItem("zoomIn"));
    expect(h.state.zoom.value).toBeGreaterThan(1);
    expect(getTrigger().textContent).toBe("110%");
    expect(getMenu()).not.toBeNull();

    fireEvent.click(getItem("resetZoom"));
    expect(getTrigger().textContent).toBe("100%");
    expect(getMenu()).not.toBeNull();

    fireEvent.pointerDown(container.querySelector("canvas")!);
    expect(getMenu()).toBe(null);
  });

  it("clears pointer-selected item focus but keeps the menu open", async () => {
    await render(<Excalidraw />);

    fireEvent.click(getTrigger());
    const zoomIn = getMenu()!.querySelector<HTMLElement>(
      "[data-testid='zoom-menu-zoomIn']",
    )!;
    act(() => zoomIn.focus());

    // A completed pointer click has a nonzero click count; keyboard/AT
    // activation has detail 0.
    fireEvent.click(zoomIn, { detail: 1 });
    expect(getTrigger().textContent).toBe("110%");
    expect(getMenu()).not.toBeNull();
    expect(document.activeElement).toBe(getMenu());

    const zoomOut = getMenu()!.querySelector<HTMLElement>(
      "[data-testid='zoom-menu-zoomOut']",
    )!;
    act(() => zoomOut.focus());
    fireEvent.click(zoomOut, { detail: 1 });
    expect(getTrigger().textContent).toBe("100%");
    expect(document.activeElement).toBe(getMenu());
    expect(getMenu()).not.toBeNull();

    fireEvent.keyDown(getMenu()!, { key: "ArrowDown" });
    await waitFor(() => {
      expect(document.activeElement).toBe(zoomIn);
    });
  });

  it("retains menu focus when zooming with the keyboard", async () => {
    await render(<Excalidraw />);
    fireEvent.click(getTrigger());
    const zoomIn = getMenu()!.querySelector<HTMLElement>(
      "[data-testid='zoom-menu-zoomIn']",
    )!;
    act(() => zoomIn.focus());

    fireEvent.keyDown(zoomIn, { key: "Enter" });
    fireEvent.keyUp(zoomIn, { key: "Enter" });
    expect(getTrigger().textContent).toBe("110%");
    expect(document.activeElement).toBe(zoomIn);

    fireEvent.keyDown(zoomIn, { key: " " });
    fireEvent.keyUp(zoomIn, { key: " " });
    expect(getTrigger().textContent).toBe("120%");
    expect(document.activeElement).toBe(zoomIn);
    expect(getMenu()).not.toBeNull();
  });

  it.each([
    ["the reduced UI", { enabled: { zoom: true } }],
    ["ui.disabled.minimap", { disabled: { minimap: true } }],
  ] as const)(
    "is replaced by the zoom buttons without the minimap toggle (%s)",
    async (_, ui) => {
      await render(<Excalidraw ui={ui} />);

      expect(getTrigger()).toBe(null);
      const getResetButton = () =>
        document.querySelector<HTMLElement>(".reset-zoom-button")!;
      expect(getResetButton().textContent).toBe("100%");

      fireEvent.click(document.querySelector(".zoom-in-button")!);
      expect(getResetButton().textContent).toBe("110%");

      fireEvent.click(document.querySelector(".zoom-out-button")!);
      fireEvent.click(document.querySelector(".zoom-out-button")!);
      expect(getResetButton().textContent).toBe("90%");

      fireEvent.click(getResetButton());
      expect(h.state.zoom.value).toBe(1);
    },
  );
});
