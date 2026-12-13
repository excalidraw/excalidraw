import { hasRTLChars, isSafari } from "@excalidraw/common";

const RLM = "\u200f";
const RLE = "\u202b";
const LRO = "\u202d";
const PDF = "\u202c";

// Neutral surrogate pairs: pictographs and skin tones (also on ☝🏽, ✋🏽).
// Enclosed letters and ideographs (e.g. 🆗, 🈹) and U+1F7DA have their own
// strong LTR direction.
// https://www.unicode.org/Public/UNIDATA/extracted/DerivedBidiClass.txt
const neutralEmoji =
  /(?=[\u{10000}-\u{10ffff}])(?![\u{1f100}-\u{1f2ff}\u{1f7da}])[\p{Extended_Pictographic}\p{Emoji_Modifier}]/u;
const allNeutralEmoji = new RegExp(neutralEmoji, "gu");

type Correction = {
  segmenter: Intl.Segmenter;
  /** By direction and row. Typing and zooming repaint unchanged rows. */
  paintTexts: Map<string, string>;
};

// Older WebKit resolves the two UTF-16 surrogates as strong LTR characters
// on canvas. DOM selection resolves the whole emoji and can land elsewhere.
// https://commits.webkit.org/323224@main switched canvas to ICU.
const corrections = new WeakMap<Document, Correction | null>();

const needsCorrection = (doc: Document) => {
  // Both lines should have the rocket at the left edge, with or without
  // the explicit right-to-left mark. Only read this detached test canvas.
  const canvas = doc.createElement("canvas");
  canvas.width = 24;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx || typeof ctx.direction !== "string") {
    return false;
  }
  ctx.direction = "rtl";
  ctx.textAlign = "left";
  ctx.font = "24px sans-serif";
  ctx.fillText("A     🚀", 0, 24);
  ctx.fillText(`A     ${RLM}🚀`, 0, 56);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  // Compare alpha, allowing for small differences at antialiased edges.
  const half = data.length / 2;
  let changed = 0;
  for (let i = 3; i < half; i += 4) {
    if (Math.abs(data[i] - data[i + half]) > 64) {
      changed++;
    }
  }
  return changed > 32;
};

// Cache the probe per document, including a negative or blocked result.
const getCorrection = (doc: Document) => {
  if (!corrections.has(doc)) {
    const Segmenter = doc.defaultView?.Intl.Segmenter;
    let correction = null;
    try {
      if (Segmenter && needsCorrection(doc)) {
        correction = { segmenter: new Segmenter(), paintTexts: new Map() };
      }
    } catch {
      // Canvas readback can be disabled. Keep drawing the original line.
    }
    corrections.set(doc, correction);
  }
  return corrections.get(doc);
};

const correctEmojiOrder = (
  doc: Document,
  segmenter: Intl.Segmenter,
  direction: string,
  text: string,
) => {
  const mirror = doc.createElement("div");
  mirror.setAttribute("aria-hidden", "true");
  Object.assign(mirror.style, {
    position: "fixed",
    left: "0",
    top: "0",
    visibility: "hidden",
    whiteSpace: "pre",
    direction,
    width: "max-content",
    font: "32px sans-serif",
    pointerEvents: "none",
  });
  // WebKit can give both halves of a surrogate pair the same rectangle.
  // Two neutral bullets give us distinct edges while preserving UTF-16
  // offsets. Only the mirror sees them. Segment and paint the original.
  const node = mirror.appendChild(
    doc.createTextNode(text.replace(allNeutralEmoji, "••")),
  );
  const range = doc.createRange();
  // WebKit can also report a zero-width box from the neighboring bidi run.
  const edge = (at: number) => {
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    return Array.from(range.getClientRects()).find((rect) => rect.width > 0)
      ?.left;
  };

  let result = "";
  let from = 0;
  doc.body.appendChild(mirror);
  try {
    for (const { index, segment } of segmenter.segment(text)) {
      const at = index + segment.search(neutralEmoji);
      if (at < index) {
        continue;
      }
      // In an RTL run the first bullet is to the right of the second.
      // The grapheme's other units can be selectors or tags without a box.
      const first = edge(at);
      const second = edge(at + 1);
      if (first !== undefined && second !== undefined && first > second) {
        // The override keeps the whole emoji in one run. Otherwise WebKit
        // draws a sequence with a BMP symbol (🤷‍♂️, ❤️‍🔥) as two glyphs.
        const emoji = LRO + segment + PDF;
        // In an LTR paragraph the marks alone still let WebKit split
        // the RTL run. Give the emoji an explicit RTL embedding as well.
        result +=
          text.slice(from, index) +
          RLM +
          (direction === "ltr" ? RLE + emoji + PDF : emoji) +
          RLM;
        from = index + segment.length;
      }
    }
    return result + text.slice(from);
  } finally {
    mirror.remove();
  }
};

/** Only for fillText. Layout, editing and serialization use the authored text. */
export const getCanvasPaintText = (
  context: CanvasRenderingContext2D,
  text: string,
) => {
  if (!isSafari || !neutralEmoji.test(text) || /\p{Bidi_Control}/u.test(text)) {
    return text;
  }
  const { direction } = context;
  if (direction !== "rtl" && (direction !== "ltr" || !hasRTLChars(text))) {
    return text;
  }
  const doc = context.canvas?.ownerDocument;
  const correction = doc?.body && getCorrection(doc);
  if (!correction) {
    return text;
  }
  const { segmenter, paintTexts } = correction;
  const key = direction + text;
  let paintText = paintTexts.get(key);
  if (paintText === undefined) {
    paintText = correctEmojiOrder(doc, segmenter, direction, text);
    if (paintTexts.size >= 1000) {
      paintTexts.clear();
    }
    paintTexts.set(key, paintText);
  }
  return paintText;
};
