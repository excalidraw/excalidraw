import {
  COLOR_PALETTE,
  DEFAULT_ELEMENT_STROKE_COLOR_INDEX,
  getFontMetadata,
} from "@excalidraw/common";

import type { FontFamily } from "@excalidraw/common";

import type { TextRunStyle } from "../types";
import type { RichTextLine, RichTextRun } from "./layout";

/**
 * Underline, strikethrough and highlight geometry, shared by the canvas and
 * the SVG renderers so both draw the same rectangles. Neither uses a
 * built-in decoration: the canvas has none, and SVG viewers place
 * `text-decoration` from their own font metrics.
 */

export type TextDecorationKind = "underline" | "strikethrough";

/**
 * The ink of a link without a color of its own (Tier 6): the stroke
 * picker's blue, dark mode filtered like any other ink.
 */
export const TEXT_LINK_COLOR =
  COLOR_PALETTE.blue[DEFAULT_ELEMENT_STROKE_COLOR_INDEX];

/**
 * Whether a run is drawn as a link: in the link color and underlined. A
 * link with a color of its own is drawn in that color, and underlined only
 * when it says so.
 */
export const isLinkStyled = (style: TextRunStyle) =>
  !!style.link && !style.color;

/** whether a run is underlined: by its style, or as a link */
export const hasUnderline = (style: TextRunStyle) =>
  !!style.underline || isLinkStyled(style);

/** a decoration's thickness for a run of `fontSize` */
export const getDecorationThickness = (fontSize: number) =>
  Math.max(1, fontSize / 16);

/** the top of an underline, from the baseline (positive is down) */
export const getUnderlineOffset = (fontSize: number) => 0.12 * fontSize;

/** the top of a strikethrough, from the baseline (negative is up) */
export const getStrikethroughOffset = (fontSize: number) => -0.28 * fontSize;

export type TextDecorationRect = {
  kind: TextDecorationKind;
  x: number;
  y: number;
  width: number;
  height: number;
  /** the run's ink color, before any dark mode filter */
  color: string;
};

const DECORATION_KINDS: readonly TextDecorationKind[] = [
  "underline",
  "strikethrough",
];

const hasDecoration = (run: RichTextRun, kind: TextDecorationKind) =>
  kind === "underline" ? hasUnderline(run.style) : !!run.style.strikethrough;

/**
 * The decoration rectangles of one laid-out line, in the line's coordinates
 * offset by `lineX` (its left edge). Hanging whitespace is never decorated.
 * Neighbouring runs with the same decoration, color and size share one
 * rectangle, so there are no seams.
 */
export const getLineDecorationRects = (
  line: RichTextLine,
  lineX: number,
  getInk: (run: RichTextRun) => string,
): TextDecorationRect[] => {
  const rects: TextDecorationRect[] = [];
  for (const kind of DECORATION_KINDS) {
    let open: (TextDecorationRect & { fontSize: number }) | null = null;
    for (const run of line.runs) {
      if (run.hang || run.start === run.end || !hasDecoration(run, kind)) {
        open = null;
        continue;
      }
      const color = getInk(run);
      if (open && open.color === color && open.fontSize === run.fontSize) {
        open.width = lineX + run.x + run.width - open.x;
        continue;
      }
      const thickness = getDecorationThickness(run.fontSize);
      open = {
        kind,
        x: lineX + run.x,
        y:
          line.baseline +
          (kind === "underline"
            ? getUnderlineOffset(run.fontSize)
            : getStrikethroughOffset(run.fontSize)),
        width: run.width,
        height: thickness,
        color,
        fontSize: run.fontSize,
      };
      rects.push(open);
    }
  }
  // without the bookkeeping key
  return rects.map(({ kind, x, y, width, height, color }) => ({
    kind,
    x,
    y,
    width,
    height,
    color,
  }));
};

export type TextHighlightRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  /** before any dark mode filter */
  color: string;
};

/**
 * A run's content area, from its baseline: the family's ascender above and
 * descender below, scaled to the run's size. That is what a CSS span's
 * background covers.
 */
export const getHighlightExtent = (
  fontFamily: FontFamily,
  fontSize: number,
) => {
  const { unitsPerEm, ascender, descender } =
    getFontMetadata(fontFamily).metrics;
  return {
    ascent: (ascender / unitsPerEm) * fontSize,
    descent: (Math.abs(descender) / unitsPerEm) * fontSize,
  };
};

/**
 * The highlight rectangles of one laid-out line, offset by `lineX`: each
 * highlighted run's content area. Hanging whitespace is never highlighted.
 * Neighbouring runs with the same highlight and size share one rectangle,
 * so there are no seams.
 */
export const getLineHighlightRects = (
  line: RichTextLine,
  lineX: number,
  fontFamily: FontFamily,
): TextHighlightRect[] => {
  const rects: TextHighlightRect[] = [];
  let open: (TextHighlightRect & { fontSize: number }) | null = null;
  for (const run of line.runs) {
    const color = run.style.highlight;
    if (run.hang || run.start === run.end || !color) {
      open = null;
      continue;
    }
    if (open && open.color === color && open.fontSize === run.fontSize) {
      open.width = lineX + run.x + run.width - open.x;
      continue;
    }
    const { ascent, descent } = getHighlightExtent(fontFamily, run.fontSize);
    open = {
      x: lineX + run.x,
      y: line.baseline - ascent,
      width: run.width,
      height: ascent + descent,
      color,
      fontSize: run.fontSize,
    };
    rects.push(open);
  }
  // without the bookkeeping key
  return rects.map(({ x, y, width, height, color }) => ({
    x,
    y,
    width,
    height,
    color,
  }));
};
