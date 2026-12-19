import { useEffect, useState } from "react";

import { exportScene } from "../scene/export";

import { atom, useAtom } from "../editor-jotai";

import { useAppStateValue } from "./useAppStateValue";

import type { AppState, LibraryItem } from "../types";

/** previews are exported in one theme, and re-exported when it changes */
export type SvgCache = Map<
  LibraryItem["id"],
  { theme: AppState["theme"]; svg: SVGSVGElement }
>;

export const libraryItemSvgsCache = atom<SvgCache>(new Map());

/**
 * Exports in the editor's theme, so a dark preview's colors are the ones the
 * canvas draws the item with.
 */
const exportLibraryItemToSvg = async (
  elements: LibraryItem["elements"],
  theme: AppState["theme"],
) => {
  return await exportScene({
    type: "svg",
    data: {
      elements,
      files: null,
    },
    config: {
      theme,
      skipInliningFonts: true,
      canvasBackgroundColor: false,
    },
  });
};

export const useLibraryItemSvg = (
  id: LibraryItem["id"] | null,
  elements: LibraryItem["elements"] | undefined,
  svgCache: SvgCache,
  ref: React.RefObject<HTMLDivElement | null>,
): SVGSVGElement | undefined => {
  const [svg, setSvg] = useState<SVGSVGElement>();
  const theme = useAppStateValue("theme");

  useEffect(() => {
    if (elements) {
      if (id) {
        // Try to load cached svg
        const cached = svgCache.get(id);

        if (cached?.theme === theme) {
          setSvg(cached.svg);
        } else {
          // When there is no svg in cache export it and save to cache
          (async () => {
            const exportedSvg = await exportLibraryItemToSvg(elements, theme);
            // TODO: should likely be removed for custom fonts
            exportedSvg.querySelector(".style-fonts")?.remove();

            if (exportedSvg) {
              svgCache.set(id, { theme, svg: exportedSvg });
              setSvg(exportedSvg);
            }
          })();
        }
      } else {
        // When we have no id (usualy selected items from canvas) just export the svg
        (async () => {
          const exportedSvg = await exportLibraryItemToSvg(elements, theme);
          setSvg(exportedSvg);
        })();
      }
    }
  }, [id, elements, svgCache, setSvg, theme]);

  useEffect(() => {
    const node = ref.current;

    if (!node) {
      return;
    }

    if (svg) {
      node.innerHTML = svg.outerHTML;
    }

    return () => {
      node.innerHTML = "";
    };
  }, [svg, ref]);

  return svg;
};

export const useLibraryCache = () => {
  const [svgCache] = useAtom(libraryItemSvgsCache);

  const clearLibraryCache = () => svgCache.clear();

  const deleteItemsFromLibraryCache = (items: LibraryItem["id"][]) => {
    items.forEach((item) => svgCache.delete(item));
  };

  return {
    clearLibraryCache,
    deleteItemsFromLibraryCache,
    svgCache,
  };
};
