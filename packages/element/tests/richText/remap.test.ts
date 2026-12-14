import {
  normalizeStyledText,
  normalizeStyledTextToNFC,
  remapTextStyles,
} from "../../src/richText/remap";
import { applyTextEdit, getInsertStyle } from "../../src/richText/styles";
import { applyEditToText } from "../../src/richText/textEdit";
import { normalizeText } from "../../src/textMeasurements";

import { createRandom } from "./random";

import type { TextEdit } from "../../src/richText/types";
import type { TextRunStyle, TextStyleRange, TextStyles } from "../../src/types";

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

  it("re-keys all the replacements in one pass, not one segmentation each", () => {
    // code copied from an editor: tab-indented, colored
    const line = "\t\tconst x = 1;\r\n";
    const text = line.repeat(300);
    const styles: TextStyleRange[] = [];
    for (let i = 0; i < 300; i++) {
      const start = i * line.length + 2;
      styles.push({ start, end: start + 5, color: "#569cd6" });
    }
    const segment = vi.spyOn(Intl.Segmenter.prototype, "segment");
    try {
      const result = normalizeStyledText(text, styles);
      expect(result.text).toBe(normalizeText(text));
      expect(result.textStyles).toHaveLength(300);
      expect(result.textStyles![1]).toEqual({
        start: 45,
        end: 50,
        color: "#569cd6",
      });
      // (it was 900: one for each tab and line break)
      expect(segment.mock.calls.length).toBeLessThan(10);
    } finally {
      segment.mockRestore();
    }
  });

  it("gives what re-keying one replacement at a time gives (fuzz)", () => {
    /** the previous implementation: one `applyTextEdit` an edit */
    const oneAtATime = (
      text: string,
      textStyles: TextStyles | null,
      edits: TextEdit[],
    ) => {
      let current = text;
      let styles = textStyles;
      for (let i = edits.length - 1; i >= 0; i--) {
        const next = applyEditToText(current, edits[i]);
        styles = applyTextEdit(
          styles,
          current,
          next,
          edits[i],
          getInsertStyle(styles, current, edits[i]),
        );
        current = next;
      }
      return { text: current, textStyles: styles };
    };
    const random = createRandom(7);
    // (no lone "\r": one at a time, a "\r" before a replaced "\r\n" made
    // a "\r\n" grapheme for a moment, and moved a style boundary)
    const pieces = ["a", "b", " ", "\t", "\r\n", "\n", E_ACUTE, "é"];
    const values: TextRunStyle[] = [
      { bold: true },
      { italic: true },
      { color: "red" },
      {},
    ];
    for (let run = 0; run < 400; run++) {
      let text = "";
      for (let i = random.int(0, 12); i > 0; i--) {
        text += random.pick(pieces);
      }
      // canonical styles over grapheme-safe offsets
      const styles: TextStyleRange[] = [];
      let offset = 0;
      while (offset < text.length) {
        const end = Math.min(text.length, offset + random.int(1, 4));
        const style = random.pick(values);
        if (Object.keys(style).length) {
          styles.push({ ...style, start: offset, end });
        }
        offset = end;
      }
      const edits: TextEdit[] = [];
      for (const match of text.matchAll(/\r\n|\r|\t/g)) {
        edits.push({
          start: match.index!,
          end: match.index! + match[0].length,
          insert: match[0] === "\t" ? "        " : "\n",
        });
      }
      const folded = oneAtATime(text, styles.length ? styles : null, edits);
      const nfcEdits: TextEdit[] = [];
      const segments = new Intl.Segmenter(undefined, {
        granularity: "grapheme",
      }).segment(folded.text);
      for (const { index, segment } of segments) {
        if (segment.normalize("NFC") !== segment) {
          nfcEdits.push({
            start: index,
            end: index + segment.length,
            insert: segment.normalize("NFC"),
          });
        }
      }
      expect(normalizeStyledText(text, styles)).toEqual(
        oneAtATime(folded.text, folded.textStyles, nfcEdits),
      );
    }
  });
});
