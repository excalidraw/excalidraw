import { applyDarkModeFilter, TEXT_RENDERING } from "@excalidraw/common";

import {
  getLineDecorationRects,
  getLineHighlightRects,
  isLinkStyled,
  TEXT_LINK_COLOR,
} from "./decorations";
import { getLineX } from "./layout";
import { getMaxFontScale } from "./styles";

import type { RichTextLayout, RichTextLine, RichTextRun } from "./layout";
import type { ExcalidrawTextElement, FontString, TextRunStyle } from "../types";

/** an italic glyph's slant can reach this far past its advance, per size */
const ITALIC_OVERHANG = 0.25;

/**
 * The bitmap padding of a styled text (the plain one is `fontSize / 2`):
 * half the largest run size (a scaled run's glyphs reach past the line box
 * as far, for their size, as a plain text's do past its), plus the overhang
 * of the largest italic run (a quarter of its size: a small italic word
 * next to a large plain one only needs its own). Read from the styles
 * rather than the layout, so it doesn't depend on the render environment
 * and is the same wherever the bitmap is made and blitted.
 */
export const getRichTextCanvasPadding = (element: ExcalidrawTextElement) => {
  let maxItalicScale = 0;
  for (const range of element.textStyles ?? []) {
    if (range.italic) {
      maxItalicScale = Math.max(maxItalicScale, range.fontScale ?? 1);
    }
  }
  return (
    element.fontSize *
    (getMaxFontScale(element.textStyles) / 2 + ITALIC_OVERHANG * maxItalicScale)
  );
};

/** one `fillText` (canvas) or `<tspan>` (SVG): runs that share font and ink */
export type RichTextGlyphPiece = {
  text: string;
  /** from the line's left edge */
  x: number;
  font: FontString;
  fontSize: number;
  style: TextRunStyle;
  /** before any dark mode filter */
  color: string;
};

/**
 * A run's ink: its own color, else the link color for a link, else the
 * element's stroke color.
 */
export const getRichTextRunInk = (
  element: ExcalidrawTextElement,
  run: RichTextRun,
) =>
  run.style.color ??
  (isLinkStyled(run.style) ? TEXT_LINK_COLOR : element.strokeColor);

/**
 * The drawn pieces of a line. Neighbouring runs with the same font, ink and
 * link are drawn as one piece, so that a paint-only boundary (an underline
 * starting mid-word) doesn't break kerning; a link is its own piece, which
 * SVG wraps in its `<a>`. Hanging whitespace is skipped.
 */
export const getLineGlyphPieces = (
  element: ExcalidrawTextElement,
  line: RichTextLine,
): RichTextGlyphPiece[] => {
  const pieces: RichTextGlyphPiece[] = [];
  let last: RichTextGlyphPiece | null = null;
  for (const run of line.runs) {
    if (run.hang || !run.text) {
      last = null;
      continue;
    }
    const color = getRichTextRunInk(element, run);
    if (
      last &&
      last.font === run.font &&
      last.color === color &&
      last.style.link === run.style.link
    ) {
      last.text += run.text;
      continue;
    }
    last = {
      text: run.text,
      x: run.x,
      font: run.font,
      fontSize: run.fontSize,
      style: run.style,
      color,
    };
    pieces.push(last);
  }
  return pieces;
};

/**
 * Draws a styled text element from its layout, in the element's own
 * coordinates (as the plain text path does): highlights behind everything,
 * then per line the glyph runs, then underlines and strikethroughs as
 * rectangles.
 */
export const drawRichTextOnCanvas = (
  context: CanvasRenderingContext2D,
  element: ExcalidrawTextElement,
  layout: RichTextLayout,
  isDarkMode: boolean,
) => {
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  context.textRendering = TEXT_RENDERING;

  // every line's highlights first: a content area can be taller than its
  // line, and would otherwise cover the descenders of the line above
  for (const line of layout.lines) {
    const lineX = getLineX(line, element.textAlign, element.width);
    for (const rect of getLineHighlightRects(line, lineX, element.fontFamily)) {
      context.fillStyle = applyDarkModeFilter(rect.color, isDarkMode);
      context.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
  }

  for (const line of layout.lines) {
    const lineX = getLineX(line, element.textAlign, element.width);

    for (const piece of getLineGlyphPieces(element, line)) {
      context.font = piece.font;
      context.fillStyle = applyDarkModeFilter(piece.color, isDarkMode);
      context.fillText(piece.text, lineX + piece.x, line.baseline);
    }

    for (const rect of getLineDecorationRects(line, lineX, (run) =>
      getRichTextRunInk(element, run),
    )) {
      context.fillStyle = applyDarkModeFilter(rect.color, isDarkMode);
      context.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
  }
};

/**
 * Dev check: an auto-resizing styled text whose stored height doesn't match
 * its layout was measured by a path that skipped the styled helpers. Logs,
 * never throws (resize arithmetic can round).
 */
export const checkRichTextLayout = (
  element: ExcalidrawTextElement,
  layout: RichTextLayout,
) => {
  if (element.autoResize && Math.abs(layout.height - element.height) > 0.5) {
    console.error(
      `rich text: element ${element.id} is ${element.height}px high, its layout ${layout.height}px`,
    );
  }
};
