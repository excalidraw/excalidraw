import {
  DEFAULT_FONT_SIZE,
  MIN_FONT_SIZE,
  getFontString,
  isTransparent,
} from "@excalidraw/common";

import type { Radians } from "@excalidraw/math";

import { updateBoundElements } from "./binding";
import { getBoundTextElement } from "./boundText";
import { getCommonBounds } from "./bounds";
import { updateOriginalContainerCache } from "./containerCache";
import { resizeMultipleElements } from "./resizeElements";
import {
  SPREADSHEET_CELL_PADDING,
  SPREADSHEET_MAX_COLUMN_WIDTH,
  SPREADSHEET_TOLERANCE,
  getSpreadsheetCellSizes,
  getSpreadsheetCells,
  getSpreadsheetContents,
  isSpreadsheetTextCell,
} from "./spreadsheetCells";
import { getSpreadsheetGrid, setSpreadsheetGrid } from "./spreadsheetGrid";
import { computeBoundTextPosition } from "./textElement";
import { measureText } from "./textMeasurements";
import { wrapText } from "./textWrapping";
import { isBoundToContainer, isSpreadsheetElement } from "./typeChecks";

import type { ElementUpdate } from "./mutateElement";
import type { RenderEnvironment } from "./renderEnvironment";
import type { SpreadsheetBox, SpreadsheetGrid } from "./spreadsheetGrid";
import type { Scene } from "./Scene";
import type {
  BoundElement,
  ElementsMap,
  ExcalidrawElement,
  ExcalidrawRectangleElement,
  ExcalidrawSpreadsheetElement,
  ExcalidrawTextElementWithContainer,
  NonDeleted,
  NonDeletedExcalidrawElement,
} from "./types";

const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);

const isSame = (a: number, b: number) =>
  Math.abs(a - b) <= SPREADSHEET_TOLERANCE;

// -----------------------------------------------------------------------------
// text
// -----------------------------------------------------------------------------

/**
 * How wide the text of a cell is unless its column is wider. Text larger than
 * the default gets as much more room, so that resizing it keeps its lines, as
 * scaling the spreadsheet does.
 */
const getTextWidth = (
  label: ExcalidrawTextElementWithContainer,
  { cellScale }: ExcalidrawSpreadsheetElement,
  renderEnvironment: RenderEnvironment | undefined,
) =>
  Math.min(
    // rounded up, to not wrap for a fraction of a pixel
    Math.ceil(
      measureText(
        label.originalText,
        getFontString(label),
        label.lineHeight,
        renderEnvironment,
      ).width,
    ) + 1,
    (SPREADSHEET_MAX_COLUMN_WIDTH - SPREADSHEET_CELL_PADDING * 2) *
      Math.max(label.fontSize / DEFAULT_FONT_SIZE, cellScale),
  );

const wrapLabel = (
  label: ExcalidrawTextElementWithContainer,
  maxWidth: number,
  renderEnvironment: RenderEnvironment | undefined,
) => {
  const font = getFontString(label);
  const text = wrapText(label.originalText, font, maxWidth, renderEnvironment);
  return {
    text,
    ...measureText(text, font, label.lineHeight, renderEnvironment),
  };
};

type WrappedText = ReturnType<typeof wrapLabel>;

// -----------------------------------------------------------------------------
// layout
// -----------------------------------------------------------------------------

export type SpreadsheetLayout = {
  sheet: Pick<
    ExcalidrawSpreadsheetElement,
    "x" | "y" | "width" | "height" | "boundElements"
  >;
  grid: SpreadsheetGrid;
  /** the boxes of the text cells, and their texts, wrapped */
  textCells: {
    element: NonDeleted<ExcalidrawRectangleElement>;
    box: SpreadsheetBox;
    label: NonDeleted<ExcalidrawTextElementWithContainer> | null;
    text: WrappedText | null;
  }[];
  /** how far the rest is to move, together with what else is in its cell */
  offsets: Map<NonDeletedExcalidrawElement, { x: number; y: number }>;
};

