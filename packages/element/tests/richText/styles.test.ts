import { getGraphemeBoundaries } from "../../src/richText/graphemes";
import {
  applyStyledTextEdit,
  applyTextEdit,
  concatTextStyles,
  getFontScaleExtent,
  getInsertStyle,
  getLinkRangeAt,
  hasLinkInRange,
  getMaxFontScale,
  getRangeInks,
  getStyleAt,
  getToggleState,
  getValueState,
  hasRenderableTextStyles,
  hasTextStyles,
  normalizeTextStyles,
  setRangeStyle,
  sliceTextStyles,
  textStylesUpdate,
} from "../../src/richText/styles";
import { applyEditToText } from "../../src/richText/textEdit";

import { codePointBoundaries, createRandom } from "./random";

import type { Random } from "./random";
import type {
  ExcalidrawTextElement,
  TextRunStyle,
  TextStylePatch,
  TextStyles,
} from "../../src/types";
import type { TextEdit } from "../../src/richText/types";

type Style = Record<string, unknown>;

const styleOf = (range: object): Style => {
  const { start, end, ...style } = range as Style;
  return style;
};

const sameStyle = (a: Style, b: Style) => {
  const aKeys = Object.keys(a);
  return (
    aKeys.length === Object.keys(b).length &&
    aKeys.every((key) => key in b && a[key] === b[key])
  );
};

/** per-code-unit styles of `s` over a text of `length` */
const expand = (s: TextStyles | null, length: number): Style[] => {
  const chars: Style[] = Array.from({ length }, () => ({}));
  for (const range of s ?? []) {
    for (let i = range.start; i < range.end; i++) {
      chars[i] = styleOf(range);
    }
  }
  return chars;
};

/** asserts canonical form (I3) */
const assertCanonical = (s: TextStyles | null, text: string) => {
  if (s === null) {
    return;
  }
  expect(s.length).toBeGreaterThan(0);
  const graphemes = new Set(getGraphemeBoundaries(text));
  let prevEnd = -1;
  let prevStyle: Style | null = null;
  for (const range of s) {
    expect(range.start).toBeGreaterThanOrEqual(0);
    expect(range.start).toBeLessThan(range.end);
    expect(range.end).toBeLessThanOrEqual(text.length);
    expect(range.start).toBeGreaterThanOrEqual(prevEnd);
    expect(graphemes.has(range.start)).toBe(true);
    expect(graphemes.has(range.end)).toBe(true);
    const style = styleOf(range);
    expect(Object.keys(style).length).toBeGreaterThan(0);
    for (const key of ["bold", "italic", "underline", "strikethrough"]) {
      if (key in style) {
        expect(style[key]).toBe(true);
      }
    }
    expect(style.fontScale).not.toBe(1);
    if (prevStyle && prevEnd === range.start) {
      expect(sameStyle(prevStyle, style)).toBe(false);
    }
    prevEnd = range.end;
    prevStyle = style;
  }
};

// -----------------------------------------------------------------------------
// the per-character reference model
// -----------------------------------------------------------------------------

/** the reference's own idea of a valid style: what the fuzz writes, minus
 *  the values that mean "default" */
const refClean = (style: Style): Style => {
  const out: Style = {};
  for (const [key, value] of Object.entries(style)) {
    if (value === null || value === undefined || value === false) {
      continue;
    }
    if (key === "fontScale" && value === 1) {
      continue;
    }
    out[key] = value;
  }
  return out;
};

/** a grapheme cluster takes the style of its first code unit */
const refSnap = (chars: Style[], text: string) => {
  const boundaries = getGraphemeBoundaries(text);
  for (let b = 0; b < boundaries.length - 1; b++) {
    for (let i = boundaries[b] + 1; i < boundaries[b + 1]; i++) {
      chars[i] = chars[boundaries[b]];
    }
  }
  return chars;
};

const refInsertStyle = (chars: Style[], text: string, edit: TextEdit) => {
  const { start, end } = edit;
  let style: Style;
  if (end > start) {
    style = chars[start];
  } else if (start > 0 && text[start - 1] !== "\n") {
    style = chars[start - 1];
  } else if (start < text.length) {
    style = chars[start];
  } else if (start > 0) {
    style = chars[start - 1];
  } else {
    style = {};
  }
  if ("link" in style && chars[start]?.link !== style.link) {
    const { link, ...rest } = style;
    return rest;
  }
  return style;
};

