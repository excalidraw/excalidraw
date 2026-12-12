import {
  pointFrom,
  pointFromPair,
  type GlobalPoint,
  type LocalPoint,
} from "@excalidraw/math";

import { GRID_STYLE, ISOMETRIC_COLUMN_WIDTH_RATIO } from "./constants";

import type { GridStyle, NullableSnapGrid, SnapGrid } from "./types";

export const getSizeFromPoints = (
  points: readonly (GlobalPoint | LocalPoint)[],
) => {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  return {
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
};

/** @arg dimension, 0 for rescaling only x, 1 for y */
export const rescalePoints = <Point extends GlobalPoint | LocalPoint>(
  dimension: 0 | 1,
  newSize: number,
  points: readonly Point[],
  normalize: boolean,
): Point[] => {
  const coordinates = points.map((point) => point[dimension]);
  const maxCoordinate = Math.max(...coordinates);
  const minCoordinate = Math.min(...coordinates);
  const size = maxCoordinate - minCoordinate;
  const scale = size === 0 ? 1 : newSize / size;

  let nextMinCoordinate = Infinity;

  const scaledPoints = points.map((point): Point => {
    const newCoordinate = point[dimension] * scale;
    const newPoint = [...point];
    newPoint[dimension] = newCoordinate;
    if (newCoordinate < nextMinCoordinate) {
      nextMinCoordinate = newCoordinate;
    }
    return newPoint as Point;
  });

  if (!normalize) {
    return scaledPoints;
  }

  if (scaledPoints.length === 2) {
    // we don't translate two-point lines
    return scaledPoints;
  }

  const translation = minCoordinate - nextMinCoordinate;

  const nextPoints = scaledPoints.map((scaledPoint) =>
    pointFromPair<Point>(
      scaledPoint.map((value, currentDimension) => {
        return currentDimension === dimension ? value + translation : value;
      }) as [number, number],
    ),
  );

  return nextPoints;
};

/** the grid points snap to with a grid style: isometric, or square */
export const getSnapGrid = (
  gridSize: number,
  gridStyle: GridStyle,
): SnapGrid => ({
  size: gridSize,
  type: gridStyle === GRID_STYLE.isometric ? "isometric" : "square",
});

/** the square grid of the same size (elbow arrows only snap to that one) */
export const toSquareSnapGrid = (grid: NullableSnapGrid): NullableSnapGrid =>
  grid && grid.type !== "square" ? { size: grid.size, type: "square" } : grid;

/**
 * the horizontal and vertical distances between a grid vertex and the
 * nearest ones straight right and straight below it
 */
export const getSnapGridStep = (grid: SnapGrid) =>
  grid.type === "isometric"
    ? // the next vertex to the right is two columns away
      { x: 2 * grid.size * ISOMETRIC_COLUMN_WIDTH_RATIO, y: grid.size }
    : { x: grid.size, y: grid.size };

/**
 * The nearest vertex of the isometric lattice (see
 * `ISOMETRIC_COLUMN_WIDTH_RATIO`). The lattice is the union of two
 * rectangular ones, `2w × size` each: the even columns, and the odd ones
 * shifted by `(w, size / 2)`. The nearest vertex is the nearer of the nearest
 * vertices of each, which are found by rounding each coordinate.
 */
const getIsometricGridPoint = (
  x: number,
  y: number,
  size: number,
): GlobalPoint => {
  const column = size * ISOMETRIC_COLUMN_WIDTH_RATIO;
  const evenX = Math.round(x / (2 * column)) * 2 * column;
  const evenY = Math.round(y / size) * size;
  const oddX = (Math.round((x - column) / (2 * column)) * 2 + 1) * column;
  const oddY = (Math.round(y / size - 0.5) + 0.5) * size;
  return (x - evenX) ** 2 + (y - evenY) ** 2 <=
    (x - oddX) ** 2 + (y - oddY) ** 2
    ? pointFrom<GlobalPoint>(evenX, evenY)
    : pointFrom<GlobalPoint>(oddX, oddY);
};

// TODO: Rounding this point causes some shake when free drawing
/** the nearest grid vertex, or the point itself without a grid */
export const getGridPoint = (
  x: number,
  y: number,
  grid: NullableSnapGrid,
): GlobalPoint => {
  if (!grid) {
    return pointFrom<GlobalPoint>(x, y);
  }
  if (grid.type === "isometric") {
    return getIsometricGridPoint(x, y, grid.size);
  }
  return pointFrom<GlobalPoint>(
    Math.round(x / grid.size) * grid.size,
    Math.round(y / grid.size) * grid.size,
  );
};
