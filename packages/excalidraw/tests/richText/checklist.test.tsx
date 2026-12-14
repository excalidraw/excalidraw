import React from "react";

import {
  CODES,
  CURSOR_TYPE,
  DEFAULT_STICKY_NOTE_SIZE,
  FONT_FAMILY,
  KEYS,
} from "@excalidraw/common";
import { redrawTextBoundingBox } from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";
import { pointFrom, pointRotateRads } from "@excalidraw/math";

import type {
  ExcalidrawArrowElement,
  ExcalidrawElement,
  ExcalidrawEllipseElement,
  ExcalidrawStickyNoteElement,
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";
import type { GlobalPoint, LocalPoint, Radians } from "@excalidraw/math";

import { actionToggleChecklist } from "../../actions/actionTextLists";
import { Excalidraw } from "../../index";
import { readDomText } from "../../wysiwyg/surfaces/domOffsets";
import { findTextEditorSurface } from "../../wysiwyg/surfaces/types";
import { setTextEditorMode } from "../../wysiwyg/textEditorMode";
import { API } from "../helpers/api";
import { Keyboard, Pointer } from "../helpers/ui";
import {
  act,
  fireEvent,
  GlobalTestState,
  render,
  waitFor,
} from "../test-utils";

import type { TextEditorSurface } from "../../wysiwyg/surfaces/types";

const { h } = window;

const mouse = new Pointer("mouse");

const fontSize = 20;
const fontFamily = FONT_FAMILY.Excalifont;
// (in tests: 10px a character, whatever the font; a line is 25px)

const getElement = <T extends ExcalidrawElement = ExcalidrawTextElement>(
  id: string,
) => h.app.scene.getElement(id) as NonDeleted<T>;

/** a free text at (100, 100), measured as tests measure it */
const createText = (
  text: string,
  opts: { textStyles?: TextStyles; angle?: number } = {},
) => {
  const lines = text.split("\n");
  return API.createElement({
    type: "text",
    text,
    fontSize,
    fontFamily,
    x: 100,
    y: 100,
    width: Math.max(...lines.map((line) => line.length)) * 10,
    height: lines.length * 25,
    ...opts,
  }) as NonDeleted<ExcalidrawTextElement>;
};

/** sets the scene (captured, as undo's baseline) and the selection */
const setScene = (
  elements: ExcalidrawElement[],
  selected: ExcalidrawElement[] = [],
) => {
  API.updateScene({
    elements,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  API.setSelectedElements(selected as NonDeleted<ExcalidrawElement>[]);
};

/** Cmd/Ctrl+Shift+9 on `target` */
const pressChecklistShortcut = (target: HTMLElement | Document = document) =>
  fireEvent.keyDown(target, {
    code: CODES.NINE,
    key: "(",
    ctrlKey: true,
    shiftKey: true,
  });

const getChecklistToggle = () =>
  document.querySelector<HTMLButtonElement>(
    `[data-testid="textList-checklist"]`,
  );

/** the scene point `(x, y)` of `text`'s own (unrotated) box, from its top left */
const toScene = (
  text: ExcalidrawTextElement,
  x: number,
  y: number,
): [number, number] => {
  const [sceneX, sceneY] = pointRotateRads(
    pointFrom<GlobalPoint>(text.x + x, text.y + y),
    pointFrom<GlobalPoint>(text.x + text.width / 2, text.y + text.height / 2),
    text.angle as Radians,
  );
  return [sceneX, sceneY];
};

describe("checklists on the canvas", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    mouse.reset();
  });

  it("toggles from the panel and Cmd/Ctrl+Shift+9, converting other lists", () => {
    const text = createText("a\n• b\n1. c");
    setScene([text], [text]);
    const toggle = getChecklistToggle()!;
    expect(toggle.getAttribute("aria-label")).toBe("Checklist");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(toggle);
    expect(getElement(text.id).originalText).toBe("☐ a\n☐ b\n☐ c");
    expect(getChecklistToggle()!.getAttribute("aria-pressed")).toBe("true");
    // an unstyled text never gets the key (I6)
    expect("textStyles" in getElement(text.id)).toBe(false);

    pressChecklistShortcut();
    expect(getElement(text.id).originalText).toBe("a\nb\nc");

    Keyboard.undo();
    expect(getElement(text.id).originalText).toBe("☐ a\n☐ b\n☐ c");
    Keyboard.undo();
    expect(getElement(text.id).originalText).toBe("a\n• b\n1. c");
  });

  it("keeps the ticks when toggled on, and drops them converting away", () => {
    const text = createText("☑ a\nb");
    setScene([text], [text]);
    expect(getChecklistToggle()!.getAttribute("aria-pressed")).toBe("mixed");
    API.executeAction(actionToggleChecklist);
    expect(getElement(text.id).originalText).toBe("☑ a\n☐ b");

    Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
      Keyboard.codePress(CODES.EIGHT);
    });
    expect(getElement(text.id).originalText).toBe("• a\n• b");
  });

  it("ticks a box clicked with the selection tool, as one undo step", () => {
    const text = createText("☐ ab\n☐ cd");
    setScene([text]);
    const undoSteps = h.history.undoStack.length;

    mouse.clickAt(text.x + 5, text.y + 25 + 12);

    expect(getElement(text.id)).toMatchObject({
      originalText: "☐ ab\n☑ cd",
      text: "☐ ab\n☑ cd",
      width: text.width,
    });
    // not edited, not selected
    expect(h.state.editingTextElement).toBe(null);
    expect(h.state.selectedElementIds).toEqual({});
    expect(h.history.undoStack.length).toBe(undoSteps + 1);

    mouse.clickAt(text.x + 5, text.y + 25 + 12);
    expect(getElement(text.id).originalText).toBe("☐ ab\n☐ cd");

    Keyboard.undo();
    expect(getElement(text.id).originalText).toBe("☐ ab\n☑ cd");
    Keyboard.undo();
    expect(getElement(text.id).originalText).toBe("☐ ab\n☐ cd");
  });

  it("keeps the selection, and the box's style", () => {
    const text = createText("☐ ab", {
      textStyles: [{ start: 0, end: 4, bold: true }],
    });
    setScene([text], [text]);
    mouse.clickAt(text.x + 5, text.y + 12);
    expect(getElement(text.id)).toMatchObject({
      originalText: "☑ ab",
      textStyles: [{ start: 0, end: 4, bold: true }],
    });
    expect(h.state.selectedElementIds).toEqual({ [text.id]: true });
  });

  it("selects the text on a click elsewhere on it, and edits it on a double-click", async () => {
    const text = createText("☐ ab");
    setScene([text]);

    // the space after the box, then the item's text
    mouse.clickAt(text.x + 15, text.y + 12);
    expect(h.state.selectedElementIds).toEqual({ [text.id]: true });
    API.clearSelection();
    mouse.clickAt(text.x + 35, text.y + 12);
    expect(h.state.selectedElementIds).toEqual({ [text.id]: true });
    expect(getElement(text.id).originalText).toBe("☐ ab");

    // a double-click on the box ticks (each press of it), never edits
    mouse.doubleClickAt(text.x + 5, text.y + 12);
    expect(h.state.editingTextElement).toBe(null);

    mouse.doubleClickAt(text.x + 35, text.y + 12);
    await waitFor(() => expect(h.state.editingTextElement?.id).toBe(text.id));
    expect(getElement(text.id).originalText).toBe("☐ ab");
  });

  it("hit-tests a rotated text in its own axes", () => {
    const text = createText("☐ ab", { angle: Math.PI / 2 });
    setScene([text]);

    // where the box would be unrotated: no box there
    mouse.clickAt(text.x + 5, text.y + 12);
    expect(getElement(text.id).originalText).toBe("☐ ab");
    API.clearSelection();

    // the item's text, rotated: selects
    mouse.clickAt(...toScene(text, 35, 12));
    expect(getElement(text.id).originalText).toBe("☐ ab");
    expect(h.state.selectedElementIds).toEqual({ [text.id]: true });
    API.clearSelection();

    mouse.clickAt(...toScene(text, 5, 12));
    expect(getElement(text.id).originalText).toBe("☑ ab");
  });

  it("ticks a bound label's box, and re-wraps nothing", () => {
    const container = API.createElement({
      type: "rectangle",
      x: 100,
      y: 100,
      width: 200,
      height: 100,
      boundElements: [{ type: "text", id: "label" }],
    });
    const label = API.createElement({
      type: "text",
      id: "label",
      text: "☐ ab\n☐ cd",
      fontSize,
      fontFamily,
      containerId: container.id,
      textAlign: "center",
      verticalAlign: "middle",
    }) as NonDeleted<ExcalidrawTextElement>;
    setScene([container, label]);
    act(() => {
      redrawTextBoundingBox(
        getElement(label.id),
        getElement(container.id),
        h.app.scene,
      );
    });
    const before = getElement(label.id);

    mouse.clickAt(before.x + 5, before.y + 25 + 12);
    expect(getElement(label.id)).toMatchObject({
      originalText: "☐ ab\n☑ cd",
      x: before.x,
      y: before.y,
    });
    expect(h.state.selectedElementIds).toEqual({});

    // the label's text: selects the container
    mouse.clickAt(before.x + 35, before.y + 12);
    expect(h.state.selectedElementIds).toEqual({ [container.id]: true });
  });

  it("ticks a sticky note's box", () => {
    const note = API.createElement({
      type: "stickynote",
      x: 100,
      y: 100,
      width: DEFAULT_STICKY_NOTE_SIZE,
      height: DEFAULT_STICKY_NOTE_SIZE,
      baseHeight: DEFAULT_STICKY_NOTE_SIZE,
      boundElements: [{ type: "text", id: "note-label" }],
    }) as NonDeleted<ExcalidrawStickyNoteElement>;
    const label = API.createElement({
      type: "text",
      id: "note-label",
      text: "☐ a",
      fontSize: 20,
      fontFamily,
      containerId: note.id,
      textAlign: "center",
      verticalAlign: "middle",
    }) as NonDeleted<ExcalidrawTextElement>;
    setScene([note, label]);
    act(() => {
      redrawTextBoundingBox(
        getElement(label.id),
        getElement(note.id),
        h.app.scene,
      );
    });
    const before = getElement(label.id);
    mouse.clickAt(before.x + 5, before.y + 12);
    expect(getElement(label.id).originalText).toBe("☑ a");
    expect(h.state.editingTextElement).toBe(null);
  });

  it("leaves a box alone with a modifier, another tool, or a locked text", () => {
    const text = createText("☐ ab");
    setScene([text]);
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.clickAt(text.x + 5, text.y + 12);
    });
    expect(getElement(text.id).originalText).toBe("☐ ab");
    expect(h.state.selectedElementIds).toEqual({ [text.id]: true });

    API.clearSelection();
    API.setElements([{ ...getElement(text.id), locked: true }]);
    mouse.clickAt(text.x + 5, text.y + 12);
    expect(getElement(text.id).originalText).toBe("☐ ab");

    API.setElements([{ ...getElement(text.id), locked: false }]);
    act(() => {
      h.app.setActiveTool({ type: "rectangle" });
    });
    mouse.clickAt(text.x + 5, text.y + 12);
    expect(getElement(text.id).originalText).toBe("☐ ab");
  });

  it("ticks on the release of a press on a box, not on the press", () => {
    const text = createText("☐ ab");
    setScene([text]);
    mouse.downAt(text.x + 5, text.y + 12);
    expect(getElement(text.id).originalText).toBe("☐ ab");
    mouse.upAt();
    expect(getElement(text.id).originalText).toBe("☑ ab");
  });

  it("leaves a box alone when the press drags off it, still not selecting", () => {
    const text = createText("☐ ab");
    setScene([text]);
    const undoSteps = h.history.undoStack.length;
    mouse.downAt(text.x + 5, text.y + 12);
    mouse.moveTo(text.x + 5, text.y + 60);
    mouse.upAt();
    expect(getElement(text.id)).toMatchObject({
      originalText: "☐ ab",
      x: text.x,
      y: text.y,
    });
    expect(h.state.selectedElementIds).toEqual({});
    expect(h.history.undoStack.length).toBe(undoSteps);
  });

  it("leaves a box alone under the first finger of a pinch", () => {
    const text = createText("☐ ab");
    setScene([text]);
    const undoSteps = h.history.undoStack.length;
    const finger1 = new Pointer("touch", 1);
    const finger2 = new Pointer("touch", 2);
    finger1.downAt(text.x + 5, text.y + 12);
    finger2.downAt(200, 200);
    finger1.move(-20, -20);
    finger2.move(40, 40);
    finger1.up();
    finger2.up();
    expect(h.state.zoom.value).not.toBe(1);
    expect(getElement(text.id).originalText).toBe("☐ ab");
    expect(h.history.undoStack.length).toBe(undoSteps);
  });

  it("gives an ellipse arc's side, under a box, the press", () => {
    // a selected quarter of a 200 x 200 circle at [0, 0]: its first side
    // runs right from the center, (100, 100), through the box
    const wedge = API.createElement({
      type: "ellipse",
      width: 200,
      height: 200,
      arc: { start: 0 as Radians, sweep: (Math.PI / 2) as Radians },
    });
    const text = API.createElement({
      type: "text",
      text: "☐ ab",
      fontSize,
      fontFamily,
      x: 140,
      y: 88,
      width: 40,
      height: 25,
    }) as NonDeleted<ExcalidrawTextElement>;
    setScene([wedge, text], [wedge]);
    const canvas = GlobalTestState.interactiveCanvas;
    mouse.moveTo(145, 100);
    expect(canvas.style.cursor).not.toBe(CURSOR_TYPE.POINTER);

    mouse.downAt(145, 100);
    mouse.moveTo(20, 100);
    mouse.upAt();
    expect(getElement(text.id).originalText).toBe("☐ ab");
    // (the side, dragged round to the left)
    expect(
      (getElement(wedge.id) as NonDeleted<ExcalidrawEllipseElement>).arc?.start,
    ).toBeCloseTo(Math.PI);
  });

  it("gives the selected arrow's point handle, over a box, the press", () => {
    // an arrow ending 2px left of the box
    const arrow = API.createElement({
      type: "arrow",
      x: 0,
      y: 112,
      width: 98,
      height: 0,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(98, 0)],
    });
    const text = createText("☐ ab");
    setScene([arrow, text]);
    mouse.clickAt(50, 112);
    expect(h.state.selectedLinearElement?.elementId).toBe(arrow.id);

    mouse.moveTo(102, 112);
    mouse.downAt(102, 112);
    mouse.moveTo(102, 160);
    mouse.upAt();
    expect(getElement(text.id).originalText).toBe("☐ ab");
    expect(
      (getElement(arrow.id) as NonDeleted<ExcalidrawArrowElement>).points[1],
    ).toEqual([98, 48]);
  });

  it("shows a pointer cursor over a box", () => {
    const text = createText("☐ ab");
    setScene([text]);
    const canvas = GlobalTestState.interactiveCanvas;
    mouse.moveTo(text.x + 5, text.y + 12);
    expect(canvas.style.cursor).toBe(CURSOR_TYPE.POINTER);
    mouse.moveTo(text.x + 35, text.y + 12);
    expect(canvas.style.cursor).toBe(CURSOR_TYPE.MOVE);
  });

  it("hit-tests the scene no more on a hover away from every box and link", () => {
    const rectangle = API.createElement({
      type: "rectangle",
      x: 400,
      y: 400,
      width: 100,
      height: 100,
    });
    const text = createText("☐ ab");
    const linked = {
      ...createText("go", {
        textStyles: [{ start: 0, end: 2, link: "https://example.com" }],
      }),
      x: 5000,
      y: 5000,
    };
    setScene([rectangle, text, linked]);
    const hitTest = vi.spyOn(h.app, "getElementsAtPosition");
    mouse.moveTo(450, 450);
    mouse.moveTo(460, 460);
    // (one a move, as in a scene without either)
    expect(hitTest).toHaveBeenCalledTimes(2);

    // over them, they're still found
    const canvas = GlobalTestState.interactiveCanvas;
    mouse.moveTo(text.x + 5, text.y + 12);
    expect(canvas.style.cursor).toBe(CURSOR_TYPE.POINTER);
    hitTest.mockRestore();
  });
});

