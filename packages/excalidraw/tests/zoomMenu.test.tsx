import React from "react";
import { vi } from "vitest";

import { Excalidraw } from "../index";

import {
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

  it("keeps the center fixed and counts repeated zoom steps before settling", async () => {
    await render(<Excalidraw ui={{ enabled: { zoom: true } }} />);
    const zoomIn = document.querySelector(".zoom-in-button")!;
    const allowMotion = { ...window.matchMedia(""), matches: true };
    vi.mocked(window.matchMedia)
      .mockReturnValueOnce(allowMotion)
      .mockReturnValueOnce(allowMotion);

    fireEvent.click(zoomIn);
    expect(h.state.zoom.value).toBeGreaterThan(1);
    expect(h.state.zoom.value).toBeLessThan(1.1);
    expect(h.state.shouldCacheIgnoreZoom).toBe(true);
    expect((960 + h.state.scrollX) * h.state.zoom.value).toBeCloseTo(960);
    expect((540 + h.state.scrollY) * h.state.zoom.value).toBeCloseTo(540);

    fireEvent.click(zoomIn);
    await waitFor(() => expect(h.state.zoom.value).toBe(1.2));
    expect(h.state.shouldCacheIgnoreZoom).toBe(false);
    expect((960 + h.state.scrollX) * h.state.zoom.value).toBeCloseTo(960);
  });

  it("lets a pan take over an animated zoom from the displayed frame", async () => {
    await render(<Excalidraw ui={{ enabled: { zoom: true } }} />);
    vi.mocked(window.matchMedia).mockReturnValueOnce({
      ...window.matchMedia(""),
      matches: true,
    });
    fireEvent.click(document.querySelector(".zoom-out-button")!);
    const zoom = h.state.zoom.value;
    expect(zoom).toBeGreaterThan(0.9);
    expect(zoom).toBeLessThan(1);
    React.act(() => {
      h.app.viewport.translate({ scrollX: 123 });
    });
    expect(h.app.viewport.isAnimating).toBe(false);
    expect(h.state.shouldCacheIgnoreZoom).toBe(false);
    expect(h.state.zoom.value).toBe(zoom);
    expect(h.state.scrollX).toBe(123);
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
