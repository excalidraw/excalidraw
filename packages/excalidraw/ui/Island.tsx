import React from "react";
import clsx from "clsx";

import "./Island.scss";

type IslandProps = {
  children: React.ReactNode;
  padding?: number;
  className?: string | boolean;
  style?: object;
  /** marks the island as a canvas-occluding UI surface measured by the
   * editor's `getViewportOffsets` (see the editor's `ViewportUIDock`) */
  "data-viewport-ui"?: string;
  /** identifies the surface so `getViewportOffsets` can reserve space for
   * it while hidden (see the editor's `ViewportUIName`) */
  "data-viewport-ui-name"?: string;
};

export const Island = React.forwardRef<HTMLDivElement, IslandProps>(
  (
    {
      children,
      padding,
      className,
      style,
      "data-viewport-ui": viewportUI,
      "data-viewport-ui-name": viewportUIName,
    },
    ref,
  ) => (
    <div
      className={clsx("Island", className)}
      style={{ "--padding": padding, ...style }}
      data-viewport-ui={viewportUI}
      data-viewport-ui-name={viewportUIName}
      ref={ref}
    >
      {children}
    </div>
  ),
);