type SpreadsheetLayoutOptions = {
  renderEnvironment?: RenderEnvironment;
  /**
   * Which point of the spreadsheet stays where it is, from 0 (left, top) to 1
   * (right, bottom)
   */
  anchor?: { x: number; y: number };
};

/**
 * Lays the spreadsheet out: how large its rows and columns are, and where that
 * puts what's in its cells.
 *
 * A row (column) is as large as what's largest in it. Text cells take all of
 * their cell. Anything else in a cell is centered in it, as a unit. If a cell
 * has several of these, they share it, stacked in the order they're in.
 */
export const computeSpreadsheetLayout = (
  sheet: ExcalidrawSpreadsheetElement,
  elementsMap: ElementsMap,
  { renderEnvironment, anchor = { x: 0, y: 0 } }: SpreadsheetLayoutOptions = {},
): SpreadsheetLayout => {
  const { rowHeight, columnWidth, inset } = getSpreadsheetCellSizes(sheet);
  type Block = {
    /** the middle of it as it is, to stack the blocks by */
    centerY: number;
    width: number;
    height: number;
  } & (
    | {
        type: "text";
        element: NonDeleted<ExcalidrawRectangleElement>;
        label: NonDeleted<ExcalidrawTextElementWithContainer>;
        text: WrappedText | null;
      }
    | {
        type: "unit";
        elements: NonDeletedExcalidrawElement[];
        bounds: SpreadsheetBox;
      }
  );
  const contents = Array.from(
    getSpreadsheetContents(sheet, elementsMap).values(),
    ({ row, col, elements }) => {
      const blocks: Block[] = [];
      /** text cells without text: only colored, they take no room */
      const fills: NonDeleted<ExcalidrawRectangleElement>[] = [];
      const unit: NonDeletedExcalidrawElement[] = [];
      for (const element of elements) {
        if (!isSpreadsheetTextCell(element, sheet)) {
          unit.push(element);
          continue;
        }
        const label = getBoundTextElement(element, elementsMap);
        if (label) {
          blocks.push({
            type: "text",
            element,
            label,
            text: null,
            centerY: element.y + element.height / 2,
            width: getTextWidth(label, sheet, renderEnvironment) + inset,
            // (once it's known how wide the column is)
            height: 0,
          });
        } else {
          fills.push(element);
        }
      }
      if (unit.length) {
        const [x1, y1, x2, y2] = getCommonBounds(unit, elementsMap);
        blocks.push({
          type: "unit",
          elements: unit,
          bounds: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 },
          centerY: (y1 + y2) / 2,
          width: x2 - x1 + inset,
          height: y2 - y1 + inset,
        });
      }
      blocks.sort((a, b) => a.centerY - b.centerY);
      return { row, col, blocks, fills };
    },
  );

  const columnWidths: number[] = Array(sheet.columnCount).fill(columnWidth);
  for (const { col, blocks } of contents) {
    columnWidths[col] = Math.max(
      columnWidths[col],
      ...blocks.map((block) => block.width),
    );
  }

  const rowHeights: number[] = Array(sheet.rowCount).fill(rowHeight);
  for (const { row, col, blocks } of contents) {
    for (const block of blocks) {
      if (block.type === "text") {
        block.text = wrapLabel(
          block.label,
          columnWidths[col] - inset,
          renderEnvironment,
        );
        block.height = block.text.height + inset;
      }
    }
    rowHeights[row] = Math.max(
      rowHeights[row],
      sum(blocks.map((block) => block.height)),
    );
  }

  const width = sum(columnWidths);
  const height = sum(rowHeights);
  const x = sheet.x + (sheet.width - width) * anchor.x;
  const y = sheet.y + (sheet.height - height) * anchor.y;

  const textCells: SpreadsheetLayout["textCells"] = [];
  const offsets: SpreadsheetLayout["offsets"] = new Map();
  for (const { row, col, blocks, fills } of contents) {
    const box = {
      x: x + sum(columnWidths.slice(0, col)),
      y: y + sum(rowHeights.slice(0, row)),
      width: columnWidths[col],
      height: rowHeights[row],
    };
    for (const element of fills) {
      textCells.push({ element, box, label: null, text: null });
    }
    // what the blocks leave is shared evenly: a lone one gets all of the cell
    const spare =
      (box.height - sum(blocks.map((block) => block.height))) /
      (blocks.length || 1);
    let blockY = box.y;
    for (const block of blocks) {
      const blockHeight = block.height + spare;
      if (block.type === "text") {
        textCells.push({
          element: block.element,
          box: { ...box, y: blockY, height: blockHeight },
          label: block.label,
          text: block.text,
        });
      } else {
        const offset = {
          x: box.x + (box.width - block.bounds.width) / 2 - block.bounds.x,
          y: blockY + (blockHeight - block.bounds.height) / 2 - block.bounds.y,
        };
        for (const element of block.elements) {
          offsets.set(element, offset);
        }
      }
      blockY += blockHeight;
    }
  }

  const cells = new Set<BoundElement>(getSpreadsheetCells(sheet, elementsMap));
  return {
    sheet: {
      x,
      y,
      width,
      height,
      boundElements:
        sheet.boundElements?.filter(
          (bound) => bound.type !== "cell" || cells.has(bound),
        ) ?? null,
    },
    grid: { rowHeights, columnWidths },
    textCells,
    offsets,
  };
};

