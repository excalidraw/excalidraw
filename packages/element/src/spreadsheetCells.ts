// The cells of a spreadsheet: how many there are, what's in them, and the group
// that is with the spreadsheet. A leaf module: how large the cells are follows
// from what's in them (see `spreadsheetGrid`), which depends on much more.

import { BOUND_TEXT_PADDING, isTransparent } from "@excalidraw/common";
import { clamp } from "@excalidraw/math";

import {
  isArrowBoundToElement,
  isArrowElement,
  isBoundToContainer,
  isFrameLikeElement,
  isSpreadsheetElement,
} from "./typeChecks";

import type {
  BoundElement,
  ElementsMap,
  ElementsMapOrArray,
  ExcalidrawElement,
  ExcalidrawRectangleElement,
  ExcalidrawSpreadsheetElement,
  GroupId,
  NonDeleted,
  NonDeletedExcalidrawElement,
  SpreadsheetCell,
} from "./types";

/** rows × columns of a spreadsheet, at most */
export const SPREADSHEET_MAX_CELLS = 1000;

/** how wide (tall) columns (rows) are until their content needs more */
export const SPREADSHEET_COLUMN_WIDTH = 100;
export const SPREADSHEET_ROW_HEIGHT = 40;

/**
 * How wide (tall) what's put in a cell makes its column (row) at most. Text
 * wraps from there; what's still larger is scaled down. The user can make it
 * larger from there.
 */
export const SPREADSHEET_MAX_COLUMN_WIDTH = 320;
export const SPREADSHEET_MAX_ROW_HEIGHT = 400;

/** between a cell's edges and its content (as text's in any container) */
export const SPREADSHEET_CELL_PADDING = BOUND_TEXT_PADDING;

/** the above, for a spreadsheet of that scale */
export const getSpreadsheetCellSizes = ({
  cellScale,
}: Pick<ExcalidrawSpreadsheetElement, "cellScale">) => ({
  columnWidth: SPREADSHEET_COLUMN_WIDTH * cellScale,
  rowHeight: SPREADSHEET_ROW_HEIGHT * cellScale,
  maxColumnWidth: SPREADSHEET_MAX_COLUMN_WIDTH * cellScale,
  maxRowHeight: SPREADSHEET_MAX_ROW_HEIGHT * cellScale,
  /**
   * The padding on both sides: at least that of any container, or text that
   * fits its cell would wrap while it's edited
   */
  inset: SPREADSHEET_CELL_PADDING * 2 * Math.max(cellScale, 1),
});

/** how far off two scene coordinates may be, and still be the same */
export const SPREADSHEET_TOLERANCE = 0.01;

/** which cell of a spreadsheet, both counted from 0 */
export type SpreadsheetCellPosition = Pick<SpreadsheetCell, "row" | "col">;

/** all of a row, or all of a column */
export type SpreadsheetLine =
  | { row: number; col: null }
  | { row: null; col: number };

export const isSpreadsheetLines = (
  cells: SpreadsheetCellPosition | readonly SpreadsheetLine[] | null,
): cells is readonly SpreadsheetLine[] => Array.isArray(cells);

/** the size of a grid, kept within `SPREADSHEET_MAX_CELLS` */
export const getSpreadsheetGridSize = (
  rowCount: number,
  columnCount: number,
): Pick<ExcalidrawSpreadsheetElement, "rowCount" | "columnCount"> => {
  const columns = clamp(Math.floor(columnCount) || 1, 1, SPREADSHEET_MAX_CELLS);
  return {
    columnCount: columns,
    rowCount: clamp(
      Math.floor(rowCount) || 1,
      1,
      Math.floor(SPREADSHEET_MAX_CELLS / columns),
    ),
  };
};

// -----------------------------------------------------------------------------
// the group a spreadsheet and what's in its cells share
// -----------------------------------------------------------------------------

/** the group of the spreadsheet itself: groups it's grouped in come after */
export const getSpreadsheetGroupId = (
  sheet: ExcalidrawSpreadsheetElement,
): GroupId | null => sheet.groupIds[0] ?? null;

/** the spreadsheet whose own group it is, if any */
export const getSpreadsheetOfGroup = (
  elements: ElementsMapOrArray,
  groupId: GroupId | null,
): NonDeleted<ExcalidrawSpreadsheetElement> | null => {
  if (groupId) {
    for (const element of elements.values()) {
      if (
        isSpreadsheetElement(element) &&
        !element.isDeleted &&
        getSpreadsheetGroupId(element) === groupId
      ) {
        return element as NonDeleted<ExcalidrawSpreadsheetElement>;
      }
    }
  }
  return null;
};

/** the element's groups but for those it's in with the spreadsheet */
export const getGroupIdsWithoutSpreadsheet = (
  element: ExcalidrawElement,
  sheet: ExcalidrawSpreadsheetElement,
) => element.groupIds.filter((groupId) => !sheet.groupIds.includes(groupId));

/**
 * Whether the element can be put in a cell. Frames and spreadsheets can't be
 * nested; an arrow bound to something goes where that goes, not in a cell.
 */
