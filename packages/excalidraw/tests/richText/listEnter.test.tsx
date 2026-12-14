import React from "react";

import { CODES, FONT_FAMILY, KEYS } from "@excalidraw/common";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import { Excalidraw } from "../../index";
import { readDomText } from "../../wysiwyg/surfaces/domOffsets";
import { findTextEditorSurface } from "../../wysiwyg/surfaces/types";
import { setTextEditorMode } from "../../wysiwyg/textEditorMode";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { act, fireEvent, render, waitFor } from "../test-utils";

import type { RichSurface } from "../../wysiwyg/surfaces/richSurface";
import type { TextEditorSurface } from "../../wysiwyg/surfaces/types";

const { h } = window;

const openEditor = async (
  text: string,
  extra: { textStyles?: TextStyles } = {},
) => {
  const element = API.createElement({
    type: "text",
    text,
    fontSize: 20,
    fontFamily: FONT_FAMILY.Excalifont,
    ...extra,
  }) as NonDeleted<ExcalidrawTextElement>;
  API.updateScene({
    elements: [element],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  API.setSelectedElements([element]);
  Keyboard.keyPress(KEYS.ENTER);
  await waitFor(() => expect(findTextEditorSurface(document)).not.toBe(null));
  const surface = findTextEditorSurface(document)!;
  await waitFor(() => expect(document.activeElement).toBe(surface.el));
  return { id: element.id, surface };
};

const getText = (id: string) =>
  h.app.scene.getElement(id) as ExcalidrawTextElement;

const getSession = () => h.app.text.textEditorSession!;

const beforeInput = (
  surface: TextEditorSurface,
  inputType: string,
  data: string | null = null,
) => {
  const event = new InputEvent("beforeinput", {
    inputType,
    data,
    cancelable: true,
    bubbles: true,
  });
  Object.defineProperty(event, "getTargetRanges", { value: () => [] });
  act(() => {
    surface.el.dispatchEvent(event);
  });
  return event;
};

const select = (surface: TextEditorSurface, start: number, end = start) => {
  act(() => {
    surface.setSelection(start, end, "none");
  });
};

/**
 * Enter (or Shift+Enter), as each surface gets it: the textarea's keydown,
 * the rich surface's `insertParagraph` (`insertLineBreak` with Shift). In the
 * textarea, what the keydown doesn't prevent is the browser's line break,
 * which jsdom doesn't make: it's made here.
 */
const pressEnter = (surface: TextEditorSurface, { shift = false } = {}) => {
  if (surface.kind === "rich") {
    beforeInput(surface, shift ? "insertLineBreak" : "insertParagraph");
    return;
  }
  const handled = !fireEvent.keyDown(surface.el, {
    key: KEYS.ENTER,
    shiftKey: shift,
  });
  if (!handled) {
    const { start, end } = surface.getSelection();
    const value = surface.getValue();
    act(() => {
      surface.setValue(`${value.slice(0, start)}\n${value.slice(end)}`, {
        start: start + 1,
        end: start + 1,
        direction: "none",
      });
      surface.el.dispatchEvent(new Event("input"));
    });
  }
};

/** typing, as each surface gets it */
const type = (surface: TextEditorSurface, text: string) => {
  if (surface.kind === "rich") {
    for (const char of text) {
      beforeInput(surface, "insertText", char);
    }
    return;
  }
  const { start, end } = surface.getSelection();
  const value = surface.getValue();
  act(() => {
    surface.setValue(`${value.slice(0, start)}${text}${value.slice(end)}`, {
      start: start + text.length,
      end: start + text.length,
      direction: "none",
    });
    surface.el.dispatchEvent(new Event("input"));
  });
};

/**
 * Backspace, as each surface gets it: the textarea's keydown (what it
 * doesn't prevent deletes the character before the caret, made here as the
 * browser would), the rich surface's `deleteContentBackward`
 */
const pressBackspace = (surface: TextEditorSurface) => {
  if (surface.kind === "rich") {
    beforeInput(surface, "deleteContentBackward");
    return;
  }
  const handled = !fireEvent.keyDown(surface.el, { key: KEYS.BACKSPACE });
  const { start } = surface.getSelection();
  if (!handled && start > 0) {
    const value = surface.getValue();
    act(() => {
      surface.setValue(`${value.slice(0, start - 1)}${value.slice(start)}`, {
        start: start - 1,
        end: start - 1,
        direction: "none",
      });
      surface.el.dispatchEvent(new Event("input"));
    });
  }
};

const pressTab = (surface: TextEditorSurface, { shift = false } = {}) => {
  fireEvent.keyDown(surface.el, { key: KEYS.TAB, shiftKey: shift });
};

/** the editor, the session and the scene have `text`, the caret at `|` */
const expectText = (
  surface: TextEditorSurface,
  id: string,
  textWithCaret: string,
) => {
  const text = textWithCaret.replace("|", "");
  expect(getSession().text).toBe(text);
  expect(surface.getValue()).toBe(text);
  if (surface.kind === "rich") {
    expect(readDomText(surface.el)).toBe(text);
  }
  expect(getText(id).originalText).toBe(text);
  const caret = textWithCaret.indexOf("|");
  if (caret !== -1) {
    expect(surface.getSelection()).toMatchObject({ start: caret, end: caret });
  }
};

describe.each(["textarea", "rich"] as const)(
  "Enter in a list item (%s surface)",
  (mode) => {
    beforeEach(async () => {
      setTextEditorMode(mode);
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    afterEach(() => {
      setTextEditorMode("textarea");
    });

    it("continues a numbered list and ends it on an empty item", async () => {
      const { id, surface } = await openEditor("1. foo");
      select(surface, 6);
      pressEnter(surface);
      expectText(surface, id, "1. foo\n2. |");
      type(surface, "bar");
      pressEnter(surface);
      expectText(surface, id, "1. foo\n2. bar\n3. |");
      pressEnter(surface);
      expectText(surface, id, "1. foo\n2. bar\n|");

      // an unstyled text never gets the key (I6)
      expect("textStyles" in getText(id)).toBe(false);
    });

    it("continues bullets, with their indentation", async () => {
      const { id, surface } = await openEditor("- a\n  • b");
      select(surface, 9);
      pressEnter(surface);
      expectText(surface, id, "- a\n  • b\n  • |");
    });

    it("renumbers the items that follow", async () => {
      const { id, surface } = await openEditor("1. a\n2. b\n3. c");
      select(surface, 4);
      pressEnter(surface);
      expectText(surface, id, "1. a\n2. |\n3. b\n4. c");
      // an empty item in the middle: the ones after it count on without it
      pressEnter(surface);
      expectText(surface, id, "1. a\n|\n2. b\n3. c");
    });

    it("breaks the line plainly with Shift, and outside lists", async () => {
      const { id, surface } = await openEditor("1. foo");
      select(surface, 6);
      pressEnter(surface, { shift: true });
      expectText(surface, id, "1. foo\n|");

      select(surface, 0, 7);
      type(surface, "plain");
      pressEnter(surface);
      expectText(surface, id, "plain\n|");
    });

    it("works on RTL text", async () => {
      const { id, surface } = await openEditor("1. שלום");
      select(surface, 7);
      pressEnter(surface);
      expectText(surface, id, "1. שלום\n2. |");
    });

    it("shifts the styles, and the new item types in its text's style", async () => {
      // "1. foo" with "foo" bold
      const { id, surface } = await openEditor("1. foo\n2. bar", {
        textStyles: [{ start: 3, end: 6, bold: true }],
      });
      select(surface, 6);
      pressEnter(surface);
      expectText(surface, id, "1. foo\n2. |\n3. bar");
      type(surface, "x");
      expectText(surface, id, "1. foo\n2. x|\n3. bar");
      // the line break as any other (bold after "foo"), the marker plain,
      // what's typed bold
      expect(getText(id).textStyles).toEqual([
        { start: 3, end: 7, bold: true },
        { start: 10, end: 11, bold: true },
      ]);
    });

    it("types at the start of an item's text in the text's style, not the marker's", async () => {
      // "• hello" with "hello" underlined: a toggle gives the marker no
      // underline
      const { id, surface } = await openEditor("• hello", {
        textStyles: [{ start: 2, end: 7, underline: true }],
      });
      select(surface, 2);
      expect(getSession().getStyleState().underline).toBe("on");
      type(surface, "x");
      expectText(surface, id, "• x|hello");
      expect(getText(id).textStyles).toEqual([
        { start: 2, end: 8, underline: true },
      ]);
    });

    it("removes an item's marker on Backspace at the start of its text", async () => {
      const { id, surface } = await openEditor("• abc\n  ☐ d");
      select(surface, 2);
      pressBackspace(surface);
      expectText(surface, id, "|abc\n  ☐ d");
      // a checklist's box, keeping the indentation
      select(surface, 8);
      pressBackspace(surface);
      expectText(surface, id, "abc\n  |d");
      // anywhere else, it deletes as usual
      pressBackspace(surface);
      expectText(surface, id, "abc\n |d");
    });

    it("renumbers the items after a number Backspace removes", async () => {
      const { id, surface } = await openEditor("1. a\n2. b\n3. c");
      select(surface, 8);
      pressBackspace(surface);
      expectText(surface, id, "1. a\n|b\n2. c");
    });

    it("renumbers the numbered items Tab and Shift+Tab move, and the ones after them", async () => {
      const { id, surface } = await openEditor("1. foo\n2. bar");
      select(surface, 13);
      pressTab(surface);
      expectText(surface, id, "1. foo\n    1. bar|");
      pressEnter(surface);
      expectText(surface, id, "1. foo\n    1. bar\n    2. |");
      pressTab(surface, { shift: true });
      expectText(surface, id, "1. foo\n    1. bar\n2. |");
    });

    it("renumbers the level an item leaves, with a selection", async () => {
      const { id, surface } = await openEditor("1. a\n2. b\n3. c\n4. d");
      select(surface, 5, 14);
      pressTab(surface);
      expectText(surface, id, "1. a\n    1. b\n    2. c\n2. d");
      expect(surface.getSelection()).toMatchObject({ start: 9, end: 22 });
      pressTab(surface, { shift: true });
      expectText(surface, id, "1. a\n2. b\n3. c\n4. d");
      expect(surface.getSelection()).toMatchObject({ start: 5, end: 14 });
    });

    it("is one history entry with the rest of the edit", async () => {
      const { id, surface } = await openEditor("1. foo");
      select(surface, 6);
      pressEnter(surface);
      type(surface, "bar");
      act(() => {
        Keyboard.keyDown(KEYS.ESCAPE, surface.el);
      });
      await waitFor(() => expect(h.state.editingTextElement).toBe(null));
      expect(getText(id).originalText).toBe("1. foo\n2. bar");

      Keyboard.undo();
      expect(getText(id).originalText).toBe("1. foo");
    });
  },
);

describe("list edits in the textarea's own undo", () => {
  /** what the browser's `execCommand` did: each command, at what selection */
  let commands: [string, number, number, string | undefined][];
  const execCommand = (document as { execCommand?: unknown }).execCommand;

  beforeEach(async () => {
    commands = [];
    // jsdom has no `execCommand`: this one edits as a browser's does (an
    // edit its own undo can take back), and fires `input`
    document.execCommand = (command: string, _ui?: boolean, value?: string) => {
      const el = document.activeElement as HTMLTextAreaElement;
      const { selectionStart: start, selectionEnd: end } = el;
      commands.push([command, start, end, value]);
      el.setRangeText(
        command === "insertText" ? value! : "",
        start,
        end,
        "end",
      );
      el.dispatchEvent(
        new InputEvent("input", { bubbles: true, inputType: "insertText" }),
      );
      return true;
    };
    setTextEditorMode("textarea");
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  afterEach(() => {
    (document as { execCommand?: unknown }).execCommand = execCommand;
  });

  it("types a new item in, with the items it renumbers, rather than setting the value", async () => {
    const { id, surface } = await openEditor("1. a\n2. b");
    select(surface, 4);
    pressEnter(surface);
    expectText(surface, id, "1. a\n2. |\n3. b");
    // one edit: the span from the new marker to the last renumbered number
    expect(commands).toEqual([["insertText", 6, 6, ". \n3"]]);

    // ending the list on the empty item
    commands = [];
    pressEnter(surface);
    expectText(surface, id, "1. a\n|\n2. b");
    expect(commands).toEqual([["insertText", 5, 10, "\n2"]]);

    // a toggle (Cmd/Ctrl+Shift+8), then a tick (Cmd/Ctrl+Shift+Enter)
    commands = [];
    select(surface, 0);
    fireEvent.keyDown(surface.el, {
      code: CODES.NINE,
      key: "(",
      ctrlKey: true,
      shiftKey: true,
    });
    expectText(surface, id, "☐ |a\n\n1. b");
    fireEvent.keyDown(surface.el, {
      key: KEYS.ENTER,
      ctrlKey: true,
      shiftKey: true,
    });
    expectText(surface, id, "☑ |a\n\n1. b");
    expect(commands).toEqual([
      ["insertText", 0, 7, "☐ a\n\n1"],
      ["insertText", 0, 1, "☑"],
    ]);
  });
});

describe("Enter in a list item, rich editor undo", () => {
  beforeEach(async () => {
    setTextEditorMode("rich");
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  afterEach(() => {
    setTextEditorMode("textarea");
  });

  it("composes at the start of an item's text in the text's style", async () => {
    const { id, surface } = await openEditor("• hello", {
      textStyles: [{ start: 2, end: 7, underline: true }],
    });
    select(surface, 2);
    surface.el.dispatchEvent(new CompositionEvent("compositionstart"));
    // the IME types into the item's text run
    const run = surface.el.children[0].children[1].firstChild as Text;
    expect(run.data).toBe("hello");
    run.data = "漢hello";
    document.getSelection()!.collapse(run, 1);
    act(() => {
      surface.el.dispatchEvent(new CompositionEvent("compositionend"));
    });
    expectText(surface, id, "• 漢|hello");
    expect(getText(id).textStyles).toEqual([
      { start: 2, end: 8, underline: true },
    ]);
  });

  it("undoes ending the list on its own, even right after the Enter before it", async () => {
    const { id, surface } = await openEditor("1. a");
    select(surface, 4);
    pressEnter(surface);
    pressEnter(surface);
    expectText(surface, id, "1. a\n|");

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyDown(KEYS.Z, surface.el);
    });
    expectText(surface, id, "1. a\n2. |");
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyDown(KEYS.Z, surface.el);
    });
    expectText(surface, id, "1. a|");
  });

  it("undoes a marker Backspace removed in one step", async () => {
    const { id, surface } = await openEditor("1. a\n2. b\n3. c");
    select(surface, 8);
    pressBackspace(surface);
    expectText(surface, id, "1. a\n|b\n2. c");
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyDown(KEYS.Z, surface.el);
    });
    expectText(surface, id, "1. a\n2. |b\n3. c");
  });

  it("undoes the new item, with the items it renumbered, in one step", async () => {
    const { id, surface } = await openEditor("1. a\n2. b");
    select(surface, 4);
    pressEnter(surface);
    expectText(surface, id, "1. a\n2. |\n3. b");

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyDown(KEYS.Z, surface.el);
    });
    expectText(surface, id, "1. a|\n2. b");
    Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
      Keyboard.keyDown(KEYS.Z, surface.el);
    });
    expectText(surface, id, "1. a\n2. |\n3. b");
    expect((surface as RichSurface).kind).toBe("rich");
  });
});
