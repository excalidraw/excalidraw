import clsx from "clsx";
import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useTunnels } from "../../context/tunnels";
import { TOOLBAR_SIZE_VAR } from "../../hooks/useToolbarFolding";
import { useEditorInterface } from "../App.context";

import { renderRegionItemContent, sortRegionItems } from "./RegionRegistry";

import "./Region.scss";

import type {
  RegionArea,
  RegionItemEntry,
  RegionItemSpec,
} from "./RegionRegistry";

type ItemState = "expanded" | "collapsed" | "hidden";

/**
 * What a region's items have to fit into:
 *
 * - `region`  the region's own width (top regions — the region spans its
 *             column, whose width the top-row grid negotiates)
 * - `band`    half the footer band's width (bottom-left / bottom-right — a
 *             fixed per-side budget, so the two sides never trade width);
 *             with a bottom-docked toolbar, half of what the unfolded
 *             toolbar leaves (see `getBandSideBudget`)
 * - `column`  the height left in the region's column below its top region
 *             (center regions)
 */
type Budget = "region" | "band" | "column";

/**
 * Each side's share of the footer band: half of it, or with a bottom-docked
 * toolbar, half of what the UNFOLDED toolbar and the gaps around it leave.
 * The unfolded width is constant (it doesn't change as tools fold), so side
 * items collapse before the toolbar folds, as in the top row — and folding
 * can't feed back into the budget.
 */
export const getBandSideBudget = (
  bandWidth: number,
  toolbar: { size: number; gap: number } | null,
) =>
  toolbar
    ? Math.max(0, (bandWidth - toolbar.size) / 2 - toolbar.gap)
    : bandWidth / 2;

/** sub-pixel slack, so rounding can't flip an item back and forth */
const TOLERANCE_PX = 0.5;

/**
 * `hide` items only show while the row/stack has this much room to spare:
 * they're optional, so they go before things get tight, not once they are.
 */
const HIDE_BUFFER_PX = 32;

const FLOOR_VAR = "--exc-region-floor";
const FLOORED_ATTR = "data-exc-region-floored";

/** the state an item collapses to, if it collapses at all */
const getCollapsedState = (item: RegionItemSpec): ItemState | null =>
  item.collapse === "render"
    ? "collapsed"
    : item.collapse === "hide"
    ? "hidden"
    : null;

const useRegisteredItems = (area?: RegionArea): RegionItemEntry[] => {
  const { regions } = useTunnels();
  const entries = useSyncExternalStore(
    regions.subscribe,
    regions.getSnapshot,
    regions.getSnapshot,
  );
  return area ? entries.filter((entry) => entry.area === area) : [...entries];
};

const ItemWrapper = ({
  item,
  state,
  vertical,
}: {
  item: RegionItemSpec;
  state: ItemState;
  vertical?: boolean;
}) => (
  <div
    className={clsx(
      "exc-region-item",
      `exc-region-item--${item.collapse}`,
      {
        "exc-region-item--collapsed": state === "collapsed",
        "exc-region-item--vertical": vertical,
        "exc-region-item--scrolls": vertical && item.minHeight > 0,
      },
      item.className,
    )}
    data-region-item={item.id}
    style={
      {
        "--exc-region-item-min-width":
          item.collapse === "shrink" ? `${item.minWidth}px` : undefined,
        "--exc-region-item-min-height":
          vertical && item.minHeight > 0 ? `${item.minHeight}px` : undefined,
      } as React.CSSProperties
    }
  >
    {renderRegionItemContent(item.content, {
      collapsed: state === "collapsed",
    })}
  </div>
);

/**
 * Phone top bar: a region's `mobile="same"` items, expanded, no collapsing.
 */
export const RegionPhoneItems = ({
  area,
}: {
  area: "top-left" | "top-right";
}) => {
  const items = sortRegionItems(
    useRegisteredItems(area).filter((item) => item.mobile === "same"),
  );
  return (
    <>
      {items.map((item) => (
        <ItemWrapper key={item.id} item={item} state="expanded" />
      ))}
    </>
  );
};

/**
 * Renders a region's items (editor + host `<Region.Item>`s, by `order`) and
 * collapses them by priority to fit the region's budget — width for a row
 * (top, bottom regions), height for a stack (center regions).
 *
 * Each item's expanded and collapsed sizes are measured and cached (a
 * `render` item is rendered collapsed for one pre-paint pass to learn its
 * collapsed size). Items then collapse (`render`) or hide (`hide`) — lowest
 * priority first — until the row/stack fits the budget. An item with a
 * `minHeight` (center regions) counts with that height: it scrolls down to
 * it first.
 *
 * Top regions (`floor`): the region's minimum width — what floors its
 * column against the toolbar — is set to the width of the FULLY collapsed
 * row, so it doesn't depend on the current collapse state and collapsing
 * can't feed back into the width it reacts to.
 *
 * Tablet-sized editors: every item is collapsed, whatever fits. There the
 * editor's own UI is compact (e.g. a narrower toolbar), which would give
 * items collapsed at a wider editor the room to expand again — they'd come
 * and go as the editor is resized.
 *
 * Inert where layout isn't measurable (zero sizes, e.g. jsdom): everything
 * renders expanded.
 */
