import { onTestFinished } from "vitest";

import {
  newElementWith,
  newTextElement,
  setCustomTextMetricsProvider,
} from "@excalidraw/element";
import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";
import { API } from "../tests/helpers/api";
import { Keyboard, Pointer, UI } from "../tests/helpers/ui";
import { getTextEditor, updateTextEditor } from "../tests/queries/dom";
import {
  act,
  fireEvent,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  unmountComponent,
  waitFor,
} from "../tests/test-utils";

import { CARET_FOLLOW_PADDING } from "./textWysiwyg";

const { h } = window;

describe("canvas text editing", () => {
  let previousURL: string;
  beforeEach(async () => {
    mockBoundingClientRect({ width: 800, height: 400 });
    await render(<Excalidraw handleKeyboardGlobally />);
    previousURL = h.app.ownerWindow.location.href;
    h.app.ownerWindow.history.replaceState(null, "", "?canvasEditor=1");
  });
  afterEach(() => {
    h.app.ownerWindow.history.replaceState(null, "", previousURL);
    unmountComponent();
    restoreOriginalGetBoundingClientRect();
  });

  // Canvas measurements in jsdom use 10px per code unit. These authored
  // rows deliberately differ from a fresh wrap at the element's width.
  const open = async (value: string, text = value, width = 180) => {
    const element = {
      ...newTextElement({
        x: 300,
        y: 100,
        text,
        originalText: value,
        fontSize: 20,
      }),
      width,
      autoResize: false,
    };
    API.setElements([element]);
    API.setSelectedElements([element]);
    // Installing the fixture assigns a fractional index, bumping its version.
    const saved = { ...element };
    Keyboard.keyPress(KEYS.ENTER);
    const input = await getTextEditor();
    await waitFor(() => expect(input.ownerDocument.activeElement).toBe(input));
    return { element: saved, input };
  };
  const draft = () => h.app.text.canvasEditor!;
  // jsdom doesn't lay out text. Supply the logical index of the character
  // in each 10px box, left to right, for the editor's unwrapped mirror.
  const mockBidiRow = (visual: number[]) => {
    const { ownerDocument, ownerWindow } = h.app;
    const range = ownerDocument.createRange();
    const rect = (left: number, width: number) =>
      new ownerWindow.DOMRect(100 + left, 0, width, 20);
    range.getBoundingClientRect = () => rect(0, visual.length * 10);
    range.getClientRects = () => {
      const x = visual.indexOf(range.startOffset) * 10;
      // WebKit can include a zero-width box from another run and round
      // adjacent edges independently.
      const rects = [rect(0, 0), rect(x + 0.125, 9.75)];
      return Object.assign(rects, { item: (i: number) => rects[i] ?? null });
    };
    const spy = vi.spyOn(ownerDocument, "createRange").mockReturnValue(range);
    onTestFinished(() => spy.mockRestore());
  };
  const selection = () =>
    h.app.ownerDocument
      .querySelector(".excalidraw-text-selection .selection")
      ?.getAttribute("d")
      ?.match(/M/g) ?? [];

  it("uses the saved rows without writing a new layout or version on open and close", async () => {
    const { element, input } = await open("hello world", "hello\nworld");
    expect(input).toHaveAccessibleName();
    expect(input.style.opacity).toBe("0");
    expect(input.style.height).toBe(`${element.height}px`);
    expect(input.value).toBe("hello world");
    expect(draft().element.text).toBe("hello\nworld");
    expect(h.app.visibleElements).toContain(draft().element);
    expect(selection()).toHaveLength(2);
    input.setSelectionRange(0, 0);
    fireEvent.keyDown(input, { key: "End" });
    expect(input.selectionStart).toBe(5);
    fireEvent.keyDown(input, { key: KEYS.ARROW_DOWN });
    expect(input.selectionStart).toBe(11);
    Keyboard.exitTextEditor(input);
    expect(h.elements[0]).toMatchObject({
      text: "hello\nworld",
      originalText: "hello world",
      version: element.version,
      width: element.width,
      height: element.height,
    });
    expect(h.app.text.canvasEditor).toBeNull();
    expect(
      h.app.ownerDocument.querySelector(".excalidraw-text-selection"),
    ).toBeNull();
  });

  it("preserves a saved label and its box when the local font would wrap it differently", async () => {
    const box = API.createElement({
      type: "rectangle",
      x: 300,
      y: 100,
      width: 160,
      height: 100,
    });
    const label = newTextElement({
      x: 360,
      y: 125,
      fontSize: 20,
      containerId: box.id,
      text: "hello\nworld",
      originalText: "hello world",
    });
    const container = newElementWith(box, {
      boundElements: [{ type: "text", id: label.id }],
    });
    API.setElements([container, label]);
    API.setSelectedElements([container]);
    const before = h.elements.map((element) => ({ ...element }));
    Keyboard.keyPress(KEYS.ENTER);
    const input = await getTextEditor();
    expect(draft().element.text).toBe("hello\nworld");
    expect(h.elements).toEqual(before);
    Keyboard.exitTextEditor(input);
    expect(h.elements).toEqual(before);
  });

  it("reveals the canvas caret beyond the viewport in both directions without scrolling its host", async () => {
    const text = `${"line\n".repeat(22)}last`;
    const { input, element } = await open(text);
    const box = input.parentElement!;
    expect(box.style.overflow).toBe("clip");
    input.setSelectionRange(text.length, text.length);
    fireEvent.keyDown(input, { key: "End" });
    expect(element.y + element.height + h.state.scrollY).toBeCloseTo(
      400 - CARET_FOLLOW_PADDING,
    );
    fireEvent.keyDown(input, { key: KEYS.PAGE_UP });
    fireEvent.keyDown(input, { key: KEYS.PAGE_UP });
    expect(input.selectionStart).toBe(0);
    expect(element.y + h.state.scrollY).toBeCloseTo(CARET_FOLLOW_PADDING);
    expect(box.scrollTop).toBe(0);
    expect(h.state.scrollX).toBe(0);
    Keyboard.exitTextEditor(input);
    expect(box.style.overflow).toBe("");
  });

  it("does not pan an editor whose host has no visible area", async () => {
    const { input } = await open("hello");
    API.setAppState({ width: 0, height: 0 });
    fireEvent.keyDown(input, { key: "End" });
    expect([h.state.scrollX, h.state.scrollY]).toEqual([0, 0]);
  });

  it("keeps the original horizontal target across short rows and extends a backward selection", async () => {
    const { input } = await open("12345\n0\nabcde");
    input.setSelectionRange(12, 12);
    fireEvent.keyDown(input, { key: KEYS.ARROW_UP, shiftKey: true });
    expect([
      input.selectionStart,
      input.selectionEnd,
      input.selectionDirection,
    ]).toEqual([7, 12, "backward"]);
    fireEvent.keyDown(input, { key: KEYS.ARROW_UP, shiftKey: true });
    expect([
      input.selectionStart,
      input.selectionEnd,
      input.selectionDirection,
    ]).toEqual([4, 12, "backward"]);
    fireEvent.keyDown(input, { key: KEYS.ARROW_DOWN, shiftKey: true });
    expect(input.selectionStart).toBe(7);
    fireEvent.keyDown(input, { key: "Home", shiftKey: true });
    expect(input.selectionStart).toBe(6);
    fireEvent.keyDown(input, { key: "End" });
    expect([input.selectionStart, input.selectionEnd]).toEqual([7, 7]);
  });

  it("uses both sides of a word break, including a shift-click and a drag outside the box", async () => {
    const { input, element } = await open("abcdef", "abc\ndef");
    const { x, y, height } = element;
    const click = (dx: number, dy: number, shiftKey = false) => {
      fireEvent.mouseDown(input, {
        clientX: x + dx,
        clientY: y + dy,
        button: 0,
        detail: 1,
        shiftKey,
      });
      fireEvent.mouseUp(h.app.ownerWindow);
    };
    click(31, 1);
    expect(input.selectionStart).toBe(3);
    expect(draft().getCaretPoint()).toEqual({ x: 30, y: 0 });
    click(1, height / 2 + 1);
    expect(draft().getCaretPoint()).toEqual({ x: 0, y: height / 2 });
    click(10, 1, true);
    expect([
      input.selectionStart,
      input.selectionEnd,
      input.selectionDirection,
    ]).toEqual([1, 3, "backward"]);
    fireEvent.mouseDown(input, {
      clientX: x + 10,
      clientY: y + 5,
      button: 0,
      detail: 1,
    });
    fireEvent.mouseMove(h.app.ownerWindow, {
      clientX: x + 200,
      clientY: y + height + 15,
      buttons: 1,
    });
    fireEvent.mouseUp(h.app.ownerWindow);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 6]);
    expect(selection()).toHaveLength(2);
  });

  it("selects words and paragraphs in authored text", async () => {
    const {
      input,
      element: { x, y },
    } = await open("one two\nthree", "one\ntwo\nthree");
    const click = (detail: number, dx = 12) => {
      fireEvent.mouseDown(input, {
        clientX: x + dx,
        clientY: y + 33,
        button: 0,
        detail,
      });
      fireEvent.mouseUp(h.app.ownerWindow);
      return input.value.slice(input.selectionStart, input.selectionEnd);
    };
    expect(click(2)).toBe("two");
    expect(click(2, 29)).toBe("two");
    expect(click(3)).toBe("one two\n");
  });

  it("moves by one grapheme at a time across soft breaks and collapses a range to either edge", async () => {
    const astronaut = "👩🏿‍🚀";
    const { input } = await open(
      `ab${astronaut}e\u0301\nz`,
      `ab\n${astronaut}\né\nz`,
    );
    input.setSelectionRange(1, 1);
    const right = () => fireEvent.keyDown(input, { key: KEYS.ARROW_RIGHT });
    const left = () => fireEvent.keyDown(input, { key: KEYS.ARROW_LEFT });
    right();
    expect(input.selectionStart).toBe(2);
    right();
    expect(input.selectionStart).toBe(2 + astronaut.length);
    right();
    expect(input.selectionStart).toBe(4 + astronaut.length);
    right();
    expect(input.selectionStart).toBe(5 + astronaut.length);
    left();
    left();
    fireEvent.keyDown(input, { key: KEYS.ARROW_LEFT, shiftKey: true });
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(
      astronaut,
    );
    left();
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2]);
    input.select();
    right();
    expect(input.selectionStart).toBe(input.value.length);
  });

  it("skips a break inside a grapheme in very narrow saved rows", async () => {
    const { input } = await open("b\u0308c", "b\n\u0308c");
    expect(draft().initialCaret(10, 0)).toBe(2);
    input.setSelectionRange(0, 0);
    fireEvent.keyDown(input, { key: "End" });
    expect(input.selectionStart).toBe(2);
    fireEvent.keyDown(input, { key: "Home" });
    expect(input.selectionStart).toBe(0);
    fireEvent.keyDown(input, { key: KEYS.ARROW_DOWN });
    expect(input.selectionStart).toBe(2);
    fireEvent.keyDown(input, { key: KEYS.ARROW_UP });
    expect(input.selectionStart).toBe(0);
  });

  it("uses the same bidi boundaries for arrows, clicks and vertical selection despite a narrower textarea", async () => {
    mockBidiRow([0, 1, 2, 3, 6, 5, 4, 7, 8, 9, 10]);
    const { input } = await open("abc אבג def\n0123456789");
    expect(input.style.whiteSpace).toBe("pre");
    // Force the hidden wrap that used to consume an arrow in Firefox.
    input.style.whiteSpace = "pre-wrap";
    input.style.width = "70px";
    input.setSelectionRange(0, 0);
    for (const offset of [1, 2, 3, 4, 6, 5, 7]) {
      expect(fireEvent.keyDown(input, { key: KEYS.ARROW_RIGHT })).toBe(false);
      expect(input.selectionStart).toBe(offset);
    }
    expect(draft().getCaretPoint()).toEqual({ x: 70, y: 0 });
    fireEvent.keyDown(input, { key: KEYS.ARROW_DOWN, shiftKey: true });
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(
      " def\n0123456",
    );
    expect(draft().initialCaret(40, 0)).toBe(4);
    expect(draft().initialCaret(70, 0)).toBe(7);

    input.setSelectionRange(4, 4);
    fireEvent.keyDown(input, { key: KEYS.ARROW_RIGHT, shiftKey: true });
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(
      "א",
    );
    expect(
      input.ownerDocument
        .querySelector(".excalidraw-text-selection path")
        ?.getAttribute("d"),
    ).toMatch(/^M60 /);
    input.setSelectionRange(5, 6);
    fireEvent.keyDown(input, { key: KEYS.ARROW_RIGHT });
    expect([input.selectionStart, input.selectionEnd]).toEqual([5, 5]);
  });

  it("crosses a saved wrap into a fully reversed row and back without revisiting the shared offset", async () => {
    mockBidiRow([3, 2, 1, 0]);
    const { input, element } = await open("abcאבגד", "abc\nאבגד");
    input.setSelectionRange(2, 2);
    for (const offset of [7, 6, 5, 4, 3]) {
      fireEvent.keyDown(input, { key: KEYS.ARROW_RIGHT });
      expect(input.selectionStart).toBe(offset);
    }
    expect(draft().getCaretPoint()).toEqual({ x: 40, y: element.height / 2 });
    fireEvent.keyDown(input, { key: KEYS.ARROW_LEFT, shiftKey: true });
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 4]);
    fireEvent.keyDown(input, { key: KEYS.ARROW_RIGHT, shiftKey: true });
    for (const offset of [4, 5, 6, 7, 2]) {
      fireEvent.keyDown(input, { key: KEYS.ARROW_LEFT });
      expect(input.selectionStart).toBe(offset);
    }

    // End chooses the other visual location for offset 3.
    fireEvent.keyDown(input, { key: "End" });
    expect(draft().getCaretPoint()).toEqual({ x: 30, y: 0 });
    fireEvent.keyDown(input, { key: KEYS.ARROW_LEFT, shiftKey: true });
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 3]);
    fireEvent.keyDown(input, { key: KEYS.ARROW_RIGHT, shiftKey: true });
    expect(draft().getCaretPoint()).toEqual({ x: 30, y: 0 });
    fireEvent.keyDown(input, { key: KEYS.ARROW_LEFT });
    expect(input.selectionStart).toBe(2);
    fireEvent.keyDown(input, { key: "End" });
    fireEvent.keyDown(input, { key: KEYS.ARROW_RIGHT, shiftKey: true });
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 4]);
    fireEvent.keyDown(input, { key: KEYS.ARROW_LEFT });
    expect(draft().getCaretPoint()).toEqual({ x: 30, y: 0 });
    fireEvent.keyDown(input, { key: KEYS.ARROW_RIGHT });
    expect(input.selectionStart).toBe(7);
  });

  it("moves through digits visually in an RTL row and keeps word commands native", async () => {
    mockBidiRow([10, 9, 8, 7, 4, 5, 6, 3, 2, 1, 0]);
    const { input } = await open("אבג 123 דהו");
    input.setSelectionRange(3, 3);
    for (const offset of [4, 6, 5, 7, 8]) {
      fireEvent.keyDown(input, { key: KEYS.ARROW_LEFT });
      expect(input.selectionStart).toBe(offset);
    }
    expect(
      fireEvent.keyDown(input, { key: KEYS.ARROW_LEFT, ctrlKey: true }),
    ).toBe(true);
    expect(input.selectionStart).toBe(8);
    fireEvent.keyDown(input, { key: KEYS.ARROW_RIGHT, metaKey: true });
    expect(input.selectionStart).toBe(0);
    fireEvent.keyDown(input, { key: KEYS.ARROW_LEFT, metaKey: true });
    expect(input.selectionStart).toBe(input.value.length);
  });

  it("ignores a row-local caret inside a grapheme split across saved rows", async () => {
    // The fourth row starts with a joiner. Segmented on its own it has
    // two graphemes, but both are part of a single authored character.
    mockBidiRow([0, 1]);
    const value = "א\nक्\u200dषxy";
    const { input, element } = await open(value, "א\nक\n्\n\u200dष\nxy");
    input.setSelectionRange(2, 2);
    fireEvent.keyDown(input, { key: KEYS.ARROW_LEFT });
    expect(input.selectionStart).toBe(value.length);
    fireEvent.keyDown(input, { key: KEYS.ARROW_RIGHT });
    expect(input.selectionStart).toBe(2);

    const end = draft().initialCaret(20, (element.height * 3.5) / 5);
    expect(end).toBe(value.length - 2);
    input.setSelectionRange(end, end);
    fireEvent.keyDown(input, { key: KEYS.ARROW_LEFT });
    expect(input.selectionStart).toBe(value.length);
  });

  it("reflows real input once, keeps soft breaks out of the textarea, and submits the visible draft", async () => {
    const { input } = await open("old", "old", 55);
    expect(input.style.whiteSpace).toBe("pre");
    updateTextEditor(input, "hello world");
    expect(input.style.whiteSpace).toBe("pre-wrap");
    expect(input.value).toBe("hello world");
    const { text, version, width, height } = draft().element;
    expect(text).toBe("hello\nworld");
    expect(draft().getCaretPoint()).toEqual({ x: 50, y: height / 2 });
    Keyboard.exitTextEditor(input);
    expect(h.elements[0]).toMatchObject({ text, version, width, height });
  });

  it("keeps the selection path mounted through replacements to preserve the browser's typing history", async () => {
    const { input } = await open("hello world", "hello\nworld");
    const path = h.app.ownerDocument.querySelector(
      ".excalidraw-text-selection path",
    )!;
    expect(path).toHaveAttribute("d");
    updateTextEditor(input, "hey");
    expect(input.style.whiteSpace).toBe("pre");
    expect(path.isConnected).toBe(true);
    expect(path).not.toHaveAttribute("d");
    expect(draft().getCaretPoint()).toEqual({ x: 30, y: 0 });
  });

  it("indents a backward selection across hard lines and outdents partial indentation", async () => {
    const { input } = await open(
      "  one two\n   three\nfour",
      "  one\ntwo\n   three\nfour",
    );
    input.setSelectionRange(3, 14, "backward");
    const range = () => [
      input.selectionStart,
      input.selectionEnd,
      input.selectionDirection,
    ];
    fireEvent.keyDown(input, { key: KEYS.TAB });
    expect(input.value).toBe("      one two\n       three\nfour");
    expect(range()).toEqual([7, 22, "backward"]);
    fireEvent.keyDown(input, { key: KEYS.TAB, shiftKey: true });
    expect(range()).toEqual([3, 14, "backward"]);
    fireEvent.keyDown(input, { key: KEYS.TAB, shiftKey: true });
    expect(input.value).toBe("one two\nthree\nfour");
    expect(range()).toEqual([1, 9, "backward"]);
    expect(draft().element.originalText).toBe(input.value);
  });

  it("normalizes pasted line endings and tabs before placing the caret", async () => {
    const { input } = await open("before after");
    input.setSelectionRange(6, 7);
    // The app also checks what is under the pointer. jsdom has no hit testing.
    const doc = input.ownerDocument;
    const original = doc.elementFromPoint;
    doc.elementFromPoint = () => input;
    try {
      fireEvent.paste(input, {
        clipboardData: { types: ["text/plain"], getData: () => "X\tY\r\nZ" },
      });
    } finally {
      doc.elementFromPoint = original;
    }
    expect(input.value).toBe("beforeX        Y\nZafter");
    expect([input.selectionStart, input.selectionEnd]).toEqual([18, 18]);
    expect(draft().element.originalText).toBe(input.value);
  });

  it("positions a label at its final center when fractional line heights grow its container", async () => {
    API.setAppState({ currentItemFontSize: 25 });
    const box = API.createElement({
      type: "rectangle",
      x: 300,
      y: 100,
      width: 97,
      height: 56,
      angle: 0.32,
    });
    API.setElements([box]);
    API.setSelectedElements([box]);
    Keyboard.keyPress(KEYS.ENTER);
    const input = await getTextEditor();
    updateTextEditor(input, "one\ntwo\nline");
    const { x, y, height, version } = draft().element;
    expect(height).toBe(93.75);
    expect(y).toBeCloseTo(box.y + (box.height - height) / 2);
    Keyboard.exitTextEditor(input);
    expect(h.elements[1]).toMatchObject({ x, y, height, version });
  });

  it("reflows the surrounding words immediately when a wide emoji expands the shape", async () => {
    const box = API.createElement({
      type: "rectangle",
      x: 300,
      y: 100,
      width: 50,
      height: 125,
    });
    API.setElements([box]);
    API.setSelectedElements([box]);
    Keyboard.keyPress(KEYS.ENTER);
    const input = await getTextEditor();
    updateTextEditor(input, "abcde 👩🏿‍🚀 fghij");
    const { text, height, x, y, version } = draft().element;
    expect(h.elements[0].width).toBeGreaterThan(50);
    expect(text).toBe("abcde\n👩🏿‍🚀\nfghij");
    Keyboard.exitTextEditor(input);
    expect(h.elements[1]).toMatchObject({ text, height, x, y, version });
  });

  it("rounds up only the hidden input for an exact-fit bound label during composition", async () => {
    // At this measured width WebKit lays the textarea out at 80.046875px,
    // moving the native insertion point one row below the visible caret.
    const width = 80.048828125;
    setCustomTextMetricsProvider({
      getLineWidth: (text) =>
        text === "abcdeにほん" ? width : text.length * 10,
    });
    onTestFinished(() => setCustomTextMetricsProvider(undefined));
    const box = API.createElement({
      type: "rectangle",
      x: 300,
      y: 100,
      width: 95,
      height: 165,
    });
    API.setElements([box]);
    API.setSelectedElements([box]);
    Keyboard.keyPress(KEYS.ENTER);
    const input = await getTextEditor();
    updateTextEditor(input, "abcde");
    fireEvent.compositionStart(input);
    fireEvent.input(input, {
      target: { value: "abcdeにほん" },
      isComposing: true,
      data: "にほん",
    });
    expect(draft().element.width).toBe(width);
    expect(input.style.width).toBe("80.0625px");
    fireEvent.compositionEnd(input);
    Keyboard.exitTextEditor(input);
    expect(h.elements[1].width).toBe(width);
  });

  it("keeps the exact width of a free text input", async () => {
    const { input } = await open("hello world", "hello\nworld", 80.048828125);
    expect(input.style.width).toBe("80.048828125px");
  });

  it("leaves composition keys to the IME and shows the composing range", async () => {
    const { input } = await open("a");
    input.setSelectionRange(1, 1);
    fireEvent.compositionStart(input);
    fireEvent.input(input, {
      target: { value: "a中" },
      isComposing: true,
      data: "中",
    });
    expect(
      h.app.ownerDocument.querySelector(
        ".excalidraw-text-selection .composition",
      ),
    ).not.toBeNull();
    input.setSelectionRange(1, 1);
    fireEvent.select(input);
    expect(
      h.app.ownerDocument.querySelector(
        ".excalidraw-text-selection .composition",
      ),
    ).toHaveAttribute("d");
    fireEvent.keyDown(input, { key: KEYS.ESCAPE, isComposing: true });
    fireEvent.keyDown(input, { key: KEYS.ESCAPE });
    fireEvent.keyDown(input, { key: KEYS.TAB, keyCode: 229 });
    expect(input.value).toBe("a中");
    expect(h.state.editingTextElement).not.toBeNull();
    fireEvent.compositionEnd(input);
    expect(
      h.app.ownerDocument.querySelector(
        ".excalidraw-text-selection .composition",
      ),
    ).toBeNull();
    Keyboard.exitTextEditor(input);
    expect(h.elements[0]).toMatchObject({ text: "a中" });
  });

  it("keeps displaying a local draft through a concurrent edit", async () => {
    const { input } = await open("existing");
    updateTextEditor(input, "mine");
    const remote = newElementWith(draft().element, {
      text: "theirs",
      originalText: "theirs",
    });
    API.updateScene({
      elements: [remote],
      appState: { editingTextElement: h.state.editingTextElement },
    });
    expect(h.elements[0]).toMatchObject({ text: "theirs" });
    expect(input.value).toBe("mine");
    expect(draft().element.text).toBe("mine");
    expect(h.app.visibleElements).toContain(draft().element);
    Keyboard.exitTextEditor(input);
    expect(h.elements[0]).toMatchObject({ text: "mine" });
  });

  it("creates and removes a new label using the existing text tool and scene history", async () => {
    const mouse = new Pointer("mouse");
    UI.clickTool("text");
    mouse.clickAt(350, 150);
    const input = await getTextEditor();
    updateTextEditor(input, "a draft");
    await act(async () => {});
    expect(draft().element.text).toBe("a draft");
    Keyboard.exitTextEditor(input);
    Keyboard.undo();
    expect(h.app.scene.getNonDeletedElements()).toHaveLength(0);
  });
});
