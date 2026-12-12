import { clamp } from "@excalidraw/math";

import type { FontString } from "@excalidraw/element/types";

export type NativeLineLayout = {
  text: string;
  font: FontString;
  lineHeightPx: number;
  direction: "ltr" | "rtl";
  ownerDocument: Document;
};

type Span = Pick<DOMRect, "left" | "right">;

type NativeLineMetrics = {
  left: number;
  width: number;
  positions: number[];
  spans: Span[];
  /** Source offsets in left-to-right screen order. */
  order?: number[];
};

// A collapsed range can put both ends of a bidi run on the same side.
// For the canvas editor, give every boundary one position, shared by
// clicks and keys. In "aאבb", the Hebrew letters meet in the middle.
// Once joined, their box meets "a" at its left edge and "b" at its right.
// This also handles nested runs (e.g. numbers inside an Arabic word).
const getBidiCarets = (
  spans: Span[],
  offsets: readonly number[],
  line: Span,
) => {
  const count = spans.length;
  // A single rectangle doesn't tell us which way the letter faces.
  if (count < 2) {
    return null;
  }
  // Compare centers, since DOM rectangles may round, overlap or have gaps.
  const boxes = spans.map(({ left, right }, index) => ({ left, right, index }));
  const visual = boxes
    .slice()
    .sort((a, b) => a.left + a.right - (b.left + b.right));
  const rtl = visual[0].index > visual[count - 1].index;
  const positions = [rtl ? line.right : line.left];
  positions[count] = rtl ? line.left : line.right;
  const order = [rtl ? offsets[count] : offsets[0]];
  order[count] = rtl ? offsets[0] : offsets[count];

  // Scan left to right. Merge visual neighbors once they also touch in
  // the source string. Each merge identifies one more caret.
  const runs: { from: number; to: number; at: number }[] = [];
  for (let i = 0; i < count; i++) {
    // Share each edge between the two highlights and the caret.
    const box = visual[i];
    box.left = i ? visual[i - 1].right : line.left;
    box.right =
      i + 1 === count
        ? line.right
        : clamp((box.right + visual[i + 1].left) / 2, box.left, line.right);
    let at = i;
    let from = box.index;
    let to = from + 1;
    while (runs.length) {
      const prev = runs[runs.length - 1];
      if (from !== prev.to && to !== prev.from) {
        break;
      }
      const boundary = Math.max(from, prev.from);
      positions[boundary] = visual[at].left;
      order[at] = offsets[boundary];
      from = Math.min(from, prev.from);
      to = Math.max(to, prev.to);
      at = prev.at;
      runs.pop();
    }
    runs.push({ from, to, at });
  }
  return runs.length === 1 ? { positions, order, spans: boxes } : null;
};

/**
 * Where the caret shows at each of `offsets` into a line of text, as the
 * browser lays the line out, bidirectionally: the x of each (px, from the
 * viewport's left), and of the line's left edge. Null where it can't tell.
 */
export const measureNativeLineCaretPositions = ({
  text,
  font,
  lineHeightPx,
  direction,
  ownerDocument,
  offsets,
  measureSpans = false,
  mirror: reusableMirror,
}: NativeLineLayout & {
  offsets: readonly number[];
  /** Canvas only. Supply every grapheme boundary to also get visual order. */
  measureSpans?: boolean;
  mirror?: HTMLDivElement;
}): NativeLineMetrics | null => {
  if (
    !text ||
    !ownerDocument.body ||
    typeof ownerDocument.createRange !== "function"
  ) {
    return null;
  }

  const mirror = reusableMirror ?? ownerDocument.createElement("div");
  const textNode =
    mirror.firstChild ?? mirror.appendChild(ownerDocument.createTextNode(""));
  textNode.nodeValue = text;
  const range = ownerDocument.createRange();

  mirror.dir = direction;
  mirror.setAttribute("aria-hidden", "true");
  Object.assign(mirror.style, {
    position: "fixed",
    top: "0",
    left: "0",
    margin: 0,
    padding: 0,
    border: 0,
    opacity: "0",
    pointerEvents: "none",
    whiteSpace: "pre",
    font,
    lineHeight: `${lineHeightPx}px`,
  });
  if (!mirror.isConnected) {
    ownerDocument.body.append(mirror);
  }

  try {
    range.selectNodeContents(textNode);
    const line = range.getBoundingClientRect();
    const { left, width } = line;
    const spans: Span[] = [];
    if (measureSpans) {
      for (let i = 1; i < offsets.length; i++) {
        range.setStart(textNode, offsets[i - 1]);
        range.setEnd(textNode, offsets[i]);
        // WebKit can include a zero-width rect from the previous bidi run.
        // Its bounding box would cover the whole run for a single letter.
        const rects = range.getClientRects();
        const span =
          rects.length === 1
            ? rects[0]
            : Array.from(rects).find((rect) => rect.width > 0);
        spans.push(
          span ?? rects[rects.length - 1] ?? range.getBoundingClientRect(),
        );
      }
      const carets = getBidiCarets(spans, offsets, line);
      if (carets) {
        return { left, width, ...carets };
      }
    }
    // The DOM editor asks for native affinity. Also use it if the
    // rectangles don't determine an unambiguous order.
    const positions: number[] = [];
    for (const offset of offsets) {
      range.setStart(textNode, offset);
      range.setEnd(textNode, offset);
      const caretRect = range.getBoundingClientRect();

      if (!Number.isFinite(caretRect.left)) {
        return null;
      }

      positions.push(caretRect.left);
    }
    const order = measureSpans
      ? positions
          .map((_, i) => i)
          .sort((a, b) => positions[a] - positions[b])
          .map((i) => offsets[i])
      : undefined;
    return { left, width, positions, spans, order };
  } catch {
    return null;
  } finally {
    if (!reusableMirror) {
      mirror.remove();
    }
  }
};
