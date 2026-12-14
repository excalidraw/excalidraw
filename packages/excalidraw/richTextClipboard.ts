/**
 * Rich text on the clipboard (Tier 6, §13): what a copy from the text editor
 * writes besides `text/plain` (our own MIME type, and HTML for other apps),
 * and what a paste makes of them: `{ text, textStyles }`, the text as it's
 * stored with its ranges over it. HTML is only ever read here, from an inert
 * document, never put into the page, and never stored.
 */
import {
  MIME_TYPES,
  normalizeEOL,
  toSafeTextLinkHref,
} from "@excalidraw/common";
import {
  hasTextStyles,
  isSafeTextStyleColor,
  normalizeStyledText,
  normalizeText,
  normalizeTextStyles,
  sliceTextStyles,
} from "@excalidraw/element";

import type {
  TextRunStyle,
  TextStyleRange,
  TextStyles,
} from "@excalidraw/element/types";

/** a text with its range styles, as a paste inserts it */
export type RichClipboardText = {
  text: string;
  textStyles: TextStyles | null;
};

// -----------------------------------------------------------------------------
// our own MIME type
// -----------------------------------------------------------------------------

export const serializeRichClipboardText = (
  text: string,
  textStyles: TextStyles | null | undefined,
) =>
  JSON.stringify({
    text,
    textStyles: hasTextStyles(textStyles) ? textStyles : null,
  });

/**
 * `text` with `rawStyles` (ranges over it, from anywhere) sanitized and
 * normalized as restore does them, then both brought to the form the editor
 * works in: line breaks, tabs, NFC once styled (I4).
 */
const toRichClipboardText = (
  text: string,
  rawStyles: readonly unknown[] | null,
): RichClipboardText => {
  const textStyles = rawStyles ? normalizeTextStyles(rawStyles, text) : null;
  return textStyles
    ? normalizeStyledText(text, textStyles)
    : { text: normalizeText(text), textStyles: null };
};

/** our own MIME type's data, or null when it isn't any */
export const parseRichClipboardJSON = (
  json: string,
): RichClipboardText | null => {
  try {
    const data = JSON.parse(json);
    if (!data || typeof data !== "object" || typeof data.text !== "string") {
      return null;
    }
    return toRichClipboardText(
      data.text,
      Array.isArray(data.textStyles) ? data.textStyles : null,
    );
  } catch {
    return null;
  }
};

// -----------------------------------------------------------------------------
// writing HTML
// -----------------------------------------------------------------------------

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const escapeHTML = (text: string) =>
  text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);

const pieceToHTML = (text: string, style: TextRunStyle) => {
  let html = escapeHTML(text).replace(/\n/g, "<br>");
  if (style.strikethrough) {
    html = `<s>${html}</s>`;
  }
  if (style.underline) {
    html = `<u>${html}</u>`;
  }
  if (style.italic) {
    html = `<i>${html}</i>`;
  }
  if (style.bold) {
    html = `<b>${html}</b>`;
  }
  const css: string[] = [];
  // (a color goes into a `style` attribute: nothing that could end it)
  if (isSafeTextStyleColor(style.color)) {
    css.push(`color: ${style.color}`);
  }
  if (isSafeTextStyleColor(style.highlight)) {
    css.push(`background-color: ${style.highlight}`);
  }
  if (
    typeof style.fontScale === "number" &&
    Number.isFinite(style.fontScale) &&
    style.fontScale !== 1
  ) {
    css.push(`font-size: ${style.fontScale}em`);
  }
  if (css.length) {
    html = `<span style="${escapeHTML(css.join("; "))}">${html}</span>`;
  }
  // (only http(s) and mailto links are ever written)
  const href = style.link ? toSafeTextLinkHref(style.link) : null;
  if (href) {
    html = `<a href="${escapeHTML(href)}">${html}</a>`;
  }
  return html;
};

/**
 * The text as HTML, for other apps: every piece of one style escaped and
 * wrapped in `<b>`, `<i>`, `<u>`, `<s>`, a `<span style>` (color, highlight,
 * size relative to the text's) and an `<a href>` (safe links only); line
 * breaks as `<br>`, spaces kept (`pre-wrap`).
 */
