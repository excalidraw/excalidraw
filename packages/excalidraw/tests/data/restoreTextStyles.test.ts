import {
  FONT_FAMILY,
  getFontFamilyString,
  normalizeLink,
} from "@excalidraw/common";
import {
  charWidth,
  newTextElement,
  setCustomTextMetricsProvider,
} from "@excalidraw/element";

import type {
  ExcalidrawTextElement,
  TextStyles,
} from "@excalidraw/element/types";

import { API } from "../helpers/api";
import { restoreElements, restoreTextStyles } from "../../data/restore";

// built, so the linter doesn't take it for a script URL in our own code
const UNSAFE_LINK = ["javascript", "alert(1)"].join(":");

const restoreText = (
  element: unknown,
  opts?: Parameters<typeof restoreElements>[2],
) =>
  restoreElements(
    [element as ExcalidrawTextElement],
    null,
    opts,
  )[0] as ExcalidrawTextElement;

/** a text element as a foreign or broken file could hold it */
const withRawStyles = (textStyles: unknown, text = "hello world") => ({
  ...API.createElement({ type: "text", text }),
  textStyles,
});

describe("restoreTextStyles", () => {
  it("is undefined for anything but an array", () => {
    for (const raw of [
      undefined,
      null,
      "bold",
      42,
      NaN,
      { start: 0, end: 1, bold: true },
    ]) {
      expect(restoreTextStyles(raw, "hello")).toBeUndefined();
    }
  });

  it("is undefined when nothing valid is left", () => {
    expect(restoreTextStyles([], "hello")).toBeUndefined();
    expect(
      restoreTextStyles(
        [
          "bold",
          null,
          42,
          [0, 1],
          { start: NaN, end: 2, bold: true },
          { start: 0, end: Infinity, bold: true },
          { start: "0", end: 2, bold: true },
          { start: 3, end: 1, bold: true },
          { start: 2, end: 2, bold: true },
          { start: 9, end: 12, bold: true },
          { start: 0, end: 2 },
          { start: 0, end: 2, bold: false },
          { start: 0, end: 2, bold: "yes" },
          { start: 0, end: 2, color: { r: 255 } },
          { start: 0, end: 2, fontScale: 1 },
          { start: 0, end: 2, fontScale: "2" },
        ],
        "hello",
      ),
    ).toBeUndefined();
  });

  it("clamps, sorts, merges and keeps unknown keys", () => {
    expect(
      restoreTextStyles(
        [
          { start: 3, end: 99, italic: true, future: { a: 1 } },
          { start: -5, end: 1.7, bold: true },
          { start: 1, end: 3, bold: true },
        ],
        "hello",
      ),
    ).toEqual([
      { start: 0, end: 3, bold: true },
      { start: 3, end: 5, italic: true, future: { a: 1 } },
    ]);
  });

  it("keeps only valid values", () => {
    expect(
      restoreTextStyles(
        [
          {
            start: 0,
            end: 5,
            underline: true,
            strikethrough: 1,
            color: "#ff0000",
            highlight: 7,
            fontScale: 100,
          },
        ],
        "hello",
      ),
    ).toEqual([
      { start: 0, end: 5, underline: true, color: "#ff0000", fontScale: 4 },
    ]);
  });

  it("drops unsafe links", () => {
    expect(normalizeLink(UNSAFE_LINK)).toBe("about:blank");
    expect(
      restoreTextStyles(
        [
          { start: 0, end: 2, link: UNSAFE_LINK },
          { start: 2, end: 5, link: "https://example.com" },
        ],
        "hello",
      ),
    ).toEqual([{ start: 2, end: 5, link: "https://example.com" }]);
  });
});

