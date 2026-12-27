/** Width of one line of text at a font size, as the editor measures it, in the font named
 * (Excalifont unless given). */
export type MeasureText = (
  line: string,
  fontSize: number,
  fontFamily?: string,
) => number;

/** Excalifont's and Comic Shanns' line height in the editor (`FONT_METADATA`). */
export const LINE_HEIGHT = 1.25;
export const MIN_FONT_SIZE = 10;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  bull: "•",
  rarr: "→",
  larr: "←",
  uarr: "↑",
  darr: "↓",
  harr: "↔",
  copy: "©",
  reg: "®",
  trade: "™",
  laquo: "«",
  raquo: "»",
  lsaquo: "‹",
  rsaquo: "›",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  middot: "·",
  times: "×",
  divide: "÷",
  plusmn: "±",
  deg: "°",
  micro: "µ",
  para: "¶",
  sect: "§",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  le: "≤",
  ge: "≥",
  ne: "≠",
  infin: "∞",
  check: "✓",
};

const decodeEntities = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const code =
        entity[1] === "x" || entity[1] === "X"
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    const name = entity.toLowerCase();
    return Object.hasOwn(ENTITIES, name) ? ENTITIES[name]! : match;
  });

/**
 * A draw.io label (`html=1` labels are HTML) as plain text. String-based on
 * purpose: nothing is parsed into a live document, and it runs the same in the
 * browser and on the server.
 */
export const labelToText = (
  value: string | null | undefined,
  isHtml: boolean,
) => {
  if (!value) {
    return "";
  }
  if (!isHtml) {
    return value.trim();
  }
  const text = value
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    // a block's trailing <br> doesn't add a line in the browser either
    .replace(/<br\s*\/?>(\s*<\/(div|p|li|h[1-6])>)/gi, "$1")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (_, items: string) => {
      let n = 0;
      return `\n${items.replace(/<li[^>]*>/gi, () => `\n${++n}. `)}`;
    })
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<(div|p|h[1-6]|tr|ul|ol|table)[^>]*>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<[^>]*>/g, "");
  return decodeEntities(text)
    .replace(/[ \t ]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

/** Greedy word wrap; a word wider than the line is broken by characters. */
export const wrapText = (
  text: string,
  maxWidth: number,
  fontSize: number,
  measure: MeasureText,
) => {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate, fontSize) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) {
        lines.push(line);
      }
      line = "";
      for (const char of word) {
        if (line && measure(line + char, fontSize) > maxWidth) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
};

export type FittedText = {
  fontSize: number;
  lines: string[];
  width: number;
  height: number;
  /** the font size had to shrink below the original */
  shrunk: boolean;
};

const measureLines = (
  lines: string[],
  fontSize: number,
  measure: MeasureText,
) => ({
  width: Math.max(0, ...lines.map((line) => measure(line, fontSize))),
  height: lines.length * fontSize * LINE_HEIGHT,
});

/**
 * Lays text out in a box at the largest font size, at most `fontSize`, where it
 * fits: wrapped to the width when `wrap`, otherwise one line per newline.
 * Excalifont is wider than the fonts draw.io labels were sized for, so a label
 * that fit its shape in draw.io often needs a smaller size to fit the same box.
 */
export const fitText = (
  text: string,
  box: { width: number; height: number },
  fontSize: number,
  wrap: boolean,
  measure: MeasureText,
  minFontSize = MIN_FONT_SIZE,
): FittedText => {
  const original = Math.max(fontSize, 1);
  const layout = (size: number) => {
    const lines = wrap
      ? wrapText(text, box.width, size, measure)
      : text.split("\n");
    return {
      fontSize: size,
      lines,
      ...measureLines(lines, size, measure),
      shrunk: size < original,
    };
  };
  // the largest size that breaks no word, else the largest that fits at all
  for (const wholeWords of wrap ? [true, false] : [false]) {
    for (
      let size = original;
      ;
      size = Math.max(minFontSize, Math.floor(size * 0.92))
    ) {
      const laid = layout(size);
      const wordsFit =
        !wholeWords ||
        text
          .split(/\s+/)
          .every((word) => measure(word, size) <= box.width + 0.5);
      if (
        wordsFit &&
        laid.width <= box.width + 0.5 &&
        laid.height <= box.height + 0.5
      ) {
        return laid;
      }
      if (size <= minFontSize) {
        break;
      }
    }
  }
  return layout(Math.min(original, minFontSize));
};

/** Text laid out at its own size with no box to fit (labels outside shapes). */
export const layoutText = (
  text: string,
  fontSize: number,
  measure: MeasureText,
  maxWidth?: number,
) => {
  const lines = maxWidth
    ? wrapText(text, maxWidth, fontSize, measure)
    : text.split("\n");
  return { fontSize, lines, ...measureLines(lines, fontSize, measure) };
};