export const richTextToHTML = (
  text: string,
  textStyles: TextStyles | null | undefined,
) => {
  let html = "";
  let offset = 0;
  const emitPlain = (to: number) => {
    if (to > offset) {
      html += pieceToHTML(text.slice(offset, to), {});
      offset = to;
    }
  };
  for (const range of textStyles ?? []) {
    const start = Math.max(range.start, offset);
    const end = Math.min(range.end, text.length);
    if (start >= end) {
      continue;
    }
    emitPlain(start);
    const { start: _start, end: _end, ...style } = range;
    html += pieceToHTML(text.slice(start, end), style);
    offset = end;
  }
  emitPlain(text.length);
  return `<meta charset="utf-8"><div style="white-space: pre-wrap;">${html}</div>`;
};

/**
 * What a copy of `text[start, end)` writes: its plain text, and when that
 * part is styled, our own MIME type (the text and its ranges) and HTML too.
 * (Unstyled text is copied as before: plain text only.)
 */
export const getRichTextClipboardData = (
  text: string,
  textStyles: TextStyles | null | undefined,
  start: number,
  end: number,
): Record<string, string> => {
  const slice = text.slice(start, end);
  const styles = sliceTextStyles(textStyles, start, end);
  if (!hasTextStyles(styles)) {
    return { [MIME_TYPES.text]: slice };
  }
  return {
    [MIME_TYPES.text]: slice,
    [MIME_TYPES.excalidrawRichText]: serializeRichClipboardText(slice, styles),
    [MIME_TYPES.html]: richTextToHTML(slice, styles),
  };
};

// -----------------------------------------------------------------------------
// reading HTML
// -----------------------------------------------------------------------------

/** never read: no text of theirs is the document's */
const SKIPPED_ELEMENTS = new Set([
  "script",
  "style",
  "head",
  "title",
  "meta",
  "link",
  "template",
  "noscript",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "canvas",
  "video",
  "audio",
  "img",
  "input",
  "select",
  "textarea",
  "button",
  "xml",
]);

/** what starts and ends a line of its own */
const BLOCK_ELEMENTS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "center",
  "dd",
  "details",
  "dialog",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "summary",
  "table",
  "caption",
  "tr",
  "ul",
]);

/** the browsers' default heading sizes, relative to the text's */
const HEADING_SCALES: Record<string, number> = {
  h1: 2,
  h2: 1.5,
  h3: 1.17,
  h4: 1,
  h5: 0.83,
  h6: 0.67,
};

/** CSS's size keywords (and `<font size>`), relative to the text's */
const FONT_SIZE_KEYWORDS: Record<string, number> = {
  "xx-small": 0.5625,
  "x-small": 0.625,
  small: 0.8125,
  medium: 1,
  large: 1.125,
  "x-large": 1.5,
  "xx-large": 2,
  "xxx-large": 3,
  smaller: 0.833,
  larger: 1.2,
};

const FONT_TAG_SIZES = [0.625, 0.8125, 1, 1.125, 1.5, 2, 3];

/** how deep the walk goes: anything deeper is read as plain text */
const MAX_DEPTH = 512;

/**
 * The deepest a pasted list item is indented (four spaces a level): the
 * level the HTML gives (`aria-level`, Word's `mso-list: … levelN`, the
 * nesting) is capped, as a page can ask for any number without showing it
 */
const MAX_LIST_LEVEL = 8;

/**
 * A font size: in px when the HTML says so (`px`, `pt`, `rem`), else as a
 * factor of the text's own size, which isn't known until all of it is read.
 */
type FontSize = { px: number } | { factor: number };

/** the style the text inside an element gets (inherited down the tree) */
type Context = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  color: string | null;
  highlight: string | null;
  link: string | null;
  size: FontSize;
  /** `white-space`: whether spaces and line breaks are kept */
  whiteSpace: "collapse" | "pre" | "pre-line";
};

/** a piece of the text read, with its style (the size not resolved yet) */
type Run = {
  start: number;
  end: number;
  style: Omit<TextRunStyle, "fontScale">;
  size: FontSize;
  /** the style and size, for merging equal neighbours */
  key: string;
};

/** `style="…"` as declarations (the last one of a property wins) */
const parseStyleAttribute = (style: string | null) => {
  const declarations = new Map<string, string>();
  if (!style) {
    return declarations;
  }
  // (a `;` inside quotes or parentheses doesn't end a declaration)
  let current = "";
  let quote: string | null = null;
  let parens = 0;
  const flush = () => {
    const colon = current.indexOf(":");
    if (colon > 0) {
      const property = current.slice(0, colon).trim().toLowerCase();
      const value = current
        .slice(colon + 1)
        .replace(/!important\s*$/i, "")
        .trim();
      if (property && value) {
        declarations.set(property, value);
      }
    }
    current = "";
  };
  for (const char of style) {
    if (quote) {
      if (char === quote) {
        quote = null;
      }
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "(") {
      parens++;
    } else if (char === ")") {
      parens = Math.max(0, parens - 1);
    } else if (char === ";" && parens === 0) {
      flush();
      continue;
    }
    current += char;
  }
  flush();
  return declarations;
};

