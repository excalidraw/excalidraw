import { KEYS } from "@excalidraw/common";
import { Keyboard, Pointer } from "@excalidraw/excalidraw/tests/helpers/ui";
import {
  act,
  fireEvent,
  GlobalTestState,
  render,
  screen,
  waitFor,
} from "@excalidraw/excalidraw/tests/test-utils";
import { vi } from "vitest";

import ExcalidrawApp from "../App";
import { STORAGE_KEYS } from "../app_constants";
import {
  KIDS_COLORS,
  KIDS_EXIT_HINT_MS,
  KIDS_EXIT_HOLD_MS,
} from "../kids-mode/kidsModeConfig";

const { h } = window;
const mouse = new Pointer("mouse");

const [red, , , , blue] = KIDS_COLORS;

const drawAt = (x: number, y: number) => {
  mouse.reset();
  mouse.down(x, y);
  mouse.up(80, 80);
};

const visibleElements = () => h.elements.filter((el) => !el.isDeleted);

const enterKidsMode = async (hand: "left" | "right" = "right") => {
  fireEvent.click(screen.getByTestId("main-menu-trigger"));
  fireEvent.click(screen.getByTestId("kids-mode-menu"));
  fireEvent.click(await screen.findByTestId(`kids-mode-enter-${hand}`));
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
        backgroundColor: blue.value,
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

  it("draws with a pen or a paintbrush, and goes back to the last one", async () => {
    await render(<ExcalidrawApp />);
    await enterKidsMode();
    expect(h.state.currentItemStrokeWidthKey).toBe("bold");

    const drawLine = (y: number) => {
      mouse.reset();
      mouse.down(100, y);
      mouse.move(40, 10);
      mouse.up(40, 10);
    };
    drawLine(100);
    fireEvent.click(screen.getByTestId("kids-tool-paintbrush"));
    drawLine(300);

    const [pen, brush] = visibleElements();
    // hand-drawn loops are not filled
    expect(pen.backgroundColor).toBe("transparent");
    expect([pen.type, brush.type]).toEqual(["freedraw", "freedraw"]);
    expect(brush.strokeWidth).toBeGreaterThan(pen.strokeWidth * 4);

    // shapes keep their outline
    fireEvent.click(screen.getByTestId("kids-tool-diamond"));
    expect(h.state.activeTool.type).toBe("diamond");
    expect(h.state.currentItemStrokeWidthKey).toBe("bold");

    fireEvent.click(screen.getByTestId("kids-tool-eraser"));
    fireEvent.click(screen.getByTestId("kids-color-blue"));
    expect(h.state.currentItemStrokeWidthKey).toBe("brush");
  });

  it("goes back to drawing when a color is picked with the eraser", async () => {
    await render(<ExcalidrawApp />);
    await enterKidsMode();

    fireEvent.click(screen.getByTestId("kids-tool-eraser"));
    expect(h.state.activeTool.type).toBe("eraser");

    fireEvent.click(screen.getByTestId("kids-color-blue"));
    expect(h.state.activeTool.type).toBe("freedraw");
  });

  it("undoes the last drawing", async () => {
    await render(<ExcalidrawApp />);
    await enterKidsMode();
    fireEvent.click(screen.getByTestId("kids-tool-rectangle"));
    drawAt(100, 100);
    drawAt(300, 100);
    expect(visibleElements()).toHaveLength(2);

    fireEvent.click(screen.getByTestId("button-undo"));

    expect(visibleElements()).toHaveLength(1);
  });

  it("asks before starting a new page, which can be undone", async () => {
    await render(<ExcalidrawApp />);
    await enterKidsMode();

    // nothing to clear
    fireEvent.click(screen.getByTestId("kids-new-page"));
    expect(screen.queryByRole("alertdialog")).toBeNull();

    fireEvent.click(screen.getByTestId("kids-tool-rectangle"));
    drawAt(100, 100);

    fireEvent.click(screen.getByTestId("kids-new-page"));
    fireEvent.click(screen.getByTestId("kids-new-page-cancel"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(visibleElements()).toHaveLength(1);

    fireEvent.click(screen.getByTestId("kids-new-page"));
    fireEvent.click(screen.getByTestId("kids-new-page-confirm"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(visibleElements()).toHaveLength(0);

    fireEvent.click(screen.getByTestId("button-undo"));
    expect(visibleElements()).toHaveLength(1);
  });

  it("ignores a second finger and the wheel, until kids mode is left", async () => {
    await render(<ExcalidrawApp />);
    await enterKidsMode();
    fireEvent.click(screen.getByTestId("kids-tool-rectangle"));
    const getViewport = () => [
      h.state.scrollX,
      h.state.scrollY,
      h.state.zoom.value,
    ];
    const viewport = getViewport();

    const finger1 = new Pointer("touch", 1);
    const finger2 = new Pointer("touch", 2);
    finger1.downAt(100, 100);
    finger1.moveTo(150, 150);
    finger2.downAt(400, 400);
    finger2.moveTo(600, 600);
    finger2.upAt(600, 600);
    finger1.moveTo(200, 200);
    finger1.upAt(200, 200);

    expect(getViewport()).toEqual(viewport);
    // the first finger's drawing goes on undisturbed
    expect(visibleElements()).toEqual([
      expect.objectContaining({ x: 100, y: 100, width: 100, height: 100 }),
    ]);

    fireEvent.wheel(GlobalTestState.interactiveCanvas, { deltaY: 100 });
    expect(getViewport()).toEqual(viewport);

    vi.useFakeTimers();
    fireEvent.pointerDown(screen.getByTestId("kids-exit"), { button: 0 });
    act(() => {
      vi.advanceTimersByTime(KIDS_EXIT_HOLD_MS);
    });
    vi.useRealTimers();
    fireEvent.wheel(GlobalTestState.interactiveCanvas, { deltaY: 100 });
    await waitFor(() => expect(getViewport()).not.toEqual(viewport));
  });

  it("blocks shortcuts, right-click, paste and file drop", async () => {
    await render(<ExcalidrawApp />);
    await enterKidsMode();
    fireEvent.click(screen.getByTestId("kids-tool-rectangle"));
    drawAt(100, 100);

    // on a button too, which has the focus after a tap
    for (const target of [
      document.body,
      screen.getByTestId("kids-tool-rectangle"),
    ]) {
      fireEvent.keyDown(target, { key: "a", code: "KeyA", ctrlKey: true });
      expect(h.state.selectedElementIds).toEqual({});
      fireEvent.keyDown(target, { key: "?", shiftKey: true });
      expect(h.state.openDialog).toBeNull();
      // prevented, or the browser would save the page
      expect(fireEvent.keyDown(target, { key: "s", ctrlKey: true })).toBe(
        false,
      );
    }

    // fireEvent returns false when the default was prevented
    const canvas = GlobalTestState.interactiveCanvas;
    expect(fireEvent.contextMenu(canvas)).toBe(false);
    expect(h.state.contextMenu).toBeNull();
    expect(fireEvent.paste(document.body)).toBe(false);
    expect(fireEvent.drop(canvas)).toBe(false);
    expect(visibleElements()).toHaveLength(1);

    fireEvent.keyDown(document.body, {
      key: "z",
      code: "KeyZ",
      ctrlKey: true,
    });
    expect(visibleElements()).toHaveLength(0);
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

  it("remembers that the child is left-handed", async () => {
    const { unmount } = await render(<ExcalidrawApp />);
    await enterKidsMode("left");
    expect(screen.getByTestId("kids-ui")).toHaveClass("kids-ui--left-handed");

    // leaving kids mode keeps the choice
    unmount();
    localStorage.removeItem(STORAGE_KEYS.LOCAL_STORAGE_KIDS_MODE);
    await render(<ExcalidrawApp />);
    expect(screen.queryByTestId("kids-ui")).toBeNull();
    expect(
      localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_KIDS_MODE_HAND),
    ).toBe("left");

    await enterKidsMode("right");
    expect(screen.getByTestId("kids-ui")).not.toHaveClass(
      "kids-ui--left-handed",
    );
  });

  it("explains how to exit for a moment, but not after a reload", async () => {
    const { unmount } = await render(<ExcalidrawApp />);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await enterKidsMode();
    expect(screen.getByRole("status")).toHaveTextContent("2 seconds");

    act(() => {
      vi.advanceTimersByTime(KIDS_EXIT_HINT_MS);
    });
    expect(screen.queryByRole("status")).toBeNull();
    vi.useRealTimers();

    unmount();
    await render(<ExcalidrawApp />);
    expect(screen.queryByTestId("kids-ui")).not.toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
