import { getLineWidth } from "../textMeasurements";

import { getGraphemeBoundaries } from "./graphemes";
import { getLineX } from "./layout";
import { getChecklistBoxes } from "./lists";

import type { RenderEnvironment } from "../renderEnvironment";
import type { TextAlign } from "../types";
import type { RichTextLayout, RichTextLine } from "./layout";

/**
 * Pure hit-testing over a laid out text (§12.6): from a point to an offset,
 * and from an offset to where its caret, or a selection, shows. Points are
 * in the text's own unrotated box, `boxWidth` wide (its element's width),
 * with the origin at its top left. Used by both editor surfaces.
 */

/**
 * Which line an offset at a soft break belongs to: the offset where a line
 * ends is also where the next one starts. Upstream is the end of the first,
 * downstream the start of the next.
 */
export type CaretAffinity = "upstream" | "downstream";

export type CaretRect = {
  /** from the box's left */
  x: number;
  /** the line's box */
  top: number;
  height: number;
  baseline: number;
};

export type SelectionRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** the source text of a line, hanging whitespace included */
const getLineSource = (line: RichTextLine) =>
  line.runs.map((run) => run.text).join("");

/**
 * Where the caret at `offset` (clamped to the line) is, from the line's left
 * edge. Measured as the layout measures: from the start of the metric
 * segment (the runs that share a font) it's in, so kerning across a color
 * change is kept.
 */
const getCaretXInLine = (
  line: RichTextLine,
  offset: number,
  env?: RenderEnvironment,
) => {
  const { runs } = line;
  if (!runs.length) {
    return 0;
  }
  const target = clamp(offset, line.start, line.hangEnd);
  for (let i = 0; i < runs.length; ) {
    let j = i + 1;
    while (
      j < runs.length &&
      runs[j].font === runs[i].font &&
      runs[j].hang === runs[i].hang
    ) {
      j++;
    }
    const segmentStart = runs[i].start;
    const last = runs[j - 1];
    if (target <= last.end) {
      if (target <= segmentStart) {
        return runs[i].x;
      }
      if (target === last.end) {
        return last.x + last.width;
      }
      const segmentText = runs
        .slice(i, j)
        .map((run) => run.text)
        .join("");
      return (
        runs[i].x +
        getLineWidth(
          segmentText.slice(0, target - segmentStart),
          runs[i].font,
          env,
        )
      );
    }
    i = j;
  }
  const last = runs[runs.length - 1];
  return last.x + last.width;
};

/** whether `offset` on line `index` is also where the next line starts */
const isSoftBreakOffset = (
  layout: RichTextLayout,
  index: number,
  offset: number,
) => {
  const line = layout.lines[index];
  const next = layout.lines[index + 1];
  return (
    !!next &&
    !line.hardBreak &&
    offset === line.hangEnd &&
    next.start === offset
  );
};

/** the line at `y`: the one whose box holds it, else the first or last */
const getLineIndexAtY = (layout: RichTextLayout, y: number) => {
  const { lines } = layout;
  const index = lines.findIndex(({ top, height }) => y < top + height);
  return index === -1 ? lines.length - 1 : index;
};

/**
 * The caret offset nearest to the point `(x, y)`: on the line whose box
 * holds `y` (the first above the text, the last below it), the grapheme
 * boundary whose caret is nearest to `x`. A line's dropped whitespace can be
 * caret targets too, as in a textarea: a point past a soft-wrapped line's
 * end lands after it, upstream.
 */
export const getOffsetAtPoint = (
  layout: RichTextLayout,
  textAlign: TextAlign,
  boxWidth: number,
  x: number,
  y: number,
  env?: RenderEnvironment,
): { offset: number; affinity: CaretAffinity } => {
  if (!layout.lines.length) {
    return { offset: 0, affinity: "downstream" };
  }
  const index = getLineIndexAtY(layout, y);
  const line = layout.lines[index];
  const relativeX = x - getLineX(line, textAlign, boxWidth);
  const boundaries = getGraphemeBoundaries(getLineSource(line));
  const caretX = (boundary: number) =>
    getCaretXInLine(line, line.start + boundary, env);

  // the first boundary whose caret is at or past the point (carets are in
  // order: the text is LTR, I2)
  let lo = 0;
  let hi = boundaries.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (caretX(boundaries[mid]) < relativeX) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  let nearest = lo;
  if (
    lo > 0 &&
    relativeX - caretX(boundaries[lo - 1]) <=
      Math.abs(caretX(boundaries[lo]) - relativeX)
  ) {
    nearest = lo - 1;
  }

  const offset = line.start + boundaries[nearest];
  return {
    offset,
    affinity: isSoftBreakOffset(layout, index, offset)
      ? "upstream"
      : "downstream",
  };
};

