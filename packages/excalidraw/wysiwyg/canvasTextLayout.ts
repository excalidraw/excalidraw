import { getFontString, hasRTLChars, isRTL } from "@excalidraw/common";
import {
  getLineHeightInPx,
  getLineWidth,
  type WrappedTextLine,
} from "@excalidraw/element";
import { clamp } from "@excalidraw/math";

import type { ExcalidrawTextElement } from "@excalidraw/element/types";

import { measureNativeLineCaretPositions } from "./measureNativeLine";

import type App from "../components/App";

// A break inside a word has one offset but two places to put the caret.
export type TextPosition = { offset: number; row: number };

type Span = { left: number; right: number };

// WebKit can include the preceding character when containing() is called
// on a high surrogate ("a🍕" at 1 returns "a🍕"). Both UTF-16 units are in
// the same segment, so query the low surrogate instead.
export const segmentAt = (
  segments: Intl.Segments,
  value: string,
  offset: number,
) =>
  segments.containing(
    (value.codePointAt(offset) ?? 0) > 0xffff ? offset + 1 : offset,
  );

/**
 * Invert the saved wrapping, without fitting the text again at this device's
 * widths. A soft break can consume any number of spaces, or no character at
 * all. A hard break consumes a newline, even between two empty rows.
 */
export const getCanvasTextLines = (
  value: string,
  rendered: string,
): WrappedTextLine[] => {
  let next = 0;
  let carry = 0;
  return rendered
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((text) => {
      const start = next;
      let end = start + text.length;
      // The wrapper composes accents (NFC). Count both sides in decomposed
      // units only where they differ. Very narrow rows can split even one
      // source character, so carry any excess units over to the next row.
      if (carry || !value.startsWith(text, start)) {
        const target = text.normalize("NFD").length;
        let length = carry;
        end = start;
        while (length < target && end < value.length && value[end] !== "\n") {
          const char = String.fromCodePoint(value.codePointAt(end)!);
          length += char.normalize("NFD").length;
          end += char.length;
        }
        carry = Math.max(0, length - target);
      }
      next = end;
      if (!carry) {
        while (
          next < value.length &&
          value[next] !== "\n" &&
          /\s/.test(value[next])
        ) {
          next++;
        }
        if (value[next] === "\n") {
          next++;
        }
      }
      return { start, end, text };
    });
};

/** Geometry in the unrotated text's own coordinates, in scene units. */
export class CanvasTextLayout {
  readonly rows;
  readonly lineHeight;
  private readonly font;
  private readonly rtl;
  private segments?: Intl.Segments;
  private readonly metrics = new Map<
    number,
    ReturnType<CanvasTextLayout["measureRow"]>
  >();

  constructor(
    private app: Pick<App, "ownerDocument" | "renderEnvironment">,
    private element: ExcalidrawTextElement,
    private graphemes: Intl.Segmenter,
    private mirror?: HTMLDivElement,
  ) {
    this.rows = getCanvasTextLines(element.originalText, element.text);
    this.lineHeight = getLineHeightInPx(element.fontSize, element.lineHeight);
    this.font = getFontString(element);
    // renderElement sets the direction once for the whole element.
    this.rtl = isRTL(element.text);
  }

  position(offset: number, preferredRow?: number): TextPosition {
    if (preferredRow !== undefined) {
      const line = this.rows[preferredRow];
      if (line && line.start <= offset && offset <= line.end) {
        return { offset, row: preferredRow };
      }
    }
    return {
      offset,
      row: Math.max(
        0,
        this.rows.findLastIndex((line) => line.start <= offset),
      ),
    };
  }

  graphemeAt(offset: number) {
    this.segments ??= this.graphemes.segment(this.element.originalText);
    return segmentAt(this.segments, this.element.originalText, offset);
  }

  // The wrapper can break a very long word between a letter and a combining
  // mark. Keep the saved rows, but never insert text inside that character.
  caretAt(row: number, offset: number, forward: boolean): TextPosition {
    const part = this.graphemeAt(offset);
    if (part && part.index < offset) {
      return this.position(
        part.index + (forward ? part.segment.length : 0),
        row,
      );
    }
    return { row, offset };
  }

  /** End includes authored trailing spaces at a hard break or end of text. */
  endOfLine(row: number) {
    const next = this.rows[row + 1];
    if (!next) {
      return this.element.originalText.length;
    }
    return this.element.originalText[next.start - 1] === "\n"
      ? next.start - 1
      : this.rows[row].end;
  }

