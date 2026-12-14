import React from "react";

import {
  FONT_FAMILY,
  KEYS,
  THEME,
  applyDarkModeFilter,
  getFontFamilyString,
  getLineHeight,
} from "@excalidraw/common";
import {
  charWidth,
  computeTextElementLayout,
  getLineX,
  setCustomTextMetricsProvider,
} from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import {
  restoreCaretPosition,
  saveCaretPosition,
} from "../../hooks/useTextEditorFocus";
import { actionToggleTextBold } from "../../actions";
import { Excalidraw } from "../../index";
import {
  RICH_HANG_CLASS,
  RICH_SENTINEL_ATTR,
  domToOffset,
  offsetToDom,
  readDomText,
} from "../../wysiwyg/surfaces/domOffsets";
import { RichSurface } from "../../wysiwyg/surfaces/richSurface";
import { findTextEditorSurface } from "../../wysiwyg/surfaces/types";
import { setTextEditorMode } from "../../wysiwyg/textEditorMode";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { act, render, waitFor } from "../test-utils";

const { h } = window;

const fontFamily = FONT_FAMILY.Excalifont;
const fontSize = 20;
const lineHeight = getLineHeight(fontFamily);
const lineHeightPx = fontSize * lineHeight;

const sizeOf = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

const clearCharWidths = () =>
  charWidth.clearCacheForFamily(getFontFamilyString({ fontFamily }));

// "hello world" wraps before "foo", dropping the space; "bar  baz" before
// "baz", dropping two; an empty line between them
const ORIGINAL = "hello world foo\n\nbar  baz";
const WRAPPED = "hello world\nfoo\n\nbar\nbaz";

/** a text whose stored (wrapped) text is `wrapped` */
const createText = (
  originalText: string,
  wrapped = originalText,
  extra: { textStyles?: TextStyles; textAlign?: "left" | "center" } = {},
) => {
  const element = API.createElement({
    type: "text",
    text: originalText,
    fontSize,
    fontFamily,
    ...extra,
  }) as NonDeleted<ExcalidrawTextElement>;
  return { ...element, text: wrapped };
};

const mountSurface = (
  element: ExcalidrawTextElement,
  opts: { width?: number; isDarkMode?: boolean } = {},
) => {
  const surface = new RichSurface(document);
  document.body.append(surface.el);
  surface.applyBaseStyle({ width: `${opts.width ?? 200}px` });
  surface.setValue(element.originalText);
  surface.render(element, computeTextElementLayout(element), {
    isDarkMode: opts.isDarkMode,
  });
  return surface;
};

const getLines = (surface: RichSurface) =>
  Array.from(surface.el.children) as HTMLElement[];