// -----------------------------------------------------------------------------
// random input
// -----------------------------------------------------------------------------

const PIECES = [
  "a",
  "b",
  "c",
  " ",
  "\n",
  "\n",
  "é", // precomposed
  "é", // combining mark
  "́", // a lone combining mark joins whatever is before it
  "中",
  "文",
  "\u{1F44D}\u{1F3FD}", // emoji with skin tone modifier
  "\u{1F468}‍\u{1F469}‍\u{1F467}", // ZWJ sequence
  "‍",
  "\u{1F1EF}\u{1F1F5}", // flag
];

const randomText = (random: Random, maxPieces: number) => {
  let text = "";
  for (let n = random.int(0, maxPieces); n > 0; n--) {
    text += random.pick(PIECES);
  }
  return text;
};

const randomSpan = (random: Random, text: string): [number, number] => {
  const boundaries = codePointBoundaries(text);
  const a = random.pick(boundaries);
  const b = random.pick(boundaries);
  return [Math.min(a, b), Math.max(a, b)];
};

const COLORS = ["#e03131", "#1971c2", "#2f9e44"];
const LINKS = ["https://a.example", "https://b.example"];

const randomPatch = (random: Random): TextStylePatch => {
  const patch: Record<string, unknown> = {};
  for (let n = random.int(1, 3); n > 0; n--) {
    const key = random.pick([
      "bold",
      "italic",
      "underline",
      "strikethrough",
      "color",
      "highlight",
      "fontScale",
      "link",
      "custom",
    ]);
    if (random.next() < 0.3) {
      patch[key] = null;
      continue;
    }
    switch (key) {
      case "color":
      case "highlight":
        patch[key] = random.pick(COLORS);
        break;
      case "fontScale":
        patch[key] = random.pick([0.5, 1, 2]);
        break;
      case "link":
        patch[key] = random.pick(LINKS);
        break;
      case "custom":
        patch[key] = random.pick(["x", "y"]);
        break;
      default:
        patch[key] = true;
    }
  }
  return patch as TextStylePatch;
};

const randomStyle = (random: Random): TextRunStyle =>
  refClean(randomPatch(random) as Style) as TextRunStyle;

// -----------------------------------------------------------------------------