describe.each(["textarea", "rich"] as const)(
  "checklists while editing (%s surface)",
  (mode) => {
    const openEditor = async (text: string) => {
      const element = createText(text);
      setScene([element], [element]);
      Keyboard.keyPress(KEYS.ENTER);
      await waitFor(() =>
        expect(findTextEditorSurface(document)).not.toBe(null),
      );
      const surface = findTextEditorSurface(document)!;
      await waitFor(() => expect(document.activeElement).toBe(surface.el));
      return { id: element.id, surface };
    };

    const select = (surface: TextEditorSurface, start: number, end = start) => {
      act(() => {
        surface.setSelection(start, end, "none");
      });
    };

    const beforeInput = (surface: TextEditorSurface, inputType: string) => {
      const event = new InputEvent("beforeinput", {
        inputType,
        cancelable: true,
        bubbles: true,
      });
      Object.defineProperty(event, "getTargetRanges", { value: () => [] });
      act(() => {
        surface.el.dispatchEvent(event);
      });
    };

    /** Enter, as each surface gets it (see listEnter.test.tsx) */
    const pressEnter = (surface: TextEditorSurface) => {
      if (surface.kind === "rich") {
        beforeInput(surface, "insertParagraph");
        return;
      }
      expect(fireEvent.keyDown(surface.el, { key: KEYS.ENTER })).toBe(false);
    };

    const pressTickShortcut = (surface: TextEditorSurface) =>
      fireEvent.keyDown(surface.el, {
        key: KEYS.ENTER,
        ctrlKey: true,
        shiftKey: true,
      });

    const expectText = (
      surface: TextEditorSurface,
      id: string,
      textWithCaret: string,
    ) => {
      const text = textWithCaret.replace("|", "");
      expect(h.app.text.textEditorSession!.text).toBe(text);
      expect(surface.getValue()).toBe(text);
      if (surface.kind === "rich") {
        expect(readDomText(surface.el)).toBe(text);
      }
      expect(getElement(id).originalText).toBe(text);
      const caret = textWithCaret.indexOf("|");
      if (caret !== -1) {
        expect(surface.getSelection()).toMatchObject({
          start: caret,
          end: caret,
        });
      }
    };

    beforeEach(async () => {
      setTextEditorMode(mode);
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    afterEach(() => {
      setTextEditorMode("textarea");
    });

    it("continues an item unticked on Enter, and ends it on an empty one", async () => {
      const { id, surface } = await openEditor("☑ done");
      select(surface, 6);
      pressEnter(surface);
      expectText(surface, id, "☑ done\n☐ |");
      pressEnter(surface);
      expectText(surface, id, "☑ done\n|");
    });

    it("toggles the lines the selection touches with Cmd/Ctrl+Shift+9", async () => {
      const { id, surface } = await openEditor("a\n1. b\nc");
      select(surface, 2, 8);
      expect(pressChecklistShortcut(surface.el)).toBe(false);
      expectText(surface, id, "a\n☐ b\n☐ c");
      expect(getChecklistToggle()!.getAttribute("aria-pressed")).toBe("true");
    });

    it("ticks the items at the caret with Cmd/Ctrl+Shift+Enter, the caret staying", async () => {
      const { id, surface } = await openEditor("☐ a\n☐ b");
      select(surface, 7);
      expect(pressTickShortcut(surface)).toBe(false);
      expectText(surface, id, "☐ a\n☑ b|");
      expect(h.state.editingTextElement?.id).toBe(id);

      // a selection: all of its items
      select(surface, 0, 7);
      pressTickShortcut(surface);
      expectText(surface, id, "☑ a\n☑ b");
      pressTickShortcut(surface);
      expectText(surface, id, "☐ a\n☐ b");
    });

    it("submits on Cmd/Ctrl+Shift+Enter outside a checklist", async () => {
      const { id, surface } = await openEditor("☐ a\nb");
      select(surface, 5);
      pressTickShortcut(surface);
      await waitFor(() => expect(h.state.editingTextElement).toBe(null));
      expect(getElement(id).originalText).toBe("☐ a\nb");
    });

    it("is one history entry with the rest of the edit", async () => {
      const { id, surface } = await openEditor("☐ a");
      select(surface, 3);
      pressTickShortcut(surface);
      act(() => {
        Keyboard.keyDown(KEYS.ESCAPE, surface.el);
      });
      await waitFor(() => expect(h.state.editingTextElement).toBe(null));
      expect(getElement(id).originalText).toBe("☑ a");
      Keyboard.undo();
      expect(getElement(id).originalText).toBe("☐ a");
    });
  },
);

describe("clicking a checklist box in the rich editor", () => {
  beforeEach(async () => {
    setTextEditorMode("rich");
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  afterEach(() => {
    setTextEditorMode("textarea");
  });

  const openEditor = async (element: NonDeleted<ExcalidrawTextElement>) => {
    setScene([element], [element]);
    Keyboard.keyPress(KEYS.ENTER);
    await waitFor(() => expect(findTextEditorSurface(document)).not.toBe(null));
    const surface = findTextEditorSurface(document)!;
    await waitFor(() => expect(document.activeElement).toBe(surface.el));
    return surface;
  };

  /** a mousedown on the editor at the scene point of the text's own box */
  const pressAt = (
    surface: TextEditorSurface,
    text: ExcalidrawTextElement,
    x: number,
    y: number,
  ) => {
    const [clientX, clientY] = toScene(text, x, y);
    return fireEvent.mouseDown(surface.el, { clientX, clientY, button: 0 });
  };

  it("ticks the box, the caret and the editor staying, as an undo step", async () => {
    const text = createText("☐ a\n☐ b");
    const surface = await openEditor(text);
    act(() => {
      surface.setSelection(3, 3, "none");
    });

    expect(pressAt(surface, text, 5, 25 + 12)).toBe(false);
    expect(surface.getValue()).toBe("☐ a\n☑ b");
    expect(readDomText(surface.el)).toBe("☐ a\n☑ b");
    expect(getElement(text.id).originalText).toBe("☐ a\n☑ b");
    expect(surface.getSelection()).toMatchObject({ start: 3, end: 3 });
    expect(h.state.editingTextElement?.id).toBe(text.id);

    // elsewhere: the browser places the caret
    expect(pressAt(surface, text, 25, 12)).toBe(true);
    expect(surface.getValue()).toBe("☐ a\n☑ b");

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyDown(KEYS.Z, surface.el);
    });
    expect(surface.getValue()).toBe("☐ a\n☐ b");
  });

  it("hit-tests a rotated text in its own axes", async () => {
    const text = createText("☐ ab", { angle: Math.PI / 2 });
    const surface = await openEditor(text);
    expect(pressAt(surface, text, 35, 12)).toBe(true);
    expect(surface.getValue()).toBe("☐ ab");
    pressAt(surface, text, 5, 12);
    expect(surface.getValue()).toBe("☑ ab");
  });
});