describe("rich surface DOM", () => {
  let surface: RichSurface | null = null;

  beforeEach(() => {
    clearCharWidths();
    // weight- and size-aware, so widths can't pass vacuously (§15)
    setCustomTextMetricsProvider({
      getLineWidth: (text, font) =>
        text.length * 10 * (/bold/.test(font) ? 1.5 : 1) * (sizeOf(font) / 20),
    });
  });

  afterEach(() => {
    surface?.destroy();
    surface = null;
    setCustomTextMetricsProvider(undefined);
    clearCharWidths();
  });

  it("renders one block per layout line, the hanging whitespace and empty lines included", () => {
    surface = mountSurface(createText(ORIGINAL, WRAPPED));
    const lines = getLines(surface);

    expect(
      lines.map((line) => ({ ...line.dataset, text: line.textContent })),
    ).toEqual([
      { start: "0", end: "11", hangEnd: "12", hard: "0", text: "hello world " },
      { start: "12", end: "15", hangEnd: "15", hard: "1", text: "foo" },
      { start: "16", end: "16", hangEnd: "16", hard: "1", text: "" },
      { start: "17", end: "20", hangEnd: "22", hard: "0", text: "bar  " },
      { start: "22", end: "25", hangEnd: "25", hard: "0", text: "baz" },
    ]);
    expect(lines.every((line) => line.classList.contains("rt-line"))).toBe(
      true,
    );
    // the whitespace dropped at a wrap is its own, undecorated span
    const hang = lines[0].querySelector(`.${RICH_HANG_CLASS}`)!;
    expect(hang.textContent).toBe(" ");
    expect((hang as HTMLElement).dataset.start).toBe("11");
    expect(lines[3].querySelector(`.${RICH_HANG_CLASS}`)!.textContent).toBe(
      "  ",
    );
    // an empty line holds a sentinel, which is no text
    expect(lines[2].children).toHaveLength(1);
    expect(lines[2].firstElementChild!.hasAttribute(RICH_SENTINEL_ATTR)).toBe(
      true,
    );
    // the browser never wraps
    expect(surface.el.style.whiteSpace).toBe("pre");
    expect(lines[0].style.whiteSpace).toBe("pre");
    // the line box is the strut
    expect(lines[0].style.height).toBe(`${lineHeightPx}px`);
    expect(lines[0].style.lineHeight).toBe(`${lineHeightPx}px`);
    expect(lines[0].style.fontSize).toBe(`${fontSize}px`);
    expect(readDomText(surface.el)).toBe(ORIGINAL);
  });

  it("round-trips every offset through the DOM", () => {
    surface = mountSurface(createText(ORIGINAL, WRAPPED));
    const root = surface.el;

    for (let offset = 0; offset <= ORIGINAL.length; offset++) {
      for (const affinity of ["upstream", "downstream"] as const) {
        const point = offsetToDom(root, offset, affinity);
        expect(root.contains(point.node)).toBe(true);
        expect(domToOffset(root, point.node, point.offset)).toBe(offset);
      }
    }
  });

  it("puts a soft break's offset on the line its affinity says", () => {
    surface = mountSurface(createText(ORIGINAL, WRAPPED));
    const lines = getLines(surface);

    // 12: after the hanging space of line 0, and the start of line 1
    const upstream = offsetToDom(surface.el, 12, "upstream");
    expect(lines[0].contains(upstream.node)).toBe(true);
    expect(upstream).toEqual({
      node: lines[0].lastChild!.firstChild,
      offset: 1,
    });
    const downstream = offsetToDom(surface.el, 12, "downstream");
    expect(lines[1].contains(downstream.node)).toBe(true);
    expect(downstream).toEqual({
      node: lines[1].firstChild!.firstChild,
      offset: 0,
    });
    // a hard break's offsets are on their own lines either way
    expect(offsetToDom(surface.el, 15, "downstream").node).toBe(
      lines[1].firstChild!.firstChild,
    );
    expect(offsetToDom(surface.el, 16, "upstream")).toEqual({
      node: lines[2],
      offset: 0,
    });
  });

  it("maps element positions: between lines, the end of a line, an empty line", () => {
    surface = mountSurface(createText(ORIGINAL, WRAPPED));
    const root = surface.el;
    const lines = getLines(surface);

    expect([0, 1, 2, 3, 4, 5].map((i) => domToOffset(root, root, i))).toEqual([
      0, 12, 16, 17, 22, 25,
    ]);
    expect(domToOffset(root, lines[0], lines[0].childNodes.length)).toBe(12);
    expect(domToOffset(root, lines[1], 0)).toBe(12);
    expect(domToOffset(root, lines[2], 0)).toBe(16);
    expect(domToOffset(root, lines[2], 1)).toBe(16);
    const span = lines[3].firstChild!;
    expect(domToOffset(root, span, 1)).toBe(20);
    // outside the root: clamped
    expect(domToOffset(root, document.body, 0)).toBe(0);
  });

  it("reads lines the browser split as extra hard lines", () => {
    surface = mountSurface(createText("abcd\nef"));
    const [first] = getLines(surface);
    // as Chrome splits "ab|cd" natively: a clone of the line, attributes too
    const clone = first.cloneNode(false) as HTMLElement;
    const span = first.firstChild as HTMLElement;
    (span.firstChild as Text).data = "ab";
    const cloneSpan = span.cloneNode(false);
    cloneSpan.appendChild(document.createTextNode("cd"));
    clone.append(cloneSpan);
    first.after(clone);

    expect(readDomText(surface.el)).toBe("ab\ncd\nef");
    // a `<br>` typed into a line is a line break, unless it's the last
    // thing in it (a placeholder)
    const br = document.createElement("br");
    (clone.firstChild as HTMLElement).append(br);
    expect(readDomText(surface.el)).toBe("ab\ncd\nef");
    (span.firstChild as Text).splitText(1).before(document.createElement("br"));
    expect(readDomText(surface.el)).toBe("a\nb\ncd\nef");
  });

  describe("reads lines the browser merged with the break they end with", () => {
    /** moves `line`'s nodes to the end of the line before it, as Chrome merges */
    const mergeIntoPrevious = (line: HTMLElement) => {
      const previous = line.previousElementSibling as HTMLElement;
      previous.append(...Array.from(line.childNodes));
      line.remove();
    };

    it("a hard line into a soft one", () => {
      // "aaa " (soft) / "bbb" (hard) / "ccc"
      surface = mountSurface(createText("aaa bbb\nccc", "aaa\nbbb\nccc"), {
        width: 35,
      });
      const lines = getLines(surface);
      expect(lines.map((line) => line.dataset.hard)).toEqual(["0", "1", "0"]);
      expect(readDomText(surface.el)).toBe("aaa bbb\nccc");

      // "a b" deleted across the first two lines, which merge
      (lines[0].firstChild!.firstChild as Text).data = "aa";
      lines[0].querySelector(`.${RICH_HANG_CLASS}`)!.remove();
      (lines[1].firstChild!.firstChild as Text).data = "bb";
      mergeIntoPrevious(lines[1]);

      expect(readDomText(surface.el)).toBe("aabb\nccc");
    });

    it("a soft line into a hard one", () => {
      // "aaa" (hard) / "bbb " (soft) / "ccc"
      surface = mountSurface(createText("aaa\nbbb ccc", "aaa\nbbb\nccc"), {
        width: 35,
      });
      const lines = getLines(surface);
      expect(lines.map((line) => line.dataset.hard)).toEqual(["1", "0", "0"]);

      // a backspace at the start of the second line
      mergeIntoPrevious(lines[1]);

      expect(readDomText(surface.el)).toBe("aaabbb ccc");
    });

    it("a line whose nodes the browser made anew goes by its own div", () => {
      surface = mountSurface(createText("aaa\nbbb"));
      const [first] = getLines(surface);
      first.firstChild!.replaceWith(document.createTextNode("aaa"));

      expect(readDomText(surface.el)).toBe("aaa\nbbb");
    });
  });

  it("styles runs as the canvas draws them", () => {
    const textStyles: TextStyles = [
      { start: 0, end: 3, bold: true },
      { start: 4, end: 7, fontScale: 2, italic: true },
      { start: 8, end: 11, underline: true, strikethrough: true },
      { start: 12, end: 15, color: "#e03131", highlight: "#ffec99" },
    ];
    surface = mountSurface(
      createText("aaa bbb ccc ddd", "aaa bbb ccc ddd", { textStyles }),
      { isDarkMode: true },
    );
    const [line] = getLines(surface);
    const spans = Array.from(line.children) as HTMLElement[];
    const byText = (text: string) =>
      spans.find((span) => span.textContent === text)!;

    expect(byText("aaa").style.fontWeight).toBe("bold");
    expect(byText("aaa").style.fontSize).toBe(`${fontSize}px`);
    expect(byText("bbb").style.fontSize).toBe(`${fontSize * 2}px`);
    expect(byText("bbb").style.fontStyle).toBe("italic");
    expect(byText("ccc").getAttribute("style")).toContain(
      "text-decoration-line:underline line-through",
    );
    expect(byText("ddd").getAttribute("style")).toContain(
      `color:${applyDarkModeFilter("#e03131", true)}`,
    );
    expect(byText("ddd").getAttribute("style")).toContain(
      `background-color:${applyDarkModeFilter("#ffec99", true)}`,
    );
    // spans use the unitless line height, inside the line's strut, which
    // the largest run sets
    expect(byText("aaa").style.lineHeight).toBe(`${lineHeight}`);
    expect(line.style.fontSize).toBe(`${fontSize * 2}px`);
    expect(line.style.height).toBe(`${lineHeightPx * 2}px`);
    expect(readDomText(surface.el)).toBe("aaa bbb ccc ddd");
  });

  it("never writes a range color that isn't a plain CSS color", () => {
    const element = createText("aaa bbb", "aaa bbb", {
      textStyles: [{ start: 4, end: 7, bold: true }],
    });
    // (as some foreign writer could store it, unsanitized)
    surface = mountSurface({
      ...element,
      textStyles: [
        {
          start: 0,
          end: 3,
          color: "red;background-image:url(//evil.example/x)",
          highlight: "#fff;position:fixed",
        },
        { start: 4, end: 7, bold: true, color: "#e03131" },
      ],
    });
    const spans = Array.from(getLines(surface)[0].children) as HTMLElement[];
    const byText = (text: string) =>
      spans.find((span) => span.textContent === text)!;
    expect(byText("aaa").getAttribute("style")).not.toContain("url(");
    expect(byText("aaa").style.backgroundImage).toBe("");
    expect(byText("aaa").style.position).toBe("");
    expect(byText("aaa").style.color).toBe("");
    expect(byText("bbb").style.color).toBe("rgb(224, 49, 49)");
  });

  it("aligns lines by padding, as the canvas places them", () => {
    const element = createText("aa\nbbbb", "aa\nbbbb", {
      textAlign: "center",
      textStyles: [{ start: 3, end: 7, bold: true }],
    });
    surface = mountSurface(element, { width: 100 });
    const layout = computeTextElementLayout(element)!;
    const lines = getLines(surface);

    // bold is wider (60 vs 40): the lines are centered by their own widths
    expect(layout.lines[1].width).toBe(60);
    expect(lines.map((line) => line.style.paddingLeft)).toEqual([
      `${getLineX(layout.lines[0], "center", 100)}px`,
      `${getLineX(layout.lines[1], "center", 100)}px`,
    ]);
    expect(lines[0].style.paddingLeft).toBe("40px");
    expect(lines[1].style.paddingLeft).toBe("20px");

    // a wider box moves the lines, without rebuilding them
    surface.applyBaseStyle({ width: "120px" });
    expect(getLines(surface)).toEqual(lines);
    expect(lines[1].style.paddingLeft).toBe("30px");
  });

  it("rebuilds only the lines that changed", () => {
    const before = createText("one\ntwo\nthree");
    surface = mountSurface(before);
    const [one, two, three] = getLines(surface);

    // an edit on the last line keeps the others
    // (as the editor does it: the scene catches up, then the surface's
    // text does)
    const after = createText("one\ntwo\nthree!");
    surface.render(after, computeTextElementLayout(after));
    surface.setValue(after.originalText);
    const next = getLines(surface);
    expect(next[0]).toBe(one);
    expect(next[1]).toBe(two);
    expect(next[2]).not.toBe(three);

    // one on the first moves the others along, in place
    const shifted = createText("one!\ntwo\nthree!");
    surface.render(shifted, computeTextElementLayout(shifted));
    surface.setValue(shifted.originalText);
    const last = getLines(surface);
    expect(last[0]).not.toBe(one);
    expect(last[1]).toBe(two);
    expect(last[1].dataset.start).toBe("5");
    expect((last[1].firstChild as HTMLElement).dataset.start).toBe("5");
    expect(last[2]).toBe(next[2]);
    expect(readDomText(surface.el)).toBe("one!\ntwo\nthree!");
  });

  it("shows text the scene hasn't caught up with plainly, in its hard lines", () => {
    surface = mountSurface(createText("abc"));
    surface.setValue("abc\ndef");

    expect(getLines(surface).map((line) => line.textContent)).toEqual([
      "abc",
      "def",
    ]);
    expect(readDomText(surface.el)).toBe("abc\ndef");
  });

  it("renders RTL text plainly, all its lines in the canvas' direction", () => {
    const text = "שלום\nabc";
    surface = mountSurface(
      createText(text, text, {
        textStyles: [{ start: 0, end: 2, bold: true }],
      }),
    );
    const lines = getLines(surface);

    expect(lines.map((line) => line.children.length)).toEqual([1, 1]);
    expect(lines[0].firstElementChild!.getAttribute("style")).not.toContain(
      "bold",
    );
    expect(readDomText(surface.el)).toBe(text);
    // the canvas draws every line in the direction of the text's first
    // strong character, never each line its own way
    expect(surface.el.dir).toBe("rtl");
    for (const line of lines) {
      expect(line.firstElementChild!.getAttribute("style")).not.toContain(
        "unicode-bidi",
      );
    }

    surface.setValue("abc\nשלום");
    expect(surface.el.dir).toBe("ltr");
  });

  it("keeps a plain line's wrap whitespace out of its alignment", () => {
    // RTL characters: the plain path, aligned by `text-align`
    surface = mountSurface(
      createText("Hello world שלום", "Hello world\nשלום", {
        textAlign: "center",
      }),
    );
    const [first, second] = getLines(surface);

    expect(first.style.textAlign).toBe("center");
    const [visible, hang] = Array.from(first.children) as HTMLElement[];
    expect(visible.textContent).toBe("Hello world");
    expect(visible.classList.contains(RICH_HANG_CLASS)).toBe(false);
    // the canvas draws the line without it: it takes no room in the line
    expect(hang.textContent).toBe(" ");
    expect(hang.classList.contains(RICH_HANG_CLASS)).toBe(true);
    expect(hang.style.position).toBe("absolute");
    expect(second.children).toHaveLength(1);
    expect(readDomText(surface.el)).toBe("Hello world שלום");
    // a caret after it is still a caret target
    expect(domToOffset(surface.el, hang.firstChild!, 1)).toBe(12);
  });

  it("is left to right whatever the page's direction (an RTL UI)", () => {
    document.documentElement.dir = "rtl";
    try {
      surface = mountSurface(createText("Hello world."));
      expect(surface.el.dir).toBe("ltr");
    } finally {
      document.documentElement.removeAttribute("dir");
    }
  });

  it("keeps the selection in the text's offsets, in and out of the DOM", () => {
    surface = mountSurface(createText(ORIGINAL, WRAPPED));
    const root = surface.el;
    surface.focus();
    expect(document.activeElement).toBe(root);

    surface.setSelection(13, 18, "backward");
    const selection = document.getSelection()!;
    expect(
      domToOffset(root, selection.anchorNode!, selection.anchorOffset),
    ).toBe(18);
    expect(domToOffset(root, selection.focusNode!, selection.focusOffset)).toBe(
      13,
    );
    expect(surface.getSelection()).toEqual({
      start: 13,
      end: 18,
      direction: "backward",
    });

    // the user moves it
    const point = offsetToDom(root, 3, "downstream");
    selection.collapse(point.node, point.offset);
    expect(surface.getSelection()).toEqual({
      start: 3,
      end: 3,
      direction: "none",
    });

    // a caret at a soft break shows on the line its affinity says
    surface.setSelection(12, 12, "none", "upstream");
    expect(getLines(surface)[0].contains(selection.focusNode)).toBe(true);
    surface.setSelection(12, 12, "none");
    expect(getLines(surface)[1].contains(selection.focusNode)).toBe(true);

    // unfocused, it's kept, and put back on focus
    surface.setSelection(1, 2);
    (document.activeElement as HTMLElement).blur();
    selection.removeAllRanges();
    expect(surface.getSelection()).toMatchObject({ start: 1, end: 2 });
    surface.focus();
    expect(
      domToOffset(root, selection.anchorNode!, selection.anchorOffset),
    ).toBe(1);
  });

  it("never takes the page's text properties, which the canvas doesn't", () => {
    surface = mountSurface(createText("Hello world"));
    const { style } = surface.el;

    expect(style.letterSpacing).toBe("normal");
    expect(style.wordSpacing).toBe("normal");
    expect(style.textIndent).toBe("0px");
    expect(style.textTransform).toBe("none");
    expect(style.textShadow).toBe("none");
  });

  it("is never wrapped or scrolled by the base styles", () => {
    surface = mountSurface(createText("abc"));
    surface.applyBaseStyle({
      whiteSpace: "pre-wrap",
      wordBreak: "break-word",
      overflow: "hidden",
      color: "red",
    });

    expect(surface.el.style.whiteSpace).toBe("pre");
    expect(surface.el.style.overflow).toBe("visible");
    expect(surface.el.style.color).toBe("red");
  });
});

