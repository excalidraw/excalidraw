// The grid of a spreadsheet: how large its rows and columns are, and so where
// its cells are.

import type { GlobalPoint } from "@excalidraw/math";

import { getCommonBounds } from "./bounds";
import {
  SPREADSHEET_TOLERANCE,
  getSpreadsheetCellSizes,
  getSpreadsheetContents,
  isSpreadsheetTextCell,
} from "./spreadsheetCells";
import { hasBoundTextElement } from "./typeChecks";

import type {
  SpreadsheetCellPosition,
  SpreadsheetLine,
} from "./spreadsheetCells";
import type {
  ElementsMap,
  ExcalidrawSpreadsheetElement,
  NonDeletedExcalidrawElement,
} from "./types";

export type SpreadsheetBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** how large the rows and columns of a spreadsheet are */
export type SpreadsheetGrid = Readonly<{
  rowHeights: readonly number[];
  columnWidths: readonly number[];
}>;

const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);

/** the sizes, scaled if they don't add up to the total */
const fitSizes = (sizes: readonly number[], total: number) => {
  const current = sum(sizes);
  return Math.abs(current - total) <= SPREADSHEET_TOLERANCE
    ? sizes
    : sizes.map((size) => (size * total) / current);
};

const grids = new WeakMap<
  ExcalidrawSpreadsheetElement,
  {
    versionNonce: ExcalidrawSpreadsheetElement["versionNonce"];
    grid: SpreadsheetGrid;
  }
>();

/** keeps the grid until the spreadsheet changes */
export const setSpreadsheetGrid = (
  sheet: ExcalidrawSpreadsheetElement,
  grid: SpreadsheetGrid,
) => {
  grids.set(sheet, { versionNonce: sheet.versionNonce, grid });
};

/**
 * How large the spreadsheet's rows and columns are: as what's largest in them,
 * as it is once it's been laid out (see `updateSpreadsheetLayout()`), and at
 * least as large as empty ones.
 *
 * It's as of the spreadsheet's last change, not of what's in the cells. That
 * one is changed along whenever the grid does, but only once a change is done:
 * while e.g. something is dragged out of a cell, the cell stays as it is.
 */
export const getSpreadsheetGrid = (
  sheet: ExcalidrawSpreadsheetElement,
  elementsMap: ElementsMap,
): SpreadsheetGrid => {
  const current = grids.get(sheet);
  if (current?.versionNonce === sheet.versionNonce) {
    return current.grid;
  }

  const { rowHeight, columnWidth, inset } = getSpreadsheetCellSizes(sheet);
  const rowHeights: number[] = Array(sheet.rowCount).fill(rowHeight);
  const columnWidths: number[] = Array(sheet.columnCount).fill(columnWidth);
  for (const { row, col, elements } of getSpreadsheetContents(
    sheet,
    elementsMap,
  ).values()) {
    const unit: NonDeletedExcalidrawElement[] = [];
    // what shares the cell is stacked (but for only its color)
    let height = 0;
    for (const element of elements) {
      if (!isSpreadsheetTextCell(element, sheet)) {
        unit.push(element);
        continue;
      }
      columnWidths[col] = Math.max(columnWidths[col], element.width);
      if (hasBoundTextElement(element)) {
        height += element.height;
      } else {
        rowHeights[row] = Math.max(rowHeights[row], element.height);
      }
    }
    if (unit.length) {
      const [x1, y1, x2, y2] = getCommonBounds(unit, elementsMap);
      columnWidths[col] = Math.max(columnWidths[col], x2 - x1 + inset);
      height += y2 - y1 + inset;
    }
    rowHeights[row] = Math.max(rowHeights[row], height);
  }

  const grid = {
    rowHeights: fitSizes(rowHeights, sheet.height),
    columnWidths: fitSizes(columnWidths, sheet.width),
  };
  setSpreadsheetGrid(sheet, grid);
  return grid;
};

/** the box of the cell, or of the row or column */
export const getSpreadsheetCellBox = (
  sheet: ExcalidrawSpreadsheetElement,
  { row, col }: SpreadsheetCellPosition | SpreadsheetLine,
  elementsMap: ElementsMap,
): SpreadsheetBox => {
  const { rowHeights, columnWidths } = getSpreadsheetGrid(sheet, elementsMap);
  return {
    x: sheet.x + sum(columnWidths.slice(0, col ?? 0)),
    y: sheet.y + sum(rowHeights.slice(0, row ?? 0)),
    width: col === null ? sheet.width : columnWidths[col],
    height: row === null ? sheet.height : rowHeights[row],
  };
};

/** the cell at the scene point, or `null` outside of the grid */
export const getSpreadsheetCellAtPosition = (
  sheet: ExcalidrawSpreadsheetElement,
  { x, y }: Readonly<{ x: number; y: number }>,
  elementsMap: ElementsMap,
): SpreadsheetCellPosition | null => {
  const { rowHeights, columnWidths } = getSpreadsheetGrid(sheet, elementsMap);
  const getIndex = (sizes: readonly number[], offset: number) => {
    let end = 0;
    return offset < 0 ? -1 : sizes.findIndex((size) => offset < (end += size));
  };
  const row = getIndex(rowHeights, y - sheet.y);
  const col = getIndex(columnWidths, x - sheet.x);
  return row === -1 || col === -1 ? null : { row, col };
};

/** the grid's lines inside of its frame: those between rows, and columns */
export const getSpreadsheetInnerLines = (
  sheet: ExcalidrawSpreadsheetElement,
  elementsMap: ElementsMap,
): [x1: number, y1: number, x2: number, y2: number][] => {
  const { width, height } = sheet;
  const { rowHeights, columnWidths } = getSpreadsheetGrid(sheet, elementsMap);
  const lines: [number, number, number, number][] = [];
  let y = 0;
  for (const rowHeight of rowHeights.slice(0, -1)) {
    y += rowHeight;
    lines.push([0, y, width, y]);
  }
  let x = 0;
  for (const columnWidth of columnWidths.slice(0, -1)) {
    x += columnWidth;
    lines.push([x, 0, x, height]);
  }
  return lines;
};

/**
 * Whether the point is on one of the lines between the cells. What's around
 * these, the frame, is the outline of the spreadsheet, and is hit as that of any
 * other element is.
 */
export const isPointOnSpreadsheetInnerLine = (
  sheet: ExcalidrawSpreadsheetElement,
  elementsMap: ElementsMap,
  point: GlobalPoint,
  tolerance: number,
) => {
  const x = point[0] - sheet.x;
  const y = point[1] - sheet.y;
  return (
    x >= 0 &&
    x <= sheet.width &&
    y >= 0 &&
    y <= sheet.height &&
    // (they go from edge to edge)
    getSpreadsheetInnerLines(sheet, elementsMap).some(
      ([x1, y1, x2]) => Math.abs(x1 === x2 ? x - x1 : y - y1) <= tolerance,
    )
  );
};
