import {
  getFontString,
  getRunFontString,
  getVerticalOffset,
  hasRTLChars,
  isDevEnv,
  isTestEnv,
} from "@excalidraw/common";

import type { FontFamily } from "@excalidraw/common";

import {
  charWidth,
  getLineHeightInPx,
  getLineWidth,
  getTextMetricsEpoch,
  measureText,
} from "../textMeasurements";
import {
  getHardLineBreaks,
  getWrappedTextLines,
  wrapText,
} from "../textWrapping";

import { hasRenderableTextStyles, hasTextStyles, isNFC } from "./styles";

import type { RenderEnvironment } from "../renderEnvironment";
import type { LineMeasurer, WrappedTextLine } from "../textWrapping";
import type {
  ExcalidrawTextElement,
  FontString,
  TextAlign,
  TextRunStyle,
  TextStyleRange,
  TextStyles,
} from "../types";

/**
 * The rich text layout engine: the one place that decides where every
 * character of a styled text goes. Wrapping, dimensions, the renderers and
 * the editor all read from it. Unstyled text never reaches it, except through
 * `computeTextElementLayout` (the Tier 4 editor).
 */

export type TextLayoutBase = { fontSize: number; fontFamily: FontFamily };

export type TextLayoutBaseWithLineHeight = TextLayoutBase & {
  lineHeight: ExcalidrawTextElement["lineHeight"];
};

const EMPTY_STYLE: TextRunStyle = Object.freeze({});

/** a range's style without `start`/`end` */
const getRunStyle = (range: TextStyleRange): TextRunStyle => {
  const { start, end, ...style } = range;
  return style;
};

/** a run's size: only `fontScale` changes it */
const getRunFontSize = (style: TextRunStyle, base: TextLayoutBase) =>
  base.fontSize * (style.fontScale ?? 1);

/**
 * The font a run is measured and drawn in. Only the metric keys (bold,
 * italic, fontScale) change it, so with none of them it is byte-equal to
 * `getFontString(base)`.
 */
const getRunFont = (style: TextRunStyle, base: TextLayoutBase): FontString =>
  getRunFontString({
    fontSize: getRunFontSize(style, base),
    fontFamily: base.fontFamily,
    bold: style.bold,
    italic: style.italic,
  });

/**
 * Calls `cb` for each maximal piece of `[from, to)` with one style (gaps get
 * the empty style). Also cuts at `cut`, if it falls inside. Ranges are
 * clamped, so styles longer than the text are harmless.
 */
const forEachStylePiece = (
  styles: TextStyles | null | undefined,
  from: number,
  to: number,
  cb: (start: number, end: number, style: TextRunStyle) => void,
  cut?: number,
) => {
  const emit = (start: number, end: number, style: TextRunStyle) => {
    if (cut !== undefined && start < cut && cut < end) {
      cb(start, cut, style);
      cb(cut, end, style);
    } else {
      cb(start, end, style);
    }
  };
  let offset = from;
  for (const range of styles ?? []) {
    if (offset >= to) {
      break;
    }
    if (range.end <= offset) {
      continue;
    }
    if (range.start >= to) {
      break;
    }
    if (range.start > offset) {
      emit(offset, range.start, EMPTY_STYLE);
      offset = range.start;
    }
    const end = Math.min(to, range.end);
    emit(offset, end, getRunStyle(range));
    offset = end;
  }
  if (offset < to) {
    emit(offset, to, EMPTY_STYLE);
  }
};

/** the style of the character at `offset`, or the empty style */
const getStyleAtOffset = (
  styles: TextStyles | null | undefined,
  offset: number,
): TextRunStyle => {
  for (const range of styles ?? []) {
    if (range.start > offset) {
      break;
    }
    if (offset < range.end) {
      return getRunStyle(range);
    }
  }
  return EMPTY_STYLE;
};

// -----------------------------------------------------------------------------
// 5.3 styled measurer
// -----------------------------------------------------------------------------

/**
 * A measurer for `getWrappedTextLines` that measures each piece of `source`
 * in the font of its styled runs. It precomputes the metric segments:
 * maximal spans that share one font. Paint keys (color, underline, ...)
 * never split a segment, so a color-only text measures exactly like an
 * unstyled one.
 */
