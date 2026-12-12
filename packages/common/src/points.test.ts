import { ISOMETRIC_COLUMN_WIDTH_RATIO } from "./constants";
import {
  getGridPoint,
  getSnapGrid,
  getSnapGridStep,
  toSquareSnapGrid,
} from "./points";

const SIZE = 20;
const COLUMN = SIZE * ISOMETRIC_COLUMN_WIDTH_RATIO;
const isometric = { size: SIZE, type: "isometric" } as const;
const square = { size: SIZE, type: "square" } as const;

/** the lattice vertex `(i × w, j × size + i × size / 2)` */
const vertex = (i: number, j: number) => [
  i * COLUMN,
  j * SIZE + (i * SIZE) / 2,
];

/** a deterministic pseudo-random sequence */
const random = (() => {
  let seed = 42;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
})();

describe("getGridPoint", () => {
  it("returns the point itself without a grid", () => {
    expect(getGridPoint(13.4, -7.2, null)).toEqual([13.4, -7.2]);
  });

  it("rounds to the square grid", () => {
    expect(getGridPoint(13.4, -7.2, square)).toEqual([20, -0]);
    expect(getGridPoint(29, 31, square)).toEqual([20, 40]);
  });

  it("returns isometric vertices as they are", () => {
    for (const [i, j] of [
      [0, 0],
      [1, 0],
      [-1, 0],
      [3, -2],
      [-5, 7],
      [12, 4],
    ]) {
      const [x, y] = vertex(i, j);
      const [snappedX, snappedY] = getGridPoint(x, y, isometric);
      expect(snappedX).toBeCloseTo(x, 9);
      expect(snappedY).toBeCloseTo(y, 9);
    }
  });

  it("snaps a point near an isometric vertex to it", () => {
    const [x, y] = vertex(3, -2);
    for (const [dx, dy] of [
      [4, 3],
      [-4, 3],
      [5, -5],
      [-6, -2],
      [0, 8],
    ]) {
      const [snappedX, snappedY] = getGridPoint(x + dx, y + dy, isometric);
      expect(snappedX).toBeCloseTo(x, 9);
      expect(snappedY).toBeCloseTo(y, 9);
    }
  });

  it("snaps to the nearest isometric vertex", () => {
    for (let n = 0; n < 2000; n++) {
      const x = (random() - 0.5) * 2000;
      const y = (random() - 0.5) * 2000;
      const [snappedX, snappedY] = getGridPoint(x, y, isometric);

      // a lattice vertex…
      const i = Math.round(snappedX / COLUMN);
      const j = Math.round((snappedY - (i * SIZE) / 2) / SIZE);
      const [vertexX, vertexY] = vertex(i, j);
      expect(snappedX).toBeCloseTo(vertexX, 6);
      expect(snappedY).toBeCloseTo(vertexY, 6);

      // …no farther than any vertex around
      const distance = Math.hypot(snappedX - x, snappedY - y);
      const column = Math.round(x / COLUMN);
      for (let di = -2; di <= 2; di++) {
        const row = Math.round((y - ((column + di) * SIZE) / 2) / SIZE);
        for (let dj = -2; dj <= 2; dj++) {
          const [otherX, otherY] = vertex(column + di, row + dj);
          expect(distance).toBeLessThanOrEqual(
            Math.hypot(otherX - x, otherY - y) + 1e-9,
          );
        }
      }
      // within the circumradius of a triangle
      expect(distance).toBeLessThanOrEqual(SIZE / Math.sqrt(3) + 1e-9);
    }
  });
});

describe("snap grids", () => {
  it("snaps the isometric style to the isometric grid, all others to the square one", () => {
    expect(getSnapGrid(20, "isometric")).toEqual(isometric);
    for (const gridStyle of ["lines", "dots", "ruled"] as const) {
      expect(getSnapGrid(20, gridStyle)).toEqual(square);
    }
  });

  it("makes any grid square for elbow arrows", () => {
    expect(toSquareSnapGrid(isometric)).toEqual(square);
    expect(toSquareSnapGrid(square)).toBe(square);
    expect(toSquareSnapGrid(null)).toBe(null);
  });

  it("steps from vertex to vertex", () => {
    expect(getSnapGridStep(square)).toEqual({ x: SIZE, y: SIZE });
    const step = getSnapGridStep(isometric);
    const [x, y] = vertex(3, -2);
    for (const [dx, dy] of [
      [step.x, 0],
      [0, step.y],
    ]) {
      const [snappedX, snappedY] = getGridPoint(x + dx, y + dy, isometric);
      expect(snappedX).toBeCloseTo(x + dx, 9);
      expect(snappedY).toBeCloseTo(y + dy, 9);
    }
  });
});
