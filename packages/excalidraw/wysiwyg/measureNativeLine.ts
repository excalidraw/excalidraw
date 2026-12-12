import type { FontString } from "@excalidraw/element/types";

export type NativeLineLayout = {
  text: string;
  font: FontString;
  lineHeightPx: number;
  direction: "ltr" | "rtl";
  ownerDocument: Document;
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
  measureSpans?: boolean;
  mirror?: HTMLDivElement;
}) => {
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
  const positions: number[] = [];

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
    const { left, width } = range.getBoundingClientRect();
    const spans: Pick<DOMRect, "left" | "right">[] = [];
    for (const offset of offsets) {
      if (measureSpans && positions.length) {
        range.setEnd(textNode, offset);
        spans.push(range.getBoundingClientRect());
      }
      range.setStart(textNode, offset);
      range.setEnd(textNode, offset);
      const caretRect = range.getBoundingClientRect();

      if (!Number.isFinite(caretRect.left)) {
        return null;
      }

      positions.push(caretRect.left);
    }
    return { left, width, positions, spans };
  } catch {
    return null;
  } finally {
    if (!reusableMirror) {
      mirror.remove();
    }
  }
};