export const createStyledMeasurer = (
  source: string,
  styles: TextStyles,
  base: TextLayoutBase,
  env?: RenderEnvironment,
): LineMeasurer => {
  const starts: number[] = [];
  const ends: number[] = [];
  const fonts: FontString[] = [];
  forEachStylePiece(styles, 0, source.length, (start, end, style) => {
    const font = getRunFont(style, base);
    const last = fonts.length - 1;
    if (last >= 0 && fonts[last] === font && ends[last] === start) {
      ends[last] = end;
    } else {
      starts.push(start);
      ends.push(end);
      fonts.push(font);
    }
  });
  const baseFont = getFontString(base);

  /** index of the segment containing `offset` (the last one past the end) */
  const segmentAt = (offset: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo;
  };

  const fontAt = (offset: number) =>
    fonts.length ? fonts[segmentAt(offset)] : baseFont;

  return {
    width: (text, start) => {
      const end = start + text.length;
      if ((isTestEnv() || isDevEnv()) && source.slice(start, end) !== text) {
        const message = `styled measurer: "${text}" is not the source at ${start}`;
        if (isTestEnv()) {
          throw new Error(message);
        }
        console.error(message);
      }
      if (!fonts.length) {
        return getLineWidth(text, baseFont, env);
      }
      let index = segmentAt(start);
      // one font for the whole piece: measure it as given
      if (ends[index] >= end || index === fonts.length - 1) {
        return getLineWidth(text, fonts[index], env);
      }
      let width = 0;
      for (; index < fonts.length && starts[index] < end; index++) {
        const from = Math.max(start, starts[index]);
        const to = Math.min(end, ends[index]);
        if (from < to) {
          width += getLineWidth(source.slice(from, to), fonts[index], env);
        }
      }
      return width;
    },
    char: (ch, start) => charWidth.calculate(ch, fontAt(start), env),
  };
};

// -----------------------------------------------------------------------------
// 5.4 breaking lines
// -----------------------------------------------------------------------------

/**
 * Wraps a styled `source` (which must be NFC, I4) into visual lines, with
 * widths measured per run. `maxWidth === null` only splits hard breaks.
 */
export const breakRichTextLines = (
  source: string,
  styles: TextStyles,
  base: TextLayoutBase,
  maxWidth: number | null,
  env?: RenderEnvironment,
): WrappedTextLine[] =>
  maxWidth === null
    ? getHardLineBreaks(source)
    : getWrappedTextLines(
        source,
        getFontString(base),
        maxWidth,
        env,
        createStyledMeasurer(source, styles, base, env),
      );

// -----------------------------------------------------------------------------
// 5.5 aligning `text` back to `originalText`
// -----------------------------------------------------------------------------

export type AlignedLine = {
  /** where the line starts in the source */
  start: number;
  /** where its drawn text ends (end-exclusive) */
  end: number;
  /** where the whitespace dropped at its wrap ends (`>= end`) */
  hangEnd: number;
  /** whether a "\n" of the source ends it (at `hangEnd`) */
  hardBreak: boolean;
};

const isSpace = (char: string) => /\s/.test(char);

/**
 * Recovers each line of a wrapped `text` as offsets into its `source`
 * (`originalText`). Sound because a soft-wrapped continuation line never
 * starts with whitespace: the only source characters missing from `wrapped`
 * are the whitespace dropped at a wrap (before the line's "\n", if any).
 * `null` when `wrapped` isn't a wrapping of `source` (stale or non-NFC).
 */
export const alignWrappedText = (
  source: string,
  wrapped: string,
): AlignedLine[] | null => {
  const wrappedLines = wrapped.split("\n");
  const out: AlignedLine[] = [];
  let offset = 0;
  for (let i = 0; i < wrappedLines.length; i++) {
    const line = wrappedLines[i];
    if (!source.startsWith(line, offset)) {
      return null;
    }
    const start = offset;
    const end = offset + line.length;
    offset = end;
    // the whitespace `trimLineEndAtSoftBreak` / `trimLine` dropped
    while (
      offset < source.length &&
      source[offset] !== "\n" &&
      isSpace(source[offset])
    ) {
      offset++;
    }
    const hangEnd = offset;
    const hardBreak = source[offset] === "\n";
    if (hardBreak) {
      offset++;
    }
    out.push({ start, end, hangEnd, hardBreak });
  }
  return offset >= source.length || /^\s*$/.test(source.slice(offset))
    ? out
    : null;
};

// -----------------------------------------------------------------------------
// 5.6 positioning
// -----------------------------------------------------------------------------

export type RichTextRun = {
  start: number;
  end: number;
  text: string;
  style: TextRunStyle;
  font: FontString;
  fontSize: number;
  /** from the line's left edge */
  x: number;
  width: number;
  /** whitespace dropped at a wrap: measured, never drawn or decorated */
  hang: boolean;
};