  private measureRow(row: WrappedTextLine) {
    const { width, textAlign, originalText } = this.element;
    const source = originalText.slice(row.start, row.end);
    const measure = (str: string) =>
      getLineWidth(str, this.font, this.app.renderEnvironment);
    const advance = measure(row.text);
    const left =
      textAlign === "center"
        ? (width - advance) / 2
        : textAlign === "right"
        ? width - advance
        : 0;

    // Segment only the row under the pointer, and search it without
    // measuring every character.
    let boundaries: number[] | undefined;
    const getStops = () => {
      if (!boundaries) {
        boundaries = Array.from(
          this.graphemes.segment(source),
          ({ index }) => index,
        );
        boundaries.push(source.length);
      }
      return boundaries;
    };

    // Canvas has no portable API for the visual order of a bidi line.
    // Ask the browser only about this single, unwrapped row, and scale
    // its caret and selection positions to the canvas advance.
    const measureBidi = () => {
      if (!this.rtl && !hasRTLChars(source)) {
        return null;
      }
      const native = measureNativeLineCaretPositions({
        ownerDocument: this.app.ownerDocument,
        text: source,
        font: this.font,
        lineHeightPx: this.lineHeight,
        direction: this.rtl ? "rtl" : "ltr",
        offsets: getStops(),
        measureSpans: true,
        mirror: this.mirror,
      });
      if (!native?.width) {
        return null;
      }
      const project = (x: number) =>
        left + ((x - native.left) * advance) / native.width;
      return {
        positions: native.positions.map(project),
        spans: native.spans.map(({ left, right }) => ({
          left: project(left),
          right: project(right),
        })),
      };
    };
    // A fully selected row needs just its canvas advance. Defer the DOM
    // work until a selection or a caret actually stops inside a bidi row.
    let visual: ReturnType<typeof measureBidi> | undefined;
    const getBidi = () => {
      if (visual === undefined) {
        visual = measureBidi();
      }
      return visual;
    };
    const advances = new Map<number, number>([
      [0, 0],
      [source.length, advance],
    ]);
    const xAt = (offset: number) => {
      const bidi = getBidi();
      if (bidi) {
        const i = getStops().findLastIndex((stop) => stop <= offset);
        return bidi.positions[i];
      }
      let before = advances.get(offset);
      if (before === undefined) {
        // Splitting a pair like AV loses its kerning. Share the difference
        // across the boundary by measuring the caret from both ends.
        const prefix = measure(source.slice(0, offset));
        const suffix = measure(source.slice(offset));
        before = (prefix + advance - suffix) / 2;
        advances.set(offset, before);
      }
      return left + (this.rtl ? advance - before : before);
    };
    const closest = (x: number, character: boolean) => {
      const stops = getStops();
      const bidi = getBidi();
      if (bidi) {
        if (character) {
          const hit = bidi.spans.findIndex(
            (span) => span.left <= x && x < span.right,
          );
          if (hit !== -1) {
            return stops[hit];
          }
        }
        let best = 0;
        for (let i = 1; i < stops.length; i++) {
          if (
            Math.abs(bidi.positions[i] - x) < Math.abs(bidi.positions[best] - x)
          ) {
            best = i;
          }
        }
        return stops[best];
      }
      let lo = 0;
      let hi = stops.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (this.rtl ? xAt(stops[mid]) >= x : xAt(stops[mid]) <= x) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      // Double-click selects the character under the pointer, even on
      // the half closer to the insertion point *after* the character.
      return character ||
        Math.abs(xAt(stops[lo]) - x) <= Math.abs(xAt(stops[hi]) - x)
        ? stops[lo]
        : stops[hi];
    };
    const spans = (start: number, end: number): Span[] => {
      if (start === 0 && end === source.length) {
        return [{ left, right: left + advance }];
      }
      const bidi = getBidi();
      if (!bidi) {
        const a = xAt(start);
        const b = xAt(end);
        return [{ left: Math.min(a, b), right: Math.max(a, b) }];
      }
      const stops = getStops();
      return bidi.spans.filter(
        (_, i) => stops[i] < end && stops[i + 1] > start,
      );
    };
    return {
      xAt,
      closest,
      spans,
      trailingEdge: this.rtl ? left : left + advance,
    };
  }

  private getMetrics(index: number) {
    let metrics = this.metrics.get(index);
    if (!metrics) {
      metrics = this.measureRow(this.rows[index]);
      this.metrics.set(index, metrics);
    }
    return metrics;
  }

  pointAt({ row, offset }: TextPosition) {
    return {
      x: this.getMetrics(row).xAt(
        Math.min(offset, this.rows[row].end) - this.rows[row].start,
      ),
      y: row * this.lineHeight,
    };
  }

  hitTest(
    x: number,
    y: number,
    mode: "caret" | "character" | "up" | "down" = "caret",
  ): TextPosition {
    const row = clamp(Math.floor(y / this.lineHeight), 0, this.rows.length - 1);
    const { start } = this.rows[row];
    const offset =
      start + this.getMetrics(row).closest(x, mode === "character");
    return this.caretAt(
      row,
      offset,
      mode === "down" || (mode === "caret" && offset !== start),
    );
  }

  selection(start: number, end: number) {
    const rects: (Span & { top: number })[] = [];
    for (let i = this.position(start).row; i < this.rows.length; i++) {
      const row = this.rows[i];
      if (row.start >= end) {
        break;
      }
      const metrics = this.getMetrics(i);
      const top = i * this.lineHeight;
      const spans =
        start < row.end
          ? metrics.spans(
              Math.max(0, start - row.start),
              Math.min(end, row.end) - row.start,
            )
          : [];
      // A selected newline (including an empty row) or a run of omitted
      // spaces gets a short highlight beyond the last glyph.
      if (
        end > row.end &&
        (this.rows[i + 1]?.start ?? this.element.originalText.length) > row.end
      ) {
        const x = metrics.trailingEdge;
        const size = this.lineHeight / 4;
        spans.push(
          this.rtl
            ? { left: x - size, right: x }
            : { left: x, right: x + size },
        );
      }
      // A logically contiguous bidi range can have several visual pieces.
      for (const span of spans.sort((a, b) => a.left - b.left)) {
        const prev = rects.at(-1);
        if (prev && prev.top === top && span.left <= prev.right + 0.01) {
          prev.right = Math.max(prev.right, span.right);
        } else if (span.right > span.left) {
          rects.push({ ...span, top });
        }
      }
    }
    return rects;
  }
}