const parseFontWeight = (value: string): boolean | null => {
  const weight = value.trim().toLowerCase();
  if (weight === "bold" || weight === "bolder") {
    return true;
  }
  if (weight === "normal" || weight === "lighter") {
    return false;
  }
  const number = Number(weight);
  return Number.isFinite(number) && weight !== "" ? number >= 600 : null;
};

const parseFontStyle = (value: string): boolean | null => {
  const style = value.trim().toLowerCase();
  if (style.startsWith("italic") || style.startsWith("oblique")) {
    return true;
  }
  return style === "normal" ? false : null;
};

/** a `font-size` against the size around it */
const parseFontSize = (value: string, around: FontSize): FontSize | null => {
  const size = value.trim().toLowerCase();
  if (size in FONT_SIZE_KEYWORDS) {
    const factor = FONT_SIZE_KEYWORDS[size];
    return "px" in around
      ? { px: around.px * factor }
      : { factor: around.factor * factor };
  }
  const match = /^(\d*\.?\d+)(px|pt|rem|em|%)?$/.exec(size);
  if (!match) {
    return null;
  }
  const number = parseFloat(match[1]);
  if (!(number > 0)) {
    return null;
  }
  switch (match[2]) {
    case "pt":
      return { px: (number * 4) / 3 };
    case "rem":
      return { px: number * 16 };
    case "em":
    case "%": {
      const factor = match[2] === "%" ? number / 100 : number;
      return "px" in around
        ? { px: around.px * factor }
        : { factor: around.factor * factor };
    }
    default:
      // (px, or a unitless number some apps write)
      return { px: number };
  }
};

const toHex = (channel: number) =>
  Math.max(0, Math.min(255, Math.round(channel)))
    .toString(16)
    .padStart(2, "0");

/** an `rgb()` / `rgba()` color's channels and alpha, else null */
const parseRGB = (color: string) => {
  const match = /^rgba?\(\s*([^)]*)\)$/i.exec(color);
  if (!match) {
    return null;
  }
  const parts = match[1].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) {
    return null;
  }
  const channels = parts
    .slice(0, 3)
    .map((part) =>
      part.endsWith("%") ? (parseFloat(part) / 100) * 255 : parseFloat(part),
    );
  const alpha =
    parts.length === 4
      ? parts[3].endsWith("%")
        ? parseFloat(parts[3]) / 100
        : parseFloat(parts[3])
      : 1;
  if ([...channels, alpha].some((value) => !Number.isFinite(value))) {
    return null;
  }
  return { channels, alpha };
};

/** a pasted color as we store it (hex where we can), or null */
const normalizeColor = (value: string): string | null => {
  const color = value.trim().toLowerCase();
  if (
    !color ||
    color.length > 64 ||
    ["inherit", "initial", "unset", "revert", "currentcolor", "none"].includes(
      color,
    )
  ) {
    return null;
  }
  const rgb = parseRGB(color);
  if (rgb) {
    if (rgb.alpha <= 0) {
      return "transparent";
    }
    const hex = `#${rgb.channels.map(toHex).join("")}`;
    return rgb.alpha < 1 ? `${hex}${toHex(rgb.alpha * 255)}` : hex;
  }
  return isSafeTextStyleColor(color) ? color : null;
};

/** the channels of a hex color, else null */
const getHexChannels = (color: string) => {
  const match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(color);
  if (!match) {
    return null;
  }
  let hex = match[1];
  if (hex.length <= 4) {
    hex = [...hex].map((char) => char + char).join("");
  }
  const channels = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const alpha = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
  return { channels, alpha };
};

/** a text color that is the default one (black), i.e. no color at all */
const isDefaultTextColor = (color: string) => {
  if (color === "black" || color === "windowtext") {
    return true;
  }
  const hex = getHexChannels(color);
  return !!hex && hex.alpha === 1 && hex.channels.every((c) => c === 0);
};

/** a gray, black or white: the color a page sets all its text in */
const isNeutralColor = (color: string) => {
  if (["black", "white", "gray", "grey", "windowtext"].includes(color)) {
    return true;
  }
  const hex = getHexChannels(color);
  return (
    !!hex &&
    Math.max(...hex.channels) - Math.min(...hex.channels) <= 24 &&
    hex.alpha === 1
  );
};