export type RichTextLine = AlignedLine & {
  top: number;
  height: number;
  /** from the layout's top */
  baseline: number;
  /** the size that sets the line box: the largest run, at least the base */
  fontSize: number;
  /** without the hanging whitespace */
  width: number;
  runs: RichTextRun[];
};

export type RichTextLayout = {
  lines: RichTextLine[];
  width: number;
  height: number;
  maxFontSize: number;
  hasItalic: boolean;
};

/**
 * Splits each line into runs and places them. Runs that share a font (and
 * hang state) are measured together as one metric segment, and the runs in
 * it are placed by prefix widths, so kerning across a color change is kept.
 *
 * The line box follows CSS: the largest run on a line sets its height and
 * baseline, and the base size is the minimum (the strut).
 */
export const positionRichTextLines = (
  source: string,
  lines: readonly AlignedLine[],
  styles: TextStyles | null,
  base: TextLayoutBaseWithLineHeight,
  env?: RenderEnvironment,
): RichTextLayout => {
  const baseLineHeightPx = getLineHeightInPx(base.fontSize, base.lineHeight);
  let hasItalic = false;
  let uniform = true;

  const positioned = lines.map(
    (line): Omit<RichTextLine, "top" | "baseline"> => {
      const runs: RichTextRun[] = [];
      forEachStylePiece(
        styles,
        line.start,
        line.hangEnd,
        (start, end, style) => {
          runs.push({
            start,
            end,
            text: source.slice(start, end),
            style,
            font: getRunFont(style, base),
            fontSize: getRunFontSize(style, base),
            x: 0,
            width: 0,
            hang: start >= line.end,
          });
        },
        line.end,
      );

      let fontSize = base.fontSize;
      for (const run of runs) {
        fontSize = Math.max(fontSize, run.fontSize);
        if (run.style.italic && !run.hang) {
          hasItalic = true;
        }
      }

      // measure by metric segments
      let x = 0;
      let width = 0;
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
        const segmentText = source.slice(segmentStart, runs[j - 1].end);
        const segmentWidth = getLineWidth(segmentText, runs[i].font, env);
        const prefix = (offset: number) =>
          offset === segmentStart
            ? 0
            : offset === runs[j - 1].end
            ? segmentWidth
            : getLineWidth(
                segmentText.slice(0, offset - segmentStart),
                runs[i].font,
                env,
              );
        for (let k = i; k < j; k++) {
          const left = prefix(runs[k].start);
          runs[k].x = x + left;
          runs[k].width = prefix(runs[k].end) - left;
        }
        x += segmentWidth;
        if (!runs[i].hang) {
          width += segmentWidth;
        }
        i = j;
      }

      if (line.start === line.end) {
        // an empty line: the style of the "\n" that ends it, or else of the
        // one before it, decides its font (as typing there would get)
        const style = line.hardBreak
          ? getStyleAtOffset(styles, line.hangEnd)
          : line.start > 0 && source[line.start - 1] === "\n"
          ? getStyleAtOffset(styles, line.start - 1)
          : EMPTY_STYLE;
        fontSize = Math.max(fontSize, getRunFontSize(style, base));
        // as `measureText` measures an empty line
        width = getLineWidth(" ", getRunFont(style, base), env);
      }

      if (fontSize !== base.fontSize) {
        uniform = false;
      }

      return {
        ...line,
        height: getLineHeightInPx(fontSize, base.lineHeight),
        fontSize,
        width,
        runs,
      };
    },
  );

  let top = 0;
  let maxFontSize = base.fontSize;
  let width = 0;
  const out = positioned.map((line, index): RichTextLine => {
    // multiplied rather than summed when uniform, so that the heights are
    // bit-identical to `getTextHeight`'s
    const lineTop = uniform ? index * baseLineHeightPx : top;
    top += line.height;
    maxFontSize = Math.max(maxFontSize, line.fontSize);
    width = Math.max(width, line.width);
    return {
      ...line,
      top: lineTop,
      baseline:
        lineTop +
        getVerticalOffset(base.fontFamily, line.fontSize, line.height),
    };
  });

  return {
    lines: out,
    width,
    height: uniform ? out.length * baseLineHeightPx : top,
    maxFontSize,
    hasItalic,
  };
};

/** a line's left edge within a box `boxWidth` wide */
export const getLineX = (
  line: RichTextLine,
  textAlign: TextAlign,
  boxWidth: number,
) =>
  textAlign === "center"
    ? (boxWidth - line.width) / 2
    : textAlign === "right"
    ? boxWidth - line.width
    : 0;

/**
 * Where the source `offset` falls on `line`, from its left edge: at the
 * start of the line's first run for an offset before it, and at the end of
 * its last for one past it. Inside a run, its prefix is measured in its own
 * font.
 */
