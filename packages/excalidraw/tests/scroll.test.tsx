import React from "react";

import { KEYS, SCROLL_TIMEOUT } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import {
  fireEvent,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  waitFor,
} from "./test-utils";

import type { ExcalidrawProps } from "../types";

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
});

describe("detectScroll", () => {
  const INITIAL_OFFSETS = { offsetLeft: 20, offsetTop: 10 };
  const SCROLLED_OFFSETS = { offsetLeft: 5, offsetTop: -40 };

  const getOffsets = () => ({
    offsetLeft: h.state.offsetLeft,
    offsetTop: h.state.offsetTop,
  });

  // the editor moves within the viewport, its size unchanged, as when the
  // page (its nearest scrollable container here) is scrolled
  const scrollPage = () => {
    mockBoundingClientRect({
      left: SCROLLED_OFFSETS.offsetLeft,
      top: SCROLLED_OFFSETS.offsetTop,
      width: 200,
      height: 100,
    });
    fireEvent.scroll(document);
  };

  beforeEach(() => {
    mockBoundingClientRect();
  });

  afterEach(() => {
    restoreOriginalGetBoundingClientRect();
  });

  it.each<[string, Partial<ExcalidrawProps>]>([
    ["edit mode", {}],
    ["view mode", { viewModeEnabled: true }],
    ["non-interactive", { interaction: false }],
  ])("updates the offsets when the page is scrolled (%s)", async (_, props) => {
    await render(<Excalidraw {...props} />);
    await waitFor(() => expect(getOffsets()).toEqual(INITIAL_OFFSETS));

    scrollPage();

    await waitFor(() => expect(getOffsets()).toEqual(SCROLLED_OFFSETS));
  });

  it("keeps updating the offsets after switching to view mode", async () => {
    await render(<Excalidraw />);
    await waitFor(() => expect(getOffsets()).toEqual(INITIAL_OFFSETS));

    API.setAppState({ viewModeEnabled: true });
    scrollPage();

    await waitFor(() => expect(getOffsets()).toEqual(SCROLLED_OFFSETS));
  });

  it("leaves the offsets alone when disabled", async () => {
    await render(<Excalidraw viewModeEnabled={true} detectScroll={false} />);
    await waitFor(() => expect(getOffsets()).toEqual(INITIAL_OFFSETS));

    scrollPage();

    // past the debounce of the scroll handler
    await new Promise((resolve) => setTimeout(resolve, SCROLL_TIMEOUT * 2));
    expect(getOffsets()).toEqual(INITIAL_OFFSETS);
  });
});