describe("restoring text elements with textStyles", () => {
  it("gives unstyled text no key at all", () => {
    const element = API.createElement({ type: "text", text: "plain" });
    expect("textStyles" in element).toBe(false);

    const restored = restoreText(element);
    expect("textStyles" in restored).toBe(false);
  });

  it("drops a key that holds nothing", () => {
    for (const raw of [undefined, null, [], "bold", NaN, [{ start: 3 }]]) {
      const restored = restoreText(withRawStyles(raw));
      expect("textStyles" in restored).toBe(false);
    }
  });

  it("sanitizes garbage against the restored originalText", () => {
    const restored = restoreText(
      withRawStyles([
        { start: 6, end: 500, bold: true, color: { r: 1 }, extra: "kept" },
        { start: 5, end: 2, italic: true },
        { start: "x", end: 2, italic: true },
        "underline",
      ]),
    );
    expect(restored.originalText).toBe("hello world");
    expect(restored.textStyles).toEqual([
      { start: 6, end: 11, bold: true, extra: "kept" },
    ]);
  });

  it("keeps canonical styles as they are", () => {
    const element = API.createElement({
      type: "text",
      text: "hello world",
      textStyles: [
        { start: 0, end: 5, bold: true },
        { start: 6, end: 11, underline: true },
      ],
    });
    expect(restoreText(element).textStyles).toEqual(element.textStyles);
  });

  it("normalizes styled text (I4), keeping the styles on their characters", () => {
    /** stored as given, as a foreign file or a host could */
    const raw = (text: string, textStyles: TextStyles) => ({
      ...API.createElement({ type: "text", text: "x" }),
      text,
      originalText: text,
      textStyles,
    });

    // "cd" is bold
    expect(
      restoreText(raw("ab\r\ncd", [{ start: 4, end: 6, bold: true }])),
    ).toMatchObject({
      text: "ab\ncd",
      originalText: "ab\ncd",
      textStyles: [{ start: 3, end: 5, bold: true }],
    });
    // "bc" is bold
    expect(
      restoreText(raw("a\tbc", [{ start: 2, end: 4, bold: true }])),
    ).toMatchObject({
      text: "a        bc",
      originalText: "a        bc",
      textStyles: [{ start: 9, end: 11, bold: true }],
    });
    // "abc" is italic, between two decomposed "é"
    const decomposed = "e\u0301abce\u0301";
    expect(
      restoreText(raw(decomposed, [{ start: 2, end: 5, italic: true }])),
    ).toMatchObject({
      text: "\u00e9abc\u00e9",
      originalText: "\u00e9abc\u00e9",
      textStyles: [{ start: 1, end: 4, italic: true }],
    });
  });

  it("leaves unstyled text as it is", () => {
    const restored = restoreText({
      ...API.createElement({ type: "text", text: "x" }),
      text: "a\tb\r\ne\u0301",
      originalText: "a\tb\r\ne\u0301",
    });
    expect(restored.originalText).toBe("a\tb\r\ne\u0301");
    expect(restored.text).toBe("a\tb\r\ne\u0301");
    expect("textStyles" in restored).toBe(false);
  });

  it("clears the styles of text deleteInvisibleElements deletes", () => {
    const element = {
      ...API.createElement({ type: "text", text: "abc" }),
      text: "",
      textStyles: [{ start: 0, end: 2, bold: true }],
    };
    const restored = restoreText(element, { deleteInvisibleElements: true });
    expect(restored.isDeleted).toBe(true);
    expect(restored.originalText).toBe("");
    expect(restored.textStyles).toBeNull();
  });

  it("doesn't add the key when deleting unstyled text", () => {
    const element = {
      ...API.createElement({ type: "text", text: "abc" }),
      text: "",
      originalText: "",
    };
    const restored = restoreText(element, { deleteInvisibleElements: true });
    expect(restored.isDeleted).toBe(true);
    expect("textStyles" in restored).toBe(false);
  });

  describe("with a weight-aware metrics provider", () => {
    const fontFamily = FONT_FAMILY.Excalifont;
    const sizeOf = (font: string) =>
      parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

    beforeEach(() => {
      charWidth.clearCacheForFamily(getFontFamilyString({ fontFamily }));
      setCustomTextMetricsProvider({
        getLineWidth: (text, font) =>
          text.length *
          10 *
          (/bold/.test(font) ? 1.5 : 1) *
          (sizeOf(font) / 20),
      });
    });

    afterEach(() => {
      setCustomTextMetricsProvider(undefined);
      charWidth.clearCacheForFamily(getFontFamilyString({ fontFamily }));
    });

    it("refreshes a styled text's dimensions from its styles", () => {
      const element = {
        ...newTextElement({
          x: 0,
          y: 0,
          text: "aaa bbb",
          fontSize: 20,
          fontFamily,
        }),
        textStyles: [{ start: 4, end: 7, bold: true }],
      };
      expect(element.width).toBe(70);

      const restored = restoreText(element, {
        refreshDimensions: true,
        repairBindings: true,
      });
      expect(restored.width).toBe(40 + 45);
    });

    it("lets API.createElement and newTextElement measure styled text", () => {
      const element = newTextElement({
        x: 0,
        y: 0,
        text: "aaa bbb",
        fontSize: 20,
        fontFamily,
        textStyles: [{ start: 4, end: 7, bold: true }],
      });
      expect(element.width).toBe(40 + 45);
      expect(element.textStyles).toEqual([{ start: 4, end: 7, bold: true }]);

      const created = API.createElement({
        type: "text",
        text: "aaa bbb",
        // as untyped JSON would hold it
        textStyles: [
          { start: 4, end: 99, bold: true, underline: false },
        ] as unknown as TextStyles,
      });
      // normalized against the text: clamped, `false` dropped
      expect(created.textStyles).toEqual([{ start: 4, end: 7, bold: true }]);
    });
  });
});
