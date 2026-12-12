import { isSafari } from "@excalidraw/common";

const RLM = "\u200f";
const supplementaryEmoji =
  /(?=[\u{10000}-\u{10ffff}])\p{Extended_Pictographic}/u;

// Older WebKit resolves the two UTF-16 surrogates as strong LTR characters
// on canvas. DOM selection resolves the whole emoji and can land elsewhere.
// https://commits.webkit.org/323224@main switched canvas to ICU.
const segmenters = new WeakMap<Document, Intl.Segmenter | null>();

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
const getSegmenter = (doc: Document) => {
  if (!segmenters.has(doc)) {
    const Segmenter = doc.defaultView?.Intl.Segmenter;
    let segmenter = null;
    try {
      if (Segmenter && needsCorrection(doc)) {
        segmenter = new Segmenter();
      }
    } catch {
      // Canvas readback can be disabled. Keep drawing the original line.
    }
    segmenters.set(doc, segmenter);
  }
  return segmenters.get(doc);
};

/** Only for fillText. Layout, editing and serialization use the authored text. */
export const getCanvasPaintText = (
  context: CanvasRenderingContext2D,
  text: string,
) => {
  if (
    !isSafari ||
    context.direction !== "rtl" ||
    !supplementaryEmoji.test(text) ||
    /\p{Bidi_Control}/u.test(text)
  ) {
    return text;
  }
  const doc = context.canvas?.ownerDocument;
  const segmenter = doc?.body && getSegmenter(doc);
  if (!segmenter) {
    return text;
  }

  const mirror = doc.createElement("div");
  mirror.setAttribute("aria-hidden", "true");
  Object.assign(mirror.style, {
    position: "fixed",
    left: "0",
    top: "0",
    visibility: "hidden",
    whiteSpace: "pre",
    direction: "rtl",
    width: "max-content",
    font: "32px sans-serif",
    pointerEvents: "none",
  });
  const node = mirror.appendChild(doc.createTextNode(text));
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
      if (!supplementaryEmoji.test(segment)) {
        continue;
      }
      // In an RTL grapheme WebKit places the first code unit to the right
      // of the last. Leave LTR runs and ambiguous boxes alone.
      const first = edge(index);
      const last = edge(index + segment.length - 1);
      if (first !== undefined && last !== undefined && first > last) {
        result += text.slice(from, index) + RLM + segment + RLM;
        from = index + segment.length;
      }
    }
    return result + text.slice(from);
  } finally {
    mirror.remove();
  }
};