/** the relative luminance (0 black, 1 white) of an opaque color, else null */
const getLuminance = (color: string) => {
  const hex = getHexChannels(
    color === "black" ? "#000" : color === "white" ? "#fff" : color,
  );
  if (!hex || hex.alpha !== 1) {
    return null;
  }
  const [r, g, b] = hex.channels.map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** a background a dark theme sets */
const isDarkBackground = (color: string) => {
  const luminance = getLuminance(color);
  return luminance !== null && luminance < 0.2;
};

/** a text color a dark theme sets */
const isLightTextColor = (color: string) => {
  const luminance = getLuminance(color);
  return luminance !== null && luminance > 0.5;
};

/** a background that isn't a highlight: white, or none */
const isNoHighlight = (color: string) => {
  if (color === "transparent" || color === "white") {
    return true;
  }
  const hex = getHexChannels(color);
  return (
    !!hex &&
    (hex.alpha === 0 ||
      (hex.alpha === 1 && hex.channels.every((c) => c === 255)))
  );
};

/** a link we keep: an absolute http(s) or mailto one */
const getSafeLink = (href: string | null) => {
  const link = href?.trim();
  if (!link || !/^(?:https?:|mailto:)/i.test(link)) {
    return null;
  }
  return toSafeTextLinkHref(link);
};

/** the style the text gets in `context`, as a run of it is stored */
const getRunStyle = (context: Context): Run["style"] => ({
  ...(context.bold ? { bold: true } : {}),
  ...(context.italic ? { italic: true } : {}),
  // (a link is drawn in the link color, underlined: its own color and
  // underline, wherever they came from, aren't kept)
  ...(context.underline && !context.link ? { underline: true } : {}),
  ...(context.strikethrough ? { strikethrough: true } : {}),
  ...(context.color && !context.link ? { color: context.color } : {}),
  ...(context.highlight ? { highlight: context.highlight } : {}),
  ...(context.link ? { link: context.link } : {}),
});

const scaleFontSize = (size: FontSize, factor: number): FontSize =>
  "px" in size ? { px: size.px * factor } : { factor: size.factor * factor };

/**
 * The context of the text inside `element`, from its tag's own look, then
 * its inline styles, which override it. Null for what isn't shown.
 */
const getElementContext = (
  element: Element,
  tag: string,
  declarations: Map<string, string>,
  around: Context,
): Context | null => {
  if (
    declarations.get("display")?.toLowerCase() === "none" ||
    declarations.get("mso-hide")?.toLowerCase() === "all"
  ) {
    return null;
  }
  const context: Context = { ...around };
  switch (tag) {
    case "b":
    case "strong":
    case "th":
      context.bold = true;
      break;
    case "i":
    case "em":
    case "cite":
    case "dfn":
    case "var":
      context.italic = true;
      break;
    case "u":
    case "ins":
      context.underline = true;
      break;
    case "s":
    case "del":
    case "strike":
      context.strikethrough = true;
      break;
    case "a": {
      const link = getSafeLink(element.getAttribute("href"));
      if (link) {
        context.link = link;
      }
      break;
    }
    case "pre":
    case "listing":
    case "xmp":
      context.whiteSpace = "pre";
      break;
    case "font": {
      const color = element.getAttribute("color");
      const normalized = color && normalizeColor(color);
      if (normalized) {
        context.color = isDefaultTextColor(normalized) ? null : normalized;
      }
      const size = Number(element.getAttribute("size"));
      if (Number.isInteger(size) && size >= 1 && size <= 7) {
        context.size = scaleFontSize(around.size, FONT_TAG_SIZES[size - 1]);
      }
      break;
    }
  }
  if (tag in HEADING_SCALES) {
    context.bold = true;
    context.size = scaleFontSize(around.size, HEADING_SCALES[tag]);
  }

  const font = declarations.get("font");
  if (font) {
    // (the shorthand: its style, weight and size words)
    for (const word of font.split(/\s+/)) {
      context.italic = parseFontStyle(word) ?? context.italic;
      context.bold = parseFontWeight(word) ?? context.bold;
      context.size =
        parseFontSize(word.split("/")[0], around.size) ?? context.size;
    }
  }
  for (const [property, value] of declarations) {
    switch (property) {
      case "font-weight":
        context.bold = parseFontWeight(value) ?? context.bold;
        break;
      case "font-style":
        context.italic = parseFontStyle(value) ?? context.italic;
        break;
      case "text-decoration":
      case "text-decoration-line": {
        // (a decoration is drawn through all that's inside: nothing inside
        // takes it off)
        const decoration = value.toLowerCase();
        context.underline ||= decoration.includes("underline");
        context.strikethrough ||= decoration.includes("line-through");
        break;
      }
      case "color": {
        const color = normalizeColor(value);
        if (color) {
          context.color =
            isDefaultTextColor(color) || color === "transparent" ? null : color;
        }
        break;
      }
      case "background-color":
      case "background": {
        // (the shorthand: its color word, if any)
        const words =
          property === "background" ? value.split(/\s+(?![^(]*\))/) : [value];
        for (const word of words) {
          const color = normalizeColor(word);
          if (color) {
            context.highlight = isNoHighlight(color) ? null : color;
            break;
          }
        }
        break;
      }
      case "font-size":
        context.size = parseFontSize(value, around.size) ?? context.size;
        break;
      case "white-space": {
        const whiteSpace = value.toLowerCase();
        if (
          whiteSpace === "pre" ||
          whiteSpace === "pre-wrap" ||
          whiteSpace === "break-spaces"
        ) {
          context.whiteSpace = "pre";
        } else if (whiteSpace === "pre-line") {
          context.whiteSpace = "pre-line";
        } else if (whiteSpace === "normal" || whiteSpace === "nowrap") {
          context.whiteSpace = "collapse";
        }
        break;
      }
    }
  }
  return context;
};

const ROOT_CONTEXT: Context = {
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
  color: null,
  highlight: null,
  link: null,
  size: { factor: 1 },
  whiteSpace: "collapse",
};

/**
 * Reads HTML from the clipboard into the text it shows and its styles, as
 * a browser lays it out: `b`/`strong`, `i`/`em`, `u`/`ins`,
 * `s`/`del`/`strike`, `a[href]` (http(s) and mailto links only), headings,
 * and inline styles (font weight ≥ 600, italic, underline and line-through,
 * color, background color, font size relative to the text's). `br` and
 * blocks break lines (never into doubled blank lines of their own), list
 * items get a marker (`- `, or `1. ` in a numbered list, indented when
 * nested; Word's lists too), whitespace collapses as in HTML, except at
 * the edges of the fragment, which are inline: a space it starts or ends
 * with is kept. The text's own color (black, or the gray most of it is
 * in), the gray background most of it is on, and white or transparent
 * backgrounds aren't kept.
 *
 * `plainText`, the paste's `text/plain` if any, is what the same paste
 * gives without styles: the blank lines it has between the lines read
 * (paragraphs a browser spaces apart) are added, and a space at an edge is
 * kept only if it has one there too.
 *
 * The HTML is parsed into an inert document (no script runs, nothing
 * loads) and only read. Null when there's no DOMParser or no text.
 */
export const parseHTMLToRichText = (
  html: string,
  plainText?: string | null,
): RichClipboardText | null => {
  if (typeof DOMParser === "undefined" || !html) {
    return null;
  }
  let body: HTMLElement | null;
  try {
    body = new DOMParser().parseFromString(html, "text/html").body;
  } catch {
    return null;
  }
  if (!body) {
    return null;
  }

  const chunks: string[] = [];
  let length = 0;
  let lastChar = "";
  const runs: Run[] = [];
  /** where the line's text starts: after its list marker, if any */
  let lineContentStart = 0;
  /** a block ended or starts: a line break before what comes next */
  let pendingBreak = false;
  /** a collapsed space, written only if text follows on the line */
  let pendingSpace: Context | null = null;
  /**
   * Non-breaking spaces at a line's start, written only if text follows: a
   * line of nothing else (Word's `<o:p>&nbsp;</o:p>`) is an empty line
   */
  let pendingIndent: { text: string; context: Context } | null = null;
  /** the level of the Word list item being read (`mso-list: … levelN`) */
  let wordListLevel = 0;
  /**
   * Nothing read yet, not even a block's start: a space here is the
   * fragment's own leading space (it was copied from inside a line)
   */
  let atFragmentStart = true;
  // (spaces at the edges: kept unless the plain text hasn't any there)
  const keepLeadingSpace = plainText == null || /^[^\S\r\n]/.test(plainText);
  const keepTrailingSpace = plainText == null || /[^\S\r\n]$/.test(plainText);
  const lists: { ordered: boolean; next: number }[] = [];

  const write = (text: string, context: Context | null) => {
    if (!text) {
      return;
    }
    const start = length;
    chunks.push(text);
    length += text.length;
    lastChar = text[text.length - 1];
    if (!context) {
      // (line breaks and list markers: unstyled)
      return;
    }
    const style = getRunStyle(context);
    const key = JSON.stringify([style, context.size]);
    const last = runs[runs.length - 1];
    if (last && last.end === start && last.key === key) {
      last.end = length;
    } else {
      runs.push({ start, end: length, style, size: context.size, key });
    }
  };

  const isAtLineStart = () =>
    pendingBreak ||
    length === 0 ||
    lastChar === "\n" ||
    length === lineContentStart;

  /** before text on the line: the break, indent or space it waits for */
  const flushPending = () => {
    if (pendingBreak) {
      write("\n", null);
      pendingBreak = false;
      pendingSpace = null;
    }
    if (pendingIndent) {
      write(pendingIndent.text, pendingIndent.context);
      pendingIndent = null;
      pendingSpace = null;
    }
    if (pendingSpace) {
      write(" ", pendingSpace);
      pendingSpace = null;
    }
  };

  /** a `br` */
  const lineBreak = () => {
    atFragmentStart = false;
    pendingSpace = null;
    pendingIndent = null;
    if (pendingBreak) {
      write("\n", null);
      pendingBreak = false;
    }
    write("\n", null);
  };

  /** a block starts or ends: what follows starts a line */
  const blockBoundary = () => {
    atFragmentStart = false;
    pendingSpace = null;
    if (pendingIndent) {
      // a line of non-breaking spaces only: an empty line
      lineBreak();
      return;
    }
    if (length > 0 && lastChar !== "\n" && length !== lineContentStart) {
      pendingBreak = true;
    }
  };

  /** a list item starts: its line, indented by its level, and its marker */
  const writeListMarker = (marker: string, level: number) => {
    atFragmentStart = false;
    pendingBreak = false;
    pendingSpace = null;
    pendingIndent = null;
    if (length > 0 && lastChar !== "\n") {
      write("\n", null);
    }
    const indent = Math.min(MAX_LIST_LEVEL, Math.max(0, level || 0));
    write(`${"    ".repeat(indent)}${marker}`, null);
    lineContentStart = length;
  };

  /** a word (no collapsible spaces in it) of collapsing text */
  const writeWord = (word: string, context: Context) => {
    // non-breaking spaces are kept, as spaces
    const text = word.replace(/ /g, " ");
    if ((isAtLineStart() || pendingIndent) && !text.trim()) {
      pendingIndent = {
        text: (pendingIndent?.text ?? "") + text,
        context: pendingIndent?.context ?? context,
      };
      return;
    }
    flushPending();
    write(text, context);
  };

  const writeText = (raw: string, context: Context) => {
    if (context.whiteSpace !== "collapse") {
      let text = normalizeEOL(raw).replace(/ /g, " ");
      if (context.whiteSpace === "pre-line") {
        text = text.replace(/[ \t\f]+/g, " ");
      }
      if (text) {
        flushPending();
        write(text, context);
      }
      return;
    }
    const words = raw.split(/[ \t\n\r\f]+/);
    for (let i = 0; i < words.length; i++) {
      if (i > 0) {
        // a collapsible space: kept once, between words on a line
        if (pendingIndent) {
          pendingIndent.text += " ";
        } else if (
          !isAtLineStart() ||
          (atFragmentStart && length === 0 && keepLeadingSpace)
        ) {
          pendingSpace = pendingSpace ?? context;
        }
      }
      if (words[i]) {
        writeWord(words[i], context);
      }
    }
  };

  const walk = (parent: Node, around: Context, depth: number) => {
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 3 /* TEXT_NODE */) {
        writeText(node.nodeValue ?? "", around);
        continue;
      }
      if (node.nodeType !== 1 /* ELEMENT_NODE */) {
        // (comments, Word's `<!--[if …]>` among them)
        continue;
      }
      const element = node as Element;
      const tag = element.localName.toLowerCase();
      if (SKIPPED_ELEMENTS.has(tag)) {
        continue;
      }
      if (tag === "br") {
        // (Chrome's mark of a copy that ends at a line's end)
        if (!element.classList.contains("Apple-interchange-newline")) {
          lineBreak();
        }
        continue;
      }
      const declarations = parseStyleAttribute(element.getAttribute("style"));
      const context = getElementContext(element, tag, declarations, around);
      if (!context) {
        continue;
      }
      const msoList = declarations.get("mso-list")?.toLowerCase();
      if (msoList === "ignore") {
        // Word's list marker, as text (a bullet in a symbol font, or a
        // number): one of ours instead
        const marker = (element.textContent ?? "").replace(/[\s ]+/g, "");
        const number = /^(\d+)[.)]$/.exec(marker);
        writeListMarker(number ? `${number[1]}. ` : "- ", wordListLevel);
        continue;
      }
      if (depth >= MAX_DEPTH) {
        writeText(element.textContent ?? "", context);
        continue;
      }

      if ((tag === "td" || tag === "th") && element.previousElementSibling) {
        // cells side by side, a space apart
        if (!isAtLineStart()) {
          pendingSpace = pendingSpace ?? context;
        }
      }
      const isBlock = BLOCK_ELEMENTS.has(tag);
      if (isBlock) {
        blockBoundary();
      }
      const previousWordListLevel = wordListLevel;
      if (msoList) {
        const level = /level(\d+)/.exec(msoList);
        wordListLevel = level ? Number(level[1]) - 1 : 0;
      }

      if (tag === "ul" || tag === "ol") {
        const start = Number(element.getAttribute("start"));
        lists.push({
          ordered: tag === "ol",
          next:
            element.hasAttribute("start") && Number.isInteger(start)
              ? start
              : 1,
        });
        walk(element, context, depth + 1);
        lists.pop();
      } else if (tag === "li") {
        const list = lists[lists.length - 1];
        const ariaLevel = Number(element.getAttribute("aria-level"));
        const level =
          Number.isInteger(ariaLevel) && ariaLevel > 0
            ? ariaLevel - 1
            : Math.max(0, lists.length - 1);
        const value = Number(element.getAttribute("value"));
        if (list && element.hasAttribute("value") && Number.isInteger(value)) {
          list.next = value;
        }
        if (declarations.get("list-style-type")?.toLowerCase() !== "none") {
          writeListMarker(list?.ordered ? `${list.next++}. ` : "- ", level);
        }
        walk(element, context, depth + 1);
      } else {
        walk(element, context, depth + 1);
      }

      wordListLevel = previousWordListLevel;
      if (isBlock) {
        blockBoundary();
      }
    }
  };

  walk(body, ROOT_CONTEXT, 0);
  if (pendingSpace && keepTrailingSpace) {
    // (the fragment ends inline, in a space)
    write(" ", pendingSpace);
  }

  let text = chunks.join("");
  if (!text.trim()) {
    return null;
  }
  if (plainText) {
    text = addPlainTextBlankLines(text, runs, plainText);
  }
  return toRichClipboardText(text, resolveRunStyles(text, runs));
};

