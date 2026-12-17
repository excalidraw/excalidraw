import { createContext, useContext } from "react";

import { getFontFamilyString, isCustomFontFamily } from "@excalidraw/common";

import type { FontFamily } from "@excalidraw/common";

import { useTopPicksDnD } from "../TopPicksDnD/topPicksDnD";

import { getFontPreviewText } from "./fontProviderInfo";

import type {
  CreateTopPicksGhost,
  TopPicksDnD,
} from "../TopPicksDnD/topPicksDnD";

/**
 * the ghost is just the font's icon on a strip-button tile (never the whole
 * list row), so it previews how the pick lands in the strip.
 *
 * The ghost lives outside the editor's CSS scope — the tile look is sampled
 * from a rendered strip button instead.
 */
const createFontGhost: CreateTopPicksGhost<FontFamily> = ({
  value,
  sourceEl,
  stripEl,
}) => {
  // the source may live in another window's document (e.g. a popout)
  const ownerDocument = sourceEl.ownerDocument;
  const ownerWindow = ownerDocument.defaultView ?? window;
  const isPick = sourceEl.dataset.topPickIndex != null;
  const template =
    (isPick
      ? sourceEl
      : stripEl.querySelector<HTMLElement>(
          "[data-top-pick-index]:not(.exc-active)",
        )) ?? stripEl.querySelector<HTMLElement>("[data-top-pick-index]")!;
  const templateStyle = ownerWindow.getComputedStyle(template);
  const templateRect = template.getBoundingClientRect();

  const tile = ownerDocument.createElement("div");
  tile.className = "excalidraw-font-dnd-ghost-tile";
  tile.style.backgroundColor = templateStyle.backgroundColor;
  tile.style.color = templateStyle.color;
  tile.style.borderStyle = "solid";
  tile.style.borderWidth = templateStyle.borderTopWidth;
  tile.style.borderColor = templateStyle.borderTopColor;
  tile.style.borderRadius = templateStyle.borderTopLeftRadius;

  const icon = sourceEl.querySelector("svg");
  // picks with a glyph sample, and custom fonts (pinned as a sample) dragged
  // from the list
  const hasSample = isPick
    ? !!sourceEl.querySelector(".exc-font-picker__top-pick-sample")
    : isCustomFontFamily(value);
  if (hasSample) {
    const sample = ownerDocument.createElement("span");
    sample.textContent = getFontPreviewText(value);
    // the ghost is outside the editor's CSS scope
    sample.style.fontFamily = getFontFamilyString({ fontFamily: value });
    sample.style.fontSize = "1rem";
    sample.style.lineHeight = "1";
    tile.appendChild(sample);
  } else if (icon) {
    const templateIconRect = template
      .querySelector("svg")
      ?.getBoundingClientRect();
    const iconClone = icon.cloneNode(true) as SVGSVGElement;
    if (templateIconRect) {
      iconClone.style.width = `${templateIconRect.width}px`;
      iconClone.style.height = `${templateIconRect.height}px`;
    }
    tile.appendChild(iconClone);
  }

  if (isPick) {
    return { content: tile, rect: templateRect };
  }

  // list rows: spawn from (and fly back to) the row's icon
  const anchorRect = (icon ?? sourceEl).getBoundingClientRect();
  return {
    content: tile,
    rect: new DOMRect(
      anchorRect.left + anchorRect.width / 2 - templateRect.width / 2,
      anchorRect.top + anchorRect.height / 2 - templateRect.height / 2,
      templateRect.width,
      templateRect.height,
    ),
  };
};

export type FontPickerDnD = TopPicksDnD<FontFamily>;

export const FontPickerDnDContext = createContext<FontPickerDnD | null>(null);

export const useFontPickerDnD = () => useContext(FontPickerDnDContext);

/** pinning fonts from the font picker list to the top-picks strip,
 * reordering the strip, and dropping fonts onto the favorites drop zone */
export const useFontTopPicksDnD = ({
  enabled,
  picks,
  onPicksChange,
  onFavoriteToggle,
}: {
  enabled: boolean;
  picks: readonly FontFamily[];
  onPicksChange: (picks: FontFamily[]) => void;
  /** a font got dropped on the favorites drop zone */
  onFavoriteToggle?: (fontFamily: FontFamily) => void;
}): FontPickerDnD =>
  useTopPicksDnD({
    enabled,
    picks,
    onPicksChange,
    createGhost: createFontGhost,
    onDropZoneDrop: onFavoriteToggle,
  });
