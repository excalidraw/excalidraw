import React, {
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";

import { isDevEnv } from "@excalidraw/common";

import {
  RegionRegistryContext,
  renderRegionItemContent,
} from "./RegionRegistry";

import type {
  RegionArea,
  RegionItemCollapse,
  RegionItemContent,
  RegionItemMobile,
} from "./RegionRegistry";

const RegionAreaContext = React.createContext<RegionArea | null>(null);

/**
 * Places host UI into one of the editor's layout regions. Render it as a
 * child of `<Excalidraw>`, with `<Region.Item>` children:
 *
 * ```tsx
 * <Excalidraw>
 *   <Region area="top-right">
 *     <Region.Item priority={10} collapse="render">
 *       {({ collapsed }) => (collapsed ? <ShareIcon /> : <ShareButton />)}
 *     </Region.Item>
 *     <Region.Item priority={1} collapse="hide">
 *       <PromoBanner />
 *     </Region.Item>
 *   </Region>
 * </Excalidraw>
 * ```
 *
 * See `RegionItemCollapse` for how items give up space. The editor places
 * its own UI the same way, so `order` positions host items among the
 * editor's (see `RegionItemSpec.order`).
 */
export const Region = ({
  area,
  children,
}: {
  area: RegionArea;
  children?: React.ReactNode;
}) => (
  <RegionAreaContext.Provider value={area}>
    {children}
  </RegionAreaContext.Provider>
);

const RegionItem = ({
  priority = 0,
  collapse = "rigid",
  order = 10,
  minWidth = 0,
  minHeight = 0,
  mobile = "same",
  className,
  children,
}: {
  /** lower priority gives up space first (default 0) */
  priority?: number;
  /** how the item gives up space (default "rigid") */
  collapse?: RegionItemCollapse;
  /** position within the region, ascending (default 10) */
  order?: number;
  /** `collapse="shrink"`: the width (px) the item never shrinks below */
  minWidth?: number;
  /**
   * center regions: the height (px) the item scrolls down to before it
   * collapses (default 0: doesn't scroll)
   */
  minHeight?: number;
  /** how the item shows in the phone layout (default "same") */
  mobile?: RegionItemMobile;
  className?: string;
  children?: RegionItemContent;
}) => {
  const area = useContext(RegionAreaContext);
  const regions = useContext(RegionRegistryContext);
  const id = useId();
  const seqRef = useRef<number | null>(null);
  if (seqRef.current === null && regions) {
    seqRef.current = regions.nextSeq();
  }

  if (isDevEnv()) {
    if (!regions) {
      console.warn("<Region.Item> must be rendered inside <Excalidraw>");
    }
    if (!area) {
      console.warn("<Region.Item> must be rendered inside <Region area>");
    }
    if (collapse === "render" && typeof children !== "function") {
      console.warn(
        '<Region.Item collapse="render"> expects a function child ({ collapsed }) => ReactNode',
      );
    }
  }

  // registers the item's layout only, so its region re-renders only when that
  // changes — not whenever the item does
  useLayoutEffect(() => {
    if (!area || !regions) {
      return;
    }
    regions.set({
      id,
      area,
      priority,
      collapse,
      order,
      minWidth,
      minHeight,
      mobile,
      className,
      seq: seqRef.current!,
    });
  }, [
    regions,
    id,
    area,
    priority,
    collapse,
    order,
    minWidth,
    minHeight,
    mobile,
    className,
  ]);

  useLayoutEffect(() => () => regions?.delete(id), [regions, id]);

  // the element the region renders the item as, once it placed it
  const subscribeOutlet = useCallback(
    (listener: () => void) =>
      regions ? regions.subscribeOutlet(id, listener) : () => {},
    [regions, id],
  );
  const getOutlet = () => regions?.getOutlet(id) ?? null;
  const outlet = useSyncExternalStore(subscribeOutlet, getOutlet, getOutlet);

  // let the region measure the children it placed, once they're in
  useLayoutEffect(() => {
    outlet?.onRender(outlet.collapsed);
  }, [outlet]);

  // rendered here rather than by the region, so they render along with the
  // item, with its latest props and in its React context
  return outlet
    ? createPortal(
        renderRegionItemContent(children, { collapsed: outlet.collapsed }),
        outlet.element,
      )
    : null;
};
RegionItem.displayName = "Region.Item";

Region.Item = RegionItem;
Region.displayName = "Region";