/**
 * Lays the spreadsheet out (see `computeSpreadsheetLayout`), updating it and
 * what's in its cells. Elements which are where they should be aren't touched.
 *
 * To be called for local changes only: with every client laying out what the
 * others did, they'd never settle (they don't measure text the same).
 */
export const updateSpreadsheetLayout = (
  sheet: NonDeleted<ExcalidrawSpreadsheetElement>,
  scene: Scene,
  options: SpreadsheetLayoutOptions = {},
) => {
  const elementsMap = scene.getNonDeletedElementsMap();
  const layout = computeSpreadsheetLayout(sheet, elementsMap, options);
  const moved: NonDeletedExcalidrawElement[] = [];

  const update = <T extends NonDeletedExcalidrawElement>(
    element: T,
    updates: ElementUpdate<T>,
  ) => {
    const isChanged = Object.entries(updates).some(([key, value]) => {
      const current = element[key as keyof T];
      return typeof value === "number" && typeof current === "number"
        ? !isSame(value, current)
        : value !== current;
    });
    if (isChanged) {
      scene.mutateElement(element, updates);
      moved.push(element);
    }
  };

  const grid = getSpreadsheetGrid(sheet, elementsMap);
  if (
    layout.sheet.boundElements?.length !== sheet.boundElements?.length ||
    (["x", "y", "width", "height"] as const).some(
      (key) => !isSame(layout.sheet[key], sheet[key]),
    ) ||
    // also if it's as large as before: it's what has everyone's grid updated
    // (see `getSpreadsheetGrid()`)
    layout.grid.rowHeights.some(
      (size, i) => !isSame(size, grid.rowHeights[i]),
    ) ||
    layout.grid.columnWidths.some(
      (size, i) => !isSame(size, grid.columnWidths[i]),
    )
  ) {
    scene.mutateElement(sheet, layout.sheet);
    setSpreadsheetGrid(sheet, layout.grid);
  }

  for (const { element, box, label, text } of layout.textCells) {
    if (!isSame(element.height, box.height)) {
      // the height the text editor has the cell shrink back to
      updateOriginalContainerCache(element.id, box.height);
    }
    update(element, { ...box, angle: 0 as Radians });
    if (label && text) {
      update(label, {
        ...text,
        angle: 0 as Radians,
        ...computeBoundTextPosition(
          { ...element, ...box },
          { ...label, ...text },
          elementsMap,
        ),
      });
    }
  }

  for (const [element, offset] of layout.offsets) {
    if (isSame(offset.x, 0) && isSame(offset.y, 0)) {
      continue;
    }
    for (const el of [element, getBoundTextElement(element, elementsMap)]) {
      if (el) {
        update(el, { x: el.x + offset.x, y: el.y + offset.y });
      }
    }
  }

  for (const element of moved) {
    updateBoundElements(element, scene, {
      simultaneouslyUpdated: moved,
      renderEnvironment: options.renderEnvironment,
    });
  }
};