/** the lines of `text` with more than whitespace, and where each starts */
const getContentLines = (text: string) => {
  const lines: { index: number; offset: number; line: string }[] = [];
  let offset = 0;
  text.split("\n").forEach((line, index) => {
    if (line.trim()) {
      lines.push({ index, offset, line });
    }
    offset += line.length + 1;
  });
  return lines;
};

/**
 * `text` (read from HTML, with `runs` over it, shifted in place) with the
 * blank lines `plainText` has between the same lines and it hasn't: a
 * browser's `text/plain` spaces paragraphs (`<p>`, headings) apart, and an
 * unstyled paste, which is that text, would have them. Only when both have
 * the same lines (as many, each ending in the same character); else `text`.
 */
const addPlainTextBlankLines = (
  text: string,
  runs: Run[],
  plainText: string,
) => {
  const ours = getContentLines(text);
  const theirs = getContentLines(normalizeEOL(plainText));
  if (
    ours.length < 2 ||
    ours.length !== theirs.length ||
    ours.some(
      ({ line }, i) =>
        line.trimEnd().slice(-1) !== theirs[i].line.trimEnd().slice(-1),
    )
  ) {
    return text;
  }
  for (let i = ours.length - 1; i > 0; i--) {
    const extra =
      theirs[i].index -
      theirs[i - 1].index -
      (ours[i].index - ours[i - 1].index);
    if (extra <= 0) {
      continue;
    }
    // (from the end, so the offsets before stay right)
    const { offset } = ours[i];
    text = `${text.slice(0, offset)}${"\n".repeat(extra)}${text.slice(offset)}`;
    for (const run of runs) {
      if (run.start >= offset) {
        run.start += extra;
      }
      if (run.end > offset) {
        run.end += extra;
      }
    }
  }
  return text;
};

