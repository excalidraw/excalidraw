// Basic element and editor types that every package shares. They live here,
// at the bottom of the package graph, and are re-exported from
// `@excalidraw/element/types` and `@excalidraw/excalidraw/types`.

import type { FONT_FAMILY, GRID_STYLE, ROUNDNESS } from "./constants";
import type { MakeBrand, ValueOf } from "./utility-types";

export type FontFamilyKeys = keyof typeof FONT_FAMILY;
export type FontString = string & { _brand: "fontString" };
/** unitless text line height (multiplier of the font size) */
export type UnitlessLineHeight = number & { _brand: "unitlessLineHeight" };

export type FillStyle = "hachure" | "cross-hatch" | "solid" | "zigzag";
export type StrokeStyle = "solid" | "dashed" | "dotted";
export type RoundnessType = ValueOf<typeof ROUNDNESS>;
export type GridStyle = ValueOf<typeof GRID_STYLE>;
export type ArrowType = "sharp" | "round" | "elbow";

export type NormalizedZoomValue = number & { _brand: "normalizedZoom" };
export type Zoom = Readonly<{
  value: NormalizedZoomValue;
}>;
/**
 * @deprecated the grid things snap to is a `NullableSnapGrid` now; nothing
 * takes this anymore
 */
export type NullableGridSize = (number & MakeBrand<"NullableGridSize">) | null;

/**
 * The lattice points snap to: "square" (the "lines", "dots" and "ruled" grid
 * styles) or "isometric" (see `ISOMETRIC_COLUMN_WIDTH_RATIO`), `size` scene
 * units apart.
 */
export type SnapGrid = Readonly<{
  size: number;
  type: "square" | "isometric";
}>;

/** the grid to snap to, null when not snapping */
export type NullableSnapGrid = SnapGrid | null;

export type UnsubscribeCallback = () => void;