export const canBeInSpreadsheetCell = (element: ExcalidrawElement) =>
  !isFrameLikeElement(element) &&
  !isSpreadsheetElement(element) &&
  !(isArrowElement(element) && isArrowBoundToElement(element));

// -----------------------------------------------------------------------------
// what's in which cell
// -----------------------------------------------------------------------------

const cellsById = new WeakMap<
  readonly BoundElement[],
  ReadonlyMap<ExcalidrawElement["id"], SpreadsheetCell>
>();

/** the spreadsheet's cells by the element in them */
const getCellsById = ({
  boundElements,
}: ExcalidrawSpreadsheetElement): ReadonlyMap<
  ExcalidrawElement["id"],
  SpreadsheetCell
> => {
  let byId = boundElements && cellsById.get(boundElements);
  if (!byId) {
    byId = new Map(
      boundElements?.flatMap((bound) =>
        bound.type === "cell" ? [[bound.id, bound]] : [],
      ),
    );
    if (boundElements) {
      cellsById.set(boundElements, byId);
    }
  }
  return byId;
};

/**
 * The cell the element is in, or `null` if it's in none of the spreadsheet's:
 * what has left the spreadsheet's group has left its cell, too, and so has text
 * that's been bound to a container, which is what's in the cell.
 */
export const getSpreadsheetCell = (
  sheet: ExcalidrawSpreadsheetElement,
  element: ExcalidrawElement,
): SpreadsheetCell | null => {
  const cell = getCellsById(sheet).get(element.id);
  const groupId = getSpreadsheetGroupId(sheet);
  return cell &&
    groupId &&
    element.groupIds.includes(groupId) &&
    !isBoundToContainer(element) &&
    cell.row < sheet.rowCount &&
    cell.col < sheet.columnCount
    ? cell
    : null;
};

/** the spreadsheet's cells with something (still) in them */
export const getSpreadsheetCells = (
  sheet: ExcalidrawSpreadsheetElement,
  elementsMap: ElementsMap,
): SpreadsheetCell[] =>
  Array.from(getCellsById(sheet).values()).filter(({ id }) => {
    const element = elementsMap.get(id);
    return element && !element.isDeleted && getSpreadsheetCell(sheet, element);
  });

/** the spreadsheet the element is in a cell of, if any */
export const getSpreadsheetOfElement = (
  element: ExcalidrawElement,
  elements: ElementsMapOrArray,
): NonDeleted<ExcalidrawSpreadsheetElement> | null => {
  if (element.groupIds.length) {
    for (const sheet of elements.values()) {
      if (
        isSpreadsheetElement(sheet) &&
        !sheet.isDeleted &&
        getSpreadsheetCell(sheet, element)
      ) {
        return sheet as NonDeleted<ExcalidrawSpreadsheetElement>;
      }
    }
  }
  return null;
};

export const isSameSpreadsheetCell = (
  a: SpreadsheetCellPosition,
  b: SpreadsheetCellPosition,
) => a.row === b.row && a.col === b.col;

// -----------------------------------------------------------------------------
// what's done to several elements: nothing transforms or connects these across
// cells. It's the table that has the cells where they are, and as large as they
// are; what's in one is on a canvas of its own.
// -----------------------------------------------------------------------------

/** the cell the element is in, if any, and the spreadsheet that's of */
const findSpreadsheetCell = (
  id: ExcalidrawElement["id"] | null | undefined,
  elementsMap: ElementsMap,
  /** (or only the spreadsheets that count) */
  sheets: ElementsMapOrArray = elementsMap,
) => {
  const element = id && elementsMap.get(id);
  const sheet = element && getSpreadsheetOfElement(element, sheets);
  const cell = sheet && getSpreadsheetCell(sheet, element);
  return cell ? { sheet, cell } : null;
};

/**
 * Where elements that something is to be done to together are:
 * - `"outside"`: none of them is in a cell
 * - `"within"`: all of them are in the same one
 * - `"across"`: they're in several cells, or only some of them are in one
 *
 * With a spreadsheet among them, what's in its cells is a part of it, and not in
 * a cell. An arrow that's bound to something is where all of that is.
 */
export const getSpreadsheetCellScope = (
  elements: readonly ExcalidrawElement[],
  elementsMap: ElementsMap,
): "outside" | "within" | "across" => {
  const ids = new Set(elements.map(({ id }) => id));
  const sheets: ExcalidrawElement[] = [];
  for (const element of elementsMap.values()) {
    if (isSpreadsheetElement(element) && !ids.has(element.id)) {
      sheets.push(element);
    }
  }
  if (!sheets.length) {
    return "outside";
  }

  const found = elements
    .filter((element) => !isBoundToContainer(element))
    .map((element) => ({
      element,
      place: findSpreadsheetCell(element.id, elementsMap, sheets),
    }));
  const first = found.find(({ place }) => place)?.place;
  if (!first) {
    return "outside";
  }
  const isSamePlace = (place: typeof first | null) =>
    place?.sheet.id === first.sheet.id &&
    isSameSpreadsheetCell(place.cell, first.cell);
  return found.every(({ element, place }) =>
    place || !isArrowElement(element)
      ? isSamePlace(place)
      : [element.startBinding, element.endBinding].every((binding) =>
          isSamePlace(
            findSpreadsheetCell(binding?.elementId, elementsMap, sheets),
          ),
        ),
  )
    ? "within"
    : "across";
};