describe("the rich surface in the editor", () => {
  beforeEach(async () => {
    setTextEditorMode("rich");
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  afterEach(() => {
    setTextEditorMode("textarea");
  });

  const openEditor = async (
    text: string,
    extra: { textStyles?: TextStyles } = {},
  ) => {
    const element = API.createElement({
      type: "text",
      text,
      fontSize,
      fontFamily,
      ...extra,
    }) as NonDeleted<ExcalidrawTextElement>;
    API.updateScene({
      elements: [element],
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    API.setSelectedElements([element]);
    Keyboard.keyPress(KEYS.ENTER);
    await waitFor(() => expect(findTextEditorSurface(document)).not.toBe(null));
    return {
      element,
      surface: findTextEditorSurface(document) as RichSurface,
    };
  };

  it("opens a contentEditable that draws the element's text", async () => {
    const { element, surface } = await openEditor("hello\nworld", {
      textStyles: [{ start: 0, end: 5, bold: true }],
    });

    expect(surface).toBeInstanceOf(RichSurface);
    expect(surface.el.getAttribute("contenteditable")).toBe("true");
    expect(surface.el.dataset.type).toBe("wysiwyg");
    expect(surface.el.getAttribute("role")).toBe("textbox");
    expect(surface.el.dataset.gramm).toBe("false");
    expect(readDomText(surface.el)).toBe("hello\nworld");
    expect(
      surface.el.querySelector<HTMLElement>(".rt-line span")!.style.fontWeight,
    ).toBe("bold");
    // as tall as the text, no buffer
    const latest = h.app.scene.getElement(element.id) as ExcalidrawTextElement;
    expect(surface.el.style.height).toBe(`${latest.height}px`);
  });

  it("follows the scene's layout and theme", async () => {
    const { element, surface } = await openEditor("hello", {
      textStyles: [{ start: 0, end: 5, color: "#e03131" }],
    });

    act(() => {
      h.app.scene.mutateElement(
        h.app.scene.getElement(element.id) as ExcalidrawTextElement,
        { textStyles: [{ start: 0, end: 5, bold: true }] },
      );
    });
    const span = surface.el.querySelector<HTMLElement>(".rt-line span")!;
    expect(span.style.fontWeight).toBe("bold");

    act(() => {
      h.app.scene.mutateElement(
        h.app.scene.getElement(element.id) as ExcalidrawTextElement,
        { textStyles: [{ start: 0, end: 5, color: "#e03131" }] },
      );
    });
    API.setAppState({ theme: THEME.DARK });
    await waitFor(() =>
      expect(
        surface.el.querySelector(".rt-line span")!.getAttribute("style"),
      ).toContain(`color:${applyDarkModeFilter("#e03131", true)}`),
    );
  });

  it("keeps a caret the user placed through scene updates", async () => {
    const { element, surface } = await openEditor("hello world");
    await waitFor(() => expect(document.activeElement).toBe(surface.el));
    const rectangle = API.createElement({ type: "rectangle" });
    API.updateScene({
      elements: [h.app.scene.getElement(element.id)!, rectangle],
      captureUpdate: CaptureUpdateAction.NEVER,
    });

    // a click, natively: no selection event has run yet
    const point = offsetToDom(surface.el, 3, "downstream");
    document.getSelection()!.collapse(point.node, point.offset);
    // an update of something else: the editor takes the focus back
    act(() => {
      h.app.scene.mutateElement(h.app.scene.getElement(rectangle.id)!, {
        strokeColor: "#1971c2",
      });
    });

    const selection = document.getSelection()!;
    expect(
      domToOffset(surface.el, selection.focusNode!, selection.focusOffset),
    ).toBe(3);
    expect(surface.getSelection()).toMatchObject({ start: 3, end: 3 });
  });

  describe("a selection made before the focus moved away", () => {
    /** as a press on a toolbar button: submit on blur is off meanwhile */
    const focusButton = (surface: RichSurface) => {
      surface.el.onblur = null;
      const button = document.createElement("button");
      document.body.append(button);
      act(() => button.focus());
      expect(document.activeElement).toBe(button);
      return button;
    };

    it("is what a style action takes, and gets back with the focus", async () => {
      const { element, surface } = await openEditor("hello world");
      await waitFor(() => expect(document.activeElement).toBe(surface.el));
      act(() => surface.setSelection(6, 11));
      const button = focusButton(surface);

      act(() => {
        h.app.actionManager.executeAction(actionToggleTextBold);
      });

      expect(
        (h.app.scene.getElement(element.id) as ExcalidrawTextElement)
          .textStyles,
      ).toEqual([{ start: 6, end: 11, bold: true }]);
      expect(surface.getSelection()).toMatchObject({ start: 6, end: 11 });
      button.remove();
    });

    it("survives the redraws of style patches made meanwhile", async () => {
      const { surface } = await openEditor("hello world");
      await waitFor(() => expect(document.activeElement).toBe(surface.el));
      act(() => surface.setSelection(6, 11));
      // (the DOM selection was read while the root had the focus)
      expect(surface.getSelection()).toMatchObject({ start: 6, end: 11 });
      const button = focusButton(surface);
      const session = h.app.text.textEditorSession!;

      act(() => session.applyStylePatch({ bold: true }));
      // the redraw put the DOM selection elsewhere: it isn't the user's
      expect(surface.getSelection()).toMatchObject({ start: 6, end: 11 });
      act(() => session.applyStylePatch({ italic: true }));

      expect(session.textStyles).toEqual([
        { start: 6, end: 11, bold: true, italic: true },
      ]);
      act(() => surface.focus());
      const selection = document.getSelection()!;
      expect(
        domToOffset(surface.el, selection.anchorNode!, selection.anchorOffset),
      ).toBe(6);
      expect(
        domToOffset(surface.el, selection.focusNode!, selection.focusOffset),
      ).toBe(11);
      button.remove();
    });

    it("is read from the DOM as the focus leaves", async () => {
      const { surface } = await openEditor("hello world");
      await waitFor(() => expect(document.activeElement).toBe(surface.el));
      // the user selects natively: no selection event has run yet
      const from = offsetToDom(surface.el, 2, "downstream");
      const to = offsetToDom(surface.el, 5, "upstream");
      document
        .getSelection()!
        .setBaseAndExtent(from.node, from.offset, to.node, to.offset);
      const button = focusButton(surface);

      expect(surface.getSelection()).toMatchObject({ start: 2, end: 5 });
      button.remove();
    });
  });

  it("saves and restores the caret through the surface", async () => {
    const { surface } = await openEditor("hello world");
    await waitFor(() => expect(document.activeElement).toBe(surface.el));
    act(() => {
      surface.setSelection(2, 5);
    });

    const saved = saveCaretPosition(document);
    expect(saved).toEqual({ start: 2, end: 5 });

    act(() => {
      surface.setSelection(0, 0);
    });
    restoreCaretPosition(saved, document);
    await waitFor(() => {
      expect(surface.getSelection()).toMatchObject({ start: 2, end: 5 });
    });
    const selection = document.getSelection()!;
    expect(
      domToOffset(surface.el, selection.anchorNode!, selection.anchorOffset),
    ).toBe(2);
    expect(document.activeElement).toBe(surface.el);
  });
});