describe("text style range operations", () => {
  it("match a per-character reference model (seeded fuzz)", () => {
    const random = createRandom(0x5eed);
    let text = "";
    let styles: TextStyles | null = null;
    let model: Style[] = [];

    const check = () => {
      assertCanonical(styles, text);
      const actual = expand(styles, text.length);
      for (let i = 0; i < text.length; i++) {
        if (!sameStyle(actual[i], model[i])) {
          throw new Error(
            `style mismatch at ${i} in ${JSON.stringify(text)}: ` +
              `${JSON.stringify(actual[i])} vs ${JSON.stringify(model[i])}`,
          );
        }
      }
    };

    for (let step = 0; step < 10_000; step++) {
      if (text.length > 60) {
        // keep the text short so the per-char checks stay fast
        const edit = { start: 0, end: text.length, insert: "" };
        styles = applyTextEdit(styles, text, "", edit, {});
        text = "";
        model = [];
        check();
      }
      const op = random.next();

      if (op < 0.45) {
        // text edit, usually with the inherited style
        const [start, end] = randomSpan(random, text);
        const insert = randomText(random, 3);
        const edit = { start, end, insert };
        const next = applyEditToText(text, edit);

        const inherited = getInsertStyle(styles, text, edit);
        const refInherited = refInsertStyle(model, text, edit);
        expect(sameStyle(inherited as Style, refInherited)).toBe(true);

        const insertStyle =
          random.next() < 0.7 ? inherited : randomStyle(random);
        styles = applyTextEdit(styles, text, next, edit, insertStyle);

        const inserted = Array.from(
          { length: insert.length },
          () => insertStyle as Style,
        );
        model = refSnap(
          [...model.slice(0, start), ...inserted, ...model.slice(end)],
          next,
        );
        text = next;
      } else if (op < 0.85) {
        const [start, end] = randomSpan(random, text);
        const patch = randomPatch(random);
        styles = setRangeStyle(styles, text, start, end, patch);
        model = model.map((style, i) =>
          i >= start && i < end ? refClean({ ...style, ...patch }) : style,
        );
        model = refSnap(model, text);
      } else {
        // normalize: a no-op on canonical input, and equal for any
        // equivalent representation (per-character pieces, shuffled)
        expect(normalizeTextStyles(styles ?? [], text, styles)).toBe(styles);
        const pieces = model
          .map((style, i) => ({ ...style, start: i, end: i + 1 }))
          .filter((piece) => Object.keys(piece).length > 2);
        for (let i = pieces.length - 1; i > 0; i--) {
          const j = random.int(0, i);
          [pieces[i], pieces[j]] = [pieces[j], pieces[i]];
        }
        const renormalized = normalizeTextStyles(pieces, text);
        expect(renormalized).toEqual(styles);
        expect(
          normalizeTextStyles(renormalized ?? [], text, renormalized),
        ).toBe(renormalized);
      }

      check();

      // queries against the model
      if (step % 10 === 0 && text.length) {
        const offset = random.int(0, text.length - 1);
        expect(
          sameStyle(getStyleAt(styles, offset) as Style, model[offset]),
        ).toBe(true);
        const [start, end] = randomSpan(random, text);
        const chars: Style[] = [];
        for (let i = start; i < end; i++) {
          if (text[i] !== "\n") {
            chars.push(model[i]);
          }
        }
        if (chars.length) {
          const bolds = new Set(chars.map((style) => style.bold === true));
          expect(getToggleState(styles, text, start, end, "bold")).toBe(
            bolds.size > 1 ? "mixed" : bolds.has(true) ? "on" : "off",
          );
          const colors = new Set(chars.map((style) => style.color));
          expect(getValueState(styles, text, start, end, "color")).toEqual(
            colors.size > 1
              ? { mixed: true }
              : { mixed: false, value: colors.values().next().value },
          );
        }
        // slicing at a cut and concatenating again is lossless
        const cut = random.pick([...getGraphemeBoundaries(text)]);
        expect(
          concatTextStyles(
            sliceTextStyles(styles, 0, cut),
            cut,
            sliceTextStyles(styles, cut, text.length),
          ),
        ).toEqual(styles);
      }
    }
  }, 30_000);

  describe("inheritance", () => {
    const text = "hello world";
    const bold: TextStyles = [{ start: 6, end: 11, bold: true }];

    const type = (s: TextStyles, prev: string, at: number, insert: string) => {
      const edit = { start: at, end: at, insert };
      return applyTextEdit(
        s,
        prev,
        applyEditToText(prev, edit),
        edit,
        getInsertStyle(s, prev, edit),
      );
    };

    it("does not extend a range when typing at its start", () => {
      expect(
        getInsertStyle(bold, text, { start: 6, end: 6, insert: "x" }),
      ).toEqual({});
      expect(type(bold, text, 6, "x")).toEqual([
        { start: 7, end: 12, bold: true },
      ]);
    });

    it("extends a range when typing in its middle or at its end", () => {
      expect(type(bold, text, 8, "x")).toEqual([
        { start: 6, end: 12, bold: true },
      ]);
      expect(type(bold, text, 11, "xy")).toEqual([
        { start: 6, end: 13, bold: true },
      ]);
    });

    it("takes the next character's style at a line start", () => {
      const lines = "ab\ncd";
      const s: TextStyles = [{ start: 3, end: 5, italic: true }];
      expect(
        getInsertStyle(s, lines, { start: 3, end: 3, insert: "x" }),
      ).toEqual({ italic: true });
      expect(type(s, lines, 3, "x")).toEqual([
        { start: 3, end: 6, italic: true },
      ]);
      // at the very start of the text, too
      const first: TextStyles = [{ start: 0, end: 2, italic: true }];
      expect(type(first, "ab", 0, "x")).toEqual([
        { start: 0, end: 3, italic: true },
      ]);
      // after the last "\n", with nothing after it: unstyled "\n"
      expect(
        getInsertStyle(s, "cd\n", { start: 3, end: 3, insert: "x" }),
      ).toEqual({});
    });

    it("takes the final newline's style on the empty last line", () => {
      // bold, then Enter at the end: the "\n" inherits bold, and so does
      // what's typed on the new line (as the layout sizes that line)
      const typed = type([{ start: 0, end: 3, bold: true }], "abc", 3, "\n")!;
      expect(typed).toEqual([{ start: 0, end: 4, bold: true }]);
      expect(
        getInsertStyle(typed, "abc\n", { start: 4, end: 4, insert: "d" }),
      ).toEqual({ bold: true });
      expect(getToggleState(typed, "abc\n", 4, 4, "bold")).toBe("on");
      expect(type(typed, "abc\n", 4, "d")).toEqual([
        { start: 0, end: 5, bold: true },
      ]);

      const scaled: TextStyles = [{ start: 0, end: 4, fontScale: 2 }];
      expect(getValueState(scaled, "abc\n", 4, 4, "fontScale")).toEqual({
        mixed: false,
        value: 2,
      });
      // a link still doesn't carry past its end
      const linked: TextStyles = [
        { start: 0, end: 4, bold: true, link: "https://a.example" },
      ];
      expect(
        getInsertStyle(linked, "abc\n", { start: 4, end: 4, insert: "d" }),
      ).toEqual({ bold: true });
    });

    it("takes the first replaced character's style on a replacement", () => {
      expect(
        getInsertStyle(bold, text, { start: 6, end: 8, insert: "W" }),
      ).toEqual({ bold: true });
      expect(
        getInsertStyle(bold, text, { start: 4, end: 8, insert: "W" }),
      ).toEqual({});
    });

    it("does not extend a link at its end", () => {
      const linked: TextStyles = [
        { start: 0, end: 5, bold: true, link: "https://a.example" },
      ];
      expect(
        getInsertStyle(linked, text, { start: 5, end: 5, insert: "x" }),
      ).toEqual({ bold: true });
      expect(
        getInsertStyle(linked, text, { start: 3, end: 3, insert: "x" }),
      ).toEqual({ bold: true, link: "https://a.example" });
    });

    it("splits a range around a caret insert with another style", () => {
      const edit = { start: 8, end: 8, insert: "x" };
      expect(
        applyTextEdit(bold, text, applyEditToText(text, edit), edit, {}),
      ).toEqual([
        { start: 6, end: 8, bold: true },
        { start: 9, end: 12, bold: true },
      ]);
    });

    it("returns the same reference when an edit leaves the ranges alone", () => {
      const edit = { start: 0, end: 0, insert: "" };
      expect(applyTextEdit(bold, text, text, edit, {})).toBe(bold);
      const after = { start: 11, end: 11, insert: "!" };
      expect(applyTextEdit(bold, text, `${text}!`, after, {})).toBe(bold);
    });
  });

  describe("normalizeTextStyles", () => {
    const text = "hello world";

    it("sanitizes garbage", () => {
      expect(normalizeTextStyles("bold" as any, text)).toBe(null);
      expect(
        normalizeTextStyles(
          [
            "bold",
            null,
            [1, 2],
            { start: NaN, end: 3, bold: true },
            { start: 5, end: 2, bold: true },
            { start: "0", end: 3, bold: true },
            { start: 0, end: 3, color: { r: 1 } },
            { start: 0, end: 3, bold: "yes", italic: false },
          ],
          text,
        ),
      ).toBe(null);
    });

    it("clamps, truncates and type-checks", () => {
      expect(
        normalizeTextStyles(
          [
            { start: -4, end: 2.7, bold: true },
            { start: 9.2, end: 400, color: "#f00", highlight: "" },
            { start: 4, end: 6, fontScale: 10 },
            { start: 6, end: 7, fontScale: 0.12345 },
            { start: 7, end: 8, fontScale: 1.0004 },
          ],
          text,
        ),
      ).toEqual([
        { start: 0, end: 2, bold: true },
        { start: 4, end: 6, fontScale: 4 },
        { start: 6, end: 7, fontScale: 0.25 },
        { start: 9, end: 11, color: "#f00" },
      ]);
      expect(
        normalizeTextStyles(
          [{ start: 0, end: 2, color: "x".repeat(65) }],
          text,
        ),
      ).toBe(null);
    });

    it("keeps colors only as plain CSS colors, never more declarations", () => {
      const colorOf = (color: string) =>
        normalizeTextStyles([{ start: 0, end: 2, color }], text)?.[0]?.color;
      for (const color of [
        "#1971c2",
        "#FFEC9980",
        "red",
        "transparent",
        "rgb(25, 113, 194)",
        "rgba(25 113 194 / 50%)",
        "hsl(210deg, 77%, 43%)",
        "oklch(0.6 0.15 250)",
      ]) {
        expect(colorOf(color)).toBe(color);
      }
      for (const color of [
        "red;background-image:url(//evil.example/x)",
        "red; position: fixed",
        "url(//evil.example/x)",
        'red" onmouseover="x',
        "rgb(1,2,3);color:red",
        "var(--x)",
        "expression(alert(1))",
        "red !important",
      ]) {
        expect(colorOf(color)).toBe(undefined);
      }
      expect(
        normalizeTextStyles(
          [{ start: 0, end: 2, highlight: "red;background:url(x)" }],
          text,
        ),
      ).toBe(null);
    });

    it("keeps safe links and drops unsafe ones", () => {
      expect(
        normalizeTextStyles(
          [
            { start: 0, end: 2, link: " https://a.example " },
            // eslint-disable-next-line no-script-url
            { start: 3, end: 5, link: "javascript:alert(1)" },
          ],
          text,
        ),
      ).toEqual([{ start: 0, end: 2, link: "https://a.example" }]);
    });

    it("keeps unknown keys and counts them for equality", () => {
      expect(
        normalizeTextStyles(
          [
            { start: 0, end: 2, bold: true, future: 1 },
            { start: 2, end: 4, bold: true },
          ],
          text,
        ),
      ).toEqual([
        { start: 0, end: 2, bold: true, future: 1 },
        { start: 2, end: 4, bold: true },
      ]);
    });

    it("keeps at most 8 unknown keys, each with a small value", () => {
      const raw: Style[] = [
        {
          start: 0,
          end: 2,
          big: "x".repeat(300),
          small: "y",
          [`k${"e".repeat(40)}`]: 1,
        },
      ];
      for (let i = 0; i < 12; i++) {
        raw.push({ start: 2, end: 4, [`f${i}`]: i });
      }
      const result = normalizeTextStyles(raw, text)!;
      expect(result[0]).toEqual({ start: 0, end: 2, small: "y" });
      expect(Object.keys(styleOf(result[1]))).toEqual([
        "f0",
        "f1",
        "f2",
        "f3",
        "f4",
        "f5",
        "f6",
      ]);
    });

    it("stays small and fast on many nested ranges (hostile input)", () => {
      const long = "x".repeat(4000);
      // nested, each with an unknown key of its own: every key was copied
      // into every segment inside it
      const nested: Style[] = [];
      for (let i = 0; i < 1000; i++) {
        nested.push({ start: i, end: long.length - i, [`u${i}`]: 1 });
      }
      const size = JSON.stringify(nested).length;
      expect(
        JSON.stringify(normalizeTextStyles(nested, long)).length,
      ).toBeLessThan(size * 10);

      // nested, each a color of its own: every range swept every segment
      const longer = "x".repeat(40001);
      const colors: Style[] = [];
      for (let i = 0; i < 20000; i++) {
        colors.push({
          start: i,
          end: longer.length - i,
          color: `#${i.toString(16).padStart(6, "0")}`,
        });
      }
      const started = performance.now();
      const result = normalizeTextStyles(colors, longer)!;
      expect(performance.now() - started).toBeLessThan(1000);
      expect(result).toHaveLength(39999);
      expect(result[0]).toEqual({ start: 0, end: 1, color: "#000000" });
      expect(result[19999]).toEqual({
        start: 19999,
        end: 20002,
        color: "#004e1f",
      });
    });

    it("ignores __proto__ keys", () => {
      const raw = JSON.parse(
        '[{"start":0,"end":2,"bold":true,"__proto__":{"polluted":true}}]',
      );
      const result = normalizeTextStyles(raw, text)!;
      expect(result).toEqual([{ start: 0, end: 2, bold: true }]);
      expect(Object.getPrototypeOf(result[0])).toBe(Object.prototype);
      expect(({} as any).polluted).toBe(undefined);
    });

    it("resolves overlaps (later wins per key) and merges equal neighbours", () => {
      expect(
        normalizeTextStyles(
          [
            { start: 0, end: 6, bold: true, color: "#f00" },
            { start: 3, end: 9, color: "#00f" },
            { start: 9, end: 11, color: "#00f" },
          ],
          text,
        ),
      ).toEqual([
        { start: 0, end: 3, bold: true, color: "#f00" },
        { start: 3, end: 6, bold: true, color: "#00f" },
        { start: 6, end: 11, color: "#00f" },
      ]);
    });

    it("snaps boundaries forward to graphemes", () => {
      const family = "\u{1F468}‍\u{1F469}‍\u{1F467}";
      const emoji = `a${family}b`;
      expect(
        normalizeTextStyles(
          [
            { start: 0, end: 2, bold: true },
            { start: 3, end: emoji.length, italic: true },
          ],
          emoji,
        ),
      ).toEqual([
        { start: 0, end: 1 + family.length, bold: true },
        { start: 1 + family.length, end: emoji.length, italic: true },
      ]);
    });

    it("returns prev when equal, null when empty", () => {
      const prev: TextStyles = [{ start: 0, end: 2, bold: true }];
      expect(
        normalizeTextStyles([{ bold: true, end: 2, start: 0 }], text, prev),
      ).toBe(prev);
      expect(normalizeTextStyles([], text, prev)).toBe(null);
      expect(normalizeTextStyles([], text, [])).toBe(null);
    });
  });

  describe("setRangeStyle", () => {
    const text = "hello world";

    it("sets and removes keys over a span", () => {
      const bold = setRangeStyle(null, text, 0, 5, { bold: true });
      expect(bold).toEqual([{ start: 0, end: 5, bold: true }]);
      const mixed = setRangeStyle(bold, text, 3, 8, { italic: true });
      expect(mixed).toEqual([
        { start: 0, end: 3, bold: true },
        { start: 3, end: 5, bold: true, italic: true },
        { start: 5, end: 8, italic: true },
      ]);
      expect(
        setRangeStyle(mixed, text, 0, 11, { bold: null, italic: null }),
      ).toBe(null);
      expect(setRangeStyle(bold, text, 0, 5, { fontScale: 1 })).toBe(bold);
    });

    it("returns the same reference when nothing changes", () => {
      const bold: TextStyles = [{ start: 0, end: 5, bold: true }];
      expect(setRangeStyle(bold, text, 1, 4, { bold: true })).toBe(bold);
      expect(setRangeStyle(bold, text, 6, 9, { bold: null })).toBe(bold);
      expect(setRangeStyle(bold, text, 3, 3, { italic: true })).toBe(bold);
    });
  });

  describe("queries", () => {
    const text = "ab\ncd";

    it("ignores line breaks in toggle and value states", () => {
      const s: TextStyles = [
        { start: 0, end: 2, bold: true, color: "#f00" },
        { start: 3, end: 5, bold: true, color: "#f00" },
      ];
      expect(getToggleState(s, text, 0, 5, "bold")).toBe("on");
      expect(getValueState(s, text, 0, 5, "color")).toEqual({
        mixed: false,
        value: "#f00",
      });
      expect(getToggleState(s, text, 1, 4, "italic")).toBe("off");
      expect(getToggleState(s, "abcd", 1, 4, "bold")).toBe("mixed");
      expect(getValueState(s, "abcd", 1, 4, "color")).toEqual({ mixed: true });
    });

    it("reports the insert style for a collapsed or all-newline range", () => {
      const s: TextStyles = [{ start: 0, end: 2, bold: true }];
      expect(getToggleState(s, text, 2, 2, "bold")).toBe("on");
      expect(getToggleState(s, text, 2, 3, "bold")).toBe("on");
      expect(getToggleState(s, text, 3, 3, "bold")).toBe("off");
      expect(getValueState(s, text, 3, 3, "color")).toEqual({
        mixed: false,
        value: undefined,
      });
    });

    it("reports the inks a range shows: its color, else the stroke", () => {
      const s: TextStyles = [
        { start: 0, end: 2, color: "#f00" },
        { start: 3, end: 4, color: "#00f" },
      ];
      expect(getRangeInks(s, text, 0, 2, "#000")).toEqual(new Set(["#f00"]));
      expect(getRangeInks(s, text, 0, 5, "#000")).toEqual(
        new Set(["#f00", "#00f", "#000"]),
      );
      // an uncolored character in the stroke's color is the same ink
      expect(getRangeInks(s, text, 1, 3, "#f00")).toEqual(new Set(["#f00"]));
      expect(getRangeInks(null, text, 0, 5, "#000")).toEqual(new Set(["#000"]));
      // no character other than line breaks: no ink
      expect(getRangeInks(s, text, 2, 3, "#000")).toEqual(new Set());
      expect(getRangeInks(s, text, 1, 1, "#000")).toEqual(new Set());
    });

    it("finds the smallest and largest scale of a range, ignoring line breaks", () => {
      const text = "ab\ncd";
      const s: TextStyles = [
        { start: 0, end: 1, fontScale: 2 },
        { start: 2, end: 3, fontScale: 4 },
        { start: 3, end: 4, fontScale: 0.5 },
      ];
      expect(getFontScaleExtent(s, text, 0, 5)).toEqual({ min: 0.5, max: 2 });
      expect(getFontScaleExtent(s, text, 0, 2)).toEqual({ min: 1, max: 2 });
      expect(getFontScaleExtent(null, text, 0, 5)).toEqual({ min: 1, max: 1 });
      // collapsed, or only a line break: the scale typing there would get
      expect(getFontScaleExtent(s, text, 1, 1)).toEqual({ min: 2, max: 2 });
      expect(getFontScaleExtent(s, text, 2, 3)).toEqual({ min: 1, max: 1 });
    });

    it("counts the scale of a line break that sizes an empty line", () => {
      // the "\n" at 3 ends the empty line, which it sizes (§5.6)
      const text = "ab\n\ncd";
      const s: TextStyles = [{ start: 3, end: 4, fontScale: 1.8 }];
      expect(getFontScaleExtent(s, text, 1, 5)).toEqual({ min: 1, max: 1.8 });
      expect(getValueState(s, text, 1, 5, "fontScale")).toEqual({
        mixed: true,
      });
      expect(getFontScaleExtent(s, text, 2, 4)).toEqual({ min: 1.8, max: 1.8 });
      expect(getValueState(s, text, 2, 4, "fontScale")).toEqual({
        mixed: false,
        value: 1.8,
      });
      // a "\n" at the start, or at the end (it sizes the last empty line)
      const edges: TextStyles = [
        { start: 0, end: 1, fontScale: 2 },
        { start: 3, end: 4, fontScale: 3 },
      ];
      expect(getFontScaleExtent(edges, "\nab\n", 0, 4)).toEqual({
        min: 1,
        max: 3,
      });
      expect(getFontScaleExtent(edges, "\nab\n", 0, 1)).toEqual({
        min: 2,
        max: 2,
      });
      // other keys still skip every line break
      expect(
        getToggleState([{ start: 3, end: 4, bold: true }], text, 1, 5, "bold"),
      ).toBe("off");
    });

    it("finds the max font scale with a floor of 1", () => {
      expect(getMaxFontScale(null)).toBe(1);
      expect(getMaxFontScale([{ start: 0, end: 1, fontScale: 0.5 }])).toBe(1);
      expect(
        getMaxFontScale([
          { start: 0, end: 1, fontScale: 2 },
          { start: 1, end: 2, fontScale: 3 },
        ]),
      ).toBe(3);
    });

    it("slices and concatenates", () => {
      const s: TextStyles = [
        { start: 0, end: 3, bold: true },
        { start: 3, end: 5, italic: true },
      ];
      expect(sliceTextStyles(s, 0, 5)).toBe(s);
      expect(sliceTextStyles(s, 2, 4)).toEqual([
        { start: 0, end: 1, bold: true },
        { start: 1, end: 2, italic: true },
      ]);
      expect(sliceTextStyles(s, 5, 9)).toBe(null);
      expect(
        concatTextStyles([{ start: 0, end: 2, bold: true }], 2, [
          { start: 0, end: 1, bold: true },
        ]),
      ).toEqual([{ start: 0, end: 3, bold: true }]);
      expect(concatTextStyles(null, 4, null)).toBe(null);
    });
  });

  describe("element helpers", () => {
    const styled = (originalText: string, textStyles: TextStyles | null) =>
      ({ originalText, textStyles } as ExcalidrawTextElement);

    it("hasTextStyles treats undefined, null and [] as unstyled", () => {
      expect(hasTextStyles(undefined)).toBe(false);
      expect(hasTextStyles(null)).toBe(false);
      expect(hasTextStyles([])).toBe(false);
      expect(hasTextStyles([{ start: 0, end: 1, bold: true }])).toBe(true);
    });

    it("hasRenderableTextStyles rejects RTL and non-NFC text", () => {
      const s: TextStyles = [{ start: 0, end: 1, bold: true }];
      expect(hasRenderableTextStyles(styled("abc", s))).toBe(true);
      expect(hasRenderableTextStyles(styled("abc", null))).toBe(false);
      expect(hasRenderableTextStyles(styled("ab א", s))).toBe(false);
      expect(hasRenderableTextStyles(styled("é", s))).toBe(false);
      expect(hasRenderableTextStyles(styled("é", s))).toBe(true);
    });

    it("textStylesUpdate writes null for empty styles", () => {
      expect(textStylesUpdate([])).toEqual({ textStyles: null });
      expect(textStylesUpdate(null)).toEqual({ textStyles: null });
      const s: TextStyles = [{ start: 0, end: 1, bold: true }];
      expect(textStylesUpdate(s).textStyles).toBe(s);
    });
  });
});

