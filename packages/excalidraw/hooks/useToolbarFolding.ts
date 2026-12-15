import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import type { ToolbarPosition } from "../types";

/**
 * Listed in toolbar order, which the extra-tools menu also follows.
 * Lower priorities fold first. Hand and selection never fold.
 */
const TOOLBAR_PRIORITIES = {
  rectangle: 4,
  diamond: 0,
  ellipse: 2,
  arrow: 4,
  line: 1,
  freedraw: 3,
  text: 4,
  stickynote: 2,
  eraser: 3,
};

export type FoldableToolType = keyof typeof TOOLBAR_PRIORITIES;

const FOLDABLE_TOOLS = Object.keys(TOOLBAR_PRIORITIES) as FoldableToolType[];

// For equal priorities, fold from the end of the toolbar first.
const TOOLBAR_FOLD_ORDER = [...FOLDABLE_TOOLS]
  .reverse()
  .sort((a, b) => TOOLBAR_PRIORITIES[a] - TOOLBAR_PRIORITIES[b]);

export const getFoldedTools = (count: number) => {
  const folded = new Set(TOOLBAR_FOLD_ORDER.slice(0, count));
  return FOLDABLE_TOOLS.filter((type) => folded.has(type));
};

/** sub-pixel slack, so rounding can't flip a tool in and out */
const TOLERANCE_PX = 0.5;

const TRACK_VAR = "--exc-toolbar-track";
/** the unfolded toolbar's width, for the bottom band's side budgets */
export const TOOLBAR_SIZE_VAR = "--exc-toolbar-size";

/**
 * How many tools (in `TOOLBAR_FOLD_ORDER`) fold so that a toolbar which is
 * `fullSize` long unfolded fits `availableSize`, when each folded tool
 * frees `step`. The same along either axis.
 */
export const getToolbarFoldCount = (
  fullSize: number,
  step: number,
  availableSize: number,
) =>
  Math.min(
    TOOLBAR_FOLD_ORDER.length,
    Math.max(0, Math.ceil((fullSize - availableSize - TOLERANCE_PX) / step)),
  );

/**
 * Where a toolbar docked to `position` has to fit, inside `.exc-regions`:
 *
 * - `region`  the box whose size (along `axis`) the toolbar fits into
 * - `grid`    the grid whose toolbar track is `minmax(<fully folded>,
 *             <unfolded>)`, or null where nothing negotiates the size
 *
 * Top: the top-center region, in the columns' grid. Bottom: the band's
 * toolbar column. Left/right: the center region holding the toolbar rail,
 * which fills its column's height whatever the toolbar's (so its height
 * can't depend on the folding).
 */
const getFoldTarget = (root: HTMLElement, position: ToolbarPosition) => {
  if (position === "top") {
    const grid = root.querySelector<HTMLElement>(".exc-region-columns");
    const region = grid?.querySelector<HTMLElement>(".exc-region-top-center");
    return grid && region ? { grid, region, axis: "x" as const } : null;
  }
  if (position === "bottom") {
    const grid = root.querySelector<HTMLElement>(".exc-region-bottom");
    const region = grid?.querySelector<HTMLElement>(
      ":scope > .exc-region-bottom-toolbar",
    );
    return grid && region ? { grid, region, axis: "x" as const } : null;
  }
  const region = root.querySelector<HTMLElement>(".exc-region-center--toolbar");
  return region ? { grid: null, region, axis: "y" as const } : null;
};

