import React from "react";

/** The editor's layout regions, which `<Region.Item>`s are placed into. */
export type RegionArea =
  | "top-left"
  | "top-center"
  | "top-right"
  | "center-left"
  | "center-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

/**
 * How a region item gives up space when its region runs out of it — width
 * in the top and bottom regions, height in the center regions:
 *
 * - `rigid`    keeps its natural size (the default)
 * - `shrink`   top/bottom: takes the region's leftover width, down to
 *              `minWidth` — the item adapts itself (e.g. the collaborator
 *              list's "+N" pill). Center: like `rigid`.
 * - `render`   has a collapsed variant: `children` is a function receiving
 *              `{ collapsed }`
 * - `hide`     isn't shown while it doesn't fit (with some room to spare)
 *
 * In the center regions, an item with a `minHeight` first scrolls down to
 * that height before it (or a lower priority item) collapses.
 *
 * On tablet-sized editors (`formFactor: "tablet"`), `render` items are
 * always collapsed and `hide` items hidden.
 *
 * Next to the editor's toolbar, `top-center` items keep their size whatever
 * this says (they're `rigid`): the toolbar folds its tools to make room for
 * them. Without it (`ui={false}`, view mode), they collapse as anywhere else.
 */
export type RegionItemCollapse = "rigid" | "shrink" | "render" | "hide";

/**
 * How an item shows in the phone layout, which only has a top bar:
 *
 * - `same`  top-left / top-right items render in the top bar (default);
 *           items of the other areas aren't shown — the phone layout
 *           doesn't have those (render them e.g. in the main menu instead)
 * - `hide`  isn't shown on phones
 */
export type RegionItemMobile = "same" | "hide";

export type RegionItemRenderState = {
  /** `collapse="render"` items: render the collapsed variant */
  collapsed: boolean;
};

export type RegionItemContent =
  | React.ReactNode
  | ((state: RegionItemRenderState) => React.ReactNode);

export type RegionItemSpec = {
  id: string;
  /**
   * Lower priority gives up space first. Ties: the item registered last
   * gives up space first.
   */
  priority: number;
  collapse: RegionItemCollapse;
  /**
   * Position within the region, ascending. The editor's own items (placed
   * through `<Region.Item>` too): top-left — host `renderTopLeftUI` -10,
   * main menu 0; top-center — toolbar 0; top-right — collaborator list 0,
   * host `renderTopRightUI` 10, sidebar trigger 100; center-left — styles
   * panel 0, pen mode button 1; center-right — stats 0; bottom-left —
   * zoom/undo 0; bottom-right — help 100. Host items (and `<Footer>`)
   * default to 10.
   */
  order: number;
  /** `collapse="shrink"` items: the width they never shrink below */
  minWidth: number;
  /**
   * center regions: the item scrolls down to this height (px) before
   * collapsing (0: it doesn't scroll)
   */
  minHeight: number;
  mobile: RegionItemMobile;
  className?: string;
  /** mount order (tie-breaker) */
  seq: number;
};

export type RegionItemEntry = RegionItemSpec & { area: RegionArea };

/**
 * Where a region renders an item: the item's element in the region, which
 * its `<Region.Item>` portals its children into.
 */
export type RegionItemOutlet = {
  element: HTMLElement;
  /** `collapse="render"` items: render the collapsed variant */
  collapsed: boolean;
  /**
   * Called by `<Region.Item>` once it rendered its children into `element`
   * (in the given state), so the region can measure them.
   */
  onRender: (collapsed: boolean) => void;
};

/**
 * Per-editor store of the region items (`<Region.Item>`: the editor's own and
 * the host's), read by the region renderers (`RegionCluster`,
 * `RegionPhoneItems`). The editor provides one through
 * `RegionRegistryContext`.
 *
 * It holds the items' layout only. Their content doesn't go through it: each
 * `<Region.Item>` renders its children itself, into the outlet the region
 * renders for it. So an item re-registers only when its layout changes, and
 * its content renders in the same pass as the `<Region.Item>`, with its
 * latest props.
 */
export class RegionRegistry {
  private entries = new Map<string, RegionItemEntry>();
  private snapshot: readonly RegionItemEntry[] = [];
  private listeners = new Set<() => void>();
  private outlets = new Map<string, RegionItemOutlet>();
  private outletListeners = new Map<string, Set<() => void>>();
  private seq = 0;

  nextSeq = () => this.seq++;

  set = (entry: RegionItemEntry) => {
    this.entries.set(entry.id, entry);
    this.emit();
  };

  delete = (id: string) => {
    if (this.entries.delete(id)) {
      this.emit();
    }
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  private emit() {
    this.snapshot = [...this.entries.values()];
    this.listeners.forEach((listener) => listener());
  }

  /** by the region rendering the item */
  setOutlet = (id: string, outlet: RegionItemOutlet) => {
    if (this.outlets.get(id) !== outlet) {
      this.outlets.set(id, outlet);
      this.emitOutlet(id);
    }
  };

  /** by the region rendering the item, unless another one took it over */
  removeOutlet = (id: string, element: HTMLElement) => {
    if (this.outlets.get(id)?.element === element) {
      this.outlets.delete(id);
      this.emitOutlet(id);
    }
  };

  getOutlet = (id: string) => this.outlets.get(id) ?? null;

  subscribeOutlet = (id: string, listener: () => void) => {
    const listeners = this.outletListeners.get(id) ?? new Set<() => void>();
    this.outletListeners.set(id, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size && this.outletListeners.get(id) === listeners) {
        this.outletListeners.delete(id);
      }
    };
  };

  private emitOutlet(id: string) {
    this.outletListeners.get(id)?.forEach((listener) => listener());
  }
}

export const renderRegionItemContent = (
  content: RegionItemContent,
  state: RegionItemRenderState,
) => (typeof content === "function" ? content(state) : content);

export const sortRegionItems = <T extends RegionItemSpec>(items: T[]) =>
  items.sort((a, b) => a.order - b.order || a.seq - b.seq);

export const RegionRegistryContext = React.createContext<RegionRegistry | null>(
  null,
);
RegionRegistryContext.displayName = "RegionRegistryContext";
