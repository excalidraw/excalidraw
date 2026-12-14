import {
  CODES,
  FONT_FAMILY,
  getFontString,
  getRunFontString,
} from "@excalidraw/common";

import {
  mutateElement,
  newElementWith,
} from "@excalidraw/element/mutateElement";

import {
  charWidth,
  setCustomTextMetricsProvider,
} from "@excalidraw/element/textMeasurements";

import { convertToExcalidrawElements } from "@excalidraw/element/transform";

import type {
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import { Excalidraw } from "../../index";
import { actionDuplicateSelection } from "../../actions";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { act, getCloneByOrigId, render } from "../test-utils";

const { h } = window;

const fontFamily = FONT_FAMILY.Excalifont;
const fontSize = 20;

const sizeOf = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

/** weight- and size-aware, so bold tests can't pass vacuously (§15) */
const installProvider = () => {
  setCustomTextMetricsProvider({
    getLineWidth: (text, font) =>
      text.length * 10 * (/bold/.test(font) ? 1.5 : 1) * (sizeOf(font) / 20),
  });
};

/** char widths are cached per font string, whatever the provider */
const clearCharWidths = () => {
  for (const size of [fontSize, 16, 28, 36]) {
    charWidth.clearCache(getFontString({ fontSize: size, fontFamily }));
    charWidth.clearCache(
      getRunFontString({ fontSize: size, fontFamily, bold: true }),
    );
  }
};

const createText = (text: string, textStyles?: TextStyles) =>
  API.createElement({
    type: "text",
    text,
    fontSize,
    fontFamily,
    textStyles,
  }) as NonDeleted<ExcalidrawTextElement>;

describe("I9: writers re-key the styles", () => {
  const styled = () =>
    createText("aaa bbb", [{ start: 4, end: 7, bold: true }]);

  it("throws when the text changes before a range without the styles", () => {
    const text = styled();
    expect(() =>
      newElementWith(text, { originalText: `x${text.originalText}` }),
    ).toThrow(/textStyles/);
    expect(() =>
      mutateElement(text, new Map(), {
        originalText: `x${text.originalText}`,
      }),
    ).toThrow(/textStyles/);
    // an own undefined key is spread over the element too: it counts
    expect(() =>
      newElementWith(text, {
        originalText: `x${text.originalText}`,
        textStyles: undefined,
      }),
    ).not.toThrow();
  });

  it("allows edits past the last range, and updates that pass the styles", () => {
    const text = styled();
    // typing at the end (or undoing that) keeps the ranges valid
    expect(() =>
      newElementWith(text, { originalText: `${text.originalText} ccc` }),
    ).not.toThrow();
    expect(() =>
      newElementWith(
        newElementWith(text, {
          originalText: `${text.originalText} ccc`,
        }),
        { originalText: text.originalText },
      ),
    ).not.toThrow();
    expect(() =>
      newElementWith(text, {
        originalText: `x${text.originalText}`,
        textStyles: [{ start: 5, end: 8, bold: true }],
      }),
    ).not.toThrow();
    expect(() =>
      mutateElement(text, new Map(), {
        originalText: "b",
        textStyles: null,
      }),
    ).not.toThrow();
  });

  it("leaves unstyled text alone", () => {
    const text = createText("aaa bbb");
    expect(() => newElementWith(text, { originalText: "zzz" })).not.toThrow();
  });
});

describe("list markers of styled text", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    clearCharWidths();
    installProvider();
  });

  afterEach(() => {
    setCustomTextMetricsProvider(undefined);
    clearCharWidths();
  });

  const duplicate = (element: NonDeleted<ExcalidrawTextElement>) => {
    API.setElements([element]);
    API.setSelectedElements([element]);
    act(() => {
      h.app.actionManager.executeAction(actionDuplicateSelection);
    });
    return getCloneByOrigId(element.id) as ExcalidrawTextElement;
  };

  it("shifts the ranges when the marker grows (9. -> 10.)", () => {
    const text = createText("9. foo", [{ start: 3, end: 6, bold: true }]);
    const clone = duplicate(text);

    expect(clone.originalText).toBe("10. foo");
    expect(clone.textStyles).toEqual([{ start: 4, end: 7, bold: true }]);
    // measured with the bold run: "10. " plain, "foo" at 1.5x
    expect(clone.width).toBe(4 * 10 + 3 * 15);
    // the original keeps its own
    expect(h.app.scene.getElement(text.id)).toMatchObject({
      originalText: "9. foo",
      textStyles: [{ start: 3, end: 6, bold: true }],
    });
  });

  it("gives the new marker the style of the one it replaces", () => {
    const text = createText("9. foo", [{ start: 0, end: 2, italic: true }]);
    expect(duplicate(text).textStyles).toEqual([
      { start: 0, end: 3, italic: true },
    ]);
  });

  it("re-keys a styled label, and undo puts it back", () => {
    const [container, label] = API.createTextContainer({
      label: { text: "9. foo" },
    });
    API.setElements([container, label]);
    act(() => {
      h.app.scene.mutateElement(label as ExcalidrawTextElement, {
        textStyles: [{ start: 3, end: 6, underline: true }],
      });
    });
    API.setSelectedElements([container]);
    act(() => {
      h.app.actionManager.executeAction(actionDuplicateSelection);
    });
    const clone = getCloneByOrigId(label.id) as ExcalidrawTextElement;
    expect(clone).toMatchObject({
      originalText: "10. foo",
      textStyles: [{ start: 4, end: 7, underline: true }],
    });

    Keyboard.undo();
    expect(h.app.scene.getElement(label.id)).toMatchObject({
      originalText: "9. foo",
      textStyles: [{ start: 3, end: 6, underline: true }],
    });
  });

  it("adds no key to unstyled text", () => {
    const clone = duplicate(createText("1. foo"));
    expect(clone.originalText).toBe("2. foo");
    expect("textStyles" in clone).toBe(false);
  });
});

