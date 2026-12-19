import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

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
 * The toolbar column's track is `minmax(<fully folded>, <unfolded>)`. Both
 * bounds follow from the rendered toolbar (`unfolded = its width + folded
 * tools × step`), so they don't change when tools fold — the column's width
 * never depends on the folding state, and folding can't feed back into the
 * width it reacts to. The grid then gives the toolbar up to its full width
 * (the side columns still floor at their top region's content), and the
 * toolbar folds exactly as many tools as needed to fit what it got. Below
 * the fully folded width the top row overflows as before.
 *
 * A column resize is handled inside the ResizeObserver callback, so tools
 * fold in the same frame (folding only resizes the toolbar, which is deeper
 * than the column — no ResizeObserver loop).
 *
 * Inert where layout isn't measurable (no ResizeObserver, zero sizes —
 * e.g. jsdom).
 *
 * @param layoutKey changes when a render changes the toolbar's own width
 *   (compact ⇄ full styles panel), so the track follows in the same commit.
 *   Other changes of its width (e.g. the collab laser button appearing) are
 *   picked up by observing it, a frame later.
 */
export const useToolbarFolding = (
  columnsRef: React.RefObject<HTMLElement | null>,
  enabled: boolean,
  layoutKey: unknown,
) => {
  const [foldedCount, setFoldedCount] = useState(0);

  /** the folded count the toolbar is currently rendered with */
  const renderedCountRef = useRef(foldedCount);
  useLayoutEffect(() => {
    renderedCountRef.current = foldedCount;
  });

  useLayoutEffect(() => {
    const columns = columnsRef.current;
    const ResizeObserver = columns?.ownerDocument.defaultView?.ResizeObserver;
    const region = columns?.querySelector<HTMLElement>(
      ".exc-region-top-center",
    );
    const row = region?.querySelector<HTMLElement>(
      ".exc-app-toolbar-container",
    );

    if (!enabled || !columns || !ResizeObserver || !region || !row) {
      setFoldedCount(0);
      return;
    }

    /**
     * The unfolded toolbar's width, the width a folded tool frees, and the
     * column track they give — or null where layout isn't measurable.
     */
    const measure = () => {
      // never folds, and is as wide as the tools that do
      const tool = row.querySelector<HTMLElement>(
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
      columns.style.removeProperty(TRACK_VAR);
    };
  }, [columnsRef, enabled, layoutKey]);

  return foldedCount;
};
