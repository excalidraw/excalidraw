import React from "react";

import {
  CODES,
  DEFAULT_STICKY_NOTE_SIZE,
  FONT_FAMILY,
  KEYS,
} from "@excalidraw/common";
import { redrawTextBoundingBox } from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawElement,
  ExcalidrawStickyNoteElement,
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import {
  actionToggleBulletList,
  actionToggleNumberedList,
} from "../../actions/actionTextLists";
import { Excalidraw } from "../../index";
import { readDomText } from "../../wysiwyg/surfaces/domOffsets";
import { findTextEditorSurface } from "../../wysiwyg/surfaces/types";
import { setTextEditorMode } from "../../wysiwyg/textEditorMode";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { act, fireEvent, render, waitFor } from "../test-utils";

import type { TextEditorSurface } from "../../wysiwyg/surfaces/types";

const { h } = window;

const fontSize = 20;
const fontFamily = FONT_FAMILY.Excalifont;

const getElement = <T extends ExcalidrawElement = ExcalidrawTextElement>(
  id: string,
) => h.app.scene.getElement(id) as NonDeleted<T>;

const createText = (
  text: string,
  opts: { textStyles?: TextStyles; x?: number; textAlign?: "center" } = {},
) =>
  API.createElement({
    type: "text",
    text,
    fontSize,
    fontFamily,
    ...opts,
  }) as NonDeleted<ExcalidrawTextElement>;