export const RegionCluster = ({
  area,
  editorItems,
  className,
  budget,
  floor = false,
  budgetKey,
}: {
  area: RegionArea;
  editorItems: RegionItemSpec[];
  /** the row/stack element's class; for center regions, the stack is
   * `display: contents`, so items are the region grid's own items */
  className?: string;
  budget: Budget;
  floor?: boolean;
  /** changes when what the budget depends on is replaced (e.g. a toolbar
   * docked into the footer band), so it's observed again */
  budgetKey?: unknown;
}) => {
  const vertical = budget === "column";
  const items = sortRegionItems([...editorItems, ...useRegisteredItems(area)]);

  const [states, setStates] = useState<Record<string, ItemState>>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const sizesRef = useRef(
    new Map<string, { expanded?: number; collapsed?: number }>(),
  );

  const alwaysCollapsed = useEditorInterface().formFactor !== "desktop";
  const renderedStates = alwaysCollapsed
    ? Object.fromEntries(
        items.map((item) => [item.id, getCollapsedState(item) ?? "expanded"]),
      )
    : states;

  const stateOf = (id: string): ItemState => renderedStates[id] ?? "expanded";

  const latest = useRef({ items, states: renderedStates, alwaysCollapsed });
  latest.current = { items, states: renderedStates, alwaysCollapsed };

  /** what the items must fit into, or 0 if not measurable */
  const getBudget = (region: HTMLElement) => {
    if (budget === "region") {
      return region.getBoundingClientRect().width;
    }
    if (budget === "band") {
      const band = region.closest<HTMLElement>(".exc-region-bottom");
      if (!band) {
        return 0;
      }
      const toolbar = band.querySelector(":scope > .exc-region-bottom-toolbar");
      return getBandSideBudget(
        band.getBoundingClientRect().width,
        toolbar && {
          // until the toolbar is measured, its column's width
          size:
            parseFloat(band.style.getPropertyValue(TOOLBAR_SIZE_VAR)) ||
            toolbar.getBoundingClientRect().width,
          gap: parseFloat(getComputedStyle(band).columnGap) || 0,
        },
      );
    }
    // the region's column: its top region, a gap, then this region
    const column = region.parentElement;
    const top = region.previousElementSibling;
    const columnHeight = column?.getBoundingClientRect().height;
    if (!column || !top || !columnHeight) {
      return 0;
    }
    return (
      columnHeight -
      top.getBoundingClientRect().height -
      (parseFloat(getComputedStyle(column).rowGap) || 0) -
      (parseFloat(getComputedStyle(region).marginBottom) || 0)
    );
  };

  const measureRef = useRef<() => void>(() => {});
  measureRef.current = () => {
    const container = containerRef.current;
    const region = container?.closest<HTMLElement>(".exc-region");
    if (!container || !region) {
      return;
    }
    const { items, states, alwaysCollapsed } = latest.current;
    const stateOf = (id: string): ItemState => states[id] ?? "expanded";
    const sizes = sizesRef.current;
    const sizeOf = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return vertical ? rect.height : rect.width;
    };

    // items that take part in the row/stack layout (and thus get a gap),
    // even when zero-sized (e.g. content that is absolutely positioned)
    const displayed = new Set<string>();
    for (const element of container.querySelectorAll<HTMLElement>(
      ":scope > [data-region-item]",
    )) {
      const id = element.dataset.regionItem!;
      const cached = sizes.get(id) ?? {};
      cached[stateOf(id) === "collapsed" ? "collapsed" : "expanded"] =
        sizeOf(element);
      sizes.set(id, cached);
      if (element.getClientRects().length > 0) {
        displayed.add(id);
      }
    }
    // read only once there's something to space out: this runs after every
    // render, and `getComputedStyle` is very slow in jsdom (where nothing has
    // a size)
    let gap: number | null = null;
    const getGap = () => {
      if (gap === null) {
        const style = getComputedStyle(vertical ? region : container);
        gap = parseFloat(vertical ? style.rowGap : style.columnGap) || 0;
      }
      return gap;
    };
    const sizeIn = (item: RegionItemSpec, state: ItemState) => {
      if (state === "hidden") {
        return 0;
      }
      const cached = sizes.get(item.id);
      if (state === "collapsed") {
        return cached?.collapsed ?? cached?.expanded ?? 0;
      }
      if (!vertical && item.collapse === "shrink") {
        return item.minWidth;
      }
      if (vertical && item.minHeight > 0) {
        return Math.min(item.minHeight, cached?.expanded ?? item.minHeight);
      }
      return cached?.expanded ?? 0;
    };
    const total = (next: Record<string, ItemState>) => {
      let sum = 0;
      let count = 0;
      for (const item of items) {
        const state = next[item.id] ?? "expanded";
        const size = sizeIn(item, state);
        if (size > 0 || (state !== "hidden" && displayed.has(item.id))) {
          sum += size;
          count++;
        }
      }
      return count > 1 ? sum + getGap() * (count - 1) : sum;
    };

    const collapsedState = (item: RegionItemSpec): ItemState =>
      getCollapsedState(item) ?? "expanded";
    const candidates = items
      .filter((item) => getCollapsedState(item))
      .sort((a, b) => a.priority - b.priority || b.seq - a.seq);

    // The floor doesn't depend on the budget, so it's set before the budget
    // check below. Otherwise a floor measured too small (e.g. 0px, before the
    // items' tunneled content rendered) shrinks the region to it, the region
    // then has no budget, and the floor is never measured again.
    if (floor) {
      const floorPx = `${Math.ceil(
        total(
          Object.fromEntries(
            candidates.map((item) => [item.id, collapsedState(item)]),
          ),
        ),
      )}px`;
      if (region.style.getPropertyValue(FLOOR_VAR) !== floorPx) {
        region.style.setProperty(FLOOR_VAR, floorPx);
      }
      region.setAttribute(FLOORED_ATTR, "");
    }

    const available = getBudget(region);
    if (!(available > 0) || alwaysCollapsed) {
      return;
    }

    // learn the collapsed size of `render` items before deciding anything
    const unprobed = items.filter(
      (item) =>
        item.collapse === "render" &&
        sizes.get(item.id)?.collapsed === undefined &&
        stateOf(item.id) !== "collapsed",
    );
    if (unprobed.length) {
      setStates((prev) => ({
        ...prev,
        ...Object.fromEntries(unprobed.map((item) => [item.id, "collapsed"])),
      }));
      return;
    }

    const next: Record<string, ItemState> = {};
    for (const item of candidates) {
      const buffer = candidates.some(
        (candidate) => candidate.collapse === "hide" && !next[candidate.id],
      )
        ? HIDE_BUFFER_PX
        : 0;
      if (total(next) + buffer <= available + TOLERANCE_PX) {
        break;
      }
      next[item.id] = collapsedState(item);
    }

    const changed = items.some(
      (item) => stateOf(item.id) !== (next[item.id] ?? "expanded"),
    );
    if (changed) {
      setStates(next);
    }
  };

  // after every render: measure what's rendered now (and probe/decide)
  useLayoutEffect(() => {
    measureRef.current();
  });

  // and whenever the budget or an item resizes
  useEffect(() => {
    const container = containerRef.current;
    const region = container?.closest<HTMLElement>(".exc-region");
    const ResizeObserver = container?.ownerDocument.defaultView?.ResizeObserver;
    if (!container || !region || !ResizeObserver) {
      return;
    }
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      // deferred, so that reacting to a resize can't trip the
      // ResizeObserver loop limit
      frame = requestAnimationFrame(() => measureRef.current());
    });
    observer.observe(region);
    const budgetElement =
      budget === "band"
        ? region.closest(".exc-region-bottom")
        : budget === "column"
        ? region.parentElement
        : null;
    if (budgetElement) {
      observer.observe(budgetElement);
    }
    // a bottom-docked toolbar's column (its track is set once the toolbar
    // is measured)
    const bandToolbar =
      budget === "band" &&
      region
        .closest(".exc-region-bottom")
        ?.querySelector(":scope > .exc-region-bottom-toolbar");
    if (bandToolbar) {
      observer.observe(bandToolbar);
    }
    if (budget === "column" && region.previousElementSibling) {
      observer.observe(region.previousElementSibling);
    }
    const observed = new Set<Element>();
    const observeItems = () => {
      for (const element of container.querySelectorAll(
        ":scope > [data-region-item]",
      )) {
        if (!observed.has(element)) {
          observed.add(element);
          observer.observe(element);
        }
      }
    };
    observeItems();
    const mutations = new MutationObserver(observeItems);
    mutations.observe(container, { childList: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      mutations.disconnect();
      if (floor) {
        region.removeAttribute(FLOORED_ATTR);
        region.style.removeProperty(FLOOR_VAR);
      }
    };
  }, [budget, floor, budgetKey]);

  return (
    <div
      className={clsx(className, { "exc-region-stack": vertical })}
      ref={containerRef}
    >
      {items
        .filter((item) => stateOf(item.id) !== "hidden")
        .map((item) => (
          <ItemWrapper
            key={item.id}
            item={item}
            state={stateOf(item.id)}
            vertical={vertical}
          />
        ))}
    </div>
  );
};
