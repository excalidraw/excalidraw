import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, UI } from "./helpers/ui";
import {
  fireEvent,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  waitFor,
} from "./test-utils";

const { h } = window;

describe("appState", () => {
  it("scroll-to-content on init works with non-zero offsets", async () => {
    const WIDTH = 200;
    const HEIGHT = 100;
    const OFFSET_LEFT = 20;
    const OFFSET_TOP = 10;

    const ELEM_WIDTH = 100;
    const ELEM_HEIGHT = 60;

    mockBoundingClientRect();

    await render(
      <div>
        <Excalidraw
          initialData={{
            elements: [
              API.createElement({
                type: "rectangle",
                id: "A",
                width: ELEM_WIDTH,
                height: ELEM_HEIGHT,
              }),
            ],
            scrollToContent: true,
          }}
        />
      </div>,
    );
    await waitFor(() => {
      expect(h.state.width).toBe(200);
      expect(h.state.height).toBe(100);
      expect(h.state.offsetLeft).toBe(OFFSET_LEFT);
      expect(h.state.offsetTop).toBe(OFFSET_TOP);

      // assert scroll is in center
      expect(h.state.scrollX).toBe(WIDTH / 2 - ELEM_WIDTH / 2);
      expect(h.state.scrollY).toBe(HEIGHT / 2 - ELEM_HEIGHT / 2);
    });
    restoreOriginalGetBoundingClientRect();
  });

  it("initialState.viewport on init takes precedence over scrollToContent", async () => {
    mockBoundingClientRect();

    await render(
      <Excalidraw
        initialData={{
          elements: [
            API.createElement({
              type: "rectangle",
              id: "A",
              width: 100,
              height: 60,
            }),
            API.createElement({
              type: "rectangle",
              id: "B",
              x: 1000,
              y: 500,
              width: 200,
              height: 100,
            }),
          ],
          scrollToContent: true,
        }}
        initialState={{
          viewport: {
            target: "B",
            fit: "scale-down",
            lock: { scroll: true, zoom: true, overscroll: 15 },
          },
        }}
      />,
    );

    await waitFor(() => {
      expect(h.state.width).toBe(200);
      expect(h.state.height).toBe(100);
      expect(h.state.scrollX).toBe(-1000);
      expect(h.state.scrollY).toBe(-500);
      expect(h.state.scrollConstraints).toMatchObject({
        x: 1000,
        y: 500,
        width: 200,
        height: 100,
        lockScroll: true,
        lockZoom: true,
        overscroll: 15,
      });
    });

    restoreOriginalGetBoundingClientRect();
  });

  it("moving by page up/down/left/right", async () => {
    mockBoundingClientRect();
    await render(<Excalidraw handleKeyboardGlobally={true} />, {});

    const scrollTest = () => {
      const initialScrollY = h.state.scrollY;
      const initialScrollX = h.state.scrollX;
      const pageStepY = h.state.height / h.state.zoom.value;
      const pageStepX = h.state.width / h.state.zoom.value;
      // Assert the following assertions have meaning
      expect(pageStepY).toBeGreaterThan(0);
      expect(pageStepX).toBeGreaterThan(0);
      // Assert we scroll up
      Keyboard.keyPress(KEYS.PAGE_UP);
      expect(h.state.scrollY).toBe(initialScrollY + pageStepY);
      // x-axis unchanged
      expect(h.state.scrollX).toBe(initialScrollX);

      // Assert we scroll down
      Keyboard.keyPress(KEYS.PAGE_DOWN);
      Keyboard.keyPress(KEYS.PAGE_DOWN);
      expect(h.state.scrollY).toBe(initialScrollY - pageStepY);
      // x-axis unchanged
      expect(h.state.scrollX).toBe(initialScrollX);

      // Assert we scroll left
      Keyboard.withModifierKeys({ shift: true }, () => {
        Keyboard.keyPress(KEYS.PAGE_UP);
      });
      expect(h.state.scrollX).toBe(initialScrollX + pageStepX);
      // y-axis unchanged
      expect(h.state.scrollY).toBe(initialScrollY - pageStepY);

      // Assert we scroll right
      Keyboard.withModifierKeys({ shift: true }, () => {
        Keyboard.keyPress(KEYS.PAGE_DOWN);
        Keyboard.keyPress(KEYS.PAGE_DOWN);
      });
      expect(h.state.scrollX).toBe(initialScrollX - pageStepX);
      // y-axis unchanged
      expect(h.state.scrollY).toBe(initialScrollY - pageStepY);
    };

    const zoom = h.state.zoom.value;
    // Assert we scroll properly when zoomed in
    API.setAppState({ zoom: { value: (zoom * 1.1) as typeof zoom } });
    scrollTest();
    // Assert we scroll properly when zoomed out
    API.setAppState({ zoom: { value: (zoom * 0.9) as typeof zoom } });
    scrollTest();
    // Assert we scroll properly with normal zoom
    API.setAppState({ zoom: { value: zoom } });
    scrollTest();
    restoreOriginalGetBoundingClientRect();
  });

  it("updates offsets when an ancestor dialog finishes transitioning or pointer enters/clicks", async () => {
    mockBoundingClientRect({ left: 20, top: 10, width: 800, height: 600 });

    const { getByTestId, container } = await render(
      <div data-testid="dialog-wrapper">
        <Excalidraw />
      </div>,
    );

    await waitFor(() => {
      expect(h.state.offsetLeft).toBe(20);
      expect(h.state.offsetTop).toBe(10);
    });

    // Simulate ancestor dialog finishing a CSS transition/animation
    mockBoundingClientRect({ left: 150, top: 80, width: 800, height: 600 });
    fireEvent(
      getByTestId("dialog-wrapper"),
      new Event("transitionend", { bubbles: true }),
    );
    await waitFor(() => {
      expect(h.state.offsetLeft).toBe(150);
      expect(h.state.offsetTop).toBe(80);
    });

    // Simulate container shifting without resize/transition, then pointer entering
    mockBoundingClientRect({ left: 200, top: 120, width: 800, height: 600 });
    fireEvent.pointerEnter(container.querySelector(".excalidraw")!);
    await waitFor(() => {
      expect(h.state.offsetLeft).toBe(200);
      expect(h.state.offsetTop).toBe(120);
    });

    // Simulate container shifting right before pointerdown without pointerenter
    mockBoundingClientRect({ left: 300, top: 150, width: 800, height: 600 });
    const rect = UI.createElement("rectangle", {
      x: 350,
      y: 200,
      width: 100,
      height: 60,
    });

    await waitFor(() => {
      expect(h.state.offsetLeft).toBe(300);
      expect(h.state.offsetTop).toBe(150);
    });

    expect(rect.x).toBe(50 - h.state.scrollX);
    expect(rect.y).toBe(50 - h.state.scrollY);

    restoreOriginalGetBoundingClientRect();
  });
});
