import React from "react";
import clsx from "clsx";

import "./Island.scss";

import type { UIPart, ViewportUIDock, ViewportUIName } from "../types";

/** the `data-exc-part` of a floating panel: an island, and its region's part */
export const islandParts = (part?: UIPart) => clsx("island", part);

type IslandProps = {
  children: React.ReactNode;
  padding?: number;
  className?: string | boolean;
  style?: object;
  /** the region this island draws, a stable styling hook (see {@link UIPart}) */
  part?: UIPart;
  /** marks the island as a canvas-occluding UI surface measured by
   * `getViewportOffsets` (see {@link ViewportUIDock}) */
  "data-viewport-ui"?: ViewportUIDock;
  /** identifies the surface so `getViewportOffsets` can reserve space for
   * it while hidden (see {@link ViewportUIName}) */
  "data-viewport-ui-name"?: ViewportUIName;
};

export const Island = React.forwardRef<HTMLDivElement, IslandProps>(
  (
    {
      children,
      padding,
      className,
      style,
      part,
      "data-viewport-ui": viewportUI,
      "data-viewport-ui-name": viewportUIName,
    },
    ref,
  ) => (
    <div
      className={clsx("exc-island", className)}
      style={{ "--padding": padding, ...style }}
      data-exc-part={islandParts(part)}
      data-viewport-ui={viewportUI}
      data-viewport-ui-name={viewportUIName}
      ref={ref}
    >
      {children}
    </div>
  ),
);