/** the index of the line the caret at `offset` shows on */
const getCaretLineIndex = (
  layout: RichTextLayout,
  offset: number,
  affinity: CaretAffinity,
) => {
  const { lines } = layout;
  for (let index = 0; index < lines.length; index++) {
    if (offset <= lines[index].hangEnd) {
      return affinity === "downstream" &&
        isSoftBreakOffset(layout, index, offset)
        ? index + 1
        : index;
    }
  }
  return lines.length - 1;
};

/**
 * Where the caret at `offset` shows: its x, and the box of its line. At a
 * soft break, `affinity` says which of the two lines.
 */
export const getCaretRect = (
  layout: RichTextLayout,
  textAlign: TextAlign,
  boxWidth: number,
  offset: number,
  affinity: CaretAffinity,
  env?: RenderEnvironment,
): CaretRect => {
  if (!layout.lines.length) {
    return { x: 0, top: 0, height: 0, baseline: 0 };
  }
  const line = layout.lines[getCaretLineIndex(layout, offset, affinity)];
  return {
    x: getLineX(line, textAlign, boxWidth) + getCaretXInLine(line, offset, env),
    top: line.top,
    height: line.height,
    baseline: line.baseline,
  };
};

/**
 * The boxes a selection of `[start, end)` paints, one per line it covers,
 * each the line's height. An empty line inside the selection paints its
 * width (the space it measures as), so that it shows as selected.
 */
export const getSelectionRects = (
  layout: RichTextLayout,
  textAlign: TextAlign,
  boxWidth: number,
  start: number,
  end: number,
  env?: RenderEnvironment,
): SelectionRect[] => {
  const from = Math.min(start, end);
  const to = Math.max(start, end);
  const rects: SelectionRect[] = [];
  if (from === to) {
    return rects;
  }
  for (const line of layout.lines) {
    if (line.start > to || line.hangEnd < from) {
      continue;
    }
    const lineX = getLineX(line, textAlign, boxWidth);
    if (line.start === line.hangEnd) {
      // an empty line: selected when the selection goes over its "\n", or,
      // the last line, which has none, over the "\n" before it
      if (
        line.hardBreak
          ? from <= line.start && to > line.start
          : from < line.start && to >= line.start
      ) {
        rects.push({
          x: lineX,
          y: line.top,
          width: line.width,
          height: line.height,
        });
      }
      continue;
    }
    const left = Math.max(from, line.start);
    const right = Math.min(to, line.hangEnd);
    if (left >= right) {
      continue;
    }
    const x1 = getCaretXInLine(line, left, env);
    const x2 = getCaretXInLine(line, right, env);
    rects.push({
      x: lineX + x1,
      y: line.top,
      width: x2 - x1,
      height: line.height,
    });
  }
  return rects;
};

/**
 * The checklist box (D23) drawn under the point `(x, y)`, if any: the box
 * character's own glyph box (its advance, the line's height), not the
 * spaces after it nor the item's text. `text` is the source the layout was
 * laid out from (an element's `originalText`).
 */
export const getChecklistBoxAtPoint = (
  layout: RichTextLayout,
  text: string,
  textAlign: TextAlign,
  boxWidth: number,
  x: number,
  y: number,
  env?: RenderEnvironment,
): { offset: number; checked: boolean } | null => {
  for (const box of getChecklistBoxes(text)) {
    const hit = getSelectionRects(
      layout,
      textAlign,
      boxWidth,
      box.offset,
      box.offset + 1,
      env,
    ).some(
      (rect) =>
        x >= rect.x &&
        x <= rect.x + rect.width &&
        y >= rect.y &&
        y <= rect.y + rect.height,
    );
    if (hit) {
      return box;
    }
  }
  return null;
};

/**
 * The link drawn under the point `(x, y)`, if any (Tier 6): a run with a
 * link whose glyphs' box (its advance, its line's height) holds the point.
 * Not the whitespace hanging at a wrap, nor past a line's end. `offset` is
 * the start of that run: `getLinkRangeAt` gives the whole link's extent.
 */
export const getTextLinkAtPoint = (
  layout: RichTextLayout,
  textAlign: TextAlign,
  boxWidth: number,
  x: number,
  y: number,
): { offset: number; link: string } | null => {
  const line = layout.lines.find(
    ({ top, height }) => y >= top && y < top + height,
  );
  if (!line) {
    return null;
  }
  const lineX = getLineX(line, textAlign, boxWidth);
  for (const run of line.runs) {
    if (
      run.style.link !== undefined &&
      !run.hang &&
      run.start < run.end &&
      x >= lineX + run.x &&
      x < lineX + run.x + run.width
    ) {
      return { offset: run.start, link: run.style.link };
    }
  }
  return null;
};
