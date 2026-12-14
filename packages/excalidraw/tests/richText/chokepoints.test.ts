import {
  FONT_FAMILY,
  getFontString,
  getLineHeight,
  getRunFontString,
} from "@excalidraw/common";

import { syncInvalidIndices } from "@excalidraw/element/fractionalIndex";
import { measureTextElement } from "@excalidraw/element/richText/layout";
import {
  newStickyNoteElement,
  newTextElement,
  refreshTextDimensions,
} from "@excalidraw/element/newElement";
import { Scene } from "@excalidraw/element/Scene";
import { getStickyNoteLayout } from "@excalidraw/element/stickyNote";
import { redrawTextBoundingBox } from "@excalidraw/element/textElement";
import {
  charWidth,
  setCustomTextMetricsProvider,
} from "@excalidraw/element/textMeasurements";

import type {
  ExcalidrawTextElement,
  TextStyles,
} from "@excalidraw/element/types";

import { API } from "../helpers/api";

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
  // sticky notes fit in steps, so clear every size they could try
  for (let size = 1; size <= 100; size += 0.5) {
    charWidth.clearCache(getFontString({ fontSize: size, fontFamily }));
    charWidth.clearCache(
      getRunFontString({ fontSize: size, fontFamily, bold: true }),
    );
  }
};

beforeEach(() => {
  clearCharWidths();
  installProvider();
});

afterEach(() => {
  setCustomTextMetricsProvider(undefined);
  clearCharWidths();
});

const BOLD_BBB: TextStyles = [{ start: 4, end: 7, bold: true }];

describe("newTextElement", () => {
  it("adds no key to unstyled text", () => {
    const text = newTextElement({ x: 0, y: 0, text: "aaa bbb" });
    expect("textStyles" in text).toBe(false);
    expect(
      "textStyles" in newTextElement({ x: 0, y: 0, text: "a", textStyles: [] }),
    ).toBe(false);
    expect(
      "textStyles" in
        newTextElement({ x: 0, y: 0, text: "a", textStyles: null }),
    ).toBe(false);
  });

  it("normalizes the styles and measures with them", () => {
    const text = newTextElement({
      x: 0,
      y: 0,
      text: "aaa bbb",
      fontSize,
      fontFamily,
      textStyles: [
        { start: 4, end: 6, bold: true },
        { start: 6, end: 99, bold: true },
      ],
    });
    expect(text.textStyles).toEqual(BOLD_BBB);
    expect(text.width).toBe(40 + 45);
    expect(
      newTextElement({ x: 0, y: 0, text: "aaa bbb", fontSize, fontFamily })
        .width,
    ).toBe(70);
  });
});

describe("refreshTextDimensions", () => {
  const createFree = (extra: Partial<ExcalidrawTextElement> = {}) => ({
    ...newTextElement({
      x: 0,
      y: 0,
      text: "aaa bbb ccc",
      fontSize,
      fontFamily,
    }),
    ...extra,
  });

  it("measures a styled free text with its styles", () => {
    const text = createFree({ textStyles: BOLD_BBB });
    const result = refreshTextDimensions(
      text,
      null,
      new Map(),
      text.originalText,
    )!;
    expect(result.text).toBe("aaa bbb ccc");
    expect(result.width).toBe(40 + 45 + 40);
  });

  it("wraps a fixed-width styled text earlier", () => {
    const plain = createFree({ autoResize: false, width: 80 });
    expect(
      refreshTextDimensions(plain, null, new Map(), plain.originalText)!.text,
    ).toBe("aaa bbb\nccc");
    const styled = { ...plain, textStyles: BOLD_BBB };
    const result = refreshTextDimensions(
      styled,
      null,
      new Map(),
      styled.originalText,
    )!;
    expect(result.text).toBe("aaa\nbbb\nccc");
    expect(result.height).toBe(3 * fontSize * styled.lineHeight);
  });

  it("starts wrapping at maxWidth by the styled width", () => {
    const text = createFree({ textStyles: BOLD_BBB, width: 0 });
    const result = refreshTextDimensions(
      text,
      null,
      new Map(),
      text.originalText,
      80,
    )!;
    expect(result).toMatchObject({
      text: "aaa\nbbb\nccc",
      autoResize: false,
      width: 80,
    });
  });

  it("takes explicit styles for a new source", () => {
    const text = createFree();
    expect(
      refreshTextDimensions(
        { ...text, autoResize: false, width: 80 },
        null,
        new Map(),
        "aaa bbb ccc",
        undefined,
        undefined,
        BOLD_BBB,
      )!.text,
    ).toBe("aaa\nbbb\nccc");
  });
});