/**
 * The elements but for those an end of an arrow can't be bound to: arrows
 * aren't bound between the cells of a spreadsheet, only within one, or to
 * something outside.
 *
 * @param connectedIds the arrow, and what its other end is bound to, if
 *   anything: the first one that's in a cell is what the others are left out for
 */
export const withoutOtherSpreadsheetCells = <T extends ExcalidrawElement>(
  elements: readonly T[],
  connectedIds: readonly (ExcalidrawElement["id"] | null | undefined)[],
  elementsMap: ElementsMap,
): readonly T[] => {
  for (const id of connectedIds) {
    const connected = findSpreadsheetCell(id, elementsMap);
    if (connected) {
      return elements.filter((element) => {
        const cell = getSpreadsheetCell(connected.sheet, element);
        return !cell || isSameSpreadsheetCell(cell, connected.cell);
      });
    }
  }
  return elements;
};

/** the cells with something in them, and what that is (but for bound text) */
export const getSpreadsheetContents = (
  sheet: ExcalidrawSpreadsheetElement,
  elementsMap: ElementsMap,
) => {
  const contents = new Map<
    number,
    SpreadsheetCellPosition & { elements: NonDeletedExcalidrawElement[] }
  >();
  for (const { id, row, col } of getSpreadsheetCells(sheet, elementsMap)) {
    const element = elementsMap.get(id) as NonDeletedExcalidrawElement;
    const index = row * sheet.columnCount + col;
    const inCell = contents.get(index);
    if (inCell) {
      inCell.elements.push(element);
    } else {
      contents.set(index, { row, col, elements: [element] });
    }
  }
  return contents;
};

/**
 * Whether the element is the text (or only the color) of one of the
 * spreadsheet's cells: a rectangle without a stroke, on its own, that takes all
 * of its cell.
 */
export const isSpreadsheetTextCell = <T extends ExcalidrawElement>(
  element: T,
  sheet: ExcalidrawSpreadsheetElement,
): element is T & ExcalidrawRectangleElement =>
  element.type === "rectangle" &&
  isTransparent(element.strokeColor) &&
  // (not in a group in its cell)
  element.groupIds[0] === getSpreadsheetGroupId(sheet) &&
  !!getSpreadsheetCell(sheet, element);

/**
 * Whether the element is the text (or color) of a cell of any spreadsheet. To
 * the user it's the cell itself, which is as large as the table has it: it's
 * neither resized nor rotated.
 */
export const isTextCellOfSpreadsheet = (
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
) => {
  const sheet =
    element.type === "rectangle" &&
    getSpreadsheetOfElement(element, elementsMap);
  return !!sheet && isSpreadsheetTextCell(element, sheet);
};

/**
 * The elements in the order to draw them in: that of the scene, but for text
 * cells. These go right below their spreadsheet, for the lines of its grid to be
 * on top of their colors, wherever they've been moved in the scene's order.
 */
export const getSpreadsheetDrawOrder = <T extends ExcalidrawElement>(
  elements: readonly T[],
): readonly T[] => {
  const textCellsOf = new Map<ExcalidrawElement, T[]>();
  for (const sheet of elements) {
    if (isSpreadsheetElement(sheet)) {
      textCellsOf.set(
        sheet,
        elements.filter((element) => isSpreadsheetTextCell(element, sheet)),
      );
    }
  }
  if (!textCellsOf.size) {
    return elements;
  }
  const textCells = new Set(Array.from(textCellsOf.values()).flat());
  return elements.flatMap((element) =>
    textCells.has(element)
      ? []
      : [...(textCellsOf.get(element) ?? []), element],
  );
};

/**
 * The text cells in the corners of spreadsheets with round ones, by their ids:
 * their colors are to be drawn within the outline of the spreadsheet (see
 * `getRoundedRectanglePath()`)
 */
export const getSpreadsheetCornerCells = (
  elements: readonly ExcalidrawElement[],
  elementsMap: ElementsMap,
): ReadonlyMap<ExcalidrawElement["id"], ExcalidrawSpreadsheetElement> => {
  const cornerCells = new Map<
    ExcalidrawElement["id"],
    ExcalidrawSpreadsheetElement
  >();
  for (const sheet of elements) {
    if (!isSpreadsheetElement(sheet) || !sheet.roundness) {
      continue;
    }
    for (const { id, row, col } of getSpreadsheetCells(sheet, elementsMap)) {
      if (
        (row === 0 || row === sheet.rowCount - 1) &&
        (col === 0 || col === sheet.columnCount - 1) &&
        isSpreadsheetTextCell(elementsMap.get(id)!, sheet)
      ) {
        cornerCells.set(id, sheet);
      }
    }
  }
  return cornerCells;
};
