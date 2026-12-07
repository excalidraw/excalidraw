import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { TOP_CENTER_TRACK_VAR } from "../ui/regions/RegionItems";

import type { ToolbarToolType } from "../tools";

/**
 * Toolbar tools that may fold into the extra-tools dropdown when the toolbar
 * doesn't fit its column, in folding order (first folds first). Hand and
 * selection never fold.
 */
export const TOOLBAR_FOLD_ORDER: readonly Extract<
  ToolbarToolType,
  | "eraser"
  | "stickynote"
  | "text"
  | "freedraw"
  | "line"
  | "arrow"
  | "ellipse"
  | "diamond"
  | "rectangle"
>[] = [
  "eraser",
  "stickynote",
  "text",
  "freedraw",
  "line",
  "arrow",
  "ellipse",
  "diamond",
  "rectangle",
];

export type FoldableToolType = typeof TOOLBAR_FOLD_ORDER[number];

/** sub-pixel slack, so rounding can't flip a tool in and out */
const TOLERANCE_PX = 0.5;

const TRACK_VAR = TOP_CENTER_TRACK_VAR;

/**
 * How many tools (in `TOOLBAR_FOLD_ORDER`) fold so that a toolbar which is
 * `fullWidth` wide unfolded fits `availableWidth`, when each folded tool
 * frees `step`.
 */
export const getToolbarFoldCount = (
  fullWidth: number,
  step: number,
  availableWidth: number,
) =>
  Math.min(
    TOOLBAR_FOLD_ORDER.length,
    Math.max(0, Math.ceil((fullWidth - availableWidth - TOLERANCE_PX) / step)),
  );

/**
 * Lets the toolbar shrink to the width its column can give it, by folding
 * tools into the extra-tools dropdown.
 *
 * Every foldable tool takes the same width in the toolbar (a tool button +
 * the row gap: `step`), so how many tools fold is a closed-form function of
 * the column's width (`getToolbarFoldCount`). Nothing is measured per tool
 * or carried over between resizes: the same width always folds the same
 * tools.
 *
 * The toolbar is a region item of `top-center`, and other (host) items may
 * sit next to it, at their own size (the region doesn't collapse items). So
 * what is measured is the region's whole row: the toolbar folds to make room
 * for them too.
 *
 * The toolbar column's track is `minmax(<fully folded>, <unfolded>)` row
 * widths. Both bounds follow from the rendered row (`unfolded = its width +
 * folded tools × step`), so they don't change when tools fold — the column's
 * width
 * never depends on the folding state, and folding can't feed back into the
 * width it reacts to. The grid then gives the toolbar up to its full width
 * (the side columns still floor at their top region's content), and the
 * toolbar folds exactly as many tools as needed to fit what it got. Below
 * the fully folded width the top row overflows as before.
 *
 * A column resize is handled inside the ResizeObserver callback, so tools
 * fold in the same frame (folding only resizes the row, which is deeper
 * than the column — no ResizeObserver loop).
 *
 * Inert where layout isn't measurable (no ResizeObserver, zero sizes —
 * e.g. jsdom).
 *
 * @param toolbarRef the toolbar, rendered in the `top-center` region
 * @param layoutKey changes when a render changes the toolbar's own width
 *   (compact ⇄ full styles panel), so the track follows in the same commit.
 *   Other changes of the row's width (e.g. the collab laser button
 *   appearing, a host item placed next to the toolbar) are picked up by
 *   observing it, a frame later.
 */
export const useToolbarFolding = (
  toolbarRef: React.RefObject<HTMLElement | null>,
  layoutKey: unknown,
) => {
  const [foldedCount, setFoldedCount] = useState(0);

  /** the folded count the toolbar is currently rendered with */
  const renderedCountRef = useRef(foldedCount);
  useLayoutEffect(() => {
    renderedCountRef.current = foldedCount;
  });

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    const ResizeObserver = toolbar?.ownerDocument.defaultView?.ResizeObserver;
    const region = toolbar?.closest<HTMLElement>(".exc-region-top-center");
    const columns = region?.closest<HTMLElement>(".exc-region-columns");
    // the region's items: the toolbar, and whatever sits next to it
    const row = region?.querySelector<HTMLElement>(
      ".exc-region-top-center-content",
    );

    if (!toolbar || !ResizeObserver || !region || !columns || !row) {
      setFoldedCount(0);
      return;
    }

    /**
     * The unfolded row's width, the width a folded tool frees, and the
     * column track they give — or null where layout isn't measurable.
     */
    const measure = () => {
      // never folds, and is as wide as the tools that do
      const tool = toolbar.querySelector<HTMLElement>(
        '[data-testid="toolbar-hand"]',
      );
      const rowWidth = row.getBoundingClientRect().width;
      if (!tool?.parentElement || rowWidth <= 0) {
        return null;
      }
      const step =
        tool.getBoundingClientRect().width +
        (parseFloat(getComputedStyle(tool.parentElement).columnGap) || 0);
      const fullWidth = rowWidth + renderedCountRef.current * step;
      const minWidth = fullWidth - TOOLBAR_FOLD_ORDER.length * step;
      if (step <= 0 || minWidth <= 0) {
        return null;
      }
      return {
        fullWidth,
        step,
        track: `minmax(${Math.ceil(minWidth)}px, ${Math.ceil(fullWidth)}px)`,
      };
    };

    let metrics: ReturnType<typeof measure> = null;

    /** @param sync re-render before returning (not allowed in an effect) */
    const fold = (sync: boolean) => {
      const count = metrics
        ? getToolbarFoldCount(
            metrics.fullWidth,
            metrics.step,
            region.getBoundingClientRect().width,
          )
        : 0;
      if (count === renderedCountRef.current) {
        return;
      }
      if (sync) {
        flushSync(() => setFoldedCount(count));
      } else {
        setFoldedCount(count);
      }
    };

    /** sets the column track from the rendered toolbar, and folds to fit */
    const update = (sync: boolean) => {
      metrics = measure();
      if (!metrics) {
        columns.style.removeProperty(TRACK_VAR);
      } else if (columns.style.getPropertyValue(TRACK_VAR) !== metrics.track) {
        columns.style.setProperty(TRACK_VAR, metrics.track);
      }
      fold(sync);
    };

    let frame = 0;
    const observer = new ResizeObserver((entries) => {
      // the row resizes when tools fold (same track), or when its content
      // changes (e.g. the collab laser button, a forced tool hiding the lock
      // button, a host item placed next to the toolbar)
      if (
        entries.some((entry) => entry.target === row) &&
        measure()?.track !== metrics?.track
      ) {
        // a new track resizes the regions, which are observed and not
        // deeper than the toolbar: deferred to the next frame, so it can't
        // trip the ResizeObserver loop limit
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => update(true));
        return;
      }
      fold(true);
    });
    observer.observe(region);
    observer.observe(row);
    update(false);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      columns.style.removeProperty(TRACK_VAR);
    };
  }, [toolbarRef, layoutKey]);

  return foldedCount;
};