describe("hasLinkInRange", () => {
  it("is true when any character of the range has a link", () => {
    const styles: TextStyles = [
      { start: 0, end: 2, bold: true },
      { start: 2, end: 4, link: "https://example.com" },
    ];
    expect(hasLinkInRange(styles, 0, 2)).toBe(false);
    expect(hasLinkInRange(styles, 0, 3)).toBe(true);
    expect(hasLinkInRange(styles, 3, 9)).toBe(true);
    expect(hasLinkInRange(styles, 4, 9)).toBe(false);
    expect(hasLinkInRange(null, 0, 9)).toBe(false);
  });
});

describe("getLinkRangeAt", () => {
  const link = "https://example.com";
  const other = "https://example.org";

  it("spans the touching ranges with the same link", () => {
    const styles: TextStyles = [
      { start: 0, end: 2, bold: true },
      { start: 2, end: 4, link },
      { start: 4, end: 6, link, bold: true },
      { start: 6, end: 8, link: other },
      { start: 9, end: 10, link },
    ];
    expect(getLinkRangeAt(styles, 1)).toBeNull();
    expect(getLinkRangeAt(styles, 2)).toEqual({ start: 2, end: 6, link });
    expect(getLinkRangeAt(styles, 5)).toEqual({ start: 2, end: 6, link });
    expect(getLinkRangeAt(styles, 6)).toEqual({
      start: 6,
      end: 8,
      link: other,
    });
    // (a gap ends a link)
    expect(getLinkRangeAt(styles, 8)).toBeNull();
    expect(getLinkRangeAt(styles, 9)).toEqual({ start: 9, end: 10, link });
    expect(getLinkRangeAt(styles, 10)).toBeNull();
    expect(getLinkRangeAt(null, 0)).toBeNull();
  });

  it("keeps only links that survive normalizeLink", () => {
    expect(
      normalizeTextStyles(
        [
          // eslint-disable-next-line no-script-url
          { start: 0, end: 1, link: "javascript:alert(1)" },
          { start: 1, end: 2, link: " https://example.com " },
        ],
        "ab",
      ),
    ).toEqual([{ start: 1, end: 2, link }]);
  });
});