/** sets the scene (captured, as undo's baseline) and the selection */
const setScene = (
  elements: ExcalidrawElement[],
  selected: ExcalidrawElement[] = elements,
) => {
  API.updateScene({
    elements,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  API.setSelectedElements(selected as NonDeleted<ExcalidrawElement>[]);
};

/** Cmd/Ctrl+Shift+8 (bullets) or 7 (numbers), on `target` */
const pressListShortcut = (
  type: "bullet" | "numbered",
  target: HTMLElement | Document = document,
) => {
  const code = type === "bullet" ? CODES.EIGHT : CODES.SEVEN;
  return fireEvent.keyDown(target, {
    code,
    key: type === "bullet" ? "*" : "&",
    ctrlKey: true,
    shiftKey: true,
  });
};

const getListToggle = (type: "bullet" | "numbered") =>
  document.querySelector<HTMLButtonElement>(`[data-testid="textList-${type}"]`);

describe("list toggles on selected texts", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("bullets every line of a selected text as one undo step", () => {
    const text = createText("a\nb");
    setScene([text]);
    const undoSteps = h.history.undoStack.length;

    API.executeAction(actionToggleBulletList);

    expect(getElement(text.id)).toMatchObject({
      originalText: "• a\n• b",
      text: "• a\n• b",
      width: 3 * 10,
    });
    // an unstyled text never gets the key (I6)
    expect("textStyles" in getElement(text.id)).toBe(false);
    expect(h.history.undoStack.length).toBe(undoSteps + 1);

    Keyboard.undo();
    expect(getElement(text.id)).toMatchObject({
      originalText: "a\nb",
      width: text.width,
    });
    Keyboard.redo();
    expect(getElement(text.id).originalText).toBe("• a\n• b");

    // toggled again: removed
    API.executeAction(actionToggleBulletList);
    expect(getElement(text.id).originalText).toBe("a\nb");
  });

  it("numbers 1..n, converting bullets, skipping empty lines", () => {
    const text = createText("- a\n\nb\n• c");
    setScene([text]);
    API.executeAction(actionToggleNumberedList);
    expect(getElement(text.id).originalText).toBe("1. a\n\n2. b\n3. c");
    API.executeAction(actionToggleNumberedList);
    expect(getElement(text.id).originalText).toBe("a\n\nb\nc");
  });

  it("keeps a centered text's center", () => {
    const text = createText("abc", { textAlign: "center" });
    setScene([text]);
    const center = text.x + text.width / 2;
    API.executeAction(actionToggleBulletList);
    const after = getElement(text.id);
    expect(after.width).toBe(50);
    expect(after.x + after.width / 2).toBe(center);
  });

  it("adds to every text of a mixed selection, then removes from all", () => {
    const list = createText("- a");
    const plain = createText("b", { x: 100 });
    setScene([list, plain]);
    expect(getListToggle("bullet")!.getAttribute("aria-pressed")).toBe("mixed");

    API.executeAction(actionToggleBulletList);
    expect(getElement(list.id).originalText).toBe("- a");
    expect(getElement(plain.id).originalText).toBe("• b");
    expect(getListToggle("bullet")!.getAttribute("aria-pressed")).toBe("true");

    API.executeAction(actionToggleBulletList);
    expect(getElement(list.id).originalText).toBe("a");
    expect(getElement(plain.id).originalText).toBe("b");
  });

  it("shifts the styles with the text", () => {
    // "ab\ncd" with "b" bold and "cd" red
    const text = createText("ab\ncd", {
      textStyles: [
        { start: 1, end: 2, bold: true },
        { start: 3, end: 5, color: "#ff0000" },
      ],
    });
    setScene([text]);
    API.executeAction(actionToggleNumberedList);
    expect(getElement(text.id)).toMatchObject({
      originalText: "1. ab\n2. cd",
      // the second marker takes its line's red
      textStyles: [
        { start: 4, end: 5, bold: true },
        { start: 6, end: 11, color: "#ff0000" },
      ],
    });
    Keyboard.undo();
    expect(getElement(text.id)).toMatchObject({
      originalText: "ab\ncd",
      textStyles: [
        { start: 1, end: 2, bold: true },
        { start: 3, end: 5, color: "#ff0000" },
      ],
    });
  });

  it("works on text with RTL characters", () => {
    const text = createText("שלום\nעולם");
    setScene([text]);
    expect(getListToggle("numbered")!.disabled).toBe(false);
    API.executeAction(actionToggleNumberedList);
    expect(getElement(text.id).originalText).toBe("1. שלום\n2. עולם");
  });

  it("re-wraps a bound label, growing its container", () => {
    const container = API.createElement({
      type: "rectangle",
      width: 100,
      height: 50,
      boundElements: [{ type: "text", id: "label" }],
    });
    const label = API.createElement({
      type: "text",
      id: "label",
      text: "aaaa bbb",
      fontSize,
      fontFamily,
      containerId: container.id,
      textAlign: "center",
      verticalAlign: "middle",
    }) as NonDeleted<ExcalidrawTextElement>;
    setScene([container, label], [container]);
    act(() => {
      redrawTextBoundingBox(
        getElement(label.id),
        getElement(container.id),
        h.app.scene,
      );
    });
    expect(getElement(label.id).text).toBe("aaaa bbb");
    expect(getElement(container.id).height).toBe(50);

    API.executeAction(actionToggleBulletList);

    const after = getElement(label.id);
    expect(after.originalText).toBe("• aaaa bbb");
    // (10 chars × 10 don't fit the 90 the container leaves)
    expect(after.text).toBe("• aaaa\nbbb");
    expect(getElement(container.id).height).toBeGreaterThan(50);
  });

  it("refits a sticky note's label", () => {
    const note = API.createElement({
      type: "stickynote",
      width: DEFAULT_STICKY_NOTE_SIZE,
      height: DEFAULT_STICKY_NOTE_SIZE,
      baseHeight: DEFAULT_STICKY_NOTE_SIZE,
      boundElements: [{ type: "text", id: "note-label" }],
    }) as NonDeleted<ExcalidrawStickyNoteElement>;
    const label = API.createElement({
      type: "text",
      id: "note-label",
      text: "a\nb",
      fontSize: 28,
      fontFamily,
      containerId: note.id,
      textAlign: "center",
      verticalAlign: "middle",
    }) as NonDeleted<ExcalidrawTextElement>;
    setScene([note, label], [note]);
    API.executeAction(actionToggleNumberedList);
    const after = getElement(label.id);
    expect(after.originalText).toBe("1. a\n2. b");
    expect(after.text).toBe("1. a\n2. b");
    // (chars × 10 in tests, whatever the size)
    expect(after.width).toBe(4 * 10);
  });

  it("toggles from the properties panel and the canvas shortcuts", () => {
    const text = createText("a");
    setScene([text]);
    const bullets = getListToggle("bullet")!;
    expect(bullets.getAttribute("aria-pressed")).toBe("false");
    expect(bullets.getAttribute("aria-label")).toBe("Bulleted list");

    fireEvent.click(bullets);
    expect(getElement(text.id).originalText).toBe("• a");
    expect(getListToggle("bullet")!.getAttribute("aria-pressed")).toBe("true");

    pressListShortcut("numbered");
    expect(getElement(text.id).originalText).toBe("1. a");
    expect(getListToggle("numbered")!.getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(getListToggle("bullet")!.getAttribute("aria-pressed")).toBe("false");

    pressListShortcut("bullet");
    expect(getElement(text.id).originalText).toBe("• a");
  });

  it("hides the toggles, and leaves the shortcuts alone, without a text", () => {
    const rect = API.createElement({ type: "rectangle" });
    setScene([rect]);
    expect(getListToggle("bullet")).toBe(null);
    expect(pressListShortcut("bullet")).toBe(true);
  });

  it("lists the shortcuts in the help dialog", () => {
    Keyboard.withModifierKeys({ shift: true }, () => {
      Keyboard.keyPress(KEYS.QUESTION_MARK);
    });
    const dialog = document.querySelector(".HelpDialog")!;
    expect(dialog.textContent).toContain("Bulleted list");
    expect(dialog.textContent).toContain("Numbered list");
  });
});

describe.each(["textarea", "rich"] as const)(
  "list toggles while editing (%s surface)",
  (mode) => {
    const openEditor = async (text: string) => {
      const element = createText(text);
      setScene([element]);
      Keyboard.keyPress(KEYS.ENTER);
      await waitFor(() =>
        expect(findTextEditorSurface(document)).not.toBe(null),
      );
      const surface = findTextEditorSurface(document)!;
      await waitFor(() => expect(document.activeElement).toBe(surface.el));
      return { id: element.id, surface };
    };

    const select = (surface: TextEditorSurface, start: number, end: number) => {
      act(() => {
        surface.setSelection(start, end, "none");
      });
    };

    const expectText = (
      surface: TextEditorSurface,
      id: string,
      text: string,
    ) => {
      expect(h.app.text.textEditorSession!.text).toBe(text);
      expect(surface.getValue()).toBe(text);
      if (surface.kind === "rich") {
        expect(readDomText(surface.el)).toBe(text);
      }
      expect(getElement(id).originalText).toBe(text);
    };

    beforeEach(async () => {
      setTextEditorMode(mode);
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    afterEach(() => {
      setTextEditorMode("textarea");
    });

    it("toggles the lines the selection touches, with the shortcuts", async () => {
      const { id, surface } = await openEditor("a\nb\nc");
      select(surface, 2, 5);
      const notPrevented = pressListShortcut("numbered", surface.el);
      expect(notPrevented).toBe(false);
      expectText(surface, id, "a\n1. b\n2. c");
      expect(surface.getSelection()).toMatchObject({ start: 5, end: 11 });
      expect(getListToggle("numbered")!.getAttribute("aria-pressed")).toBe(
        "true",
      );

      pressListShortcut("bullet", surface.el);
      expectText(surface, id, "a\n• b\n• c");

      pressListShortcut("bullet", surface.el);
      expectText(surface, id, "a\nb\nc");
    });

    it("toggles from the panel at a caret, and is one undo step on submit", async () => {
      const { id, surface } = await openEditor("a\nb");
      select(surface, 3, 3);
      fireEvent.click(getListToggle("bullet")!);
      expectText(surface, id, "a\n• b");
      // no history entry until submit (D13)
      const undoSteps = h.history.undoStack.length;

      act(() => {
        Keyboard.keyDown(KEYS.ESCAPE, surface.el);
      });
      await waitFor(() => expect(h.state.editingTextElement).toBe(null));
      expect(getElement(id).originalText).toBe("a\n• b");
      expect(h.history.undoStack.length).toBe(undoSteps + 1);

      Keyboard.undo();
      expect(getElement(id).originalText).toBe("a\nb");
    });
  },
);

describe("list toggles in the rich editor's undo stack", () => {
  beforeEach(async () => {
    setTextEditorMode("rich");
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  afterEach(() => {
    setTextEditorMode("textarea");
  });

  it("undoes a toggle in one step", async () => {
    const element = createText("a\nb");
    setScene([element]);
    Keyboard.keyPress(KEYS.ENTER);
    await waitFor(() => expect(findTextEditorSurface(document)).not.toBe(null));
    const surface = findTextEditorSurface(document)!;
    act(() => {
      surface.setSelection(0, 3, "none");
    });
    pressListShortcut("numbered", surface.el);
    expect(surface.getValue()).toBe("1. a\n2. b");

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyDown(KEYS.Z, surface.el);
    });
    expect(surface.getValue()).toBe("a\nb");
    expect(getElement(element.id).originalText).toBe("a\nb");
    expect(surface.getSelection()).toMatchObject({ start: 0, end: 3 });
  });
});
