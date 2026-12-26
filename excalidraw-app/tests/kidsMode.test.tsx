import { KEYS } from "@excalidraw/common";
import { Keyboard, Pointer } from "@excalidraw/excalidraw/tests/helpers/ui";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@excalidraw/excalidraw/tests/test-utils";
import { vi } from "vitest";

import ExcalidrawApp from "../App";
import { STORAGE_KEYS } from "../app_constants";
import { KIDS_COLORS, KIDS_EXIT_HOLD_MS } from "../kids/kidsConfig";

const { h } = window;
const mouse = new Pointer("mouse");

const [red, , , , blue] = KIDS_COLORS;

const enterKidsMode = async () => {
  fireEvent.click(screen.getByTestId("main-menu-trigger"));
  fireEvent.click(screen.getByTestId("kids-mode-enter"));
  await screen.findByTestId("kids-ui");
  await waitFor(() => expect(h.state.activeTool.type).toBe("freedraw"));
};

describe("kids mode", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it("replaces the default UI", async () => {
    await render(<ExcalidrawApp />);
    expect(document.querySelector(".App-toolbar")).not.toBeNull();

    await enterKidsMode();

    expect(document.querySelector(".App-toolbar")).toBeNull();
    expect(screen.queryByTestId("main-menu-trigger")).toBeNull();
  });

  it("draws with the picked tool and color, and keeps the tool", async () => {
    await render(<ExcalidrawApp />);
    await enterKidsMode();

    fireEvent.click(screen.getByTestId("kids-tool-rectangle"));
    fireEvent.click(screen.getByTestId("kids-color-blue"));

    mouse.reset();
    mouse.down(100, 100);
    mouse.up(80, 80);

    expect(h.elements).toEqual([
      expect.objectContaining({
        type: "rectangle",
        strokeColor: blue.value,
        backgroundColor: "transparent",
      }),
    ]);
    expect(h.state.activeTool.type).toBe("rectangle");
    expect(h.state.selectedElementIds).toEqual({});

    fireEvent.click(screen.getByTestId("kids-tool-bucketfill"));
    expect(h.state.currentItemBackgroundColor).toBe(blue.value);
  });

  it("doesn't let the keyboard switch to the selection tool", async () => {
    await render(<ExcalidrawApp />);
    await enterKidsMode();

    vi.spyOn(console, "warn").mockImplementation(() => {});
    Keyboard.keyPress(KEYS.V);

    expect(h.state.activeTool.type).toBe("freedraw");
  });

  it("goes back to drawing when a color is picked with the eraser", async () => {
    await render(<ExcalidrawApp />);
    await enterKidsMode();

    fireEvent.click(screen.getByTestId("kids-tool-eraser"));
    expect(h.state.activeTool.type).toBe("eraser");

    fireEvent.click(screen.getByTestId("kids-color-blue"));
    expect(h.state.activeTool.type).toBe("freedraw");
  });

  it("only exits after a long hold, and gives the style back", async () => {
    await render(<ExcalidrawApp />);
    const previousColor = h.state.currentItemStrokeColor;
    const previousWidth = h.state.currentItemStrokeWidthKey;
    await enterKidsMode();
    expect(h.state.currentItemStrokeColor).toBe(red.value);

    vi.useFakeTimers();
    const exitButton = screen.getByTestId("kids-exit");

    fireEvent.pointerDown(exitButton, { button: 0 });
    act(() => {
      vi.advanceTimersByTime(KIDS_EXIT_HOLD_MS - 100);
    });
    fireEvent.pointerUp(exitButton);
    act(() => {
      vi.advanceTimersByTime(KIDS_EXIT_HOLD_MS);
    });
    expect(screen.queryByTestId("kids-ui")).not.toBeNull();

    fireEvent.pointerDown(exitButton, { button: 0 });
    act(() => {
      vi.advanceTimersByTime(KIDS_EXIT_HOLD_MS);
    });
    vi.useRealTimers();

    expect(screen.queryByTestId("kids-ui")).toBeNull();
    await waitFor(() => expect(h.state.activeTool.type).toBe("selection"));
    expect(h.state.currentItemStrokeColor).toBe(previousColor);
    expect(h.state.currentItemStrokeWidthKey).toBe(previousWidth);
    expect(
      localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_KIDS_MODE),
    ).toBeNull();
  });

  it("stays on after a reload", async () => {
    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_KIDS_MODE,
      JSON.stringify({ previousStyle: {} }),
    );
    await render(<ExcalidrawApp />);

    expect(screen.queryByTestId("kids-ui")).not.toBeNull();
    expect(h.state.activeTool.type).toBe("freedraw");
    await waitFor(() => expect(h.state.currentItemStrokeColor).toBe(red.value));
  });
});