describe("applyStyledTextEdit", () => {
  const apply = (
    s: TextStyles | null,
    text: string,
    edit: { start: number; end: number; insert: string },
    insertStyles: TextStyles | null,
  ) =>
    applyStyledTextEdit(
      s,
      text,
      applyEditToText(text, edit),
      edit,
      insertStyles,
    );

  it("gives the inserted text its own styles, and nothing it'd inherit", () => {
    expect(
      apply(
        [{ start: 0, end: 4, bold: true }],
        "abcd",
        { start: 2, end: 2, insert: "xyz" },
        [{ start: 1, end: 2, italic: true }],
      ),
    ).toEqual([
      { start: 0, end: 2, bold: true },
      { start: 3, end: 4, italic: true },
      { start: 5, end: 7, bold: true },
    ]);
  });

  it("replaces a span, shifting and clipping the ranges around it", () => {
    expect(
      apply(
        [
          { start: 0, end: 3, underline: true },
          { start: 4, end: 6, color: "red" },
        ],
        "abcdef",
        { start: 1, end: 5, insert: "X" },
        [{ start: 0, end: 1, underline: true }],
      ),
    ).toEqual([
      { start: 0, end: 2, underline: true },
      { start: 2, end: 3, color: "red" },
    ]);
  });

  it("clips and sanitizes the inserted styles", () => {
    expect(
      apply(null, "ab", { start: 1, end: 1, insert: "xy" }, [
        { start: -5, end: 1, fontScale: 99 },
        // eslint-disable-next-line no-script-url
        { start: 1, end: 50, link: "javascript:alert(1)", bold: true },
      ] as unknown as TextStyles),
    ).toEqual([
      { start: 1, end: 2, fontScale: 4 },
      { start: 2, end: 3, bold: true },
    ]);
  });

  it("is applyTextEdit with no style when the inserted text has none", () => {
    const s: TextStyles = [{ start: 0, end: 2, italic: true }];
    const edit = { start: 1, end: 1, insert: "z" };
    expect(apply(s, "ab", edit, null)).toEqual(
      applyTextEdit(s, "ab", "azb", edit, {}),
    );
  });
});