describe("redrawTextBoundingBox", () => {
  const createLabel = (textStyles?: TextStyles) => {
    const rectangle = API.createElement({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 90,
      height: 200,
    });
    const label = newTextElement({
      x: 0,
      y: 0,
      text: "aaa bbb ccc",
      fontSize,
      fontFamily,
      containerId: rectangle.id,
      textStyles,
    });
    const container = {
      ...rectangle,
      boundElements: [{ type: "text" as const, id: label.id }],
    };
    const scene = new Scene(syncInvalidIndices([container, label]));
    redrawTextBoundingBox(label, container, scene);
    return scene.getElement(label.id) as ExcalidrawTextElement;
  };

  it("wraps a bold label earlier than a plain one", () => {
    expect(createLabel().text).toBe("aaa bbb\nccc");
    const label = createLabel(BOLD_BBB);
    expect(label.text).toBe("aaa\nbbb\nccc");
    expect(label.width).toBe(45);
  });

  it("grows the container for a scaled run's taller line", () => {
    const rectangle = API.createElement({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 200,
      height: 40,
    });
    const createGrown = (textStyles?: TextStyles) => {
      const label = newTextElement({
        x: 0,
        y: 0,
        text: "aaa\nbbb",
        fontSize,
        fontFamily,
        containerId: rectangle.id,
        textStyles,
      });
      const container = {
        ...rectangle,
        boundElements: [{ type: "text" as const, id: label.id }],
      };
      const scene = new Scene(syncInvalidIndices([container, label]));
      redrawTextBoundingBox(label, container, scene);
      return {
        label: scene.getElement(label.id) as ExcalidrawTextElement,
        container: scene.getElement(container.id)!,
      };
    };
    const plain = createGrown();
    const scaled = createGrown([{ start: 4, end: 7, fontScale: 2 }]);
    const lineHeightPx = fontSize * getLineHeight(fontFamily);
    expect(plain.label.height).toBe(2 * lineHeightPx);
    expect(scaled.label.height).toBe(3 * lineHeightPx);
    // by the extra line height, as the container's padding is the same
    expect(scaled.container.height - plain.container.height).toBeCloseTo(
      lineHeightPx,
    );
  });
});

describe("getStickyNoteLayout", () => {
  it("fits a bold label by its bold width", () => {
    const note = newStickyNoteElement({
      type: "stickynote",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    const source = "aaaa bbbb cccc dddd eeee ffff gggg hhhh";
    const label = newTextElement({
      x: 0,
      y: 0,
      text: source,
      fontSize,
      fontFamily,
      containerId: note.id,
    });
    const plain = getStickyNoteLayout(note, label).text!;
    const bold = getStickyNoteLayout(note, {
      ...label,
      textStyles: [{ start: 0, end: source.length, bold: true }],
    }).text!;
    // the same fit, at 1.5x the width: a smaller font, or more lines
    expect(
      bold.fontSize < plain.fontSize ||
        bold.text.split("\n").length > plain.text.split("\n").length,
    ).toBe(true);
    // and through the opts, for a label whose new text isn't stored yet
    expect(
      getStickyNoteLayout(note, label, {
        textStyles: [{ start: 0, end: source.length, bold: true }],
      }).text,
    ).toEqual(bold);
  });

  it("fits a label with a scaled run at a smaller size, keeping the scale", () => {
    const note = newStickyNoteElement({
      type: "stickynote",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    const source = "aaaa bbbb cccc dddd eeee ffff gggg hhhh";
    const label = newTextElement({
      x: 0,
      y: 0,
      text: source,
      fontSize,
      fontFamily,
      containerId: note.id,
    });
    const styles: TextStyles = [{ start: 0, end: source.length, fontScale: 2 }];
    const plain = getStickyNoteLayout(note, label).text!;
    const scaled = getStickyNoteLayout(note, {
      ...label,
      textStyles: styles,
    }).text!;
    // the fit moves the label's base size; the range stays relative to it
    // (an effective size of 2x whatever the fit picked)
    expect(scaled.fontSize).toBeLessThan(plain.fontSize);
    expect(
      measureTextElement(
        { ...label, fontSize: scaled.fontSize },
        scaled.text,
        source,
        styles,
      ),
    ).toEqual({ width: scaled.width, height: scaled.height });
  });
});