export const getLineOffsetX = (
  line: RichTextLine,
  offset: number,
  env?: RenderEnvironment,
) => {
  for (const run of line.runs) {
    if (offset <= run.start) {
      return run.x;
    }
    if (offset < run.end) {
      return (
        run.x +
        getLineWidth(run.text.slice(0, offset - run.start), run.font, env)
      );
    }
  }
  const last = line.runs[line.runs.length - 1];
  return last ? last.x + last.width : 0;
};

// -----------------------------------------------------------------------------
// 5.7 drop-in helpers
// -----------------------------------------------------------------------------

/**
 * What the drop-in helpers read of an element, so that they also serve
 * elements still being built (`newTextElement`) or resized (`{...el, fontSize}`).
 */
export type TextLayoutElement = Pick<
  ExcalidrawTextElement,
  "fontSize" | "fontFamily" | "lineHeight"
>;

/** whether `source` with `styles` takes the styled path (I2) */
const isStyledSource = (
  source: string,
  styles: TextStyles | null | undefined,
): styles is TextStyles =>
  hasTextStyles(styles) && !hasRTLChars(source) && isNFC(source);

/** unstyled: exactly `wrapText(source, getFontString(el), maxWidth, env)` */
export const wrapTextElement = (
  el: TextLayoutElement,
  source: string,
  textStyles: TextStyles | null | undefined,
  maxWidth: number,
  env?: RenderEnvironment,
): string => {
  if (!isStyledSource(source, textStyles)) {
    return wrapText(source, getFontString(el), maxWidth, env);
  }
  return breakRichTextLines(source, textStyles, el, maxWidth, env)
    .map((line) => line.text)
    .join("\n");
};

/**
 * unstyled: exactly `measureText(text, getFontString(el), el.lineHeight, env)`.
 * `text` is the wrapped text, `source` the text it was wrapped from.
 */
export const measureTextElement = (
  el: TextLayoutElement,
  text: string,
  source: string,
  textStyles: TextStyles | null | undefined,
  env?: RenderEnvironment,
): { width: number; height: number } => {
  if (isStyledSource(source, textStyles)) {
    const lines = alignWrappedText(source, text);
    if (lines) {
      const { width, height } = positionRichTextLines(
        source,
        lines,
        textStyles,
        el,
        env,
      );
      return { width, height };
    }
  }
  return measureText(text, getFontString(el), el.lineHeight, env);
};

type LayoutCacheEntry = {
  deps: readonly unknown[];
  layout: RichTextLayout | null;
};

const layoutCache = new WeakMap<ExcalidrawTextElement, LayoutCacheEntry>();

const getLayoutDeps = (
  el: ExcalidrawTextElement,
  env: RenderEnvironment | undefined,
): unknown[] => [
  el.text,
  el.originalText,
  el.textStyles,
  el.fontSize,
  el.fontFamily,
  el.lineHeight,
  env,
  getTextMetricsEpoch(),
];

const depsEqual = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * The layout of an element's stored `text` (styled when it passes the render
 * gate, else plain), or `null` for RTL text and `text` that isn't a wrapping
 * of `originalText`. Cached per element, and checked on every call, since
 * `scene.mutateElement` mutates in place.
 */
export const computeTextElementLayout = (
  el: ExcalidrawTextElement,
  env?: RenderEnvironment,
): RichTextLayout | null => {
  const deps = getLayoutDeps(el, env);
  const cached = layoutCache.get(el);
  if (cached && depsEqual(cached.deps, deps)) {
    return cached.layout;
  }
  let layout: RichTextLayout | null = null;
  if (!hasRTLChars(el.originalText)) {
    const styled = hasRenderableTextStyles(el);
    const lines = alignWrappedText(el.originalText, el.text);
    if (lines) {
      layout = positionRichTextLines(
        el.originalText,
        lines,
        styled ? el.textStyles ?? null : null,
        el,
        env,
      );
    } else if (styled && isDevEnv()) {
      console.warn(
        `rich text: text of element ${el.id} doesn't align with its originalText; rendering it plain`,
      );
    }
  }
  layoutCache.set(el, { deps, layout });
  return layout;
};

/**
 * The cached layout for renderers, the editor and hit-testing: `null` unless
 * the element passes the render gate (I2) and its `text` aligns, in which
 * case it is drawn plain.
 */
export const getTextElementLayout = (
  el: ExcalidrawTextElement,
  env?: RenderEnvironment,
): RichTextLayout | null =>
  hasRenderableTextStyles(el) ? computeTextElementLayout(el, env) : null;
