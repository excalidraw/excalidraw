import {
  normalizeStyledText,
  normalizeStyledTextToNFC,
  remapTextStyles,
} from "../../src/richText/remap";
import { normalizeText } from "../../src/textMeasurements";

import type { TextStyles } from "../../src/types";

const E_ACUTE = "é"; // decomposed "é"

describe("remapTextStyles", () => {
  it("re-keys through one diff, with the caret breaking ties", () => {
    const bold: TextStyles = [{ start: 6, end: 11, bold: true }];
    expect(remapTextStyles(bold, "hello world", "Yhello world")).toEqual([
      { start: 7, end: 12, bold: true },
    ]);
    expect(remapTextStyles(bold, "hello world", "hello worldX", 12)).toEqual([
      { start: 6, end: 12, bold: true },
    ]);
  });

  it("keeps the styles between a change and the caret", () => {
    // an autocorrect before the caret
    expect(
      remapTextStyles(
        [{ start: 3, end: 7, bold: true }],
        "teh cat",
        "the cat",
        7,
      ),
    ).toEqual([{ start: 3, end: 7, bold: true }]);
  });

  it("returns the styles as they are when nothing changed or unstyled", () => {
    const bold: TextStyles = [{ start: 0, end: 1, bold: true }];
    expect(remapTextStyles(bold, "ab", "ab")).toBe(bold);
    expect(remapTextStyles(undefined, "ab", "abc")).toBe(undefined);
    expect(remapTextStyles(null, "ab", "abc")).toBe(null);
  });
});

describe("normalizeStyledText", () => {
  it("folds CRLF, keeping the styles on their characters", () => {
    expect(
      normalizeStyledText("ab\r\ncd", [{ start: 4, end: 6, bold: true }]),
    ).toEqual({
      text: "ab\ncd",
      textStyles: [{ start: 3, end: 5, bold: true }],
    });
    expect(
      normalizeStyledText("a\rb\r\nc", [{ start: 2, end: 3, bold: true }]),
    ).toEqual({
      text: "a\nb\nc",
      textStyles: [{ start: 2, end: 3, bold: true }],
    });
  });

  it("expands each tab as the style it replaces", () => {
    expect(
      normalizeStyledText("a\tbc", [{ start: 2, end: 4, bold: true }]),
    ).toEqual({
      text: "a        bc",
      textStyles: [{ start: 9, end: 11, bold: true }],
    });
    expect(
      normalizeStyledText("a\tb\tc", [
        { start: 0, end: 1, italic: true },
        { start: 1, end: 2, bold: true },
        { start: 4, end: 5, italic: true },
      ]),
    ).toEqual({
      text: "a        b        c",
      textStyles: [
        { start: 0, end: 1, italic: true },
        { start: 1, end: 9, bold: true },
        { start: 18, end: 19, italic: true },
      ],
    });
  });

  it("NFC-normalizes one grapheme at a time, not flattening between", () => {
    const text = `${E_ACUTE}abc${E_ACUTE}`;
    expect(
      normalizeStyledText(text, [{ start: 2, end: 5, italic: true }]),
    ).toEqual({
      text: "éabcé",
      textStyles: [{ start: 1, end: 4, italic: true }],
    });
    // a grapheme takes the style of its first character
    expect(
      normalizeStyledTextToNFC(`x${E_ACUTE}y`, [
        { start: 1, end: 2, bold: true },
      ]),
    ).toEqual({ text: "xéy", textStyles: [{ start: 1, end: 2, bold: true }] });
  });

  it("gives the text normalizeText and NFC give, leaving normal text alone", () => {
    const text = `a\r\n\t${E_ACUTE}\rb\tc`;
    const styles: TextStyles = [{ start: 0, end: text.length, bold: true }];
    const result = normalizeStyledText(text, styles);
    expect(result.text).toBe(normalizeText(text).normalize("NFC"));
    expect(result.textStyles).toEqual([
      { start: 0, end: result.text.length, bold: true },
    ]);

    const canonical: TextStyles = [{ start: 0, end: 2, bold: true }];
    expect(normalizeStyledText("abc", canonical).textStyles).toBe(canonical);
    expect(normalizeStyledText("a\tb", null)).toEqual({
      text: "a        b",
      textStyles: null,
    });
  });
});
