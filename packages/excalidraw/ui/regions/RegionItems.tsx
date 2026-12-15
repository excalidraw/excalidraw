import clsx from "clsx";
import React, {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useUIEnvironment } from "../UIEnvironment";

import { RegionRegistryContext, sortRegionItems } from "./RegionRegistry";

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
 * - `region`  the region's own width (top-left / top-right — the region
 *             spans its column, whose width the top-row grid negotiates;
 *             bottom-center — the footer band's flexible track)
 * - `band`    half the footer band's width (bottom-left / bottom-right — a
 *             fixed per-side budget, so the two sides never trade width)
 * - `column`  the height left in the region's column below its top region
 *             (center regions)
 * - `track`   the region's own width, which the top row negotiates within
 *             the range set for its column's track: `minmax(<fully
 *             collapsed row>, <fully expanded row>)` (top-center without
 *             the editor's toolbar)
 * - `none`    nothing: the items keep their size (top-center with the
 *             editor's toolbar, which owns the column's track and folds to
 *             make room for them)
 */
type Budget = "region" | "band" | "column" | "track" | "none";

/** sub-pixel slack, so rounding can't flip an item back and forth */
const TOLERANCE_PX = 0.5;

/**
 * `hide` items only show while the row/stack has this much room to spare:
 * they're optional, so they go before things get tight, not once they are.
 */
const HIDE_BUFFER_PX = 32;

const FLOOR_VAR = "--exc-region-floor";
const FLOORED_ATTR = "data-exc-region-floored";
/** top-center's column track (see `useToolbarFolding`, which sets it too) */
export const TOP_CENTER_TRACK_VAR = "--exc-top-center-track";

/** the state an item collapses to, if it collapses at all */
const getCollapsedState = (item: RegionItemSpec): ItemState | null =>
  item.collapse === "render"
    ? "collapsed"
    : item.collapse === "hide"
    ? "hidden"
    : null;

const NO_ENTRIES: readonly RegionItemEntry[] = [];
const subscribeToNothing = () => () => {};
const getNoEntries = () => NO_ENTRIES;

const useRegisteredItems = (area: RegionArea): RegionItemEntry[] => {
  const regions = useContext(RegionRegistryContext);
  const entries = useSyncExternalStore(
    regions?.subscribe ?? subscribeToNothing,
    regions?.getSnapshot ?? getNoEntries,
    regions?.getSnapshot ?? getNoEntries,
  );
  return entries.filter((entry) => entry.area === area);
};

/** what a region renderer hears from the items it placed */
type OutletHost = {
  /** the item's `<Region.Item>` rendered its children into its outlet */
  onRender: (id: string, collapsed: boolean) => void;
  /** the item's outlet left the region */
  onRemove: (id: string) => void;
};

const IGNORING_OUTLET_HOST: OutletHost = {
  onRender: () => {},
  onRemove: () => {},
};

/**
 * An item's element in the region: its outlet, which the item's
 * `<Region.Item>` renders its children into (see `RegionItemOutlet`).
 *
 * Memoized: it re-renders only when the item's layout or state changes —
 * never with the item's children, which the `<Region.Item>` renders.
 */
const ItemOutlet = React.memo(
  ({
    item,
    state,
    vertical,
    host,
  }: {
    item: RegionItemSpec;
    state: ItemState;
    vertical?: boolean;
    host: OutletHost;
  }) => {
    const regions = useContext(RegionRegistryContext);
    const elementRef = useRef<HTMLDivElement>(null);
    const { id } = item;
    const collapsed = state === "collapsed";

    useLayoutEffect(() => {
      const element = elementRef.current;
      if (regions && element) {
        regions.setOutlet(id, {
          element,
          collapsed,
          onRender: (renderedCollapsed) => host.onRender(id, renderedCollapsed),
        });
      }
    }, [regions, id, collapsed, host]);

    useLayoutEffect(() => {
      const element = elementRef.current;
      return () => {
        host.onRemove(id);
        if (regions && element) {
          regions.removeOutlet(id, element);
        }
      };
    }, [regions, id, host]);

    return (
      <div
        ref={elementRef}
        className={clsx(
          "exc-region-item",
          `exc-region-item--${item.collapse}`,
          {
            "exc-region-item--collapsed": collapsed,
            "exc-region-item--vertical": vertical,
            "exc-region-item--scrolls": vertical && item.minHeight > 0,
          },
          item.className,
        )}
        data-region-item={id}
        style={
          {
            "--exc-region-item-min-width":
              item.collapse === "shrink" ? `${item.minWidth}px` : undefined,
            "--exc-region-item-min-height":
              vertical && item.minHeight > 0
                ? `${item.minHeight}px`
                : undefined,
          } as React.CSSProperties
        }
      />
    );
  },
);
ItemOutlet.displayName = "RegionItemOutlet";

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
        <ItemOutlet
          key={item.id}
          item={item}
          state="expanded"
          host={IGNORING_OUTLET_HOST}
        />
      ))}
    </>
  );
};

/**
 * Renders a region's items (the `<Region.Item>`s registered for `area`, the
 * editor's own and the host's, by `order`) and collapses them by priority to
 * fit the region's budget — width for a row (top, bottom regions), height for
 * a stack (center regions).
 *
 * Renders into a region of the layout around it (`.exc-region`; the band
 * budget also reads `.exc-region-bottom`), which supplies the budget.
 *
 * It renders each item's element (its outlet), which the item's
 * `<Region.Item>` renders its children into. So children render along with
 * their `<Region.Item>`, and the items' elements re-render only when their
 * layout or state changes.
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
 * can't feed back into the width it reacts to. Likewise, the `track` budget
 * bounds the region's column by the fully collapsed and the fully expanded
 * row.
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
  className,
  budget,
  floor = false,
}: {
  area: RegionArea;
  /** the row/stack element's class; for center regions, the stack is
   * `display: contents`, so items are the region grid's own items */
  className?: string;
  budget: Budget;
  floor?: boolean;
}) => {
  const vertical = budget === "column";
  const items = sortRegionItems(useRegisteredItems(area));

  const [states, setStates] = useState<Record<string, ItemState>>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const sizesRef = useRef(
    new Map<string, { expanded?: number; collapsed?: number }>(),
  );
  /** the column track last set (`track` budget) */
  const trackRef = useRef<string | null>(null);

  const { formFactor } = useUIEnvironment().editorInterface;
  const alwaysCollapsed = budget !== "none" && formFactor !== "desktop";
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
    if (budget === "region" || budget === "track") {
      return region.getBoundingClientRect().width;
    }
    if (budget === "band") {
      const band = region.closest<HTMLElement>(".exc-region-bottom");
      return band ? band.getBoundingClientRect().width / 2 : 0;
    }
    // the region's column: its top region, a gap, then this region
    const column = region.parentElement;
    const top = region.previousElementSibling;
    if (!column || !top) {
      return 0;
    }
    return (
      column.getBoundingClientRect().height -
      top.getBoundingClientRect().height -
      (parseFloat(getComputedStyle(column).rowGap) || 0) -
      (parseFloat(getComputedStyle(region).marginBottom) || 0)
    );
  };

  /** the state each placed item's children were last rendered in */
  const contentStatesRef = useRef(
    new Map<string, Exclude<ItemState, "hidden">>(),
  );

  const measureRef = useRef<() => void>(() => {});

  const outletHost = useMemo<OutletHost>(
    () => ({
      onRender: (id, collapsed) => {
        contentStatesRef.current.set(id, collapsed ? "collapsed" : "expanded");
        measureRef.current();
      },
      onRemove: (id) => {
        contentStatesRef.current.delete(id);
      },
    }),
    [],
  );

  measureRef.current = () => {
    const container = containerRef.current;
    const region = container?.closest<HTMLElement>(".exc-region");
    if (!container || !region || budget === "none") {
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
    // some item's children don't show its state yet
    let pending = false;
    for (const element of container.querySelectorAll<HTMLElement>(
      ":scope > [data-region-item]",
    )) {
      const id = element.dataset.regionItem!;
      // the item's `<Region.Item>` renders its children into the element
      // after the region rendered it: right after the region placed the item
      // there are none yet, right after it changed the item's state they
      // still show the previous one
      const contentState = contentStatesRef.current.get(id);
      if (!contentState) {
        pending = true;
        continue;
      }
      if (
        contentState !==
        (stateOf(id) === "collapsed" ? "collapsed" : "expanded")
      ) {
        pending = true;
      }
      const cached = sizes.get(id) ?? {};
      cached[contentState] = sizeOf(element);
      sizes.set(id, cached);
      if (element.getClientRects().length > 0) {
        displayed.add(id);
      }
    }
    // decide once every item shows its state: the `<Region.Item>` reports
    // rendering it (`onRender`), which measures again
    if (pending) {
      return;
    }
    const style = getComputedStyle(vertical ? region : container);
    const gap = parseFloat(vertical ? style.rowGap : style.columnGap) || 0;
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
      return sum + gap * Math.max(0, count - 1);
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

    if (budget === "track") {
      const columns = region.closest<HTMLElement>(".exc-region-columns");
      const fullyCollapsed = total(
        Object.fromEntries(
          candidates.map((item) => [item.id, collapsedState(item)]),
        ),
      );
      // at least the collapsed row: expanded sizes are unknown while items
      // are always collapsed (tablet)
      const fullyExpanded = Math.max(fullyCollapsed, total({}));
      const track = `minmax(${Math.ceil(fullyCollapsed)}px, ${Math.ceil(
        fullyExpanded,
      )}px)`;
      if (
        columns &&
        columns.style.getPropertyValue(TOP_CENTER_TRACK_VAR) !== track
      ) {
        columns.style.setProperty(TOP_CENTER_TRACK_VAR, track);
      }
      trackRef.current = track;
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
    if (!container || !region || !ResizeObserver || budget === "none") {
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
      if (budget === "track") {
        // unless the toolbar took the track over in the meantime
        const columns = region.closest<HTMLElement>(".exc-region-columns");
        if (
          columns?.style.getPropertyValue(TOP_CENTER_TRACK_VAR) ===
          trackRef.current
        ) {
          columns.style.removeProperty(TOP_CENTER_TRACK_VAR);
        }
        trackRef.current = null;
      }
    };
  }, [budget, floor]);

  return (
    <div
      className={clsx(className, { "exc-region-stack": vertical })}
      ref={containerRef}
    >
      {items
        .filter((item) => stateOf(item.id) !== "hidden")
        .map((item) => (
          <ItemOutlet
            key={item.id}
            item={item}
            state={stateOf(item.id)}
            vertical={vertical}
            host={outletHost}
          />
        ))}
    </div>
  );
};
