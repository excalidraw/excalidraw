import type { Radians } from "@excalidraw/math";

import { atom } from "./editor-jotai";

/**
 * What an ellipse's arc is shown and stepped in: percent of a full turn, or
 * degrees. It's what the stats panel's arc inputs count in (clicking an
 * input's icon switches both of them), and what the canvas goes by as a
 * wedge's side is dragged. The choice lasts until the editor is reloaded.
 */
export const ARC_UNITS = {
  percent: {
    symbol: "%",
    fullTurn: 100,
    // how far a drag with the step modifier held moves the value at a time
    stepSize: 5,
  },
  degrees: { symbol: "°", fullTurn: 360, stepSize: 15 },
} as const;

export type ArcUnit = keyof typeof ARC_UNITS;

export const arcUnitAtom = atom<ArcUnit>("percent");

const FULL_TURN = Math.PI * 2;

/** an angle of an arc (a sweep, or a start as counted on from another) in the unit */
export const radiansToArcUnit = (radians: number, unit: ArcUnit) =>
  (radians / FULL_TURN) * ARC_UNITS[unit].fullTurn;

export const arcUnitToRadians = (value: number, unit: ArcUnit) =>
  ((value / ARC_UNITS[unit].fullTurn) * FULL_TURN) as Radians;
