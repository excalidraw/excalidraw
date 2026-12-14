import {
  applyDarkModeFilter,
  getFontFamilyString,
  SVG_NS,
  THEME,
  toSafeTextLinkHref,
} from "@excalidraw/common";
import {
  getLineDecorationRects,
  getLineGlyphPieces,
  getLineHighlightRects,
  getLineX,
  getRichTextRunInk,
} from "@excalidraw/element";

import type { RichTextLayout } from "@excalidraw/element";
import type { ExcalidrawTextElement } from "@excalidraw/element/types";

import type { SVGRenderConfig } from "../scene/types";

/**
 * Appends a styled text element to `node` (its transformed `<g>`): the
 * highlight rects of every line, then per line one `<text>` with a `<tspan>`
 * per glyph piece, then the underline and strikethrough rects. Each tspan has an explicit x, pinning it to our
 * measurement, so the rects stay aligned even when the viewer's metrics
 * differ. Bold and italic are synthesized by the viewer, as the built-in
 * faces are single regular faces.
 *
 * A link's tspan is wrapped in an `<a>` inside the `<text>`, with only an
 * http(s) or mailto href (`toSafeTextLinkHref`); any other link is drawn as
 * one but links nowhere. Not inside an element that links as a whole: its
 * own `<a>` wraps the `<g>` already, and an `<a>` can't hold another.
 */
export const appendRichTextToSvg = (
  node: SVGElement,
  element: ExcalidrawTextElement,
  layout: RichTextLayout,
  renderConfig: Pick<SVGRenderConfig, "theme">,
) => {
  const doc = node.ownerDocument;
  const isDarkMode = renderConfig.theme === THEME.DARK;
  const baseFill = applyDarkModeFilter(element.strokeColor, isDarkMode);
  const getHref = (link: string | undefined) =>
    link === undefined || element.link ? null : toSafeTextLinkHref(link);

  // every line's highlights first, behind all the text (as on the canvas)
  for (const line of layout.lines) {
    const lineX = getLineX(line, element.textAlign, element.width);
    for (const rect of getLineHighlightRects(line, lineX, element.fontFamily)) {
      const highlight = doc.createElementNS(SVG_NS, "rect");
      highlight.setAttribute("x", `${rect.x}`);
      highlight.setAttribute("y", `${rect.y}`);
      highlight.setAttribute("width", `${rect.width}`);
      highlight.setAttribute("height", `${rect.height}`);
      highlight.setAttribute(
        "fill",
        applyDarkModeFilter(rect.color, isDarkMode),
      );
      node.appendChild(highlight);
    }
  }

  for (const line of layout.lines) {
    const lineX = getLineX(line, element.textAlign, element.width);
    const pieces = getLineGlyphPieces(element, line);

    if (pieces.length) {
      const text = doc.createElementNS(SVG_NS, "text");
      text.setAttribute("x", `${lineX}`);
      text.setAttribute("y", `${line.baseline}`);
      text.setAttribute("font-family", getFontFamilyString(element));
      text.setAttribute("font-size", `${element.fontSize}px`);
      text.setAttribute("fill", baseFill);
      text.setAttribute("text-anchor", "start");
      text.setAttribute("style", "white-space: pre;");
      text.setAttribute("direction", "ltr");
      text.setAttribute("dominant-baseline", "alphabetic");

      for (const piece of pieces) {
        const tspan = doc.createElementNS(SVG_NS, "tspan");
        tspan.setAttribute("x", `${lineX + piece.x}`);
        // only what differs from the <text>
        if (piece.style.bold) {
          tspan.setAttribute("font-weight", "bold");
        }
        if (piece.style.italic) {
          tspan.setAttribute("font-style", "italic");
        }
        if (piece.fontSize !== element.fontSize) {
          tspan.setAttribute("font-size", `${piece.fontSize}px`);
        }
        const fill = applyDarkModeFilter(piece.color, isDarkMode);
        if (fill !== baseFill) {
          tspan.setAttribute("fill", fill);
        }
        tspan.textContent = piece.text;
        const href = getHref(piece.style.link);
        if (href) {
          // (the attribute is escaped when the SVG is serialized)
          const anchor = doc.createElementNS(SVG_NS, "a");
          anchor.setAttribute("href", href);
          anchor.appendChild(tspan);
          text.appendChild(anchor);
        } else {
          text.appendChild(tspan);
        }
      }
      node.appendChild(text);
    }

    for (const rect of getLineDecorationRects(line, lineX, (run) =>
      getRichTextRunInk(element, run),
    )) {
      const decoration = doc.createElementNS(SVG_NS, "rect");
      decoration.setAttribute("x", `${rect.x}`);
      decoration.setAttribute("y", `${rect.y}`);
      decoration.setAttribute("width", `${rect.width}`);
      decoration.setAttribute("height", `${rect.height}`);
      decoration.setAttribute(
        "fill",
        applyDarkModeFilter(rect.color, isDarkMode),
      );
      node.appendChild(decoration);
    }
  }
};