// -----------------------------------------------------------------------------
// what's put in the cells
// -----------------------------------------------------------------------------

/**
 * Has text typed in a cell fit the tallest row there is for it, with a smaller
 * font if need be.
 *
 * @param previousHeight how tall the text was, which it may stay
 */
export const fitSpreadsheetText = (
  label: NonDeleted<ExcalidrawTextElementWithContainer>,
  sheet: ExcalidrawSpreadsheetElement,
  scene: Scene,
  {
    previousHeight = 0,
    renderEnvironment,
  }: { previousHeight?: number; renderEnvironment?: RenderEnvironment } = {},
) => {
  const { maxRowHeight, inset } = getSpreadsheetCellSizes(sheet);
  const maxHeight =
    Math.max(maxRowHeight - inset, previousHeight) + SPREADSHEET_TOLERANCE;
  const isTooTall = (fontSize: number) => {
    const resized = { ...label, fontSize };
    return (
      wrapLabel(
        resized,
        getTextWidth(resized, sheet, renderEnvironment),
        renderEnvironment,
      ).height > maxHeight
    );
  };
  let { fontSize } = label;
  while (fontSize > MIN_FONT_SIZE && isTooTall(fontSize)) {
    fontSize = Math.max(fontSize - 1, MIN_FONT_SIZE);
  }
  scene.mutateElement(label, { fontSize });
};

/** scales what's put in a cell down to the largest there is for it */
export const fitSpreadsheetUnit = (
  unit: readonly NonDeletedExcalidrawElement[],
  sheet: ExcalidrawSpreadsheetElement,
  scene: Scene,
  renderEnvironment?: RenderEnvironment,
) => {
  const { maxColumnWidth, maxRowHeight, inset } =
    getSpreadsheetCellSizes(sheet);
  const elementsMap = scene.getNonDeletedElementsMap();
  const [x1, y1, x2, y2] = getCommonBounds(unit, elementsMap);
  const width = x2 - x1;
  const height = y2 - y1;
  const scale = Math.min(
    (maxColumnWidth - inset) / width,
    (maxRowHeight - inset) / height,
  );
  if (scale > 0 && scale < 1) {
    const labels = unit.flatMap(
      (element) => getBoundTextElement(element, elementsMap) ?? [],
    );
    resizeMultipleElements(
      unit,
      elementsMap,
      "se",
      scene,
      new Map([...unit, ...labels].map((el) => [el.id, { ...el }])),
      {
        nextWidth: width * scale,
        nextHeight: height * scale,
        shouldMaintainAspectRatio: true,
        renderEnvironment,
      },
    );
  }
};

/**
 * The spreadsheets the elements are, or are in the cells of (as text is where
 * its container is).
 */
export const getSpreadsheetsOfElements = (
  elements: Iterable<ExcalidrawElement>,
  elementsMap: ElementsMap,
) => {
  const ids = new Set<ExcalidrawElement["id"]>();
  for (const element of elements) {
    ids.add(isBoundToContainer(element) ? element.containerId : element.id);
  }
  const sheets: NonDeleted<ExcalidrawSpreadsheetElement>[] = [];
  for (const sheet of elementsMap.values()) {
    if (
      isSpreadsheetElement(sheet) &&
      !sheet.isDeleted &&
      (ids.has(sheet.id) || sheet.boundElements?.some(({ id }) => ids.has(id)))
    ) {
      sheets.push(sheet as NonDeleted<ExcalidrawSpreadsheetElement>);
    }
  }
  return sheets;
};

/** a text cell that shows nothing: no text, no color */
export const isEmptySpreadsheetTextCell = (
  element: ExcalidrawElement,
  sheet: ExcalidrawSpreadsheetElement,
  elementsMap: ElementsMap,
) =>
  isSpreadsheetTextCell(element, sheet) &&
  isTransparent(element.backgroundColor) &&
  !getBoundTextElement(element, elementsMap)?.originalText.trim();
