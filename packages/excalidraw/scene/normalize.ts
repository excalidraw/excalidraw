import {
  GRID_DARKNESS_STEP,
  GRID_SIZE_STEP,
  MAX_GRID_DARKNESS,
  MAX_GRID_SIZE,
  MAX_GRID_STEP,
  MAX_ZOOM,
  MIN_GRID_DARKNESS,
  MIN_GRID_STEP,
  MIN_GRID_SIZE,
  MIN_STEPPED_GRID_SIZE,
  MIN_ZOOM,
} from "@excalidraw/common";

import { clamp, round } from "@excalidraw/math";

import type { NormalizedZoomValue } from "../types";

export const getNormalizedZoom = (zoom: number): NormalizedZoomValue => {
  return clamp(round(zoom, 6), MIN_ZOOM, MAX_ZOOM) as NormalizedZoomValue;
};

export const getNormalizedGridSize = (gridStep: number) => {
  return clamp(Math.round(gridStep), MIN_GRID_SIZE, MAX_GRID_SIZE);
};

export const getNormalizedGridStep = (gridStep: number) => {
  return clamp(Math.round(gridStep), MIN_GRID_STEP, MAX_GRID_STEP);
};

/** a whole number between the lightest and darkest grid */
export const getNormalizedGridDarkness = (gridDarkness: number) => {
  return clamp(Math.round(gridDarkness), MIN_GRID_DARKNESS, MAX_GRID_DARKNESS);
};

/**
 * the next multiple of `step` from `value` in `direction` (an off-step value
 * moves to the nearest multiple that way), within bounds
 */
export const stepToMultiple = (
  value: number,
  step: number,
  direction: 1 | -1,
  min: number,
  max: number,
) => {
  const next =
    direction > 0
      ? (Math.floor(value / step) + 1) * step
      : (Math.ceil(value / step) - 1) * step;
  return clamp(next, min, max);
};

/** the grid darkness one level darker (`direction` 1) or lighter (-1) */
export const stepGridDarkness = (gridDarkness: number, direction: 1 | -1) =>
  stepToMultiple(
    gridDarkness,
    GRID_DARKNESS_STEP,
    direction,
    MIN_GRID_DARKNESS,
    MAX_GRID_DARKNESS,
  );

/**
 * the grid size one step larger (`direction` 1) or smaller (-1): by
 * `GRID_SIZE_STEP`, down to `MIN_STEPPED_GRID_SIZE`; an off-step size moves to
 * the next multiple that way. A size below `MIN_STEPPED_GRID_SIZE` (restored)
 * is kept by a step down.
 */
export const stepGridSize = (gridSize: number, direction: 1 | -1) =>
  direction < 0 && gridSize <= MIN_STEPPED_GRID_SIZE
    ? gridSize
    : stepToMultiple(
        gridSize,
        GRID_SIZE_STEP,
        direction,
        MIN_STEPPED_GRID_SIZE,
        MAX_GRID_SIZE,
      );

/** a bold line one grid line further apart (`direction` 1), or closer (-1) */
export const stepGridStep = (gridStep: number, direction: 1 | -1) =>
  stepToMultiple(gridStep, 1, direction, MIN_GRID_STEP, MAX_GRID_STEP);