/**
 * Lets the toolbar shrink to the space its edge can give it, by folding
 * tools into the extra-tools dropdown: its width when docked to the top or
 * bottom, its height when docked to the left or right.
 *
 * Every foldable tool takes the same length in the toolbar (a tool button +
 * the gap: `step`), so how many tools fold is a closed-form function of the
 * space it gets (`getToolbarFoldCount`). Nothing is measured per tool or
 * carried over between resizes: the same space always folds the same tools.
 *
 * Top/bottom: the toolbar's grid track is `minmax(<fully folded>,
 * <unfolded>)`. Both bounds follow from the rendered toolbar (`unfolded =
 * its width + folded tools × step`), so they don't change when tools fold —
 * the track's width never depends on the folding state, and folding can't
 * feed back into the width it reacts to. The grid then gives the toolbar up
 * to its full width (the side columns still floor at their content), and
 * the toolbar folds exactly as many tools as needed to fit what it got.
 * Below the fully folded width the row overflows as before.
 *
 * Left/right: the region's height is what's left of the column, whatever
 * the toolbar's height, so there's no track to set.
 *
 * A region resize is handled inside the ResizeObserver callback, so tools
 * fold in the same frame (folding only resizes the toolbar, which is deeper
 * than the region — no ResizeObserver loop).
 *
 * Inert where layout isn't measurable (no ResizeObserver, zero sizes —
 * e.g. jsdom).
 *
 * @param regionsRef the `.exc-regions` element
 * @param position the edge the toolbar is docked to, or null when the
 *   desktop toolbar isn't rendered
 * @param layoutKey changes when a render changes the toolbar's own size
 *   (compact ⇄ full styles panel), so the track follows in the same commit.
 *   Other changes of its size (e.g. the collab laser button appearing) are
 *   picked up by observing it, a frame later.
 */
export const useToolbarFolding = (
  regionsRef: React.RefObject<HTMLElement | null>,
  position: ToolbarPosition | null,
  layoutKey: unknown,
) => {
  const [foldedCount, setFoldedCount] = useState(0);

  /** the folded count the toolbar is currently rendered with */
  const renderedCountRef = useRef(foldedCount);
  useLayoutEffect(() => {
    renderedCountRef.current = foldedCount;
  });

  useLayoutEffect(() => {
    const root = regionsRef.current;
    const ResizeObserver = root?.ownerDocument.defaultView?.ResizeObserver;
    const target = root && position ? getFoldTarget(root, position) : null;
    const row = target?.region.querySelector<HTMLElement>(
      ".App-toolbar-container",
    );

    if (!ResizeObserver || !target || !row) {
      setFoldedCount(0);
      return;
    }
    const { grid, region, axis } = target;
    const sizeOf = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return axis === "x" ? rect.width : rect.height;
    };

    /**
     * The unfolded toolbar's length, the length a folded tool frees, and
     * the grid track they give — or null where layout isn't measurable.
     */
    const measure = () => {
      // never folds, and is as long as the tools that do
      const tool = row.querySelector<HTMLElement>(
        '[data-testid="toolbar-hand"]',
      );
      const rowSize = sizeOf(row);
      if (!tool?.parentElement || rowSize <= 0) {
        return null;
      }
      const toolsStyle = getComputedStyle(tool.parentElement);
      const step =
        sizeOf(tool) +
        (parseFloat(axis === "x" ? toolsStyle.columnGap : toolsStyle.rowGap) ||
          0);
      const fullSize = rowSize + renderedCountRef.current * step;
      const minSize = fullSize - TOOLBAR_FOLD_ORDER.length * step;
      if (step <= 0 || minSize <= 0) {
        return null;
      }
      return {
        fullSize,
        step,
        track: `minmax(${Math.ceil(minSize)}px, ${Math.ceil(fullSize)}px)`,
      };
    };

    let metrics: ReturnType<typeof measure> = null;

    /** @param sync re-render before returning (not allowed in an effect) */
    const fold = (sync: boolean) => {
      const count = metrics
        ? getToolbarFoldCount(metrics.fullSize, metrics.step, sizeOf(region))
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

    const setVar = (name: string, value: string | null) => {
      if (!grid) {
        return;
      }
      if (value === null) {
        grid.style.removeProperty(name);
      } else if (grid.style.getPropertyValue(name) !== value) {
        grid.style.setProperty(name, value);
      }
    };

    /** sets the grid track from the rendered toolbar, and folds to fit */
    const update = (sync: boolean) => {
      metrics = measure();
      setVar(TRACK_VAR, metrics?.track ?? null);
      setVar(
        TOOLBAR_SIZE_VAR,
        metrics ? `${Math.ceil(metrics.fullSize)}px` : null,
      );
      fold(sync);
    };

    let frame = 0;
    const observer = new ResizeObserver((entries) => {
      // the toolbar resizes when tools fold (same track), or when its own
      // content changes (e.g. the collab laser button, a forced tool hiding
      // the lock button)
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
      setVar(TRACK_VAR, null);
      setVar(TOOLBAR_SIZE_VAR, null);
    };
  }, [regionsRef, position, layoutKey]);

  return foldedCount;
};