/** how many characters of `text[start, end)` aren't spaces or line breaks */
const countVisible = (text: string, start: number, end: number) => {
  let count = 0;
  for (let i = start; i < end; i++) {
    if (text[i] !== " " && text[i] !== "\n") {
      count++;
    }
  }
  return count;
};

/** the key `counts` has most of, if any */
const getMostCommon = <T>(counts: Map<T, number>) => {
  let most: T | undefined;
  let mostCount = 0;
  for (const [key, count] of counts) {
    if (count > mostCount) {
      most = key;
      mostCount = count;
    }
  }
  return most;
};

/**
 * The runs' styles as ranges. Sizes are against the text's own size: the
 * one most of it is in, when the HTML gives sizes in px or pt (as Google
 * Docs and Word do), is 1. The gray (or white) most of the text is in is
 * the text's own color, a page's or a dark theme's, and isn't kept, nor is
 * the gray (or black) background most of it is on: other colors are. Links
 * don't count (they're drawn in the link color), and black text counts as
 * the default color it is. Text from a dark theme (most of it on a dark
 * background, or in a light color: code from an editor) keeps no color nor
 * highlight at all: its colors are made for that background, and would be
 * unreadable on the canvas.
 */
const resolveRunStyles = (text: string, runs: readonly Run[]) => {
  const pxCounts = new Map<number, number>();
  /** visible characters by color, outside links ("" for the default) */
  const colorCounts = new Map<string, number>();
  /** visible characters by highlight ("" for none) */
  const highlightCounts = new Map<string, number>();
  const add = (counts: Map<string, number>, key: string, count: number) =>
    counts.set(key, (counts.get(key) ?? 0) + count);
  for (const run of runs) {
    const visible = countVisible(text, run.start, run.end);
    if (!visible) {
      continue;
    }
    if (!run.style.link) {
      add(colorCounts, run.style.color ?? "", visible);
    }
    add(highlightCounts, run.style.highlight ?? "", visible);
    if ("px" in run.size) {
      const px = Math.round(run.size.px * 100) / 100;
      pxCounts.set(px, (pxCounts.get(px) ?? 0) + visible);
    }
  }
  let basePx: number | null = null;
  let baseCount = 0;
  for (const [px, count] of pxCounts) {
    if (count > baseCount) {
      basePx = px;
      baseCount = count;
    }
  }
  const textColor = getMostCommon(colorCounts);
  const pageColor =
    textColor && isNeutralColor(textColor) ? textColor : undefined;
  const background = getMostCommon(highlightCounts);
  const pageBackground =
    background && isNeutralColor(background) ? background : undefined;
  const isDarkTheme =
    (!!background && isDarkBackground(background)) ||
    (!!textColor && isLightTextColor(textColor));

  const ranges: TextStyleRange[] = [];
  for (const run of runs) {
    const scale =
      "px" in run.size ? (basePx ? run.size.px / basePx : 1) : run.size.factor;
    const { color, highlight, ...rest } = run.style;
    const style: Record<string, unknown> = { ...rest };
    if (color && color !== pageColor && !isDarkTheme) {
      style.color = color;
    }
    if (highlight && highlight !== pageBackground && !isDarkTheme) {
      style.highlight = highlight;
    }
    // (rounding: 10.5pt text in 11pt isn't a size of its own)
    if (Math.abs(scale - 1) > 0.05) {
      style.fontScale = scale;
    }
    if (Object.keys(style).length) {
      ranges.push({
        ...style,
        start: run.start,
        end: run.end,
      } as TextStyleRange);
    }
  }
  return ranges;
};

// -----------------------------------------------------------------------------
// reading a paste
// -----------------------------------------------------------------------------

/**
 * The rich text a paste carries, preferring our own MIME type, then HTML;
 * null when it carries neither, or only text without styles (which then
 * pastes as plain text does), or when reading it fails.
 */
export const getRichTextFromClipboard = (
  getData: (type: string) => string | null | undefined,
): RichClipboardText | null => {
  try {
    return readRichTextFromClipboard(getData);
  } catch (error: any) {
    // (whatever went wrong, the paste still happens: as plain text)
    console.error(error);
    return null;
  }
};

const readRichTextFromClipboard = (
  getData: (type: string) => string | null | undefined,
): RichClipboardText | null => {
  const json = getData(MIME_TYPES.excalidrawRichText);
  const fromJSON = json ? parseRichClipboardJSON(json) : null;
  if (fromJSON) {
    return hasTextStyles(fromJSON.textStyles) ? fromJSON : null;
  }
  const html = getData(MIME_TYPES.html);
  const fromHTML = html
    ? parseHTMLToRichText(html, getData(MIME_TYPES.text))
    : null;
  return fromHTML && hasTextStyles(fromHTML.textStyles) ? fromHTML : null;
};
