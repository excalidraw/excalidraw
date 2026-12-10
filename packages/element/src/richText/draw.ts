import { applyDarkModeFilter, TEXT_RENDERING } from "@excalidraw/common";

import { getLineDecorationRects, getLineHighlightRects } from "./decorations";
import { getLineX } from "./layout";
import { getMaxFontScale } from "./styles";

import type { RichTextLayout, RichTextLine, RichTextRun } from "./layout";
import type { ExcalidrawTextElement, FontString, TextRunStyle } from "../types";

/**
 * The bitmap padding of a styled text (the plain one is `fontSize / 2`):
 * half the largest run size, plus room for the italic overhang. Read from
 * the styles rather than the layout, so it doesn't depend on the render
 * environment and is the same wherever the bitmap is made and blitted.
 */
export const getRichTextCanvasPadding = (element: ExcalidrawTextElement) => {
  const maxFontSize = element.fontSize * getMaxFontScale(element.textStyles);
  const hasItalic = !!element.textStyles?.some((range) => range.italic);
  return maxFontSize / 2 + (hasItalic ? 0.25 * maxFontSize : 0);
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

/** a run's ink: its own color, else the element's stroke color */
export const getRichTextRunInk = (
  element: ExcalidrawTextElement,
  run: RichTextRun,
) => run.style.color ?? element.strokeColor;

/**
 * The drawn pieces of a line. Neighbouring runs with the same font and ink
 * are drawn as one piece, so that a paint-only boundary (an underline
 * starting mid-word) doesn't break kerning. Hanging whitespace is skipped.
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
    if (last && last.font === run.font && last.color === color) {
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
