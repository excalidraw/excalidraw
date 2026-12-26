import type { AppState } from "@excalidraw/excalidraw/types";

// Selection is left out on purpose: kids can't select, and so can't move,
// what they have drawn.
export const KIDS_TOOLS = [
  "pen",
  "paintbrush",
  "rectangle",
  "diamond",
  "ellipse",
  "bucketfill",
  "eraser",
] as const;

export type KidsTool = typeof KIDS_TOOLS[number];

export const DEFAULT_KIDS_TOOL: KidsTool = "pen";

export const isKidsDrawingTool = (tool: KidsTool) =>
  tool === "pen" || tool === "paintbrush";

/** the editor has a single tool for both */
export const getEditorTool = (tool: KidsTool) =>
  tool === "pen" || tool === "paintbrush" ? "freedraw" : tool;

export const KIDS_COLORS = [
  { name: "red", value: "#f03e3e" },
  { name: "orange", value: "#fd7e14" },
  { name: "yellow", value: "#fcc419" },
  { name: "green", value: "#40c057" },
  { name: "blue", value: "#228be6" },
  { name: "violet", value: "#9c36b5" },
  { name: "bronze", value: "#8d5524" },
  { name: "black", value: "#1e1e1e" },
] as const;

export type KidsColor = typeof KIDS_COLORS[number]["value"];

/** how long an adult has to hold the exit button */
export const KIDS_EXIT_HOLD_MS = 2000;

/** drawing settings kids mode takes over, given back on exit */
export const KIDS_STYLE_KEYS = [
  "currentItemStrokeColor",
  "currentItemBackgroundColor",
  "currentItemFillStyle",
  "currentItemStrokeWidthKey",
  "currentItemStrokeVariability",
  "currentItemStrokeStyle",
  "currentItemOpacity",
] as const;

export type KidsStyle = Pick<AppState, typeof KIDS_STYLE_KEYS[number]>;

export const getKidsStyle = (tool: KidsTool, color: KidsColor): KidsStyle => ({
  currentItemStrokeColor: color,
  // only the bucket paints areas: with a background color, shapes would come
  // out filled, and so would closed crayon loops
  currentItemBackgroundColor: tool === "bucketfill" ? color : "transparent",
  currentItemFillStyle: "solid",
  currentItemStrokeWidthKey: tool === "paintbrush" ? "brush" : "bold",
  currentItemStrokeVariability: "constant",
  currentItemStrokeStyle: "solid",
  currentItemOpacity: 100,
});