describe("other writers", () => {
  it("re-keys skeleton styles through tab normalization", () => {
    const [text] = convertToExcalidrawElements([
      {
        type: "text",
        x: 0,
        y: 0,
        text: "a\tb\tc",
        textStyles: [
          { start: 2, end: 3, bold: true },
          { start: 3, end: 4, italic: true },
        ],
      },
    ]) as ExcalidrawTextElement[];
    expect(text.originalText).toBe("a        b        c");
    // the tab's style goes to all of its spaces
    expect(text.textStyles).toEqual([
      { start: 9, end: 10, bold: true },
      { start: 10, end: 18, italic: true },
    ]);
  });

  it("passes skeleton styles through, and adds no key without them", () => {
    const [styled, plain] = convertToExcalidrawElements([
      {
        type: "text",
        x: 0,
        y: 0,
        text: "ab",
        textStyles: [{ start: 0, end: 1, underline: true }],
      },
      { type: "text", x: 0, y: 50, text: "a\tb" },
    ]) as ExcalidrawTextElement[];
    expect(styled.textStyles).toEqual([{ start: 0, end: 1, underline: true }]);
    expect("textStyles" in plain).toBe(false);
  });

  describe("paste styles", () => {
    beforeEach(async () => {
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    const copyAndPaste = (from: string, to: string) => {
      API.setSelectedElements([h.app.scene.getElement(from)!]);
      Keyboard.withModifierKeys({ ctrl: true, alt: true }, () => {
        Keyboard.codeDown(CODES.C);
      });
      API.setSelectedElements([h.app.scene.getElement(to)!]);
      Keyboard.withModifierKeys({ ctrl: true, alt: true }, () => {
        Keyboard.codeDown(CODES.V);
      });
      return h.app.scene.getElement(to) as ExcalidrawTextElement;
    };

    it("strips range colors when it sets the stroke color (I8)", () => {
      const rect = API.createElement({
        type: "rectangle",
        strokeColor: "#e03131",
      });
      const text = createText("aaa bbb", [
        { start: 0, end: 3, color: "#1971c2", bold: true },
        { start: 4, end: 7, color: "#2f9e44" },
      ]);
      API.setElements([rect, text]);

      const pasted = copyAndPaste(rect.id, text.id);
      expect(pasted.strokeColor).toBe("#e03131");
      expect(pasted.textStyles).toEqual([{ start: 0, end: 3, bold: true }]);
    });

    it("writes null when only colors were left", () => {
      const rect = API.createElement({ type: "rectangle" });
      const text = createText("aaa", [{ start: 0, end: 3, color: "#1971c2" }]);
      API.setElements([rect, text]);
      expect(copyAndPaste(rect.id, text.id).textStyles).toBe(null);
    });

    it("leaves unstyled text without the key", () => {
      const rect = API.createElement({ type: "rectangle" });
      const text = createText("aaa");
      API.setElements([rect, text]);
      expect("textStyles" in copyAndPaste(rect.id, text.id)).toBe(false);
    });
  });
});
