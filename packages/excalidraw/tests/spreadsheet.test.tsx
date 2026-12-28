import React from "react";
import { vi } from "vitest";

import {
  CODES,
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SIZE,
  KEYS,
  MIME_TYPES,
  ROUNDNESS,
  TOUCH_CTX_MENU_TIMEOUT,
  arrayToMap,
  getFontString,
} from "@excalidraw/common";
import {
  SPREADSHEET_CELL_PADDING,
  SPREADSHEET_COLUMN_WIDTH,
  SPREADSHEET_MAX_CELLS,
  SPREADSHEET_MAX_COLUMN_WIDTH,
  SPREADSHEET_MAX_ROW_HEIGHT,
  SPREADSHEET_ROW_HEIGHT,
  charWidth,
  computeSpreadsheetLayout,
  distanceToElement,
  getBoundTextElement,
  getCommonBounds,
  getCornerRadius,
  getSpreadsheetDrawOrder,
  getSpreadsheetGrid,
  getSpreadsheetLineCap,
  isSpreadsheetElement,
  isTextElement,
  newElementWith,
  newSpreadsheetElement,
  setCustomTextMetricsProvider,
} from "@excalidraw/element";
import { CaptureUpdateAction, ElementsDelta } from "@excalidraw/history";
import { pointFrom } from "@excalidraw/math";

import type { GlobalPoint } from "@excalidraw/math";

import type { SpreadsheetCellPosition } from "@excalidraw/element";
import type {
  ExcalidrawArrowElement,
  ExcalidrawElement,
  ExcalidrawSpreadsheetElement,
  ExcalidrawTextElement,
  NonDeletedExcalidrawElement,
  OrderedExcalidrawElement,
  SpreadsheetCell,
} from "@excalidraw/element/types";

import {
  actionAlignBottom,
  actionAlignHorizontallyCentered,
  actionAlignLeft,
  actionAlignRight,
  actionAlignTop,
  actionAlignVerticallyCentered,
  actionBindText,
  actionChangeBackgroundColor,
  actionChangeFontSize,
  actionChangeSloppiness,
  actionChangeStrokeColor,
  actionFlipHorizontal,
  actionFlipVertical,
  actionGroup,
  actionUngroup,
  distributeHorizontally,
  distributeVertically,
} from "../actions";
import { actionLoadScene } from "../actions/actionExport";
import { actionWrapSelectionInFrame } from "../actions/actionFrame";
import { actionChangeRoundness } from "../actions/actionProperties";
import { actionToggleWrap } from "../actions/actionToggleWrap";
import { createPasteEvent, serializeAsClipboardJSON } from "../clipboard";
import * as filesystem from "../data/filesystem";
import { reconcileElements } from "../data/reconcile";
import { restoreElements } from "../data/restore";
import { serializeAsJSON } from "../data/json";
import { convertElementTypePopupAtom } from "../components/ConvertElementTypePopup";
import { getShapeActionPredicates } from "../components/shapeActionPredicates";
import { activeEyeDropperAtom } from "../components/EyeDropper";
import { editorJotaiStore } from "../editor-jotai";
import { defaultLang, setLanguage } from "../i18n";
import { CommandPalette, Excalidraw } from "../index";
import { exportScene } from "../scene/export";

import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { getTextEditor, updateTextEditor } from "./queries/dom";
import {
  GlobalTestState,
  act,
  fireEvent,
  render,
  unmountComponent,
  waitFor,
} from "./test-utils";

import type { Action } from "../actions/types";
import type { RemoteExcalidrawElement } from "../data/reconcile";
import type { NormalizedZoomValue } from "../types";

const { h } = window;
const mouse = new Pointer("mouse");

const alive = () =>
  h.elements.filter(
    (element) => !element.isDeleted,
  ) as NonDeletedExcalidrawElement[];

const sheets = () => alive().filter(isSpreadsheetElement);

const getSheet = (): ExcalidrawSpreadsheetElement => {
  const all = sheets();
  expect(all.length).toBe(1);
  return all[0];
};

const gridOf = (sheet = getSheet()) =>
  getSpreadsheetGrid(sheet, arrayToMap(h.elements));

/** the box of the cell in the row and column, both counted from 0 */
const cellBox = (row: number, column: number, sheet = getSheet()) => {
  const { rowHeights, columnWidths } = gridOf(sheet);
  return {
    x: columnWidths.slice(0, column).reduce((x, width) => x + width, sheet.x),
    y: rowHeights.slice(0, row).reduce((y, height) => y + height, sheet.y),
    width: columnWidths[column],
    height: rowHeights[row],
  };
};

const cellCenter = (row: number, column: number, sheet = getSheet()) => {
  const { x, y, width, height } = cellBox(row, column, sheet);
  return [x + width / 2, y + height / 2] as const;
};

/** what's in which cell of the spreadsheet: all that's bound to it */
const cellsOf = (sheet = getSheet()) =>
  (sheet.boundElements ?? []) as SpreadsheetCell[];

/** what's in the cell, but for bound text */
const inCell = (row: number, column: number, sheet = getSheet()) =>
  alive().filter(({ id }) =>
    cellsOf(sheet).some(
      (cell) => cell.id === id && cell.row === row && cell.col === column,
    ),
  );

const textIn = (row: number, column: number, sheet = getSheet()) => {
  const [container] = inCell(row, column, sheet);
  return container
    ? getBoundTextElement(container, arrayToMap(h.elements))
    : null;
};

const boundsOf = (elements: readonly ExcalidrawElement[]) => {
  const [x1, y1, x2, y2] = getCommonBounds(elements);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
};

const expectCenteredInCell = (
  elements: readonly ExcalidrawElement[],
  row: number,
  column: number,
) => {
  const box = boundsOf(elements);
  const [x, y] = cellCenter(row, column);
  expect(box.x + box.width / 2).toBeCloseTo(x, 1);
  expect(box.y + box.height / 2).toBeCloseTo(y, 1);
};

/** the spreadsheet is laid out as it should be, with nothing left to do */
const expectSettled = (sheet = getSheet()) => {
  const layout = computeSpreadsheetLayout(sheet, arrayToMap(h.elements));
  // one entry for each element there is
  expect(layout.sheet.boundElements).toEqual(sheet.boundElements);
  // the same grid for those who only have the elements to go by
  for (const { rowHeights, columnWidths } of [
    gridOf(sheet),
    gridOf({ ...sheet }),
  ]) {
    layout.grid.rowHeights.forEach((height, row) =>
      expect(rowHeights[row]).toBeCloseTo(height, 1),
    );
    layout.grid.columnWidths.forEach((width, column) =>
      expect(columnWidths[column]).toBeCloseTo(width, 1),
    );
  }
  expect(layout.sheet.width).toBeCloseTo(sheet.width, 1);
  expect(layout.sheet.height).toBeCloseTo(sheet.height, 1);
  for (const { element, box } of layout.textCells) {
    expect(element.x).toBeCloseTo(box.x, 1);
    expect(element.y).toBeCloseTo(box.y, 1);
    expect(element.width).toBeCloseTo(box.width, 1);
    expect(element.height).toBeCloseTo(box.height, 1);
  }
  for (const offset of layout.offsets.values()) {
    expect(offset.x).toBeCloseTo(0, 1);
    expect(offset.y).toBeCloseTo(0, 1);
  }
};

/** as a browser has it: two clicks, and the event */
const doubleClickAt = (x: number, y: number) => {
  mouse.clickAt(x, y);
  mouse.clickAt(x, y);
  mouse.doubleClickAt(x, y);
};

const drag = (
  from: readonly [number, number],
  to: readonly [number, number],
) => {
  mouse.downAt(...from);
  mouse.moveTo((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  mouse.moveTo(...to);
  mouse.upAt(...to);
};

const isFocused = () => h.state.editingGroupId === getSheet().groupIds[0];

const focusSheet = () => {
  // on the outside of its frame, which is over none of the cells
  const sheet = getSheet();
  if (!isFocused()) {
    doubleClickAt(sheet.x - 1, sheet.y - 1);
  }
  expect(h.state.editingGroupId).toBe(sheet.groupIds[0]);
};

const type = async (row: number, column: number, text: string) => {
  doubleClickAt(...cellCenter(row, column));
  const editor = await getTextEditor();
  updateTextEditor(editor, text);
  Keyboard.exitTextEditor(editor);
};

/** two bars, grouped, as a chart would be, away from the spreadsheet */
const drawChart = (x: number, y: number, width = 60, height = 30) => {
  const bars = [
    UI.createElement("rectangle", { x, y, width: width / 3, height }).get(),
    UI.createElement("rectangle", {
      x: x + (width * 2) / 3,
      y,
      width: width / 3,
      height,
    }).get(),
  ];
  UI.group(bars);
  return bars.map(({ id }) => id);
};

const byIds = (ids: readonly string[]) =>
  ids.map((id) => h.elements.find((element) => element.id === id)!);

const insertSheet = (rows = 3, columns = 3) => {
  act(() => {
    h.app.spreadsheet.insert(rows, columns);
  });
  return getSheet();
};

/** a 3×3 spreadsheet: text in the first cell, and a chart in the last */
const createFilledSheet = async () => {
  insertSheet();
  focusSheet();
  await type(0, 0, "Total");
  mouse.clickAt(5, 5);
  const chart = drawChart(20, 20);
  focusSheet();
  drag([22, 21], cellCenter(2, 2));
  expect(inCell(2, 2).map(({ id }) => id)).toEqual(chart);
  mouse.clickAt(5, 5);
  expect(h.state.editingGroupId).toBe(null);
  return { chart };
};

const selectSheet = () => {
  const sheet = getSheet();
  mouse.clickAt(sheet.x - 1, sheet.y - 1);
};

/** two shapes next to each other in an empty cell of the focused spreadsheet */
const drawPairInCell = (row: number, column: number) => {
  const { x, y } = cellBox(row, column);
  UI.createElement("rectangle", { x: x + 5, y: y + 5, width: 20, height: 30 });
  const [first] = inCell(row, column);
  UI.createElement("ellipse", {
    x: first.x + first.width + 5,
    y: first.y,
    width: 20,
    height: 30,
  });
  const ids = inCell(row, column).map(({ id }) => id);
  expect(ids.length).toBe(2);
  // (with room for an arrow in between)
  const [, second] = ids;
  mouse.clickAt(...centerOf(second));
  Keyboard.withModifierKeys({ shift: true }, () => {
    for (let i = 0; i < 8; i++) {
      Keyboard.keyPress(KEYS.ARROW_RIGHT);
    }
  });
  expect(inCell(row, column).map(({ id }) => id)).toEqual(ids);
  return ids as [string, string];
};

const centerOf = (id: string) => {
  const { x, y, width, height } = boundsOf(byIds([id]));
  return [x + width / 2, y + height / 2] as const;
};

/** on its outline, where no arrow that ends in the middle of it is hit */
const topOf = (id: string) =>
  [centerOf(id)[0], boundsOf(byIds([id])).y] as const;

const selectedIds = () => Object.keys(h.state.selectedElementIds);

/** what the arrow's ends are bound to */
const boundTo = (id: string) => {
  const arrow = byIds([id])[0] as ExcalidrawArrowElement;
  return [arrow.startBinding, arrow.endBinding].map(
    (binding) => binding?.elementId ?? null,
  );
};

const drawArrow = (
  [x, y]: readonly [number, number],
  [toX, toY]: readonly [number, number],
) =>
  UI.createElement("arrow", { x, y, width: toX - x, height: toY - y || 0.1 })
    .id;

/** draws an arrow from one to the other, bound to both */
const connect = (from: string, to: string) => {
  const arrow = drawArrow(centerOf(from), centerOf(to));
  expect(boundTo(arrow)).toEqual([from, to]);
  return arrow;
};

describe("spreadsheet", () => {
  beforeEach(async () => {
    unmountComponent();
    localStorage.clear();
    mouse.reset();
    await render(<Excalidraw autoFocus handleKeyboardGlobally />);
    act(() => {
      h.setState({ width: 1000, height: 800, offsetLeft: 0, offsetTop: 0 });
    });
    Object.assign(document, {
      elementFromPoint: () => GlobalTestState.canvas,
    });
  });

  describe("creation", () => {
    it.each([
      [1000, 4],
      [390, 3],
    ])(
      "is inserted from the command palette, %ipx wide: 5 × %i",
      async (width, columnCount) => {
        unmountComponent();
        await render(
          <Excalidraw autoFocus handleKeyboardGlobally>
            <CommandPalette />
          </Excalidraw>,
        );
        act(() => {
          h.setState({ width, openDialog: { name: "commandPalette" } });
        });
        const input = await waitFor(() => {
          const element = document.querySelector<HTMLInputElement>(
            ".command-palette-dialog input",
          );
          expect(element).not.toBe(null);
          return element!;
        });
        fireEvent.change(input, { target: { value: "spreadsheet" } });
        await waitFor(() =>
          expect(
            document.querySelector(".command-item")?.textContent,
          ).toContain(`Spreadsheet (5 × ${columnCount})`),
        );
        fireEvent.click(document.querySelector(".command-item")!);

        await waitFor(() => expect(sheets().length).toBe(1));
        const sheet = getSheet();
        expect(sheet).toMatchObject({ rowCount: 5, columnCount });
        expect(cellsOf(sheet)).toEqual([]);
        expect(sheet.width).toBe(columnCount * SPREADSHEET_COLUMN_WIDTH);
        expect(sheet.height).toBe(5 * SPREADSHEET_ROW_HEIGHT);
        expect(h.state.selectedElementIds).toEqual({ [sheet.id]: true });

        Keyboard.undo();
        expect(sheets().length).toBe(0);
      },
    );

    describe.each([
      ["desktop", 1200, 4],
      ["phone", 390, 3],
    ] as const)(
      "from the toolbar's menu on a %s",
      (formFactor, width, columnCount) => {
        const renderEditor = async (
          props?: React.ComponentProps<typeof Excalidraw>,
        ) => {
          unmountComponent();
          await render(
            <Excalidraw
              autoFocus
              handleKeyboardGlobally
              UIOptions={{ getFormFactor: () => formFactor }}
              {...props}
            />,
          );
          fireEvent.resize(window);
          await waitFor(() =>
            expect(h.app.editorInterface.formFactor).toBe(formFactor),
          );
          act(() => h.setState({ width }));
        };
        const openMenu = () => {
          fireEvent.click(
            document.querySelector(".App-toolbar__extra-tools-trigger")!,
          );
          const [item, ...others] =
            document.querySelectorAll<HTMLButtonElement>(
              "[data-testid='toolbar-spreadsheet']",
            );
          expect(others).toEqual([]);
          return item;
        };

        it("is inserted, for the selection tool to go on with", async () => {
          await renderEditor();
          // (rather than to be drawn over)
          act(() => h.app.setActiveTool({ type: "rectangle" }));
          const item = openMenu();
          expect(item.textContent).toContain("Spreadsheet");
          fireEvent.click(item);

          const sheet = getSheet();
          expect(sheet).toMatchObject({ rowCount: 5, columnCount });
          expect(h.state.activeTool.type).toBe("selection");
          expect(h.state.selectedElementIds).toEqual({ [sheet.id]: true });
          expect(h.app.spreadsheet.getKnobs().length).toBe(5 + columnCount);
          expect(
            document.querySelector("[data-testid='toolbar-spreadsheet']"),
          ).toBe(null);

          Keyboard.undo();
          expect(sheets().length).toBe(0);
        });

        it("isn't while the host has another tool active", async () => {
          await renderEditor({ activeTool: { type: "rectangle" } });
          expect(openMenu().disabled).toBe(true);
        });
      },
    );

    it.each([
      [1200, 4],
      [448, 4],
      [447, 3],
      [390, 3],
      [360, 3],
      [320, 2],
      [100, 1],
    ])(
      "has as many columns as fit a screen %ipx wide: %i",
      (width, columnCount) => {
        act(() => h.setState({ width }));
        act(() => h.app.spreadsheet.insert());
        expect(getSheet()).toMatchObject({ rowCount: 5, columnCount });
        // with what's on its sides
        if (columnCount > 1) {
          const boxes = [
            ...h.app.spreadsheet.getKnobs(),
            ...h.app.spreadsheet.getLineButtons(),
          ].map(({ box }) => box);
          const left = Math.min(...boxes.map(({ x }) => x));
          const right = Math.max(...boxes.map((box) => box.x + box.width));
          expect(left + h.state.scrollX).toBeGreaterThanOrEqual(0);
          expect(right + h.state.scrollX).toBeLessThanOrEqual(width);
        }
      },
    );

    it("has as many columns at any zoom", () => {
      act(() => h.setState({ zoom: { value: 5 as NormalizedZoomValue } }));
      act(() => h.app.spreadsheet.insert());
      expect(getSheet().columnCount).toBe(4);
    });

    it("is what's selected if another one is being edited", () => {
      const edited = insertSheet(2, 2);
      focusSheet();
      act(() => h.app.spreadsheet.insert());
      expect(sheets().length).toBe(2);
      const inserted = sheets().find(({ id }) => id !== edited.id)!;
      expect(h.state.selectedElementIds).toEqual({ [inserted.id]: true });
      expect(h.state.editingGroupId).toBe(null);
      expect(inserted.groupIds).not.toContain(edited.groupIds[0]);
      expect(h.app.spreadsheet.getKnobs().length).toBe(5 + 4);
    });

    it.each([
      [1, 1, 1, 1],
      [10, 100, 10, 100],
      [101, 10, 100, 10],
      [5000, 3, 333, 3],
      [3, 5000, 1, 1000],
      [0, -4, 1, 1],
    ])("%i × %i is made %i × %i", (rows, columns, nextRows, nextColumns) => {
      const sheet = newSpreadsheetElement({
        x: 0,
        y: 0,
        rowCount: rows,
        columnCount: columns,
      });
      expect(sheet).toMatchObject({
        rowCount: nextRows,
        columnCount: nextColumns,
      });
      expect(sheet.rowCount * sheet.columnCount).toBeLessThanOrEqual(
        SPREADSHEET_MAX_CELLS,
      );
    });
  });

  describe("focus", () => {
    it("is selected on click, and focused on double-click, empty or not", async () => {
      const sheet = insertSheet();
      mouse.clickAt(5, 5);
      expect(h.state.selectedElementIds).toEqual({});

      // (it's hit where it's drawn)
      mouse.clickAt(...cellCenter(1, 1));
      expect(h.state.selectedElementIds).toEqual({});
      selectSheet();
      expect(h.state.selectedElementIds).toEqual({ [sheet.id]: true });
      expect(h.state.editingGroupId).toBe(null);

      focusSheet();
      expect(h.state.selectedElementIds).toEqual({});

      await type(0, 0, "a");
      mouse.clickAt(5, 5);
      expect(isFocused()).toBe(false);

      selectSheet();
      // the spreadsheet, and the cell with its text
      expect(Object.keys(h.state.selectedElementIds).length).toBe(3);
      expect(h.state.selectedGroupIds).toEqual({ [sheet.groupIds[0]]: true });
      focusSheet();
    });

    it("is selected on click of a line between cells, staying so once released", async () => {
      const { chart } = await createFilledSheet();
      const { x, y, width, height } = cellBox(1, 1);
      for (const [lineX, lineY] of [
        // between columns, and rows
        [x, y + height / 2],
        [x + width, y + height / 2],
        [x + width / 2, y],
        [x + width / 2, y + height],
        // (where they cross, and a bit off)
        [x, y],
        [x + 3, y + height / 2],
        [x + width / 2, y - 3],
      ]) {
        mouse.clickAt(5, 5);
        expect(h.state.selectedElementIds).toEqual({});

        mouse.downAt(lineX, lineY);
        const { selectedElementIds } = h.state;
        expect(selectedElementIds).toMatchObject({
          [getSheet().id]: true,
          [chart[0]]: true,
        });
        mouse.upAt(lineX, lineY);
        expect(h.state.selectedElementIds).toEqual(selectedElementIds);
        expect(h.state.editingGroupId).toBe(null);
      }
    });

    it("stays while clicking and selecting in it, and ends outside", async () => {
      insertSheet();
      focusSheet();
      await type(0, 0, "a");
      expect(isFocused()).toBe(true);

      // an empty cell
      mouse.clickAt(...cellCenter(1, 1));
      expect(isFocused()).toBe(true);
      expect(h.state.selectedElementIds).toEqual({});

      // a cell with text
      mouse.clickAt(...cellCenter(0, 0));
      expect(isFocused()).toBe(true);
      expect(Object.keys(h.state.selectedElementIds)).toEqual([
        inCell(0, 0)[0].id,
      ]);

      // box selection from an empty cell
      const [x, y] = cellCenter(2, 2);
      drag([x, y], [getSheet().x + 2, getSheet().y + 2]);
      expect(isFocused()).toBe(true);
      expect(h.state.selectedElementIds[getSheet().id]).toBe(undefined);

      mouse.clickAt(5, 5);
      expect(h.state.editingGroupId).toBe(null);
    });

    it("ends on Escape, selecting the spreadsheet, and on clicking an element outside", async () => {
      const outside = UI.createElement("rectangle", {
        x: 10,
        y: 10,
        width: 50,
        height: 50,
      });
      insertSheet();
      focusSheet();
      Keyboard.keyPress(KEYS.ESCAPE);
      expect(h.state.editingGroupId).toBe(null);
      expect(h.state.selectedElementIds).toEqual({ [getSheet().id]: true });

      focusSheet();
      mouse.clickAt(30, 10);
      expect(h.state.editingGroupId).toBe(null);
      expect(h.state.selectedElementIds).toEqual({ [outside.id]: true });
    });
  });

  describe("selecting cells", () => {
    const selectedCell = () => h.state.selectedSpreadsheetCell;
    const idsIn = (row: number, column: number) =>
      inCell(row, column).map(({ id }) => id);

    it("selects an empty cell clicked while focused", async () => {
      insertSheet();
      mouse.clickAt(5, 5);
      mouse.clickAt(...cellCenter(1, 1));
      expect(selectedCell()).toBe(null);

      focusSheet();
      expect(selectedCell()).toBe(null);

      mouse.clickAt(...cellCenter(1, 1));
      expect(selectedCell()).toEqual({ row: 1, col: 1 });
      expect(selectedIds()).toEqual([]);
      expect(isFocused()).toBe(true);
      // there's still nothing in it
      expect(alive().length).toBe(1);

      // close to the edge of the cell, too
      const { x, y } = cellBox(2, 0);
      mouse.clickAt(x + 1, y + 1);
      expect(selectedCell()).toEqual({ row: 2, col: 0 });

      await type(2, 0, "a");
      expect(selectedCell()).toBe(null);
      expect(selectedIds()).toEqual(idsIn(2, 0));
    });

    it("focuses a selected spreadsheet clicked in a cell, selecting that", async () => {
      await createFilledSheet();

      for (const [x, y, row, col, isElement] of [
        // empty cells: in the middle, and close to a line, which is hit
        [...cellCenter(1, 1), 1, 1, false],
        [cellBox(1, 1).x + 2, cellBox(1, 1).y + 20, 1, 1, false],
        [getSheet().x + 2, cellCenter(1, 0)[1], 1, 0, false],
        // text, and next to it
        [...cellCenter(0, 0), 0, 0, true],
        [cellBox(0, 0).x + 12, cellBox(0, 0).y + 12, 0, 0, true],
        // a chart: a bar of it, and in between
        [cellCenter(2, 2)[0] - 30, cellCenter(2, 2)[1], 2, 2, true],
        [...cellCenter(2, 2), 2, 2, false],
      ] as const) {
        mouse.clickAt(5, 5);
        selectSheet();
        expect(h.state.selectedElementIds[getSheet().id]).toBe(true);
        expect(h.state.editingGroupId).toBe(null);

        mouse.clickAt(x, y);
        expect(isFocused()).toBe(true);
        expect(selectedIds().sort()).toEqual(
          isElement ? idsIn(row, col).sort() : [],
        );
        expect(selectedCell()).toEqual(isElement ? null : { row, col });
        expect(h.state.editingTextElement).toBe(null);
      }
    });

    it("focuses a selected spreadsheet with nothing in it, too", () => {
      insertSheet();
      expect(selectedIds()).toEqual([getSheet().id]);
      mouse.clickAt(...cellCenter(2, 1));
      expect(isFocused()).toBe(true);
      expect(selectedCell()).toEqual({ row: 2, col: 1 });
      expect(selectedIds()).toEqual([]);
    });

    it("leaves a selected spreadsheet to be dragged, and to modifiers", async () => {
      await createFilledSheet();
      selectSheet();
      const { x } = getSheet();
      const [fromX, fromY] = cellCenter(1, 1);
      drag([fromX, fromY], [fromX + 40, fromY]);
      expect(getSheet().x).toBe(x + 40);
      expect(h.state.editingGroupId).toBe(null);
      expect(h.state.selectedElementIds[getSheet().id]).toBe(true);

      Keyboard.withModifierKeys({ shift: true }, () =>
        mouse.clickAt(...cellCenter(0, 0)),
      );
      expect(h.state.editingGroupId).toBe(null);
      expect(selectedIds()).toEqual([]);
    });

    it("no longer does once something else is, or it's left", async () => {
      insertSheet();
      focusSheet();
      await type(0, 0, "a");

      const selectEmptyCell = () => {
        focusSheet();
        mouse.clickAt(...cellCenter(1, 1));
        expect(selectedCell()).toEqual({ row: 1, col: 1 });
      };

      selectEmptyCell();
      mouse.clickAt(...cellCenter(0, 0));
      expect(selectedCell()).toBe(null);

      // with a box, around nothing or something
      selectEmptyCell();
      const { x, y } = cellBox(2, 2);
      drag([x + 10, y + 10], [x + 60, y + 30]);
      expect(selectedCell()).toBe(null);
      selectEmptyCell();
      act(() => {
        h.setState({ boxSelectionMode: "overlap" });
      });
      mouse.downAt(x + 10, y + 10);
      mouse.moveTo(getSheet().x - 5, getSheet().y - 5);
      mouse.moveTo(getSheet().x - 6, getSheet().y - 6);
      mouse.up();
      expect(selectedCell()).toBe(null);
      expect(selectedIds()).toEqual(idsIn(0, 0));

      selectEmptyCell();
      Keyboard.keyPress(KEYS.ESCAPE);
      expect(selectedCell()).toBe(null);

      selectEmptyCell();
      mouse.clickAt(5, 5);
      expect(selectedCell()).toBe(null);
      expect(h.state.editingGroupId).toBe(null);
    });

    it("selects the cell clicked next to what's in it, or that if it's clicked", async () => {
      await createFilledSheet();
      focusSheet();

      const text = cellBox(0, 0);
      mouse.clickAt(text.x + 12, text.y + 12);
      expect(selectedIds()).toEqual(idsIn(0, 0));
      expect(selectedCell()).toBe(null);
      expect(isFocused()).toBe(true);

      const clickBar = () => {
        const [x, y] = cellCenter(2, 2);
        mouse.clickAt(x - 30, y);
        expect(selectedIds().sort()).toEqual(idsIn(2, 2).sort());
        expect(selectedCell()).toBe(null);
      };

      // next to the chart, and in between its bars
      const chart = cellBox(2, 2);
      for (const [x, y] of [
        [chart.x + 1, chart.y + 1],
        cellCenter(2, 2),
        cellCenter(2, 2),
      ]) {
        mouse.clickAt(x, y);
        expect(selectedIds()).toEqual([]);
        expect(selectedCell()).toEqual({ row: 2, col: 2 });
        expect(getSheet().boundElements?.length).toBe(3);
      }
      clickBar();
      mouse.clickAt(...cellCenter(0, 1));
      expect(selectedCell()).toEqual({ row: 0, col: 1 });
      clickBar();
    });

    it("has what's in a selected cell deleted, copied and gone on to", async () => {
      const { chart } = await createFilledSheet();
      focusSheet();
      const selectCellOfChart = () => {
        mouse.clickAt(...cellCenter(2, 2));
        expect(selectedCell()).toEqual({ row: 2, col: 2 });
      };

      selectCellOfChart();
      Keyboard.keyPress(KEYS.ENTER);
      expect(selectedCell()).toBe(null);
      expect(selectedIds().sort()).toEqual([...chart].sort());

      selectCellOfChart();
      const copied = new Map<string, string>();
      const event = new Event("copy", { bubbles: true, cancelable: true });
      Object.assign(event, {
        clipboardData: {
          setData: (type: string, data: string) => copied.set(type, data),
          getData: (type: string) => copied.get(type) ?? "",
        },
      });
      h.app.focusContainer();
      await act(async () => {
        document.dispatchEvent(event);
      });
      const [json] = copied.values();
      expect(
        JSON.parse(json).elements.map(({ id }: ExcalidrawElement) => id),
      ).toEqual(chart);
      expect(selectedCell()).toEqual({ row: 2, col: 2 });

      Keyboard.keyPress(KEYS.DELETE);
      expect(inCell(2, 2)).toEqual([]);
      expect(inCell(0, 0).length).toBe(1);
      // the cell stays selected, with nothing left in it to delete
      expect(selectedCell()).toEqual({ row: 2, col: 2 });
      Keyboard.keyPress(KEYS.DELETE);
      expect(selectedCell()).toEqual({ row: 2, col: 2 });
      expectSettled();

      Keyboard.undo();
      expect(inCell(2, 2).map(({ id }) => id)).toEqual(chart);
    });

    it("selects the cell next to a selected one, however close to it", async () => {
      insertSheet();
      focusSheet();
      await type(0, 0, "a");
      await type(1, 1, "b");
      const selected = cellBox(1, 1);

      for (const offset of [1, 3, 5, 7, 9]) {
        for (const [x, y, row, col] of [
          [selected.x + 30, selected.y + selected.height + offset, 2, 1],
          [selected.x + 30, selected.y - offset, 0, 1],
          [selected.x + selected.width + offset, selected.y + 12, 1, 2],
          [selected.x - offset, selected.y + 12, 1, 0],
        ]) {
          // (not on its text, which edits that if it's selected)
          mouse.clickAt(selected.x + 12, selected.y + 12);
          expect(selectedIds()).toEqual(idsIn(1, 1));
          mouse.clickAt(x, y);
          expect(selectedIds()).toEqual([]);
          expect(selectedCell()).toEqual({ row, col });
        }
      }
    });

    it("adds to the selection and removes from it with shift", async () => {
      insertSheet();
      focusSheet();
      await type(0, 0, "a");
      await type(1, 1, "b");
      const clickNextToText = (row: number, column: number) => {
        const { x, y } = cellBox(row, column);
        mouse.clickAt(x + 12, y + 12);
      };

      clickNextToText(0, 0);
      Keyboard.withModifierKeys({ shift: true }, () => clickNextToText(1, 1));
      expect(selectedIds().sort()).toEqual(
        [...idsIn(0, 0), ...idsIn(1, 1)].sort(),
      );
      // nothing to add
      Keyboard.withModifierKeys({ shift: true }, () => clickNextToText(2, 2));
      expect(selectedIds().length).toBe(2);
      expect(selectedCell()).toBe(null);

      Keyboard.withModifierKeys({ shift: true }, () => clickNextToText(0, 0));
      expect(selectedIds()).toEqual(idsIn(1, 1));

      // an empty cell in the midst of what's selected
      Keyboard.withModifierKeys({ shift: true }, () => clickNextToText(0, 0));
      mouse.clickAt(...cellCenter(0, 1));
      expect(selectedIds()).toEqual([]);
      expect(selectedCell()).toEqual({ row: 0, col: 1 });
    });

    it("has several cells neither resized nor rotated", async () => {
      const { chart } = await createFilledSheet();
      focusSheet();
      await type(1, 1, "b");
      const handlesAround = (ids: readonly string[]) => {
        const { x, y, width, height } = boundsOf(byIds(ids));
        const points = [
          ["nw", x - 6, y - 6],
          ["ne", x + width + 6, y - 6],
          ["sw", x - 6, y + height + 6],
          ["se", x + width + 6, y + height + 6],
          ["rotation", x + width / 2, y - 24],
        ] as const;
        return points
          .filter(
            ([type, x, y]) =>
              h.app.selectionTool.getTransformHandleAt(
                h.app.scene.getSelectedElements(h.state),
                x,
                y,
                "mouse",
              )?.transformHandleType === type,
          )
          .map(([type]) => type);
      };
      const all = ["nw", "ne", "sw", "se", "rotation"];

      const texts = [...idsIn(0, 0), ...idsIn(1, 1)];
      act(() => h.app.selection.select(texts));
      expect(selectedIds().sort()).toEqual([...texts].sort());
      expect(isFocused()).toBe(true);
      expect(handlesAround(texts)).toEqual([]);

      // dragging from where a handle would be
      const before = byIds(texts).map(({ width, height, angle }) => ({
        width,
        height,
        angle,
      }));
      const { x, y, width, height } = boundsOf(byIds(texts));
      mouse.downAt(x + width + 6, y + height + 6);
      expect(h.state.isResizing).toBe(false);
      mouse.moveTo(x + width + 20, y + height + 12);
      expect(h.state.isResizing).toBe(false);
      expect(h.state.isRotating).toBe(false);
      mouse.upAt();
      expect(byIds(texts)).toMatchObject(before);
      expectSettled();

      // with what's in another cell, but not that on its own, however many
      // elements it is
      act(() => h.app.selection.select([...idsIn(0, 0), ...chart]));
      expect(handlesAround([...idsIn(0, 0), ...chart])).toEqual([]);
      act(() => h.app.selection.select(chart));
      expect(selectedIds().sort()).toEqual([...chart].sort());
      expect(handlesAround(chart)).toEqual(all);

      // nor all of the spreadsheet, which has no rotation
      mouse.clickAt(5, 5);
      selectSheet();
      expect(selectedIds().length).toBe(alive().length);
      expect(handlesAround(selectedIds())).toEqual(
        expect.arrayContaining(["nw", "ne", "sw", "se"]),
      );
    });

    it("takes a click that wobbles", () => {
      insertSheet();
      focusSheet();
      const [x, y] = cellCenter(1, 1);
      drag([x, y], [x + 3, y + 2]);
      expect(selectedCell()).toEqual({ row: 1, col: 1 });
    });

    it("takes a click with the lasso, where that's the selection tool", () => {
      insertSheet();
      act(() => {
        h.setState({
          preferredSelectionTool: { type: "lasso", initialized: true },
        });
        h.app.setActiveTool({ type: "lasso" });
      });
      focusSheet();

      mouse.clickAt(...cellCenter(2, 1));
      expect(isFocused()).toBe(true);
      expect(selectedCell()).toEqual({ row: 2, col: 1 });
    });

    it("selects the cell that's pressed, though ending the editing of text moves it", async () => {
      insertSheet();
      focusSheet();
      doubleClickAt(...cellCenter(0, 0));
      const editor = await getTextEditor();
      updateTextEditor(editor, "x".repeat(25));

      const { x, y } = cellBox(0, 1);
      mouse.downAt(x + 20, y + 20);
      // (as the editor does on the next frame, but in tests)
      act(() => h.app.text.textWysiwygSubmitHandler!());
      expect(h.state.editingTextElement).toBe(null);
      expect(cellBox(0, 1).x).toBeGreaterThan(x + 20);
      mouse.upAt(x + 20, y + 20);

      expect(selectedCell()).toEqual({ row: 0, col: 1 });
      expect(textIn(0, 0)!.text).toBe("x".repeat(25));
    });

    it("isn't selected while drawing over it", () => {
      insertSheet();
      focusSheet();
      act(() => {
        h.app.setActiveTool({ type: "rectangle" });
      });
      mouse.clickAt(...cellCenter(1, 1));
      expect(selectedCell()).toBe(null);
    });
  });

  describe("selecting rows and columns", () => {
    const RED = "#ffc9c9";
    const row = (index: number) => ({ row: index, col: null });
    const column = (index: number) => ({ row: null, col: index });
    type Line = ReturnType<typeof row> | ReturnType<typeof column>;

    const selectedLine = () => h.state.selectedSpreadsheetCell;
    const selectedIds = () => Object.keys(h.state.selectedElementIds).sort();
    const cellsIn = (line: Line) =>
      cellsOf().filter(
        (cell) =>
          (line.row === null || cell.row === line.row) &&
          (line.col === null || cell.col === line.col),
      );
    const idsIn = (line: Line) =>
      cellsIn(line)
        .map(({ id }) => id)
        .sort();

    const knobAt = (line: Line) => {
      const knob = h.app.spreadsheet
        .getKnobs()
        .find(({ row, col }) => row === line.row && col === line.col)!;
      const { x, y, width, height } = knob.box;
      return [x + width / 2, y + height / 2] as const;
    };
    const press = (line: Line) => {
      mouse.clickAt(...knobAt(line));
      expect(selectedLine()).toEqual([line]);
      expect(isFocused()).toBe(true);
      expect(selectedIds()).toEqual(idsIn(line));
    };

    const setBackground = (color: string) =>
      act(() => {
        h.app.actionManager.executeAction(actionChangeBackgroundColor, "ui", {
          color,
        });
      });
    /** the cells which are of the color, as `row,column` */
    const cellsColored = (color: string) =>
      cellsOf()
        .filter(({ id }) => byIds([id])[0].backgroundColor === color)
        .map(({ row, col }) => `${row},${col}`)
        .sort();

    it("has knobs while selected or focused, next to the cells", () => {
      const sheet = insertSheet(2, 3);
      const expectKnobs = () => {
        const knobs = h.app.spreadsheet.getKnobs();
        expect(knobs.length).toBe(5);
        for (const { row, col, box } of knobs) {
          const cell = cellBox(row ?? 0, col ?? 0);
          if (row !== null) {
            expect(box).toMatchObject({ y: cell.y, height: cell.height });
            expect(box.x + box.width).toBeLessThan(sheet.x);
          } else {
            expect(box).toMatchObject({ x: cell.x, width: cell.width });
            expect(box.y + box.height).toBeLessThan(sheet.y);
          }
        }
      };
      expect(h.state.selectedElementIds).toEqual({ [sheet.id]: true });
      expectKnobs();
      focusSheet();
      expectKnobs();

      // (which draws in the cells)
      act(() => {
        h.app.setActiveTool({ type: "rectangle" });
      });
      expect(h.app.spreadsheet.getKnobs()).toEqual([]);
      act(() => {
        h.app.setActiveTool({ type: "selection" });
      });

      mouse.clickAt(5, 5);
      expect(h.app.spreadsheet.getKnobs()).toEqual([]);

      const other = UI.createElement("rectangle", { x: 10, y: 10, size: 40 });
      act(() => {
        h.app.selection.select([sheet.id, other.id]);
      });
      expect(h.app.spreadsheet.getKnobs()).toEqual([]);
    });

    it("are as large on screen at any zoom", () => {
      insertSheet();
      const [knob] = h.app.spreadsheet.getKnobs();
      act(() => {
        h.setState({ zoom: { value: 2 as any } });
      });
      const [zoomed] = h.app.spreadsheet.getKnobs();
      expect(zoomed.box.width).toBe(knob.box.width / 2);
      expect(zoomed.box.height).toBe(knob.box.height);
    });

    it("selects what's in the row or column, focusing the spreadsheet", async () => {
      await createFilledSheet();
      for (const line of [row(0), column(2), row(1), column(0), row(2)]) {
        mouse.clickAt(5, 5);
        selectSheet();
        press(line);
      }
      // from one to another
      press(column(0));
      press(row(0));
    });

    it("colors all of its cells, empty or not, as one step", async () => {
      await createFilledSheet();
      selectSheet();
      press(row(0));
      const before = alive().length;

      setBackground(RED);
      expect(cellsColored(RED)).toEqual(["0,0", "0,1", "0,2"]);
      expect(alive().length).toBe(before + 2);
      expect(selectedLine()).toEqual([row(0)]);
      expect(selectedIds()).toEqual(idsIn(row(0)));
      expect(textIn(0, 0)!.text).toBe("Total");
      expectSettled();

      // with what's there already
      press(column(1));
      setBackground("#b2f2bb");
      expect(cellsColored("#b2f2bb")).toEqual(["0,1", "1,1", "2,1"]);
      expect(cellsColored(RED)).toEqual(["0,0", "0,2"]);
      expect(alive().length).toBe(before + 4);
      expectSettled();

      Keyboard.undo();
      expect(cellsColored(RED)).toEqual(["0,0", "0,1", "0,2"]);
      expect(alive().length).toBe(before + 2);
      expect(selectedLine()).toEqual([column(1)]);
      // selecting the column, and coloring the row
      Keyboard.undo();
      expect(selectedIds()).toEqual(idsIn(row(0)));
      Keyboard.undo();
      expect(cellsColored(RED)).toEqual([]);
      expect(alive().length).toBe(before);
      expectSettled();

      Keyboard.redo();
      expect(cellsColored(RED)).toEqual(["0,0", "0,1", "0,2"]);
      expectSettled();
    });

    it("colors a row with nothing in it from the styles panel", () => {
      insertSheet();
      // (what's selected before is the spreadsheet)
      mouse.clickAt(...cellCenter(1, 1));
      const getPick = () =>
        document.querySelector(`[data-testid="color-top-pick-${RED}"]`);
      expect(getPick()).toBe(null);

      press(row(1));
      expect(selectedIds()).toEqual([]);
      fireEvent.click(getPick()!);
      expect(cellsColored(RED)).toEqual(["1,0", "1,1", "1,2"]);
      expect(selectedIds()).toEqual(idsIn(row(1)));
      expect(selectedLine()).toEqual([row(1)]);
      expect(getPick()!.classList.contains("active")).toBe(true);

      // some are, and some aren't
      press(column(1));
      expect(getPick()!.classList.contains("active")).toBe(false);
    });

    it("colors all of its cells with a color picked from the canvas", () => {
      insertSheet();
      press(row(1));
      Keyboard.keyPress(KEYS.I);
      act(() => {
        editorJotaiStore
          .get(activeEyeDropperAtom)!
          .onSelect(RED, { altKey: false } as PointerEvent);
      });
      expect(cellsColored(RED)).toEqual(["1,0", "1,1", "1,2"]);
      expect(selectedLine()).toEqual([row(1)]);
      expect(selectedIds()).toEqual(idsIn(row(1)));
      expectSettled();
    });

    it("draws the grid on top of the colors, and below the rest", async () => {
      const { chart } = await createFilledSheet();
      selectSheet();
      press(column(0));
      setBackground(RED);
      const { id } = getSheet();
      const cells = idsIn(column(0));
      expect(cells.length).toBe(3);

      const expectDrawnInOrder = (drawn: readonly string[]) => {
        const grid = drawn.indexOf(id);
        for (const cell of cells) {
          expect(drawn).toContain(cell);
          expect(drawn.indexOf(cell)).toBeLessThan(grid);
        }
        for (const bar of chart) {
          expect(drawn.indexOf(bar)).toBeGreaterThan(grid);
        }
        expect(new Set(drawn).size).toBe(drawn.length);
      };
      const expectAllDrawnInOrder = async () => {
        const drawOrder = getSpreadsheetDrawOrder(alive());
        expect(drawOrder.length).toBe(alive().length);
        expectDrawnInOrder(drawOrder.map((element) => element.id));

        const svg = await exportScene({
          type: "svg",
          data: { elements: alive(), files: null },
          config: { skipInliningFonts: true },
        });
        expectDrawnInOrder(
          Array.from(
            svg.querySelectorAll("[data-id]"),
            (node) => node.getAttribute("data-id")!,
          ),
        );
      };
      await expectAllDrawnInOrder();

      // (the order of the scene is as it was, and may be changed)
      const order = () => alive().map((element) => element.id);
      expect(order().indexOf(id)).toBe(0);
      Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
        Keyboard.codePress("BracketRight");
      });
      expect(cells).toContain(order().at(-1));
      await expectAllDrawnInOrder();
    });

    it("has nothing left in cells that aren't colored any more", async () => {
      insertSheet();
      focusSheet();
      await type(0, 1, "a");
      press(row(0));
      setBackground(RED);
      expect(cellsOf().length).toBe(3);

      setBackground("transparent");
      expect(cellsOf().length).toBe(1);
      expect(textIn(0, 1)!.text).toBe("a");
      expect(selectedLine()).toEqual([row(0)]);
      expect(selectedIds()).toEqual(idsIn(row(0)));
      expectSettled();

      Keyboard.undo();
      expect(cellsColored(RED)).toEqual(["0,0", "0,1", "0,2"]);
      expectSettled();
    });

    it("changes the text in all of its cells, and in no others", async () => {
      insertSheet();
      focusSheet();
      for (const [row, col] of [
        [0, 1],
        [1, 1],
        [1, 2],
      ]) {
        await type(row, col, "a");
      }
      press(column(1));
      const before = alive().length;
      act(() => {
        h.app.actionManager.executeAction(actionChangeStrokeColor, "ui", {
          color: "#e03131",
        });
      });
      act(() => {
        h.app.actionManager.executeAction(actionChangeFontSize, "ui", 36);
      });
      for (const cell of [textIn(0, 1), textIn(1, 1)]) {
        expect(cell).toMatchObject({ strokeColor: "#e03131", fontSize: 36 });
      }
      expect(textIn(1, 2)!.strokeColor).not.toBe("#e03131");
      expect(textIn(1, 2)!.fontSize).not.toBe(36);
      // that's nothing for an empty cell to have
      expect(alive().length).toBe(before);
      expect(selectedLine()).toEqual([column(1)]);
      expectSettled();
    });

    it("no longer is once something else is selected, or it's left", async () => {
      await createFilledSheet();
      selectSheet();

      // (all there is in the row)
      press(row(0));
      const { x, y } = cellBox(0, 0);
      mouse.clickAt(x + 12, y + 12);
      expect(selectedLine()).toBe(null);
      expect(selectedIds()).toEqual(idsIn(row(0)));

      press(row(0));
      mouse.clickAt(...cellCenter(1, 1));
      expect(selectedLine()).toEqual({ row: 1, col: 1 });
      expect(selectedIds()).toEqual([]);

      press(row(2));
      Keyboard.withModifierKeys({ shift: true }, () =>
        mouse.clickAt(x + 12, y + 12),
      );
      expect(selectedLine()).toBe(null);
      expect(selectedIds()).toEqual(
        [...idsIn(row(0)), ...idsIn(row(2))].sort(),
      );

      press(row(1));
      mouse.clickAt(5, 5);
      expect(selectedLine()).toBe(null);
      expect(h.state.editingGroupId).toBe(null);
    });

    it("has what's in it deleted, staying selected", async () => {
      await createFilledSheet();
      selectSheet();
      press(column(2));
      Keyboard.keyPress(KEYS.DELETE);
      expect(cellsIn(column(2))).toEqual([]);
      expect(cellsOf().length).toBe(1);
      expect(selectedLine()).toEqual([column(2)]);
      expect(selectedIds()).toEqual([]);
      expectSettled();

      Keyboard.undo();
      expect(cellsIn(column(2)).length).toBe(2);
    });

    it("no longer is once what's in it is dragged out of it", async () => {
      await createFilledSheet();
      selectSheet();
      press(row(0));
      const ids = idsIn(row(0));
      const { x, y } = cellBox(0, 0);
      drag([x + 12, y + 12], cellCenter(1, 0));
      expect(idsIn(row(1))).toEqual(ids);
      expect(selectedLine()).toBe(null);
      expect(selectedIds()).toEqual(ids);
    });

    it("goes on from the first cell with the keyboard", async () => {
      await createFilledSheet();
      selectSheet();
      press(row(1));
      Keyboard.keyPress(KEYS.TAB);
      expect(selectedLine()).toEqual({ row: 1, col: 1 });

      press(column(1));
      Keyboard.keyPress(KEYS.ARROW_DOWN);
      expect(selectedLine()).toEqual({ row: 1, col: 1 });

      press(row(0));
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();
      expect(editor.value).toBe("Total");
      Keyboard.exitTextEditor(editor);

      press(column(1));
      Keyboard.keyPress(KEYS.ENTER);
      const emptyEditor = await getTextEditor();
      updateTextEditor(emptyEditor, "b");
      Keyboard.exitTextEditor(emptyEditor);
      expect(textIn(0, 1)!.text).toBe("b");
    });

    it("is pressed next to a selected cell, which has no handles over it", async () => {
      insertSheet();
      focusSheet();
      await type(0, 0, "a");
      expect(selectedIds()).toEqual(idsIn(row(0)));
      press(column(0));
      await type(0, 0, "ab");
      press(row(0));
    });

    it("isn't resized as the elements in it are", async () => {
      const { chart } = await createFilledSheet();
      focusSheet();
      const handlesOf = (ids: readonly string[]) => {
        const { x, y, width, height } = boundsOf(byIds(ids));
        return [
          [x - 5, y - 5],
          [x + width + 5, y + height + 5],
          // from the sides
          [x + width / 3, y - 4],
          [x + width + 4, y + height / 2],
        ].map(
          ([handleX, handleY]) =>
            h.app.selectionTool.getTransformHandleAt(
              h.app.scene.getSelectedElements(h.state),
              handleX,
              handleY,
              "mouse",
            )?.transformHandleType,
        );
      };
      const none = [undefined, undefined, undefined, undefined];

      press(row(2));
      expect(selectedIds().sort()).toEqual([...chart].sort());
      expect(handlesOf(chart)).toEqual(none);

      // nor is the cell, whose text is all that's in it
      const text = inCell(0, 0).map(({ id }) => id);
      const { x, y } = cellBox(0, 0);
      mouse.clickAt(x + 12, y + 12);
      expect(selectedLine()).toBe(null);
      expect(selectedIds()).toEqual(text);
      expect(handlesOf(text)).toEqual(none);
      const grid = gridOf();
      const { width, height } = cellBox(0, 0);
      drag([x + width + 5, y + height + 5], [x + width + 30, y + height + 25]);
      expect(gridOf()).toEqual(grid);
      expect(h.state.isResizing).toBe(false);

      // but what's in one is, be it a group or a part of one
      const bounds = boundsOf(byIds(chart));
      mouse.clickAt(bounds.x + 1, bounds.y + 1);
      expect(selectedIds().sort()).toEqual([...chart].sort());
      expect(handlesOf(chart)).toEqual(["nw", "se", "n", "e"]);
      const [bar] = chart;
      mouse.clickAt(5, 5);
      Keyboard.withModifierKeys({ ctrl: true }, () => {
        mouse.clickAt(...topOf(bar));
      });
      expect(selectedIds()).toEqual([bar]);
      expect(handlesOf([bar])).toEqual(["nw", "se", "n", "e"]);
    });

    it("types nothing on a double-click of a knob", async () => {
      insertSheet();
      doubleClickAt(...knobAt(row(1)));
      expect(h.state.editingTextElement).toBe(null);
      expect(selectedLine()).toEqual([row(1)]);
      expect(alive().length).toBe(1);
    });

    it("ends the editing of text, which is in it", async () => {
      insertSheet();
      focusSheet();
      doubleClickAt(...cellCenter(0, 1));
      updateTextEditor(await getTextEditor(), "a");
      mouse.downAt(...knobAt(row(0)));
      act(() => h.app.text.textWysiwygSubmitHandler?.());
      mouse.up();
      expect(h.state.editingTextElement).toBe(null);
      expect(textIn(0, 1)!.text).toBe("a");
      expect(selectedLine()).toEqual([row(0)]);
      expect(selectedIds()).toEqual(idsIn(row(0)));
    });

    it("leaves locked elements in it as they are", async () => {
      await createFilledSheet();
      const locked = inCell(0, 0)[0];
      API.updateElement(locked, { locked: true });
      const { x, y, width, height } = getSheet();
      mouse.clickAt(x + width + 1, y + height + 1);
      mouse.clickAt(...knobAt(row(0)));
      expect(selectedLine()).toEqual([row(0)]);
      expect(selectedIds()).toEqual([]);
      setBackground(RED);
      expect(cellsColored(RED)).toEqual(["0,1", "0,2"]);
    });

    it("has what someone else adds to it selected, too", async () => {
      insertSheet();
      focusSheet();
      await type(0, 0, "ours");
      press(row(0));
      const sheet = getSheet();
      const theirs = API.createElement({
        type: "ellipse",
        id: "theirs",
        ...cellBox(0, 1),
        groupIds: [...sheet.groupIds],
      });
      act(() => {
        h.app.updateScene({
          elements: [
            ...h.elements.map((element) =>
              element.id === sheet.id
                ? newElementWith(sheet, {
                    boundElements: [
                      ...sheet.boundElements!,
                      { type: "cell", id: theirs.id, row: 0, col: 1 },
                    ],
                  })
                : element,
            ),
            theirs,
          ],
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      });
      expect(selectedLine()).toEqual([row(0)]);
      expect(selectedIds()).toContain("theirs");
      expect(selectedIds()).toEqual(idsIn(row(0)));
    });

    it("has the knobs of rows where these start in a right-to-left language", async () => {
      await act(() => setLanguage({ code: "he-IL", label: "", rtl: true }));
      try {
        const sheet = insertSheet(2, 3);
        expect(knobAt(row(0))[0]).toBeGreaterThan(sheet.x + sheet.width);
        expect(knobAt(column(0))[0]).toBe(cellCenter(0, 0)[0]);
        press(row(1));
        Keyboard.keyPress(KEYS.TAB);
        expect(selectedLine()).toEqual({ row: 1, col: 1 });
      } finally {
        await act(() => setLanguage(defaultLang));
      }
    });
  });

  describe("selecting several rows or columns", () => {
    const RED = "#ffc9c9";
    const rows = (...indexes: number[]) =>
      indexes.map((row) => ({ row, col: null }));
    const columns = (...indexes: number[]) =>
      indexes.map((col) => ({ row: null, col }));
    type Line = { row: number; col: null } | { row: null; col: number };

    const selected = () => h.state.selectedSpreadsheetCell;
    const selectedIds = () => Object.keys(h.state.selectedElementIds).sort();
    const idsIn = (lines: readonly Line[]) =>
      cellsOf()
        .filter((cell) =>
          lines.some(({ row, col }) => cell.row === row || cell.col === col),
        )
        .map(({ id }) => id)
        .sort();
    const expectSelected = (lines: readonly Line[]) => {
      expect(selected()).toEqual(lines);
      expect(selectedIds()).toEqual(idsIn(lines));
      expect(isFocused()).toBe(true);
    };
    const texts = () => {
      const { rowCount, columnCount } = getSheet();
      return Array.from({ length: rowCount }, (_, row) =>
        Array.from(
          { length: columnCount },
          (_, col) => textIn(row, col)?.originalText ?? "",
        ).join(),
      );
    };
    const cellsColored = (color: string) =>
      cellsOf()
        .filter(({ id }) => byIds([id])[0].backgroundColor === color)
        .map(({ row, col }) => `${row},${col}`)
        .sort();

    const knobAt = ([{ row, col }]: readonly Line[]) => {
      const { x, y, width, height } = h.app.spreadsheet
        .getKnobs()
        .find((knob) => knob.row === row && knob.col === col)!.box;
      return [x + width / 2, y + height / 2] as const;
    };
    const press = (line: readonly Line[]) => mouse.clickAt(...knobAt(line));
    const shiftPress = (line: readonly Line[]) =>
      Keyboard.withModifierKeys({ shift: true }, () => press(line));
    const ctrlPress = (line: readonly Line[]) =>
      Keyboard.withModifierKeys({ ctrl: true }, () => press(line));
    const shiftKey = (key: string) =>
      Keyboard.withModifierKeys({ shift: true }, () => Keyboard.keyPress(key));

    const menuItems = () =>
      Array.from(
        UI.queryContextMenu()?.querySelectorAll('[role="menuitem"]') ?? [],
      );
    const menuNames = () =>
      menuItems().map((item) => item.getAttribute("data-testid"));
    const pick = (name: string) =>
      fireEvent.click(
        menuItems().find((item) => item.getAttribute("data-testid") === name)!,
      );

    /** a cell of text in each row, going down to the right, and one more */
    const createDiagonal = async (size = 4) => {
      insertSheet(size, size);
      focusSheet();
      for (let index = 0; index < size; index++) {
        await type(index, index, `${index}`);
      }
      await type(1, 0, "x");
    };

    it("selects all from the first pressed one with shift", async () => {
      await createDiagonal();
      press(rows(1));
      shiftPress(rows(3));
      expectSelected(rows(1, 2, 3));
      // fewer, and to the other side
      shiftPress(rows(2));
      expectSelected(rows(1, 2));
      shiftPress(rows(0));
      expectSelected(rows(1, 0));

      // a column isn't selected with rows
      shiftPress(columns(2));
      expectSelected(columns(2));
      shiftPress(columns(1));
      expectSelected(columns(2, 1));
      press(columns(3));
      expectSelected(columns(3));
    });

    it("adds and removes single ones with ctrl", async () => {
      await createDiagonal();
      ctrlPress(rows(0));
      ctrlPress(rows(2));
      expectSelected(rows(2, 0));
      expect(h.app.spreadsheet.getSelectedBoxes().length).toBe(2);
      ctrlPress(rows(3));
      expectSelected(rows(3, 2, 0));
      // (next to each other)
      expect(h.app.spreadsheet.getSelectedBoxes().length).toBe(2);
      ctrlPress(rows(2));
      expectSelected(rows(3, 0));
      ctrlPress(rows(3));
      ctrlPress(rows(0));
      expect(selected()).toBe(null);
      expect(selectedIds()).toEqual([]);
      expect(isFocused()).toBe(true);
    });

    it("selects all that are dragged over, as one step", async () => {
      await createDiagonal();
      press(columns(3));
      const [x, y] = knobAt(columns(0));
      mouse.downAt(x, y);
      // (wherever that is: only its column matters)
      mouse.moveTo(cellCenter(3, 1)[0], y + 100);
      mouse.moveTo(cellCenter(0, 2)[0], y - 100);
      mouse.upAt();
      expectSelected(columns(0, 1, 2));
      expect(h.state.cursorButton).toBe("up");
      // nothing's dragged from there on
      mouse.moveTo(...cellCenter(3, 3));
      expectSelected(columns(0, 1, 2));

      Keyboard.undo();
      expect(selectedIds()).toEqual(idsIn(columns(3)));

      // past the edge, and from one of those selected
      press(rows(1));
      shiftPress(rows(2));
      drag(knobAt(rows(2)), [knobAt(rows(2))[0], 790]);
      expectSelected(rows(2, 3));
      drag(knobAt(rows(2)), [knobAt(rows(2))[0], 1]);
      expectSelected(rows(2, 1, 0));
    });

    it("selects only the one that's pressed again, once released", async () => {
      await createDiagonal();
      press(rows(0));
      shiftPress(rows(2));
      mouse.downAt(...knobAt(rows(1)));
      expectSelected(rows(0, 1, 2));
      mouse.upAt();
      expectSelected(rows(1));
    });

    it("has those next to each other outlined as one", () => {
      const sheet = insertSheet(4, 3);
      press(rows(2));
      shiftPress(rows(1));
      const { x, width } = sheet;
      const { y, height } = cellBox(1, 0);
      expect(h.app.spreadsheet.getSelectedBoxes()).toEqual([
        { x, y, width, height: height * 2 },
      ]);
      mouse.clickAt(...cellCenter(0, 1));
      expect(h.app.spreadsheet.getSelectedBoxes()).toEqual([cellBox(0, 1)]);
    });

    it("selects more or less with shift and the arrow keys", async () => {
      await createDiagonal();
      press(rows(1));
      shiftKey(KEYS.ARROW_DOWN);
      shiftKey(KEYS.ARROW_DOWN);
      expectSelected(rows(1, 2, 3));
      // (there are no more)
      shiftKey(KEYS.ARROW_DOWN);
      expectSelected(rows(1, 2, 3));
      // (that's not a side of rows)
      shiftKey(KEYS.ARROW_RIGHT);
      expectSelected(rows(1, 2, 3));
      shiftKey(KEYS.ARROW_UP);
      shiftKey(KEYS.ARROW_UP);
      shiftKey(KEYS.ARROW_UP);
      expectSelected(rows(1, 0));

      press(columns(2));
      shiftKey(KEYS.ARROW_LEFT);
      expectSelected(columns(2, 1));

      // from the last picked one
      press(rows(0));
      ctrlPress(rows(2));
      shiftKey(KEYS.ARROW_DOWN);
      expectSelected(rows(2, 3));

      // and goes on from the first cell of where it started without shift
      Keyboard.keyPress(KEYS.ARROW_DOWN);
      expect(selectedIds()).toEqual([]);
      expect(selected()).toEqual({ row: 3, col: 0 });
      press(rows(1));
      shiftPress(rows(3));
      Keyboard.keyPress(KEYS.ENTER);
      expect((await getTextEditor()).value).toBe("x");
    });

    it("colors all of their cells, empty or not, as one step", async () => {
      await createDiagonal();
      press(rows(0));
      shiftPress(rows(1));
      act(() => {
        h.app.actionManager.executeAction(actionChangeBackgroundColor, "ui", {
          color: RED,
        });
      });
      const colored = ["0,0", "0,1", "0,2", "0,3", "1,0", "1,1", "1,2", "1,3"];
      expect(cellsColored(RED)).toEqual(colored);
      expectSelected(rows(0, 1));
      expectSettled();

      Keyboard.undo();
      expect(cellsColored(RED)).toEqual([]);
      expect(cellsOf().length).toBe(5);
      Keyboard.redo();
      expect(cellsColored(RED)).toEqual(colored);
    });

    it("pastes styles to all of their cells, empty or not", async () => {
      await createDiagonal();
      act(() => {
        h.app.selection.select(inCell(0, 0));
      });
      act(() => {
        h.app.actionManager.executeAction(actionChangeBackgroundColor, "ui", {
          color: RED,
        });
      });
      const pressStyles = (code: string) =>
        Keyboard.withModifierKeys({ ctrl: true, alt: true }, () =>
          Keyboard.codePress(code),
        );
      pressStyles("KeyC");
      press(columns(2));
      shiftPress(columns(3));
      pressStyles("KeyV");
      const colored = ["0,0"].concat(
        ...[0, 1, 2, 3].map((row) => [`${row},2`, `${row},3`]),
      );
      expect(cellsColored(RED)).toEqual(colored);
      expectSelected(columns(2, 3));
      expectSettled();
      Keyboard.undo();
      expect(cellsColored(RED)).toEqual(["0,0"]);
      expect(cellsOf().length).toBe(5);

      // of something with an outline, which cells don't get
      mouse.clickAt(5, 5);
      const shape = UI.createElement("rectangle", { x: 10, y: 10, size: 40 });
      API.updateElement(shape.get(), {
        backgroundColor: "#b2f2bb",
        strokeColor: "#e03131",
      });
      pressStyles("KeyC");
      focusSheet();
      const { width, height } = getSheet();
      press(rows(1));
      shiftPress(rows(2));
      pressStyles("KeyV");
      expect(cellsColored("#b2f2bb").length).toBe(8);
      expect(getSheet()).toMatchObject({ width, height });
      expect(
        inCell(1, 1)
          .concat(inCell(1, 3))
          .map((cell) => cell.strokeColor),
      ).toEqual(["transparent", "transparent"]);
      expectSettled();
    });

    it("has what's in all of them deleted, cut and copied", async () => {
      await createDiagonal();
      press(rows(1));
      shiftPress(rows(2));
      Keyboard.keyPress(KEYS.DELETE);
      expect(texts()).toEqual(["0,,,", ",,,", ",,,", ",,,3"]);
      expect(selected()).toEqual(rows(1, 2));
      expectSettled();
      Keyboard.undo();
      expect(texts()).toEqual(["0,,,", "x,1,,", ",,2,", ",,,3"]);

      press(rows(1));
      shiftPress(rows(2));
      const dispatch = async (type: "copy" | "cut") => {
        const data = new Map<string, string>();
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(event, {
          clipboardData: {
            setData: (type: string, value: string) => data.set(type, value),
            getData: (type: string) => data.get(type) ?? "",
          },
        });
        h.app.focusContainer();
        await act(async () => {
          document.dispatchEvent(event);
        });
        const [json] = data.values();
        return JSON.parse(json)
          .elements.filter(isTextElement)
          .map((element: ExcalidrawTextElement) => element.originalText)
          .sort();
      };
      expect(await dispatch("copy")).toEqual(["1", "2", "x"]);
      expect(texts()).toEqual(["0,,,", "x,1,,", ",,2,", ",,,3"]);
      expect(await dispatch("cut")).toEqual(["1", "2", "x"]);
      expect(texts()).toEqual(["0,,,", ",,,", ",,,", ",,,3"]);
    });

    it("has a menu for all of them, on the knob of any", async () => {
      await createDiagonal();
      press(rows(1));
      shiftPress(rows(2));
      mouse.rightClickAt(...knobAt(rows(1)));
      expectSelected(rows(1, 2));
      expect(menuItems().map((item) => item.textContent)).toEqual([
        "Add rows below",
        "Remove these rows",
      ]);
      pick("addSpreadsheetRowBelow");
      expect(texts()).toEqual(["0,,,", "x,1,,", ",,2,", ",,,", ",,,", ",,,3"]);
      expectSelected(rows(1, 2));
      expectSettled();
      Keyboard.undo();
      expect(texts().length).toBe(4);

      mouse.rightClickAt(...knobAt(rows(2)));
      pick("removeSpreadsheetRow");
      expect(texts()).toEqual(["0,,,", ",,,3"]);
      expect(selected()).toBe(null);
      expect(selectedIds()).toEqual([]);
      expect(isFocused()).toBe(true);
      expectSettled();
      Keyboard.undo();
      expect(texts()).toEqual(["0,,,", "x,1,,", ",,2,", ",,,3"]);
      expectSettled();

      // on the knob of another one, that's the one it's for
      press(columns(0));
      shiftPress(columns(1));
      mouse.rightClickAt(...knobAt(columns(3)));
      expectSelected(columns(3));
      expect(menuItems().map((item) => item.textContent)).toEqual([
        "Add column to the right",
        "Remove this column",
      ]);
    });

    it("removes and adds columns that aren't next to each other", async () => {
      await createDiagonal();
      press(columns(0));
      ctrlPress(columns(2));
      mouse.rightClickAt(...knobAt(columns(0)));
      pick("addSpreadsheetColumnRight");
      expect(texts()).toEqual(["0,,,,,", "x,1,,,,", ",,2,,,", ",,,,,3"]);
      expectSelected(columns(2, 0));
      mouse.rightClickAt(...knobAt(columns(0)));
      pick("removeSpreadsheetColumn");
      expect(texts()).toEqual([",,,", "1,,,", ",,,", ",,,3"]);
      expectSettled();
    });

    it("has a menu for all of them on any of their cells, too", async () => {
      await createDiagonal();
      press(rows(2));
      shiftPress(rows(3));
      // with something in it, and nothing
      for (const [row, column] of [
        [2, 2],
        [3, 0],
      ]) {
        mouse.rightClickAt(...cellCenter(row, column));
        expectSelected(rows(2, 3));
        expect(menuNames().slice(0, 4)).toEqual([
          "addSpreadsheetRowBelow",
          "removeSpreadsheetRow",
          "cut",
          "copy",
        ]);
      }
      pick("deleteSelectedElements");
      expect(texts()).toEqual(["0,,,", "x,1,,", ",,,", ",,,"]);

      // there's nothing left in them to cut
      mouse.rightClickAt(...cellCenter(2, 2));
      expect(menuNames()).toEqual([
        "addSpreadsheetRowBelow",
        "removeSpreadsheetRow",
        "paste",
        "pasteStyles",
      ]);

      // that's the one of another cell
      mouse.rightClickAt(...cellCenter(1, 1));
      expect(selected()).toBe(null);
      expect(selectedIds()).toEqual(inCell(1, 1).map(({ id }) => id));
      expect(menuNames()).not.toContain("addSpreadsheetRowBelow");
    });

    it("opens the menu for all of them on a long press", async () => {
      await createDiagonal();
      press(rows(0));
      shiftPress(rows(1));
      vi.useFakeTimers();
      try {
        const touch = new Pointer("touch", 2);
        touch.downAt(...knobAt(rows(1)));
        act(() => {
          vi.advanceTimersByTime(TOUCH_CTX_MENU_TIMEOUT);
        });
        expect(menuNames()).toEqual([
          "addSpreadsheetRowBelow",
          "removeSpreadsheetRow",
        ]);
        touch.moveTo(...knobAt(rows(3)));
        touch.upAt();
        expectSelected(rows(0, 1));
      } finally {
        vi.useRealTimers();
      }
    });

    it("has only what can be done for as many in the menu", () => {
      insertSheet(2, 2);
      press(rows(0));
      shiftPress(rows(1));
      mouse.rightClickAt(...knobAt(rows(0)));
      // (there's none without rows)
      expect(menuNames()).toEqual(["addSpreadsheetRowBelow"]);

      act(() => h.setState({ contextMenu: null }));
      API.setElements([]);
      insertSheet(SPREADSHEET_MAX_CELLS / 4 - 1, 4);
      press(rows(0));
      mouse.rightClickAt(...knobAt(rows(0)));
      expect(menuNames()).toContain("addSpreadsheetRowBelow");
      act(() => h.setState({ contextMenu: null }));
      shiftPress(rows(1));
      mouse.rightClickAt(...knobAt(rows(0)));
      expect(menuNames()).toEqual(["removeSpreadsheetRow"]);
    });

    it("keeps those that are left selected", async () => {
      await createDiagonal();
      press(rows(3));
      mouse.rightClickAt(...knobAt(rows(3)));
      pick("addSpreadsheetRowBelow");
      shiftPress(rows(4));
      expectSelected(rows(3, 4));
      // (nothing's in the added one: it's no step to select it)
      Keyboard.undo();
      expect(getSheet().rowCount).toBe(4);
      expectSelected(rows(3));

      press(rows(2));
      shiftPress(rows(3));
      act(() => h.app.spreadsheet.removeLine("row"));
      expectSelected(rows(2));
      expectSettled();
    });

    it("removes the leftmost ones in a right-to-left language", async () => {
      await act(() => setLanguage({ code: "he-IL", label: "", rtl: true }));
      try {
        await createDiagonal(3);
        const { x, width } = getSheet();
        press(columns(1));
        shiftPress(columns(0));
        expectSelected(columns(1, 0));
        shiftKey(KEYS.ARROW_RIGHT);
        expectSelected(columns(1));
        shiftKey(KEYS.ARROW_LEFT);
        act(() => {
          h.app.spreadsheet.removeSelectedLines("column");
        });
        expect(texts()).toEqual(["", "", "2"]);
        expect(getSheet().x + getSheet().width).toBeCloseTo(x + width);
        expectSettled();
      } finally {
        await act(() => setLanguage(defaultLang));
      }
    });
  });

  describe("adding and removing rows and columns", () => {
    type Line = "row" | "column";
    type Action = "add" | "remove";
    const touch = new Pointer("touch", 2);

    const buttonOf = (type: Line, action: Action = "add") =>
      h.app.spreadsheet
        .getLineButtons()
        .find((button) => button.type === type && button.action === action);
    const buttonAt = (type: Line, action?: Action) => {
      const { x, y, width, height } = buttonOf(type, action)!.box;
      return [x + width / 2, y + height / 2] as const;
    };
    const add = (type: Line) => mouse.clickAt(...buttonAt(type));
    const remove = (type: Line) => mouse.clickAt(...buttonAt(type, "remove"));
    const size = () => [getSheet().rowCount, getSheet().columnCount];

    /** as a browser has it: each tap's pointer events come first */
    const doubleTapAt = (x: number, y: number) => {
      const { interactiveCanvas } = GlobalTestState;
      for (let tap = 0; tap < 2; tap++) {
        touch.downAt(x, y);
        fireEvent.touchStart(interactiveCanvas, {
          touches: [{ clientX: x, clientY: y }],
        });
        touch.upAt();
        fireEvent.touchEnd(interactiveCanvas, { touches: [] });
      }
    };

    const inRTL = async (callback: () => void | Promise<void>) => {
      await act(() => setLanguage({ code: "he-IL", label: "", rtl: true }));
      try {
        await callback();
      } finally {
        await act(() => setLanguage(defaultLang));
      }
    };

    it("has buttons in the middle of the sides, whenever there are knobs", () => {
      const sheet = insertSheet(2, 3);
      const expectButtons = (
        rowActions: Action[] = ["remove", "add"],
        columnActions: Action[] = ["add", "remove"],
      ) => {
        const { x, y, width, height } = getSheet();
        const [knob] = h.app.spreadsheet.getKnobs();
        const size = knob.box.width;
        // (as far from it as the knobs are)
        const gap = x - (knob.box.x + size);
        const buttons = h.app.spreadsheet.getLineButtons();
        const [row, column] = (["row", "column"] as const).map((type) =>
          buttons.filter((button) => button.type === type),
        );
        // side by side, with a little space between, and centered together
        const spacing = 4;
        const start = (count: number) =>
          -(count * size + (count - 1) * spacing) / 2;
        expect(row.map(({ action }) => action)).toEqual(rowActions);
        row.forEach(({ box }, index) => {
          expect(box).toMatchObject({ width: size, height: size });
          expect(box.x).toBeCloseTo(
            x + width / 2 + start(row.length) + index * (size + spacing),
          );
          expect(box.y).toBeCloseTo(y + height + gap);
        });
        expect(column.map(({ action }) => action)).toEqual(columnActions);
        column.forEach(({ box }, index) => {
          expect(box).toMatchObject({ width: size, height: size });
          expect(box.x).toBeCloseTo(x + width + gap);
          expect(box.y).toBeCloseTo(
            y + height / 2 + start(column.length) + index * (size + spacing),
          );
        });
      };
      expect(h.state.selectedElementIds).toEqual({ [sheet.id]: true });
      expectButtons();
      focusSheet();
      expectButtons();
      mouse.clickAt(5, 5);
      expect(h.app.spreadsheet.getLineButtons()).toEqual([]);

      // only for what can be done
      for (const [rows, columns, rowActions, columnActions] of [
        [1, 3, ["add"], ["add", "remove"]],
        [3, 1, ["remove", "add"], ["add"]],
        [SPREADSHEET_MAX_CELLS / 4, 4, ["remove"], ["remove"]],
      ] as const) {
        API.setElements([]);
        insertSheet(rows, columns);
        expectButtons([...rowActions], [...columnActions]);
      }
    });

    it("adds one at the end, with all else as it was, as one step each", async () => {
      await createFilledSheet();
      selectSheet();
      const before = getSheet();
      const { selectedElementIds, selectedGroupIds } = h.state;
      const positions = () =>
        alive()
          .filter((element) => !isSpreadsheetElement(element))
          .map(({ id, x, y, width, height }) => ({ id, x, y, width, height }));
      const contents = positions();
      const { x, y, width, height } = before;

      add("row");
      expect(size()).toEqual([4, 3]);
      expect(getSheet()).toMatchObject({ x, y, width });
      expect(getSheet().height).toBeCloseTo(height + SPREADSHEET_ROW_HEIGHT);
      expectSettled();

      add("column");
      expect(size()).toEqual([4, 4]);
      expect(getSheet()).toMatchObject({ x, y });
      expect(getSheet().width).toBeCloseTo(width + SPREADSHEET_COLUMN_WIDTH);
      expectSettled();

      expect(positions()).toEqual(contents);
      expect(cellsOf()).toEqual(cellsOf(before));
      expect(h.state).toMatchObject({
        selectedElementIds,
        selectedGroupIds,
        editingGroupId: null,
        selectedSpreadsheetCell: null,
      });

      Keyboard.undo();
      expect(size()).toEqual([4, 3]);
      expectSettled();
      Keyboard.undo();
      expect(size()).toEqual([3, 3]);
      expect(getSheet()).toMatchObject({ x, y, width, height });
      expectSettled();
      Keyboard.redo();
      Keyboard.redo();
      expect(size()).toEqual([4, 4]);
      expectSettled();
    });

    it("adds cells as large as the empty ones, to be typed in", async () => {
      insertSheet(2, 2);
      const { width, height } = getSheet();
      UI.resize(alive(), "se", [width, height]);
      const empty = cellBox(0, 0);
      expect(empty.width).toBeCloseTo(SPREADSHEET_COLUMN_WIDTH * 2);
      add("row");
      add("column");
      const added = cellBox(2, 2);
      expect(added.width).toBeCloseTo(empty.width);
      expect(added.height).toBeCloseTo(empty.height);

      focusSheet();
      await type(2, 2, "new");
      expect(textIn(2, 2)!.text).toBe("new");
      expectSettled();
    });

    it("keeps the selected cell, or row or column", () => {
      insertSheet(2, 2);
      mouse.clickAt(...cellCenter(1, 0));
      add("row");
      expect(h.state.selectedSpreadsheetCell).toEqual({ row: 1, col: 0 });
      expect(isFocused()).toBe(true);
      Keyboard.keyPress(KEYS.ARROW_DOWN);
      expect(h.state.selectedSpreadsheetCell).toEqual({ row: 2, col: 0 });

      act(() => h.app.spreadsheet.selectLines([{ row: 0, col: null }]));
      add("column");
      expect(size()).toEqual([3, 3]);
      expect(h.state.selectedSpreadsheetCell).toEqual([{ row: 0, col: null }]);
    });

    it("has a cell that's gone again selected no longer", () => {
      insertSheet(2, 2);
      focusSheet();
      for (const [type, press] of [
        ["row", () => mouse.clickAt(...cellCenter(2, 0))],
        ["column", () => mouse.clickAt(...cellCenter(0, 2))],
      ] as const) {
        add(type);
        press();
        expect(h.state.selectedSpreadsheetCell).not.toBe(null);
        Keyboard.undo();
        expect(size()).toEqual([2, 2]);
        expect(isFocused()).toBe(true);
        expect(h.state.selectedSpreadsheetCell).toBe(null);
      }
    });

    it("adds no more cells than there can be", () => {
      insertSheet(SPREADSHEET_MAX_CELLS / 2 - 1, 2);
      expect(buttonOf("column")).toBe(undefined);
      act(() => h.app.spreadsheet.addLine("row"));
      expect(size()).toEqual([SPREADSHEET_MAX_CELLS / 2, 2]);
      expect(buttonOf("row")).toBe(undefined);

      // nor by pressing the last button again
      Keyboard.undo();
      doubleClickAt(...buttonAt("row"));
      expect(size()).toEqual([SPREADSHEET_MAX_CELLS / 2, 2]);
      expect(h.state.editingTextElement).toBe(null);
    });

    it("adds columns on the left in a right-to-left language", async () => {
      await inRTL(async () => {
        insertSheet(2, 2);
        focusSheet();
        await type(0, 1, "a");
        mouse.clickAt(...cellCenter(1, 0));
        const { x, y, width, height } = getSheet();
        const text = textIn(0, 1)!;
        expect(buttonAt("column")[0]).toBeLessThan(x);
        // (each pair centered as elsewhere)
        const middleOf = (type: Line, axis: 0 | 1) =>
          (buttonAt(type, "add")[axis] + buttonAt(type, "remove")[axis]) / 2;
        expect(middleOf("column", 1)).toBeCloseTo(y + height / 2);
        expect(middleOf("row", 0)).toBeCloseTo(x + width / 2);

        add("column");
        expect(size()).toEqual([2, 3]);
        expect(getSheet().x).toBeCloseTo(x - SPREADSHEET_COLUMN_WIDTH);
        // where it was, in the first column still
        expect(textIn(0, 2)).toMatchObject({ id: text.id, x: text.x });
        expect(h.state.selectedSpreadsheetCell).toEqual({ row: 1, col: 1 });
        expectSettled();
        Keyboard.keyPress(KEYS.TAB);
        expect(h.state.selectedSpreadsheetCell).toEqual({ row: 1, col: 0 });

        add("row");
        expect(size()).toEqual([3, 3]);
        Keyboard.undo();
        Keyboard.undo();
        expect(size()).toEqual([2, 2]);
        expect(getSheet().x).toBeCloseTo(x);
        expect(textIn(0, 1)!.id).toBe(text.id);
        expectSettled();
      });
    });

    it.each(["mouse", "touch"] as const)(
      "is pressed by %s, next to the transform handles",
      async (pointerType) => {
        const pointer = pointerType === "mouse" ? mouse : touch;
        insertSheet(2, 2);
        for (const type of ["row", "column"] as const) {
          for (const corner of [0.5, 13.5]) {
            const { x, y } = buttonOf(type)!.box;
            const [rows, columns] = size();
            pointer.clickAt(x + corner, y + corner);
            expect(size()).toEqual(
              type === "row" ? [rows + 1, columns] : [rows, columns + 1],
            );
            expect(h.state.resizingElement).toBe(null);
          }
        }
        // the space between two of them is the closer one's
        for (const type of ["row", "column"] as const) {
          for (const action of ["add", "remove"] as const) {
            const from = buttonAt(type, action);
            const to = buttonAt(type, action === "add" ? "remove" : "add");
            const [rows, columns] = size();
            const change = action === "add" ? 1 : -1;
            // (a pixel off the button: 8 of the 18 from one to the other)
            pointer.clickAt(
              from[0] + ((to[0] - from[0]) * 8) / 18,
              from[1] + ((to[1] - from[1]) * 8) / 18,
            );
            expect(size()).toEqual(
              type === "row"
                ? [rows + change, columns]
                : [rows, columns + change],
            );
            expect(h.state.selectedElementIds).toEqual({
              [getSheet().id]: true,
            });
          }
        }
        // these are still there
        const { x, y, width, height } = getSheet();
        for (const [handleX, handleY] of [
          [x - 6, y + height + 6],
          [x + width + 6, y - 6],
          // (the sides, right next to the buttons)
          [x + width / 2, y + height + 4],
          [x + width + 4, y + height / 2],
        ]) {
          expect(
            h.app.spreadsheet.getLineButtonAt(
              { x: handleX, y: handleY },
              pointerType,
            ),
          ).toBe(null);
          expect(
            h.app.selectionTool.getTransformHandleAt(
              h.app.scene.getSelectedElements(h.state),
              handleX,
              handleY,
              pointerType,
            ),
          ).not.toBe(null);
        }
        API.setElements([]);
        await inRTL(() => {
          insertSheet(2, 2);
          pointer.clickAt(...buttonAt("row"));
          pointer.clickAt(...buttonAt("column"));
          expect(size()).toEqual([3, 3]);
        });
      },
    );

    it.each([1, 0.2])(
      "adds one with each quick press in the same place, at a zoom of %d",
      (zoom) => {
        const now = vi.spyOn(Date, "now");
        try {
          insertSheet(2, 2);
          act(() => {
            h.setState({
              zoom: { value: zoom as any },
              scrollX: 100 / zoom,
              scrollY: 100 / zoom,
            });
          });
          const { selectedElementIds } = h.state;
          const at = (type: Line) => {
            const [x, y] = buttonAt(type);
            return [
              (x + h.state.scrollX) * zoom,
              (y + h.state.scrollY) * zoom,
            ] as const;
          };
          let time = Date.now();
          const wait = (ms: number) => now.mockReturnValue((time += ms));
          const expectOnlyAdded = (rows: number, columns: number) => {
            expect(size()).toEqual([rows, columns]);
            expect(h.state.editingTextElement).toBe(null);
            expect(h.state.selectedElementIds).toEqual(selectedElementIds);
            expect(isFocused()).toBe(false);
          };

          wait(0);
          doubleClickAt(...at("row"));
          expectOnlyAdded(4, 2);
          wait(1000);
          doubleClickAt(...at("column"));
          expectOnlyAdded(4, 4);
          wait(1000);
          doubleTapAt(...at("row"));
          expectOnlyAdded(6, 4);
          wait(1000);
          doubleTapAt(...at("column"));
          expectOnlyAdded(6, 6);

          // as long as they're quick
          wait(1000);
          const place = at("row");
          for (const rows of [7, 8, 9]) {
            mouse.clickAt(...place);
            expectOnlyAdded(rows, 6);
            wait(400);
          }
          wait(1000);
          mouse.clickAt(...place);
          expect(size()).toEqual([9, 6]);
          expect(isFocused()).toBe(true);
          expect(h.state.selectedSpreadsheetCell).not.toBe(null);
        } finally {
          now.mockRestore();
        }
      },
    );

    it("removes the last one with all that's in it, as one step each", async () => {
      const { chart } = await createFilledSheet();
      focusSheet();
      const wideText = "wide enough for its column to be wider";
      await type(0, 2, wideText);
      await type(2, 0, "a");
      mouse.clickAt(5, 5);
      API.updateElement(byIds(chart)[0] as any, { locked: true });
      selectSheet();
      const sheet = { ...getSheet() };
      const contents = alive();
      const wide = cellBox(0, 2).width;
      expect(wide).toBeGreaterThan(SPREADSHEET_COLUMN_WIDTH);
      const expectOnly = (rows: number, columns: number, texts: string[]) => {
        expect(size()).toEqual([rows, columns]);
        expect(
          alive()
            .filter(isTextElement)
            .map(({ originalText }) => originalText)
            .sort(),
        ).toEqual(texts);
        // all of it is still selected, and only that
        expect(Object.keys(h.state.selectedElementIds).sort()).toEqual(
          alive()
            .map(({ id }) => id)
            .sort(),
        );
        expect(h.state.editingGroupId).toBe(null);
        expectSettled();
      };

      remove("row");
      expectOnly(2, 3, ["Total", wideText]);
      expect(byIds(chart).every(({ isDeleted }) => isDeleted)).toBe(true);
      expect(getSheet()).toMatchObject({ x: sheet.x, y: sheet.y });

      remove("column");
      expectOnly(2, 2, ["Total"]);
      expect(getSheet().width).toBeCloseTo(sheet.width - wide);

      Keyboard.undo();
      expect(size()).toEqual([2, 3]);
      expect(cellBox(0, 2).width).toBeCloseTo(wide);
      expectSettled();
      Keyboard.undo();
      expect(size()).toEqual([3, 3]);
      expect(alive().map(({ id }) => id)).toEqual(contents.map(({ id }) => id));
      expect(inCell(2, 2).map(({ id }) => id)).toEqual(chart);
      expect(textIn(2, 0)!.text).toBe("a");
      expectSettled();
      Keyboard.redo();
      Keyboard.redo();
      expect(size()).toEqual([2, 2]);
      expectSettled();
    });

    it("removes arrows between what's removed, and frees the others", async () => {
      insertSheet(3, 3);
      const outside = UI.createElement("rectangle", { x: 50, y: 50, size: 60 });
      focusSheet();
      await type(2, 0, "text");
      const [from, to] = drawPairInCell(2, 2);
      const within = connect(from, to);
      const [text] = inCell(2, 0);
      const fromOutside = connect(outside.id, text.id);
      focusSheet();

      remove("row");
      expect(size()).toEqual([2, 3]);
      const [withinArrow, outsideArrow] = byIds([within, fromOutside]) as any[];
      expect(withinArrow.isDeleted).toBe(true);
      expect(outsideArrow.isDeleted).toBe(false);
      expect(outsideArrow.startBinding.elementId).toBe(outside.id);
      expect(outsideArrow.endBinding).toBe(null);

      Keyboard.undo();
      expect(size()).toEqual([3, 3]);
      const [withinAgain, outsideAgain] = byIds([within, fromOutside]) as any[];
      expect(withinAgain.isDeleted).toBe(false);
      expect(boundTo(within)).toEqual([from, to]);
      expect(outsideAgain.endBinding.elementId).toBe(text.id);
    });

    it("keeps what's selected, but for what's removed", async () => {
      await createFilledSheet();
      selectSheet();
      act(() => h.app.spreadsheet.selectLines([{ row: 0, col: null }]));
      remove("column");
      expect(h.state.selectedSpreadsheetCell).toEqual([{ row: 0, col: null }]);
      expect(Object.keys(h.state.selectedElementIds)).toEqual([
        inCell(0, 0)[0].id,
      ]);

      mouse.clickAt(...cellCenter(2, 0));
      expect(h.state.selectedSpreadsheetCell).toEqual({ row: 2, col: 0 });
      remove("column");
      expect(h.state.selectedSpreadsheetCell).toEqual({ row: 2, col: 0 });
      remove("row");
      expect(h.state.selectedSpreadsheetCell).toBe(null);
      expect(isFocused()).toBe(true);

      // an element in it (selecting the cell was a step, too)
      for (let step = 0; step < 4; step++) {
        Keyboard.undo();
      }
      expect(size()).toEqual([3, 3]);
      const [bar] = inCell(2, 2);
      mouse.clickAt(bar.x + 1, bar.y + 1);
      expect(h.state.selectedElementIds).toMatchObject({ [bar.id]: true });
      remove("row");
      expect(h.state.selectedElementIds).toEqual({});
      expect(h.state.selectedGroupIds).toEqual({});
      expect(isFocused()).toBe(true);
    });

    it("brings back what was being typed in what's removed", async () => {
      insertSheet(2, 2);
      focusSheet();
      doubleClickAt(...cellCenter(1, 1));
      updateTextEditor(await getTextEditor(), "typed");
      remove("row");
      expect(h.state.editingTextElement).toBe(null);
      expect(size()).toEqual([1, 2]);
      expect(alive().length).toBe(1);

      Keyboard.undo();
      expect(size()).toEqual([2, 2]);
      expect(textIn(1, 1)!.text).toBe("typed");
      expectSettled();
    });

    it("removes columns on the left in a right-to-left language", async () => {
      await inRTL(async () => {
        insertSheet(2, 3);
        focusSheet();
        await type(0, 0, "last");
        await type(0, 2, "first");
        mouse.clickAt(...cellCenter(1, 1));
        const { x, width } = getSheet();
        const text = textIn(0, 2)!;

        remove("column");
        expect(size()).toEqual([2, 2]);
        expect(getSheet().x + getSheet().width).toBeCloseTo(x + width);
        expect(textIn(0, 1)).toMatchObject({ id: text.id, x: text.x });
        expect(alive().filter(isTextElement).length).toBe(1);
        // the same cell as before, until it's gone
        expect(h.state.selectedSpreadsheetCell).toEqual({ row: 1, col: 0 });
        expectSettled();
        remove("column");
        expect(h.state.selectedSpreadsheetCell).toBe(null);

        Keyboard.undo();
        Keyboard.undo();
        expect(size()).toEqual([2, 3]);
        expect(getSheet().x).toBeCloseTo(x);
        expect(textIn(0, 0)!.text).toBe("last");
        expect(textIn(0, 2)!.id).toBe(text.id);
        expectSettled();
      });
    });

    it("removes one with each quick press in the same place, but not the only one", () => {
      const now = vi.spyOn(Date, "now");
      try {
        insertSheet(4, 4);
        const { selectedElementIds } = h.state;
        let time = Date.now();
        const wait = (ms: number) => now.mockReturnValue((time += ms));
        const expectOnlyRemoved = (rows: number, columns: number) => {
          expect(size()).toEqual([rows, columns]);
          expect(h.state.editingTextElement).toBe(null);
          expect(h.state.selectedElementIds).toEqual(selectedElementIds);
          expect(alive().length).toBe(1);
        };
        wait(0);
        doubleClickAt(...buttonAt("row", "remove"));
        expectOnlyRemoved(2, 4);
        wait(1000);
        doubleTapAt(...buttonAt("column", "remove"));
        expectOnlyRemoved(2, 2);
        wait(1000);
        doubleClickAt(...buttonAt("row", "remove"));
        expectOnlyRemoved(1, 2);
        wait(1000);
        doubleTapAt(...buttonAt("column", "remove"));
        expectOnlyRemoved(1, 1);

        // the other one is pressed as well right after it
        wait(1000);
        add("row");
        remove("row");
        add("row");
        expectOnlyRemoved(2, 1);
      } finally {
        now.mockRestore();
      }
    });

    it("leaves a row selected on a double tap of its knob", () => {
      insertSheet(2, 2);
      const { box } = h.app.spreadsheet.getKnobs()[1];
      doubleTapAt(box.x + 7, box.y + 20);
      expect(h.state.editingTextElement).toBe(null);
      expect(h.state.selectedSpreadsheetCell).toEqual([{ row: 1, col: null }]);
      expect(isFocused()).toBe(true);
    });

    it("ends the editing of text, which stays in its cell", async () => {
      insertSheet(2, 2);
      focusSheet();
      doubleClickAt(...cellCenter(1, 1));
      updateTextEditor(await getTextEditor(), "a");
      mouse.downAt(...buttonAt("row"));
      act(() => h.app.text.textWysiwygSubmitHandler?.());
      mouse.up();
      expect(h.state.editingTextElement).toBe(null);
      expect(size()).toEqual([3, 2]);
      expect(textIn(1, 1)!.text).toBe("a");
      expectSettled();
    });
  });

  describe("menus of rows and columns", () => {
    type Line = "row" | "column";
    const ROW_ITEM = "addSpreadsheetRowBelow";
    const COLUMN_ITEM = "addSpreadsheetColumnRight";
    const REMOVE_ROW_ITEM = "removeSpreadsheetRow";
    const REMOVE_COLUMN_ITEM = "removeSpreadsheetColumn";

    const lineOf = (type: Line, index: number) =>
      type === "row" ? { row: index, col: null } : { row: null, col: index };
    const knobAt = (type: Line, index: number) => {
      const { x, y, width, height } = h.app.spreadsheet
        .getKnobs()
        .find((knob) => (type === "row" ? knob.row : knob.col) === index)!.box;
      return [x + width / 2, y + height / 2] as const;
    };
    const items = () =>
      Array.from(
        UI.queryContextMenu()?.querySelectorAll('[role="menuitem"]') ?? [],
        (item) => item.getAttribute("data-testid"),
      );
    const pick = (type: Line, index: number, name: string) => {
      mouse.rightClickAt(...knobAt(type, index));
      fireEvent.click(
        UI.queryContextMenu()!.querySelector(`[data-testid="${name}"]`)!,
      );
      expect(UI.queryContextMenu()).toBe(null);
    };
    const addAfter = (type: Line, index: number) =>
      pick(type, index, type === "row" ? ROW_ITEM : COLUMN_ITEM);
    const remove = (type: Line, index: number) =>
      pick(type, index, type === "row" ? REMOVE_ROW_ITEM : REMOVE_COLUMN_ITEM);
    const size = () => [getSheet().rowCount, getSheet().columnCount];

    it("have only what there is for the one whose knob is right-clicked", async () => {
      await createFilledSheet();
      selectSheet();
      for (const [type, index, names, labels] of [
        [
          "row",
          0,
          [ROW_ITEM, REMOVE_ROW_ITEM],
          ["Add row below", "Remove this row"],
        ],
        [
          "column",
          2,
          [COLUMN_ITEM, REMOVE_COLUMN_ITEM],
          ["Add column to the right", "Remove this column"],
        ],
      ] as const) {
        mouse.rightClickAt(...knobAt(type, index));
        expect(items()).toEqual(names);
        expect(UI.queryContextMenu()!.textContent).toBe(labels.join(""));
        expect(UI.queryContextMenu()!.querySelectorAll("svg").length).toBe(2);
        // it's selected, as it is by a click
        expect(isFocused()).toBe(true);
        expect(h.state.selectedSpreadsheetCell).toEqual([lineOf(type, index)]);
        const { row, col } = lineOf(type, index);
        expect(Object.keys(h.state.selectedElementIds).sort()).toEqual(
          cellsOf()
            .filter((cell) => cell.row === row || cell.col === col)
            .map(({ id }) => id)
            .sort(),
        );
      }
      expect(size()).toEqual([3, 3]);

      // that's the one of what's in the cell
      mouse.rightClickAt(...cellCenter(0, 0));
      expect(items()).toContain("copy");
      expect(items()).not.toContain(ROW_ITEM);
      expect(items()).not.toContain(COLUMN_ITEM);
      expect(items()).not.toContain(REMOVE_ROW_ITEM);
      expect(items()).not.toContain(REMOVE_COLUMN_ITEM);
    });

    it("open on a long press, too", () => {
      vi.useFakeTimers();
      try {
        const touch = new Pointer("touch", 2);
        insertSheet(2, 2);
        touch.downAt(...knobAt("column", 1));
        act(() => {
          vi.advanceTimersByTime(TOUCH_CTX_MENU_TIMEOUT);
        });
        expect(items()).toEqual([COLUMN_ITEM, REMOVE_COLUMN_ITEM]);
        touch.upAt();
        expect(items()).toEqual([COLUMN_ITEM, REMOVE_COLUMN_ITEM]);
        expect(h.state.selectedSpreadsheetCell).toEqual([lineOf("column", 1)]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("add one right after it, moving on what's there, as one step each", async () => {
      const { chart } = await createFilledSheet();
      focusSheet();
      await type(0, 1, "b");
      const { x, y, width, height } = getSheet();
      const total = { ...inCell(0, 0)[0] };
      const b = inCell(0, 1)[0].id;
      const chartBox = boundsOf(byIds(chart));

      addAfter("column", 0);
      expect(size()).toEqual([3, 4]);
      expect(getSheet()).toMatchObject({ x, y, height });
      expect(getSheet().width).toBeCloseTo(width + SPREADSHEET_COLUMN_WIDTH);
      expect(inCell(0, 0)[0]).toMatchObject({ x: total.x, y: total.y });
      expect(inCell(0, 1)).toEqual([]);
      expect(inCell(0, 2).map(({ id }) => id)).toEqual([b]);
      expect(inCell(2, 3).map(({ id }) => id)).toEqual(chart);
      expect(boundsOf(byIds(chart)).x).toBeCloseTo(
        chartBox.x + SPREADSHEET_COLUMN_WIDTH,
      );
      expect(h.state.selectedSpreadsheetCell).toEqual([lineOf("column", 0)]);
      expectSettled();

      addAfter("row", 1);
      expect(size()).toEqual([4, 4]);
      expect(getSheet().height).toBeCloseTo(height + SPREADSHEET_ROW_HEIGHT);
      expect(inCell(0, 2).map(({ id }) => id)).toEqual([b]);
      expect(inCell(2, 3)).toEqual([]);
      expect(inCell(3, 3).map(({ id }) => id)).toEqual(chart);
      expect(boundsOf(byIds(chart)).y).toBeCloseTo(
        chartBox.y + SPREADSHEET_ROW_HEIGHT,
      );
      expect(h.state.selectedSpreadsheetCell).toEqual([lineOf("row", 1)]);
      expectSettled();

      Keyboard.undo();
      expect(size()).toEqual([3, 4]);
      expect(inCell(2, 3).map(({ id }) => id)).toEqual(chart);
      expectSettled();
      // (selecting the row is a step, too)
      Keyboard.undo();
      Keyboard.undo();
      expect(size()).toEqual([3, 3]);
      expect(getSheet()).toMatchObject({ x, y, width, height });
      expect(inCell(0, 1).map(({ id }) => id)).toEqual([b]);
      expect(inCell(2, 2).map(({ id }) => id)).toEqual(chart);
      expect(boundsOf(byIds(chart)).x).toBeCloseTo(chartBox.x);
      expectSettled();

      Keyboard.redo();
      Keyboard.redo();
      Keyboard.redo();
      expect(size()).toEqual([4, 4]);
      expect(inCell(3, 3).map(({ id }) => id)).toEqual(chart);
      expectSettled();
    });

    it("add one after the last one", () => {
      insertSheet(2, 2);
      addAfter("row", 1);
      addAfter("column", 1);
      expect(size()).toEqual([3, 3]);
      expect(h.state.selectedSpreadsheetCell).toEqual([lineOf("column", 1)]);
      expectSettled();
    });

    it("add a column on the right in a right-to-left language, too", async () => {
      await act(() => setLanguage({ code: "he-IL", label: "", rtl: true }));
      try {
        insertSheet(2, 2);
        focusSheet();
        await type(0, 0, "a");
        await type(0, 1, "b");
        const [a, b] = [inCell(0, 0)[0].id, inCell(0, 1)[0].id];
        const { x } = getSheet();
        addAfter("column", 0);
        expect(size()).toEqual([2, 3]);
        expect(getSheet().x).toBeCloseTo(x);
        expect(inCell(0, 0)[0].id).toBe(a);
        expect(inCell(0, 1)).toEqual([]);
        expect(inCell(0, 2)[0].id).toBe(b);
        expect(h.state.selectedSpreadsheetCell).toEqual([lineOf("column", 0)]);
        expectSettled();
      } finally {
        await act(() => setLanguage(defaultLang));
      }
    });

    it("remove it with all that's in it, closing the gap, as one step", async () => {
      const { chart } = await createFilledSheet();
      focusSheet();
      await type(1, 0, "a");
      await type(1, 1, "b");
      const { x, y, width, height } = getSheet();
      const total = inCell(0, 0)[0].id;
      const [a, b] = [inCell(1, 0)[0].id, inCell(1, 1)[0].id];
      const chartBox = boundsOf(byIds(chart));
      const count = alive().length;

      remove("row", 1);
      expect(size()).toEqual([2, 3]);
      expect(getSheet()).toMatchObject({ x, y, width });
      expect(getSheet().height).toBeCloseTo(height - SPREADSHEET_ROW_HEIGHT);
      // (both cells, and their texts)
      expect(alive().length).toBe(count - 4);
      expect(alive().map(({ id }) => id)).not.toContain(a);
      expect(inCell(0, 0)[0].id).toBe(total);
      expect(inCell(1, 2).map(({ id }) => id)).toEqual(chart);
      expect(boundsOf(byIds(chart)).y).toBeCloseTo(
        chartBox.y - SPREADSHEET_ROW_HEIGHT,
      );
      // nothing's selected, but it's still edited
      expect(isFocused()).toBe(true);
      expect(h.state.selectedSpreadsheetCell).toBe(null);
      expect(h.state.selectedElementIds).toEqual({});
      expectSettled();

      Keyboard.undo();
      expect(size()).toEqual([3, 3]);
      expect(getSheet()).toMatchObject({ x, y, width, height });
      expect(alive().length).toBe(count);
      expect(inCell(1, 0)[0].id).toBe(a);
      expect(inCell(1, 1)[0].id).toBe(b);
      expect(inCell(2, 2).map(({ id }) => id)).toEqual(chart);
      expect(boundsOf(byIds(chart)).y).toBeCloseTo(chartBox.y);
      expectSettled();

      Keyboard.redo();
      expect(size()).toEqual([2, 3]);
      expect(inCell(1, 2).map(({ id }) => id)).toEqual(chart);
      expectSettled();
    });

    it("remove the first column, leaving the spreadsheet where it is", async () => {
      const { chart } = await createFilledSheet();
      selectSheet();
      const { x, y, height } = getSheet();
      const [, second, third] = gridOf().columnWidths;
      remove("column", 0);
      expect(size()).toEqual([3, 2]);
      expect(getSheet()).toMatchObject({ x, y, height });
      expect(getSheet().width).toBeCloseTo(second + third);
      expect(cellsOf().map(({ id }) => id)).toEqual(chart);
      expect(inCell(2, 1).map(({ id }) => id)).toEqual(chart);
      expectSettled();
    });

    it("remove the one that's pressed in a right-to-left language", async () => {
      await act(() => setLanguage({ code: "he-IL", label: "", rtl: true }));
      try {
        insertSheet(1, 3);
        focusSheet();
        for (const [col, text] of ["a", "b", "c"].entries()) {
          await type(0, col, text);
        }
        const texts = () =>
          Array.from(
            { length: size()[1] },
            (_, col) => textIn(0, col)?.originalText,
          );
        const { x, width } = getSheet();
        remove("column", 1);
        expect(texts()).toEqual(["a", "c"]);
        expectSettled();
        Keyboard.undo();
        expect(texts()).toEqual(["a", "b", "c"]);
        expect(getSheet().x).toBeCloseTo(x);

        // the last one, on the left: the other side stays where it is
        remove("column", 0);
        expect(texts()).toEqual(["b", "c"]);
        expect(getSheet().x + getSheet().width).toBeCloseTo(x + width);
        expectSettled();
      } finally {
        await act(() => setLanguage(defaultLang));
      }
    });

    it("have only what can be done, and don't open if that's nothing", () => {
      const expectItems = (type: Line, names: string[]) => {
        mouse.rightClickAt(...knobAt(type, 0));
        expect(items()).toEqual(names);
        expect(!!h.state.contextMenu).toBe(names.length > 0);
        expect(h.state.selectedSpreadsheetCell).toEqual([lineOf(type, 0)]);
      };
      // the only one isn't removed
      insertSheet(1, 1);
      expectItems("row", [ROW_ITEM]);
      expectItems("column", [COLUMN_ITEM]);

      // there can't be more cells
      act(() => h.setState({ contextMenu: null }));
      API.setElements([]);
      insertSheet(SPREADSHEET_MAX_CELLS / 4, 4);
      expectItems("row", [REMOVE_ROW_ITEM]);
      expectItems("column", [REMOVE_COLUMN_ITEM]);

      act(() => h.setState({ contextMenu: null }));
      API.setElements([]);
      insertSheet(1, SPREADSHEET_MAX_CELLS);
      expectItems("row", []);
    });
  });

  describe("sloppiness", () => {
    const setSloppiness = (value: number) =>
      act(() => {
        h.app.actionManager.executeAction(actionChangeSloppiness, "ui", value);
      });
    const isOffered = () =>
      getShapeActionPredicates(
        h.state,
        h.app.scene.getSelectedElements(h.state),
        h.app.scene.getNonDeletedElementsMap(),
        h.app,
      ).sloppiness;
    /** the path of the grid, as exported: that of its frame, and the rest */
    const drawnPaths = async (sheet = getSheet()) => {
      const svg = await exportScene({
        type: "svg",
        data: {
          elements: [sheet as NonDeletedExcalidrawElement],
          files: null,
        },
        config: { skipInliningFonts: true },
      });
      const path = svg
        .querySelector(`[data-id="${sheet.id}"]`)!
        .getAttribute("d")!;
      // (rough lines are curves)
      const [frame, inner] = [/C/, /L/].map((type) =>
        path
          .split(/(?=M)/)
          .filter((line) => type.test(line))
          .map((line) => line.match(/-?[\d.]+/g)!.map(Number)),
      );
      return { frame, inner };
    };
    /** whether each of the lines (`x, y, x, y...`) is horizontal or vertical */
    const isStraight = (lines: number[][]) =>
      lines.every((line) =>
        [0, 1].some(
          (axis) =>
            new Set(line.filter((_, index) => index % 2 === axis)).size === 1,
        ),
      );

    it("is that of the frame, and leaves the lines in it straight", async () => {
      const sheet = insertSheet(2, 3);
      const inner = [
        [0, 40, 300, 40],
        [100, 0, 100, 80],
        [200, 0, 200, 80],
      ];
      expect(isOffered()).toBe(true);
      const drawn: string[] = [];
      for (const value of [1, 2, 0]) {
        setSloppiness(value);
        expect(getSheet()).toMatchObject({ id: sheet.id, roughness: value });
        expect(getSpreadsheetLineCap(getSheet())).toBe(
          value ? "round" : "square",
        );
        const paths = await drawnPaths();
        expect(paths.inner).toEqual(inner);
        expect(paths.frame.length).toBe(4 * 2);
        expect(isStraight(paths.frame)).toBe(value === 0);
        drawn.push(JSON.stringify(paths.frame));
        // the same each time it's drawn
        expect(await drawnPaths()).toEqual(paths);
      }
      expect(new Set(drawn).size).toBe(3);

      Keyboard.undo();
      expect(getSheet().roughness).toBe(2);
      expect(JSON.stringify((await drawnPaths()).frame)).toBe(drawn[1]);
    });

    it("is the one set for new elements when it's inserted", () => {
      act(() => {
        h.setState({ currentItemRoughness: 2 });
      });
      expect(insertSheet().roughness).toBe(2);
    });

    it("leaves the colors filling their cells, unlike what else is in them", async () => {
      const { chart } = await createFilledSheet();
      selectSheet();
      act(() => h.app.spreadsheet.selectLines([{ row: 0, col: null }]));
      act(() => {
        h.app.actionManager.executeAction(actionChangeBackgroundColor, "ui", {
          color: "#ffc9c9",
        });
      });
      const textCells = [0, 1, 2].map((column) => inCell(0, column)[0]);
      // there's nothing sloppy to a cell
      expect(h.app.scene.getSelectedElements(h.state).length).toBe(3);
      expect(isOffered()).toBe(false);

      mouse.clickAt(5, 5);
      selectSheet();
      expect(isOffered()).toBe(true);
      for (const value of [2, 0, 1]) {
        setSloppiness(value);
        expect(getSheet().roughness).toBe(value);
        expect(byIds(chart).map(({ roughness }) => roughness)).toEqual([
          value,
          value,
        ]);
        expect(byIds(textCells.map(({ id }) => id))).toEqual(textCells);
        // (shown as set, for all that's sloppy)
        expect(
          document.querySelectorAll("input[name='sloppiness']:checked").length,
        ).toBe(1);
      }
      expectSettled();
    });
  });

  describe("roundness", () => {
    const RED = "#ffc9c9";
    const setRoundness = (value: "sharp" | "round") =>
      act(() => {
        h.app.actionManager.executeAction(actionChangeRoundness, "ui", value);
      });
    const isOffered = () =>
      getShapeActionPredicates(
        h.state,
        h.app.scene.getSelectedElements(h.state),
        h.app.scene.getNonDeletedElementsMap(),
        h.app,
      ).roundness;
    const radius = (sheet = getSheet()) =>
      getCornerRadius(Math.min(sheet.width, sheet.height), sheet);
    const exportToSvg = () =>
      exportScene({
        type: "svg",
        data: { elements: alive(), files: null },
        config: { skipInliningFonts: true },
      });
    const colorAll = (rows: number) => {
      for (let row = 0; row < rows; row++) {
        act(() => h.app.spreadsheet.selectLines([{ row, col: null }]));
        act(() => {
          h.app.actionManager.executeAction(actionChangeBackgroundColor, "ui", {
            color: RED,
          });
        });
      }
    };

    it("is that of the frame's corners, as round as a cell would be", async () => {
      insertSheet(3, 3);
      expect(getSheet().roundness).toBe(null);
      expect(isOffered()).toBe(true);
      expect(radius()).toBe(0);
      setRoundness("round");
      expect(getSheet().roundness).toEqual({ type: ROUNDNESS.ADAPTIVE_RADIUS });
      expect(radius()).toBe(SPREADSHEET_ROW_HEIGHT / 4);
      expect(
        document.querySelectorAll("input[name='edges']:checked").length,
      ).toBe(1);

      // the lines between the cells still go from edge to edge
      const path = (await exportToSvg())
        .querySelector(`[data-id="${getSheet().id}"]`)!
        .getAttribute("d")!;
      for (const line of [
        "M0 40 L300 40",
        "M0 80 L300 80",
        "M100 0 L100 120",
        "M200 0 L200 120",
      ]) {
        expect(path).toContain(line);
      }

      // however many cells there are, and scaled as they are, up to a limit
      act(() => h.app.spreadsheet.addLine("row"));
      expect(radius()).toBe(SPREADSHEET_ROW_HEIGHT / 4);
      for (const expected of [20, 32]) {
        const { width, height } = getSheet();
        UI.resize(alive(), "se", [width, height]);
        expect(radius()).toBeCloseTo(expected);
      }

      setRoundness("sharp");
      expect(getSheet().roundness).toBe(null);
      Keyboard.undo();
      expect(radius()).toBeCloseTo(32);
    });

    it("is the one set for new elements when it's inserted", () => {
      act(() => {
        h.setState({ currentItemRoundness: "round" });
      });
      insertSheet();
      expect(radius()).toBe(SPREADSHEET_ROW_HEIGHT / 4);
    });

    it("is hit and erased where it's drawn", () => {
      insertSheet(3, 3);
      const distanceAt = (dx: number, dy: number) => {
        const sheet = getSheet();
        return distanceToElement(
          sheet,
          arrayToMap(h.elements),
          pointFrom<GlobalPoint>(sheet.x + dx, sheet.y + dy),
        );
      };
      expect(distanceAt(0, 0)).toBeCloseTo(0, 1);
      setRoundness("round");
      expect(distanceAt(0, 0)).toBeCloseTo((radius() / 4) * Math.SQRT2, 1);
      expect(distanceAt(50, 0)).toBeCloseTo(0, 1);
      expect(distanceAt(300, 60)).toBeCloseTo(0, 1);

      // the frame, and the lines in it, but nothing in between
      const { id, x, y } = getSheet();
      const hitAt = (dx: number, dy: number) =>
        h.app.getElementAtPosition(x + dx, y + dy)?.id;
      mouse.clickAt(5, 5);
      for (const [dx, dy] of [
        [50, 0],
        [300, 60],
        [50, 40],
        [200, 60],
        [203, 60],
      ]) {
        expect(hitAt(dx, dy)).toBe(id);
      }
      for (const [dx, dy] of [
        [50, 20],
        [150, 60],
        [-20, 40],
        [200, 140],
      ]) {
        expect(hitAt(dx, dy)).toBe(undefined);
      }

      // more precisely with something else there
      const behind = API.createElement({
        type: "rectangle",
        x: x - 50,
        y: y - 50,
        width: 400,
        height: 220,
        backgroundColor: RED,
        fillStyle: "solid",
      });
      const elements = h.elements;
      API.setElements([behind, ...elements]);
      expect(hitAt(200, 60)).toBe(id);
      expect(hitAt(206, 60)).toBe(behind.id);
      expect(hitAt(150, 60)).toBe(behind.id);
      API.setElements(elements);

      const erase = (from: [number, number], to: [number, number]) => {
        const { x, y } = getSheet();
        act(() => h.app.setActiveTool({ type: "eraser" }));
        drag([x + from[0], y + from[1]], [x + to[0], y + to[1]]);
        const isErased = !sheets().length;
        if (isErased) {
          Keyboard.undo();
        }
        return isErased;
      };
      expect(erase([20, 10], [80, 30])).toBe(false);
      // across a line between two rows, and the frame
      expect(erase([50, 30], [50, 50])).toBe(true);
      expect(erase([50, -10], [50, 10])).toBe(true);
    });

    it("leaves the cells as they are, but for the colors in the corners", async () => {
      insertSheet(3, 3);
      focusSheet();
      await type(0, 0, "a");
      colorAll(3);
      const textCells = alive().filter(({ type }) => type !== "spreadsheet");
      expect(cellsOf().length).toBe(9);
      expect(isOffered()).toBe(false);

      const clippedCells = async () => {
        const svg = await exportToSvg();
        return cellsOf()
          .filter(({ id }) => {
            const node = svg.querySelector(`[data-id="${id}"]`)!;
            const reference = node.getAttribute("clip-path");
            const clipPath = node.querySelector("clipPath");
            expect(reference).toBe(clipPath ? `url(#${clipPath.id})` : null);
            return clipPath;
          })
          .map(({ row, col }) => `${row},${col}`)
          .sort();
      };
      expect(await clippedCells()).toEqual([]);

      mouse.clickAt(5, 5);
      selectSheet();
      expect(isOffered()).toBe(true);
      setRoundness("round");
      expect(getSheet().roundness).not.toBe(null);
      expect(byIds(textCells.map(({ id }) => id))).toEqual(textCells);
      // (shown as set, though the cells aren't round)
      expect(
        document.querySelectorAll("input[name='edges']:checked").length,
      ).toBe(1);
      expect(await clippedCells()).toEqual(["0,0", "0,2", "2,0", "2,2"]);
      expectSettled();

      // they're no longer in the corner once there's a row below
      act(() => h.app.spreadsheet.addLine("row"));
      expect(await clippedCells()).toEqual(["0,0", "0,2"]);
    });
  });

  describe("moving between cells", () => {
    const selected = () => {
      const selectedElementIds = h.state.selectedElementIds;
      const selectedSpreadsheetCell = h.state
        .selectedSpreadsheetCell as SpreadsheetCellPosition | null;
      const cells = cellsOf()
        .filter(({ id }) => selectedElementIds[id])
        .map(({ row, col }) => `${row},${col}`);
      return selectedSpreadsheetCell
        ? `${selectedSpreadsheetCell.row},${selectedSpreadsheetCell.col}`
        : Array.from(new Set(cells)).join(" ");
    };
    const pressTab = () => Keyboard.keyPress(KEYS.TAB);
    const pressShiftTab = () =>
      Keyboard.withModifierKeys({ shift: true }, pressTab);
    const isConverting = () =>
      editorJotaiStore.get(convertElementTypePopupAtom) !== null;

    it("goes along the row on Tab, on to the next one, and back with shift", () => {
      insertSheet(2, 3);
      mouse.clickAt(...cellCenter(0, 0));
      const cells = ["0,0", "0,1", "0,2", "1,0", "1,1", "1,2"];
      for (const cell of cells) {
        expect(selected()).toBe(cell);
        expect(isFocused()).toBe(true);
        pressTab();
      }
      // there's none after the last one, or before the first one
      expect(selected()).toBe("1,2");
      for (const cell of cells.reverse()) {
        expect(selected()).toBe(cell);
        pressShiftTab();
      }
      expect(selected()).toBe("0,0");
      expect(alive().length).toBe(1);
    });

    it("goes from the right to the left in a right-to-left language", async () => {
      await act(() => setLanguage({ code: "he-IL", label: "", rtl: true }));
      try {
        insertSheet(2, 3);
        mouse.clickAt(...cellCenter(0, 2));
        const cells = ["0,2", "0,1", "0,0", "1,2", "1,1", "1,0"];
        for (const cell of cells) {
          expect(selected()).toBe(cell);
          pressTab();
        }
        expect(selected()).toBe("1,0");
        for (const cell of cells.reverse()) {
          expect(selected()).toBe(cell);
          pressShiftTab();
        }
        expect(selected()).toBe("0,2");
      } finally {
        await act(() => setLanguage(defaultLang));
      }
    });

    it("goes through cells with something in them, without converting it", async () => {
      await createFilledSheet();
      selectSheet();
      mouse.clickAt(...cellCenter(0, 0));
      expect(selected()).toBe("0,0");
      expect(h.state.selectedSpreadsheetCell).toBe(null);

      const before = alive().map(({ id, type }) => [id, type]);
      for (const cell of ["0,1", "0,2", "1,0", "1,1", "1,2", "2,0", "2,1"]) {
        pressTab();
        expect(selected()).toBe(cell);
      }
      // the chart's cell, not the chart
      pressTab();
      expect(selected()).toBe("2,2");
      expect(h.state.selectedElementIds).toEqual({});
      pressTab();
      expect(selected()).toBe("2,2");
      pressShiftTab();
      expect(selected()).toBe("2,1");
      expect(h.state.selectedElementIds).toEqual({});
      expect(isConverting()).toBe(false);
      expect(alive().map(({ id, type }) => [id, type])).toEqual(before);
    });

    it("converts an element selected in a cell instead", async () => {
      insertSheet();
      mouse.clickAt(5, 5);
      const { id } = UI.createElement("rectangle", {
        x: 20,
        y: 20,
        width: 50,
        height: 20,
      });
      focusSheet();
      drag([20, 30], cellCenter(1, 1));
      expect(inCell(1, 1).map((element) => element.id)).toEqual([id]);

      // it's still selected
      expect(h.state.selectedElementIds).toEqual({ [id]: true });
      pressTab();
      expect(isConverting()).toBe(true);
      expect(h.state.selectedElementIds).toEqual({ [id]: true });
      pressTab();
      expect(inCell(1, 1).map(({ type }) => type)).not.toEqual(["rectangle"]);
      expect(h.state.selectedSpreadsheetCell).toBe(null);
      Keyboard.keyPress(KEYS.ESCAPE);
      expect(isConverting()).toBe(false);
      expectSettled();

      // unlike its cell
      const { x, y } = cellBox(1, 1);
      mouse.clickAt(x + 3, y + 3);
      expect(selected()).toBe("1,1");
      expect(h.state.selectedElementIds).toEqual({});
      pressTab();
      expect(selected()).toBe("1,2");
      expect(isConverting()).toBe(false);
    });

    it("goes on after typing in a cell", async () => {
      insertSheet();
      await type(0, 0, "a");
      pressTab();
      expect(selected()).toBe("0,1");
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();
      updateTextEditor(editor, "b");
      Keyboard.exitTextEditor(editor);
      pressTab();
      expect(selected()).toBe("0,2");
      expect(textIn(0, 0)!.text).toBe("a");
      expect(textIn(0, 1)!.text).toBe("b");
    });

    it("scrolls to the cell if it's out of view", () => {
      insertSheet();
      mouse.clickAt(...cellCenter(0, 0));
      const reveal = vi.spyOn(h.app.viewport, "setViewport");
      pressTab();
      expect(reveal).not.toHaveBeenCalled();
      act(() => {
        // the third column is past the right edge
        h.setState({ scrollX: h.state.width - cellBox(0, 2).x - 10 });
      });
      pressTab();
      expect(selected()).toBe("0,2");
      expect(reveal).toHaveBeenCalledTimes(1);
      reveal.mockRestore();
    });

    it("goes to the cell on the side of the arrow key, up to the edges", () => {
      insertSheet(2, 3);
      mouse.clickAt(...cellCenter(0, 0));
      for (const [key, cell] of [
        [KEYS.ARROW_UP, "0,0"],
        [KEYS.ARROW_LEFT, "0,0"],
        [KEYS.ARROW_RIGHT, "0,1"],
        [KEYS.ARROW_RIGHT, "0,2"],
        // (not on to the next row, as Tab does)
        [KEYS.ARROW_RIGHT, "0,2"],
        [KEYS.ARROW_DOWN, "1,2"],
        [KEYS.ARROW_DOWN, "1,2"],
        [KEYS.ARROW_LEFT, "1,1"],
        [KEYS.ARROW_UP, "0,1"],
      ]) {
        Keyboard.keyPress(key);
        expect(selected()).toBe(cell);
        expect(isFocused()).toBe(true);
      }
      expect(alive().length).toBe(1);
    });

    it("goes to the same side with the arrow keys in a right-to-left language", async () => {
      await act(() => setLanguage({ code: "he-IL", label: "", rtl: true }));
      try {
        insertSheet(2, 3);
        mouse.clickAt(...cellCenter(0, 1));
        Keyboard.keyPress(KEYS.ARROW_RIGHT);
        expect(selected()).toBe("0,2");
        Keyboard.keyPress(KEYS.ARROW_LEFT);
        Keyboard.keyPress(KEYS.ARROW_LEFT);
        expect(selected()).toBe("0,0");
      } finally {
        await act(() => setLanguage(defaultLang));
      }
    });

    it("goes through cells with the arrow keys, moving nothing in them", async () => {
      await createFilledSheet();
      await type(0, 1, "b");
      const before = alive().map(({ id, x, y }) => ({ id, x, y }));

      expect(selected()).toBe("0,1");
      expect(h.state.selectedSpreadsheetCell).toBe(null);
      // at the edge, too
      Keyboard.keyPress(KEYS.ARROW_UP);
      expect(selected()).toBe("0,1");
      Keyboard.withModifierKeys({ shift: true }, () => {
        Keyboard.keyPress(KEYS.ARROW_LEFT);
      });
      expect(selected()).toBe("0,0");

      for (const [key, cell] of [
        [KEYS.ARROW_DOWN, "1,0"],
        [KEYS.ARROW_DOWN, "2,0"],
        [KEYS.ARROW_RIGHT, "2,1"],
        // the chart's cell, not the chart
        [KEYS.ARROW_RIGHT, "2,2"],
        [KEYS.ARROW_UP, "1,2"],
      ]) {
        Keyboard.keyPress(key);
        expect(selected()).toBe(cell);
        expect(h.state.selectedElementIds).toEqual({});
      }
      expect(alive().map(({ id, x, y }) => ({ id, x, y }))).toEqual(before);
    });

    it("moves an element selected in a cell with the arrow keys instead", async () => {
      const { chart } = await createFilledSheet();
      focusSheet();
      const [bar] = byIds(chart);
      mouse.clickAt(bar.x + 1, bar.y + 1);
      expect(h.state.selectedElementIds).toMatchObject({ [bar.id]: true });
      const { x } = bar;
      Keyboard.keyPress(KEYS.ARROW_LEFT);
      expect(byIds(chart)[0].x).toBeLessThan(x);
      expect(h.state.selectedElementIds).toMatchObject({ [bar.id]: true });
      expect(h.state.selectedSpreadsheetCell).toBe(null);
    });

    it("scrolls to the cell the arrow keys go to if it's out of view", () => {
      insertSheet();
      mouse.clickAt(...cellCenter(0, 1));
      const reveal = vi.spyOn(h.app.viewport, "setViewport");
      act(() => {
        // the third column is past the right edge
        h.setState({ scrollX: h.state.width - cellBox(0, 2).x - 10 });
      });
      Keyboard.keyPress(KEYS.ARROW_RIGHT);
      expect(selected()).toBe("0,2");
      expect(reveal).toHaveBeenCalledTimes(1);
      reveal.mockRestore();
    });

    it("leaves Tab as it is elsewhere", () => {
      insertSheet();
      mouse.clickAt(5, 5);
      const { id } = UI.createElement("rectangle", { x: 10, y: 10, size: 40 });
      pressTab();
      expect(isConverting()).toBe(true);
      expect(h.state.selectedElementIds).toEqual({ [id]: true });
    });
  });

  describe("text", () => {
    it("is typed in a cell double-clicked before it's focused", async () => {
      const write = async (text: string) => {
        const editor = await getTextEditor();
        updateTextEditor(editor, text);
        Keyboard.exitTextEditor(editor);
      };

      // selected or not, in the middle of a cell or close to a line
      insertSheet();
      doubleClickAt(...cellCenter(1, 1));
      expect(isFocused()).toBe(true);
      await write("a");
      mouse.clickAt(5, 5);
      expect(h.state.editingGroupId).toBe(null);
      doubleClickAt(...cellCenter(2, 0));
      expect(isFocused()).toBe(true);
      await write("b");
      mouse.clickAt(5, 5);
      doubleClickAt(cellBox(0, 2).x + 2, cellCenter(0, 2)[1]);
      await write("c");
      expect(textIn(1, 1)!.text).toBe("a");
      expect(textIn(2, 0)!.text).toBe("b");
      expect(textIn(0, 2)!.text).toBe("c");
      expect(cellsOf().length).toBe(3);

      // one with text
      mouse.clickAt(5, 5);
      doubleClickAt(...cellCenter(1, 1));
      await write("changed");
      expect(textIn(1, 1)!.text).toBe("changed");
      expect(cellsOf().length).toBe(3);
      expectSettled();
    });

    it("is undone on its own, having been typed that way", async () => {
      insertSheet();
      mouse.clickAt(5, 5);
      await type(1, 1, "a");
      Keyboard.undo();
      expect(alive()).toEqual([getSheet()]);
      expect(cellsOf()).toEqual([]);
      Keyboard.redo();
      expect(textIn(1, 1)!.text).toBe("a");
    });

    it("is typed in the selected cell on Enter, empty or not", async () => {
      insertSheet();
      for (const text of ["a", "b"]) {
        const { x, y } = cellBox(1, 1);
        mouse.clickAt(x + 12, y + 12);
        Keyboard.keyPress(KEYS.ENTER);
        const editor = await getTextEditor();
        updateTextEditor(editor, text);
        Keyboard.exitTextEditor(editor);
        expect(textIn(1, 1)!.text).toBe(text);
        mouse.clickAt(...cellCenter(2, 2));
        expect(h.state.selectedSpreadsheetCell).toEqual({ row: 2, col: 2 });
      }

      // leaving nothing behind
      Keyboard.keyPress(KEYS.ENTER);
      Keyboard.exitTextEditor(await getTextEditor());
      expect(inCell(2, 2)).toEqual([]);
      expect(cellsOf().length).toBe(1);
    });

    it("is typed in an empty cell, and edited", async () => {
      const sheet = insertSheet();
      focusSheet();
      await type(1, 1, "hey");

      const [container] = inCell(1, 1);
      expect(container).toMatchObject({
        type: "rectangle",
        strokeColor: "transparent",
        backgroundColor: "transparent",
        groupIds: sheet.groupIds,
        ...cellBox(1, 1),
      });
      const text = textIn(1, 1)!;
      expect(text).toMatchObject({
        text: "hey",
        containerId: container.id,
        groupIds: sheet.groupIds,
      });
      // only the cells that aren't empty, and the text's container alone
      expect(getSheet().boundElements).toEqual([
        { type: "cell", id: container.id, row: 1, col: 1 },
      ]);
      expectCenteredInCell([text], 1, 1);

      await type(1, 1, "hello");
      expect(inCell(1, 1).map(({ id }) => id)).toEqual([container.id]);
      expect(textIn(1, 1)!.text).toBe("hello");
      expect(isFocused()).toBe(true);
    });

    it("leaves nothing in a cell when there's none", async () => {
      insertSheet();
      focusSheet();
      doubleClickAt(...cellCenter(1, 1));
      Keyboard.exitTextEditor(await getTextEditor());
      expect(alive().length).toBe(1);

      await type(1, 1, "hey");
      expect(alive().length).toBe(3);
      await type(1, 1, "");
      expect(alive().length).toBe(1);
      expect(cellsOf()).toEqual([]);

      Keyboard.undo();
      expect(textIn(1, 1)!.text).toBe("hey");
    });

    it("widens its column, then wraps, and makes its row taller", async () => {
      insertSheet();
      focusSheet();
      await type(0, 0, "a");
      expect(gridOf().columnWidths[0]).toBe(SPREADSHEET_COLUMN_WIDTH);
      await type(1, 1, "b");

      // 10px a character
      await type(0, 0, "x".repeat(20));
      let sheet = getSheet();
      expect(gridOf().columnWidths[0]).toBe(200 + 10 + 1);
      expect(gridOf().rowHeights[0]).toBe(SPREADSHEET_ROW_HEIGHT);
      expect(textIn(0, 0)!.text).not.toContain("\n");
      // what's right of it moves along
      expect(inCell(1, 1)[0]).toMatchObject(cellBox(1, 1));

      await type(0, 0, Array(12).fill("abcdefghi").join(" "));
      sheet = getSheet();
      expect(gridOf().columnWidths[0]).toBe(SPREADSHEET_MAX_COLUMN_WIDTH);
      expect(textIn(0, 0)!.text.split("\n").length).toBe(4);
      expect(gridOf().rowHeights[0]).toBe(textIn(0, 0)!.height + 10);
      expect(sheet.width).toBe(
        SPREADSHEET_MAX_COLUMN_WIDTH + 2 * SPREADSHEET_COLUMN_WIDTH,
      );
      expect(inCell(1, 1)[0]).toMatchObject(cellBox(1, 1));
      expectSettled();

      // and back
      await type(0, 0, "a");
      sheet = getSheet();
      expect(sheet.width).toBe(3 * SPREADSHEET_COLUMN_WIDTH);
      expect(sheet.height).toBe(3 * SPREADSHEET_ROW_HEIGHT);
      expectSettled();
    });

    it("gets smaller once its row is as tall as can be", async () => {
      insertSheet();
      focusSheet();
      await type(0, 0, Array(40).fill("line").join("\n"));
      expect(gridOf().rowHeights[0]).toBeLessThanOrEqual(
        SPREADSHEET_MAX_ROW_HEIGHT,
      );
      expect(textIn(0, 0)!.height).toBeLessThanOrEqual(
        SPREADSHEET_MAX_ROW_HEIGHT - 10,
      );
      expectSettled();
    });

    it("is what a stroke color colors, not a border around the cell", async () => {
      insertSheet();
      focusSheet();
      await type(0, 0, "a");
      expect(Object.keys(h.state.selectedElementIds)).toEqual([
        inCell(0, 0)[0].id,
      ]);
      act(() => {
        h.app.actionManager.executeAction(actionChangeStrokeColor, "ui", {
          color: "#ff0000",
        });
      });
      expect(inCell(0, 0)[0].strokeColor).toBe("transparent");
      expect(textIn(0, 0)!.strokeColor).toBe("#ff0000");
      expectSettled();
    });
  });

  describe("dragging", () => {
    it("puts a chart in the cell it's dropped on while focused", async () => {
      const chart = drawChart(20, 20, 150, 90);
      const chartGroupId = byIds(chart)[0].groupIds[0];
      insertSheet();
      focusSheet();
      drag([22, 21], cellCenter(1, 1));

      const sheet = getSheet();
      expect(inCell(1, 1).map(({ id }) => id)).toEqual(chart);
      for (const element of byIds(chart)) {
        expect(element.groupIds).toEqual([chartGroupId, sheet.groupIds[0]]);
      }
      expect(isFocused()).toBe(true);
      // fitted, with the chart as large as it was
      expect(gridOf().columnWidths[1]).toBeCloseTo(160);
      expect(gridOf().rowHeights[1]).toBeCloseTo(100);
      expect(boundsOf(byIds(chart))).toMatchObject({ width: 150, height: 90 });
      expectCenteredInCell(byIds(chart), 1, 1);
      expectSettled();

      // one undo step
      Keyboard.undo();
      expect(inCell(1, 1)).toEqual([]);
      expect(boundsOf(byIds(chart))).toEqual({
        x: 20,
        y: 20,
        width: 150,
        height: 90,
      });
      expect(byIds(chart)[0].groupIds).toEqual([chartGroupId]);
      expect(gridOf().columnWidths[1]).toBe(SPREADSHEET_COLUMN_WIDTH);
    });

    it("scales down a chart that's too large", async () => {
      const chart = drawChart(20, 20, 600, 60);
      insertSheet();
      focusSheet();
      drag([22, 21], cellCenter(1, 1));
      expect(inCell(1, 1).length).toBe(2);
      expect(boundsOf(byIds(chart)).width).toBeCloseTo(
        SPREADSHEET_MAX_COLUMN_WIDTH - 10,
      );
      expect(boundsOf(byIds(chart)).height).toBeCloseTo(31);
      expect(gridOf().columnWidths[1]).toBeCloseTo(
        SPREADSHEET_MAX_COLUMN_WIDTH,
      );
      expectSettled();
    });

    it("leaves what's dropped on it while not focused where it is", async () => {
      const chart = drawChart(20, 20);
      const sheet = insertSheet();
      mouse.clickAt(5, 5);
      const [x, y] = cellCenter(1, 1);
      drag([22, 21], [x, y]);

      expect(inCell(1, 1)).toEqual([]);
      expect(byIds(chart)[0]).toMatchObject({ x: x - 2, y: y - 1 });
      expect(byIds(chart)[0].groupIds.length).toBe(1);

      // nor does focusing it, and typing in it, take it in
      focusSheet();
      await type(0, 0, "a");
      expect(byIds(chart)[0]).toMatchObject({ x: x - 2, y: y - 1 });
      expect(getSheet().id).toBe(sheet.id);
      expect(inCell(1, 1)).toEqual([]);
    });

    it("moves content to another cell, and out of the spreadsheet", async () => {
      const { chart } = await createFilledSheet();
      focusSheet();
      const [textCell] = inCell(0, 0);

      drag(cellCenter(0, 0), cellCenter(1, 1));
      expect(inCell(0, 0)).toEqual([]);
      expect(inCell(1, 1)[0].id).toBe(textCell.id);
      expect(inCell(1, 1)[0]).toMatchObject(cellBox(1, 1));

      const { x, y } = boundsOf(byIds(chart));
      drag([x + 1, y + 1], [cellCenter(0, 2)[0], cellCenter(0, 2)[1]]);
      expect(inCell(2, 2)).toEqual([]);
      expect(inCell(0, 2).map(({ id }) => id)).toEqual(chart);
      expectCenteredInCell(byIds(chart), 0, 2);

      // out
      const box = boundsOf(byIds(chart));
      drag([box.x + 1, box.y + 1], [40, 40]);
      expect(inCell(0, 2)).toEqual([]);
      expect(cellsOf().map(({ id }) => id)).toEqual([textCell.id]);
      for (const element of byIds(chart)) {
        expect(element.groupIds.length).toBe(1);
      }
      expect(boundsOf(byIds(chart))).toMatchObject({ x: 39, y: 39 });
      expect(isFocused()).toBe(true);
      expectSettled();

      drag(cellCenter(1, 1), [80, 150]);
      expect(inCell(1, 1)).toEqual([]);
      const text = alive().find(isTextElement)!;
      expect(text.groupIds).toEqual([]);
      expect(byIds([textCell.id])[0].groupIds).toEqual([]);
      expect(cellsOf()).toEqual([]);
    });

    it("moves all of it when it's not focused", async () => {
      await createFilledSheet();
      const before = alive().map(({ id, x, y }) => ({ id, x, y }));
      const { x, y } = getSheet();
      drag([x + 1, y + 1], [x + 101, y + 51]);
      for (const { id, x, y } of before) {
        expect(byIds([id])[0].x).toBeCloseTo(x + 100);
        expect(byIds([id])[0].y).toBeCloseTo(y + 50);
      }
      expectSettled();
    });

    it("stacks what's in the same cell, taking nothing out", async () => {
      const { chart } = await createFilledSheet();
      focusSheet();
      const { x, y } = boundsOf(byIds(chart));
      drag([x + 1, y + 1], [cellCenter(0, 0)[0], cellCenter(0, 0)[1] + 5]);
      expect(inCell(0, 0).length).toBe(3);
      const text = alive().find(isTextElement)!;
      // the chart is below the text, neither covering the other
      expect(boundsOf(byIds(chart)).y).toBeGreaterThanOrEqual(
        text.y + text.height,
      );
      expect(gridOf().rowHeights[0]).toBeCloseTo(35 + 40);
      expectSettled();
    });
  });

  describe("arrows", () => {
    const endOf = (id: string) => {
      const { x, y, points } = byIds([id])[0] as ExcalidrawArrowElement;
      const [dx, dy] = points[points.length - 1];
      return [x + dx, y + dy] as const;
    };

    const isInCell = (id: string) => cellsOf().some((cell) => cell.id === id);

    describe.each(["sharp", "elbow"] as const)("%s", (currentItemArrowType) => {
      beforeEach(() => {
        API.setAppState({ currentItemArrowType });
      });

      it("aren't bound between cells", async () => {
        insertSheet();
        focusSheet();
        await type(0, 0, "from");
        await type(2, 2, "to");
        const [from] = inCell(0, 0);
        const [to] = inCell(2, 2);

        for (const [start, end] of [
          [from, to],
          [to, from],
        ]) {
          UI.clickTool("arrow");
          mouse.downAt(...centerOf(start.id));
          mouse.moveTo(...centerOf(end.id));
          expect(h.state.suggestedBinding?.element.id).not.toBe(end.id);
          // (nor does it snap to its outline)
          expect(endOf(h.state.newElement!.id)[0]).toBeCloseTo(
            centerOf(end.id)[0],
            0,
          );
          mouse.upAt(...centerOf(end.id));

          const arrow = alive().find((element) => element.type === "arrow")!;
          expect(boundTo(arrow.id)).toEqual([start.id, null]);
          expect(endOf(arrow.id)[0]).toBeCloseTo(centerOf(end.id)[0], 0);
          expect(byIds([end.id])[0].boundElements).not.toContainEqual(
            expect.objectContaining({ id: arrow.id }),
          );
          expect(isInCell(arrow.id)).toBe(false);
          expectSettled();
          Keyboard.undo();
        }
      });

      it("aren't bound to another cell by dragging an end there", async () => {
        insertSheet();
        focusSheet();
        await type(0, 0, "other");
        const [from, to] = drawPairInCell(2, 2);
        const arrow = connect(from, to);

        mouse.clickAt(...endOf(arrow));
        expect(h.state.selectedLinearElement?.elementId).toBe(arrow);
        drag(endOf(arrow), centerOf(inCell(0, 0)[0].id));
        expect(boundTo(arrow)).toEqual([from, null]);
        expectSettled();
      });

      it("are bound within a cell, and follow what's in it", async () => {
        insertSheet();
        focusSheet();
        const [from, to] = drawPairInCell(2, 2);
        const arrow = connect(from, to);
        expect(isInCell(arrow)).toBe(false);
        const [x] = endOf(arrow);
        const [toX] = centerOf(to);

        await type(1, 1, "x".repeat(25));
        const moved = centerOf(to)[0] - toX;
        expect(moved).toBeGreaterThan(100);
        expect(boundTo(arrow)).toEqual([from, to]);
        expect(endOf(arrow)[0] - x).toBeCloseTo(moved, 0);
        expectSettled();
      });

      it("are bound to a cell from outside, and follow what's in it", async () => {
        insertSheet();
        const outside = UI.createElement("rectangle", {
          x: 50,
          y: 50,
          size: 60,
        });
        focusSheet();
        await type(2, 2, "to");
        const arrow = connect(outside.id, inCell(2, 2)[0].id);
        expect(isInCell(arrow)).toBe(false);
        const [x] = endOf(arrow);

        await type(0, 1, "x".repeat(25));
        const moved = gridOf().columnWidths[1] - SPREADSHEET_COLUMN_WIDTH;
        expect(moved).toBeGreaterThan(100);
        expect(endOf(arrow)[0] - x).toBeGreaterThan(moved * 0.8);
        expect(isInCell(arrow)).toBe(false);
        expectSettled();

        Keyboard.undo();
        expect(endOf(arrow)[0]).toBeCloseTo(x, 0);
        Keyboard.redo();
        expect(endOf(arrow)[0] - x).toBeGreaterThan(moved * 0.8);
      });

      it("are freed from what's moved to another cell, as one step with it", () => {
        insertSheet();
        focusSheet();
        const [from, to] = drawPairInCell(2, 2);
        const arrow = connect(from, to);

        for (const [moved, rest, index] of [
          [to, from, 0],
          [from, to, 1],
        ] as const) {
          mouse.clickAt(...topOf(moved));
          expect(selectedIds()).toEqual([moved]);
          drag(topOf(moved), cellCenter(0, 0));
          expect(inCell(0, 0).map(({ id }) => id)).toEqual([moved]);
          expect(boundTo(arrow)[index]).toBe(rest);
          expect(boundTo(arrow)[1 - index]).toBe(null);
          expect(byIds([moved])[0].boundElements ?? []).toEqual([]);
          expect(isInCell(arrow)).toBe(false);
          expectSettled();

          Keyboard.undo();
          expect(inCell(2, 2).length).toBe(2);
          expect(boundTo(arrow)).toEqual([from, to]);
          expectSettled();
        }
      });
    });

    it("aren't bound to another cell once they're in one themselves", () => {
      insertSheet();
      focusSheet();
      const { x, y } = cellBox(2, 2);
      UI.createElement("rectangle", { x: x + 5, y: y + 5, size: 20 });
      const from = cellBox(0, 0);
      const arrow = drawArrow(
        [from.x + 20, from.y + 15],
        [from.x + 70, from.y + 15],
      );
      expect(isInCell(arrow)).toBe(true);

      mouse.clickAt(...endOf(arrow));
      drag(endOf(arrow), centerOf(inCell(2, 2)[0].id));
      expect(boundTo(arrow)).toEqual([null, null]);
    });

    it("aren't bound to text typed at their end in another cell", async () => {
      insertSheet();
      focusSheet();
      await type(0, 0, "from");
      const [from] = inCell(0, 0);
      const arrow = drawArrow(centerOf(from.id), cellCenter(2, 2));
      expect(boundTo(arrow)).toEqual([from.id, null]);

      UI.clickTool("text");
      mouse.clickAt(...endOf(arrow));
      const editor = await getTextEditor();
      updateTextEditor(editor, "to");
      Keyboard.exitTextEditor(editor);
      expect(inCell(2, 2).map(({ type }) => type)).toEqual(["text"]);
      expect(boundTo(arrow)).toEqual([from.id, null]);
      expectSettled();
    });

    it("aren't bound between cells when they're sketched, either", async () => {
      insertSheet();
      focusSheet();
      await type(0, 0, "from");
      await type(2, 2, "to");
      const [from] = inCell(0, 0);
      const [x, y] = centerOf(from.id);
      const [toX, toY] = centerOf(inCell(2, 2)[0].id);

      act(() => h.app.setActiveTool({ type: "autoshape" }));
      mouse.downAt(x, y);
      act(() => {
        for (let i = 1; i <= 20; i++) {
          h.app.drawShape.trail.addPointToPath(
            x + ((toX - x) * i) / 20,
            y + ((toY - y) * i) / 20,
          );
        }
      });
      mouse.upAt(toX, toY);
      const arrow = alive().find(({ type }) => type === "arrow")!;
      expect(boundTo(arrow.id)).toEqual([from.id, null]);
      expectSettled();
    });
  });

  describe("flowcharts", () => {
    const press = (key: string) => {
      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyPress(key);
      });
      Keyboard.keyUp(KEYS.CTRL_OR_CMD);
    };
    const hint = () =>
      h.app.ownerDocument.querySelector(".HintViewer")?.textContent ?? "";

    it("aren't created from what's in a cell", async () => {
      insertSheet();
      const outside = UI.createElement("rectangle", { x: 50, y: 50, size: 60 });
      focusSheet();
      await type(0, 0, "text");
      const [shape] = drawPairInCell(1, 1);
      const before = alive().map(({ id }) => id);

      for (const id of [inCell(0, 0)[0].id, shape]) {
        mouse.clickAt(...topOf(id));
        expect(selectedIds()).toEqual([id]);
        expect(hint()).not.toContain("flowchart");
        press(KEYS.ARROW_RIGHT);
        press(KEYS.ARROW_DOWN);
        expect(alive().map(({ id }) => id)).toEqual(before);
        expect(selectedIds()).toEqual([id]);
        expectSettled();
      }

      mouse.clickAt(5, 5);
      mouse.clickAt(...topOf(outside.id));
      expect(selectedIds()).toEqual([outside.id]);
      expect(hint()).toContain("flowchart");
      press(KEYS.ARROW_DOWN);
      expect(alive().length).toBe(before.length + 2);
    });
  });

  describe("arranging", () => {
    const arrangeActions = [
      actionAlignTop,
      actionAlignBottom,
      actionAlignLeft,
      actionAlignRight,
      actionAlignVerticallyCentered,
      actionAlignHorizontallyCentered,
      distributeHorizontally,
      distributeVertically,
      actionFlipHorizontal,
      actionFlipVertical,
      actionGroup,
      actionToggleWrap,
      actionWrapSelectionInFrame,
    ];
    const isEnabled = (action: Action) =>
      h.app.actionManager.isActionEnabled(action);
    const run = (action: Action) =>
      act(() => h.app.actionManager.executeAction(action));
    const snapshot = () =>
      JSON.stringify(
        alive().map(({ id, x, y, width, height, groupIds }) => [
          id,
          x,
          y,
          width,
          height,
          groupIds,
        ]),
      ) + JSON.stringify(cellsOf());

    it("leaves what's in different cells in them", async () => {
      const { chart } = await createFilledSheet();
      focusSheet();
      await type(1, 1, "a");
      await type(0, 2, "b");
      const [shape] = drawPairInCell(1, 0);
      const before = snapshot();
      const texts = [0, 1, 2].map(
        (i) => [inCell(0, 0), inCell(1, 1), inCell(0, 2)][i][0].id,
      );

      for (const ids of [texts, [...chart, ...texts], [shape, ...chart]]) {
        act(() => h.app.selection.select(ids));
        expect(selectedIds().sort()).toEqual([...ids].sort());
        for (const action of arrangeActions) {
          expect(isEnabled(action)).toBe(false);
          run(action);
          expect(snapshot()).toBe(before);
        }
        // (the shortcuts don't go by what's enabled)
        Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
          Keyboard.keyPress(KEYS.ARROW_UP);
          Keyboard.keyPress(KEYS.ARROW_LEFT);
        });
        Keyboard.withModifierKeys({ shift: true }, () => {
          Keyboard.codePress(CODES.H);
          Keyboard.codePress(CODES.V);
        });
        Keyboard.withModifierKeys({ ctrl: true }, () => {
          Keyboard.keyPress(KEYS.G);
        });
        Keyboard.keyPress(KEYS.W);
        Keyboard.withModifierKeys({ shift: true }, () => {
          Keyboard.keyPress(KEYS.ARROW_RIGHT);
          Keyboard.keyPress(KEYS.ARROW_DOWN);
        });
        expect(snapshot()).toBe(before);
        expectSettled();

        // (nor are they offered)
        const { x, y } = boundsOf(byIds([ids[0]]));
        fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
          button: 2,
          clientX: x + 1,
          clientY: y + 1,
        });
        expect(document.querySelector("[data-testid='copy']")).not.toBe(null);
        expect(document.querySelector("[data-testid='group']")).toBe(null);
        expect(
          document.querySelector("[data-testid='wrapSelectionInFrame']"),
        ).toBe(null);
        act(() => h.setState({ contextMenu: null }));
      }

      expect(
        getShapeActionPredicates(
          h.state,
          h.app.scene.getSelectedElements(h.state),
          h.app.scene.getNonDeletedElementsMap(),
          h.app,
        ).align,
      ).toBe(false);
    });

    it("leaves what's in a row or column in its cells", async () => {
      await createFilledSheet();
      focusSheet();
      await type(0, 1, "a");
      await type(0, 2, "b");
      const before = snapshot();
      act(() => h.app.spreadsheet.selectLines([{ row: 0, col: null }]));
      expect(selectedIds().length).toBe(3);
      for (const action of arrangeActions) {
        expect(isEnabled(action)).toBe(false);
        run(action);
        expect(snapshot()).toBe(before);
      }
    });

    it("doesn't frame what's in a cell, or on W", async () => {
      await createFilledSheet();
      focusSheet();
      const [shape] = drawPairInCell(1, 1);
      act(() => h.app.selection.select(shape));
      expect(isFocused()).toBe(true);
      const before = snapshot();
      expect(isEnabled(actionWrapSelectionInFrame)).toBe(false);
      run(actionWrapSelectionInFrame);
      Keyboard.keyPress(KEYS.W);
      expect(snapshot()).toBe(before);

      // but does so with all of the spreadsheet
      mouse.clickAt(5, 5);
      selectSheet();
      expect(isEnabled(actionWrapSelectionInFrame)).toBe(true);
      run(actionWrapSelectionInFrame);
      const frame = alive().find(({ type }) => type === "frame")!;
      expect(getSheet().frameId).toBe(frame.id);
      expect(byIds([shape])[0].frameId).toBe(frame.id);
      expect(inCell(1, 1).length).toBe(2);
      expectSettled();
    });

    it("binds text to a container in its cell only", async () => {
      insertSheet();
      const draw = (row: number, column: number) => {
        const { x, y } = cellBox(row, column);
        UI.createElement("rectangle", {
          x: x + 5,
          y: y + 5,
          width: 60,
          height: 30,
        });
        const [box] = inCell(row, column);
        expect(box.type).toBe("rectangle");
        return box.id;
      };
      const text = API.createElement({
        type: "text",
        text: "text",
        x: 20,
        y: 20,
      });
      API.setElements([...h.elements, text]);
      focusSheet();
      const inOther = draw(0, 0);
      const inSame = draw(1, 1);
      const { x, y } = cellBox(1, 1);
      drag([text.x + 5, text.y + 5], [x + 90, y + 20]);
      expect(inCell(1, 1).map(({ id }) => id)).toEqual([inSame, text.id]);
      const containerOf = () =>
        (byIds([text.id])[0] as ExcalidrawTextElement).containerId;

      act(() => h.app.selection.select([inOther, text.id]));
      expect(isEnabled(actionBindText)).toBe(false);
      run(actionBindText);
      Keyboard.keyPress(KEYS.W);
      expect(containerOf()).toBe(null);
      expectSettled();

      act(() => h.app.selection.select([inSame, text.id]));
      expect(isEnabled(actionBindText)).toBe(true);
      run(actionBindText);
      expect(containerOf()).toBe(inSame);

      // it moves with its container from then on, and not on its own, too
      const offset = () => centerOf(text.id)[0] - centerOf(inSame)[0];
      const [boxX] = centerOf(inSame);
      expect(offset()).toBeCloseTo(0, 0);
      await type(0, 1, "x".repeat(25));
      expect(centerOf(inSame)[0] - boxX).toBeGreaterThan(30);
      expect(offset()).toBeCloseTo(0, 0);
      expect(inCell(1, 1).map(({ id }) => id)).toEqual([inSame]);
      expectSettled();
    });

    it("moves to another cell only what's dropped there", async () => {
      insertSheet();
      focusSheet();
      const [shape, other] = drawPairInCell(1, 1);
      const [x, y] = cellCenter(0, 0);
      const cells = cellsOf();
      // (as anything that isn't about cells may)
      act(() => {
        h.app.scene.mutateElement(byIds([shape])[0], { x, y });
        h.app.selection.select(shape);
        h.app.store.scheduleCapture();
      });
      expect(cellsOf()).toEqual(cells);
      expectSettled();
      Keyboard.undo();

      drag(topOf(shape), [x, y]);
      expect(inCell(0, 0).map(({ id }) => id)).toEqual([shape]);
      expect(inCell(1, 1).map(({ id }) => id)).toEqual([other]);
      expectSettled();
    });

    it("arranges what's in the same cell, with the arrow between it", () => {
      insertSheet();
      focusSheet();
      const [from, to] = drawPairInCell(1, 1);
      const arrow = connect(from, to);
      mouse.clickAt(...topOf(to));
      Keyboard.keyPress(KEYS.ARROW_DOWN);
      Keyboard.keyPress(KEYS.ARROW_DOWN);
      expect(centerOf(from)[1]).not.toBeCloseTo(centerOf(to)[1]);

      for (const ids of [
        [from, to],
        [from, to, arrow],
      ]) {
        act(() => h.app.selection.select(ids));
        for (const action of [actionAlignTop, actionFlipHorizontal]) {
          expect(isEnabled(action)).toBe(true);
        }
      }
      act(() => h.app.selection.select([from, to]));
      run(actionAlignTop);
      const [first, second] = byIds([from, to]);
      expect(first.y).toBeCloseTo(second.y);
      expect(inCell(1, 1).map(({ id }) => id)).toEqual([from, to]);
      expectSettled();

      expect(first.x).toBeLessThan(second.x);
      run(actionFlipHorizontal);
      expect(byIds([from])[0].x).toBeGreaterThan(byIds([to])[0].x);
      expect(inCell(1, 1).map(({ id }) => id)).toEqual([from, to]);
      expect(boundTo(arrow)).toEqual([from, to]);
      expectSettled();

      expect(isEnabled(actionGroup)).toBe(true);
    });

    it("arranges all of a spreadsheet as one", async () => {
      await createFilledSheet();
      const outside = UI.createElement("rectangle", { x: 50, y: 50, size: 60 });
      const cells = cellsOf();
      const { width, height } = getSheet();
      const all = [getSheet().id, outside.id];

      act(() => h.app.selection.select(all));
      expect(selectedIds().length).toBe(alive().length);
      run(actionAlignTop);
      expect(getSheet().y).toBeCloseTo(50);
      expect(cellsOf()).toEqual(cells);
      expectSettled();

      act(() => h.app.selection.select(getSheet().id));
      const { x, y } = getSheet();
      run(actionFlipHorizontal);
      run(actionFlipVertical);
      expect(getSheet()).toMatchObject({ width, height });
      expect(getSheet().x).toBeCloseTo(x);
      expect(getSheet().y).toBeCloseTo(y);
      expect(cellsOf()).toEqual(cells);
      expectSettled();
    });
  });

  describe("drawing and pasting", () => {
    it("puts what's drawn over a cell in it, while focused", () => {
      insertSheet();
      focusSheet();
      const { x, y } = cellBox(1, 1);
      const ellipse = UI.createElement("ellipse", {
        x: x + 10,
        y: y + 5,
        width: 30,
        height: 30,
      });
      expect(inCell(1, 1).map(({ id }) => id)).toEqual([ellipse.id]);
      expect(isFocused()).toBe(true);
      expectCenteredInCell([ellipse.get()], 1, 1);

      // outside
      UI.createElement("ellipse", { x: 10, y: 10, size: 30 });
      expect(cellsOf().map(({ id }) => id)).toEqual([ellipse.id]);
      expect(isFocused()).toBe(false);
    });

    const paste = async (
      elements: readonly NonDeletedExcalidrawElement[],
      at: readonly [number, number],
    ) => {
      const count = alive().length;
      const json = serializeAsClipboardJSON({ elements, files: null });
      mouse.moveTo(...at);
      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyPress(KEYS.V);
        document.dispatchEvent(
          createPasteEvent({ types: { "text/plain": json } }),
        );
      });
      await waitFor(() => expect(alive().length).toBe(count + elements.length));
    };

    it("puts what's pasted over a cell in it, only while focused", async () => {
      const chart = drawChart(20, 20);
      insertSheet();
      mouse.clickAt(5, 5);
      const elements = byIds(chart) as NonDeletedExcalidrawElement[];

      await paste(elements, cellCenter(1, 1));
      expect(inCell(1, 1)).toEqual([]);
      Keyboard.undo();

      focusSheet();
      await paste(elements, cellCenter(1, 1));
      expect(inCell(1, 1).length).toBe(2);
      expect(isFocused()).toBe(true);
      expectCenteredInCell(inCell(1, 1), 1, 1);
    });

    it("pastes and duplicates all of a spreadsheet as one of its own", async () => {
      await createFilledSheet();
      const original = getSheet();
      const elements = alive();
      const before = JSON.stringify(elements);

      const expectCopy = () => {
        const [sheet, copy] = [
          sheets().find(({ id }) => id === original.id)!,
          sheets().find(({ id }) => id !== original.id)!,
        ];
        expect(sheets().length).toBe(2);
        expect(copy.groupIds[0]).not.toBe(sheet.groupIds[0]);
        for (const all of [sheet, copy]) {
          expect(textIn(0, 0, all)!.text).toBe("Total");
          expect(inCell(2, 2, all).length).toBe(2);
          for (const element of [...inCell(0, 0, all), ...inCell(2, 2, all)]) {
            expect(element.groupIds.at(-1)).toBe(all.groupIds[0]);
          }
          expectSettled(all);
        }
      };

      await paste(elements, [250, 700]);
      expectCopy();

      // changing one leaves the other as it is
      const copy = sheets().find(({ id }) => id !== original.id)!;
      doubleClickAt(copy.x - 1, copy.y - 1);
      doubleClickAt(...cellCenter(0, 0, copy));
      const editor = await getTextEditor();
      updateTextEditor(editor, "changed in the copy");
      Keyboard.exitTextEditor(editor);
      expect(
        textIn(0, 0, sheets().find(({ id }) => id === copy.id)!)!.text,
      ).toBe("changed in the copy");
      expect(
        JSON.stringify(
          alive().filter(({ id }) => elements.some((el) => el.id === id)),
        ),
      ).toBe(before);

      Keyboard.undo();
      Keyboard.undo();
      Keyboard.undo();
      expect(sheets().length).toBe(1);

      selectSheet();
      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyPress(KEYS.D);
      });
      expectCopy();
    });

    it.each(["duplicated", "pasted"])(
      "leaves text that's been enlarged as large once it's %s with its spreadsheet",
      async (how) => {
        insertSheet();
        focusSheet();
        await type(1, 0, "Aa");
        act(() => {
          // (more than fits the tallest row there is for text that's typed)
          h.app.scene.mutateElement(textIn(1, 0)!, { fontSize: 360 });
          h.app.store.scheduleCapture();
        });
        mouse.clickAt(5, 5);
        const original = { ...getSheet() };
        expect(original.height).toBeGreaterThan(SPREADSHEET_MAX_ROW_HEIGHT);

        if (how === "duplicated") {
          selectSheet();
          Keyboard.withModifierKeys({ ctrl: true }, () => {
            Keyboard.keyPress(KEYS.D);
          });
        } else {
          await paste(alive(), [900, 700]);
        }
        expect(sheets().length).toBe(2);
        for (const sheet of sheets()) {
          const { width, height } = original;
          expect(sheet).toMatchObject({ width, height });
          expect(textIn(1, 0, sheet)!.fontSize).toBe(360);
          expectSettled(sheet);
        }

        // but not what's typed in the copy from then on
        const copy = sheets().find(({ id }) => id !== original.id)!;
        doubleClickAt(copy.x - 1, copy.y - 1);
        doubleClickAt(...cellCenter(1, 0, copy));
        const editor = await getTextEditor();
        updateTextEditor(editor, "Aa\nBb\nCc");
        Keyboard.exitTextEditor(editor);
        expect(
          textIn(1, 0, sheets().find(({ id }) => id === copy.id)!)!.fontSize,
        ).toBeLessThan(360);
      },
    );

    it("duplicates content in its cell, and takes copies out of cells elsewhere", async () => {
      const { chart } = await createFilledSheet();
      focusSheet();
      const { x, y } = boundsOf(byIds(chart));
      mouse.clickAt(x + 1, y + 1);
      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyPress(KEYS.D);
      });
      expect(inCell(2, 2).length).toBe(4);
      expectSettled();

      mouse.clickAt(5, 5);
      await paste(byIds(chart) as NonDeletedExcalidrawElement[], [100, 100]);
      const pasted = h.elements.slice(-2);
      expect(cellsOf().length).toBe(5);
      expectSettled();
      expect(pasted[0].groupIds.length).toBe(2);
    });
  });

  describe("as a group", () => {
    it("deletes content, and then all of it", async () => {
      const { chart } = await createFilledSheet();
      focusSheet();
      const { x, y } = boundsOf(byIds(chart));
      mouse.clickAt(x + 1, y + 1);
      expect(Object.keys(h.state.selectedElementIds).sort()).toEqual(
        [...chart].sort(),
      );
      Keyboard.keyPress(KEYS.DELETE);
      expect(inCell(2, 2)).toEqual([]);
      expect(sheets().length).toBe(1);
      expect(isFocused()).toBe(true);
      expect(h.state.selectedElementIds).toEqual({});

      mouse.clickAt(...cellCenter(0, 0));
      Keyboard.keyPress(KEYS.DELETE);
      expect(alive().length).toBe(1);
      expect(isFocused()).toBe(true);

      Keyboard.undo();
      expect(textIn(0, 0)!.text).toBe("Total");
      // (selecting it)
      Keyboard.undo();
      Keyboard.undo();
      expect(inCell(2, 2).length).toBe(2);
      expectSettled();

      mouse.clickAt(5, 5);
      selectSheet();
      Keyboard.keyPress(KEYS.DELETE);
      expect(alive()).toEqual([]);
      Keyboard.undo();
      expect(alive().length).toBe(5);
    });

    it("keeps its content together and above it in the z-order", async () => {
      await createFilledSheet();
      const other = UI.createElement("rectangle", { x: 10, y: 10, size: 20 });
      const order = () => alive().map(({ id }) => id);
      const sheetId = getSheet().id;
      const content = order().filter((id) => id !== sheetId && id !== other.id);
      expect(order()).toEqual([sheetId, ...content, other.id]);

      selectSheet();
      Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
        Keyboard.codePress("BracketRight");
      });
      expect(order()).toEqual([other.id, sheetId, ...content]);

      // what's added to it doesn't go above what's above it
      mouse.clickAt(5, 300);
      const above = UI.createElement("rectangle", { x: 60, y: 10, size: 20 });
      focusSheet();
      await type(1, 0, "b");
      expect(order().at(-1)).toBe(above.id);
      expect(order()[1]).toBe(sheetId);
    });

    it("is passed one step at a time in the z-order by its content", () => {
      insertSheet();
      focusSheet();
      const [first, second] = [0, 1].map((column) => {
        const { x, y } = cellBox(1, column);
        return UI.createElement("ellipse", {
          x: x + 10,
          y: y + 5,
          width: 30,
          height: 30,
        }).id;
      });
      const sheetId = getSheet().id;
      const order = () => alive().map(({ id }) => id);
      const move = (code: "BracketLeft" | "BracketRight") =>
        Keyboard.withModifierKeys({ ctrl: true }, () => {
          Keyboard.codePress(code);
        });
      expect(order()).toEqual([sheetId, first, second]);
      move("BracketLeft");
      expect(order()).toEqual([sheetId, second, first]);
      move("BracketLeft");
      expect(order()).toEqual([second, sheetId, first]);
      move("BracketRight");
      expect(order()).toEqual([sheetId, second, first]);
    });

    it("is grouped with another shape, and ungrouped from it, but not itself", async () => {
      await createFilledSheet();
      const [groupId] = getSheet().groupIds;
      UI.createElement("rectangle", { x: 10, y: 10, size: 20 });
      Keyboard.withModifierKeys({ shift: true }, selectSheet);
      act(() => {
        h.app.actionManager.executeAction(actionGroup);
      });
      expect(getSheet().groupIds.length).toBe(2);
      expect(getSheet().groupIds[0]).toBe(groupId);

      // focused one level at a time
      mouse.clickAt(5, 300);
      const { x, y } = getSheet();
      doubleClickAt(x - 1, y - 1);
      expect(h.state.editingGroupId).toBe(getSheet().groupIds[1]);
      mouse.clickAt(...cellCenter(1, 1));
      expect(isFocused()).toBe(true);
      expect(h.state.selectedSpreadsheetCell).toEqual({ row: 1, col: 1 });
      await type(1, 1, "both");
      expect(inCell(1, 1)[0].groupIds).toEqual(getSheet().groupIds);

      mouse.clickAt(5, 300);
      selectSheet();
      act(() => {
        h.app.actionManager.executeAction(actionUngroup);
      });
      expect(getSheet().groupIds).toEqual([groupId]);

      mouse.clickAt(5, 300);
      selectSheet();
      expect(h.app.actionManager.isActionEnabled(actionUngroup)).toBe(false);
      act(() => {
        h.app.actionManager.executeAction(actionUngroup);
      });
      expect(getSheet().groupIds).toEqual([groupId]);
      expect(inCell(1, 1)[0].groupIds).toEqual([groupId]);
    });

    /** all of its cells are as large as they were, times the scale */
    const expectScaled = (
      before: ReturnType<typeof gridOf>,
      scale: number,
      cellScale = scale,
    ) => {
      const { columnWidths, rowHeights } = gridOf();
      before.columnWidths.forEach((width, column) =>
        expect(columnWidths[column]).toBeCloseTo(width * scale, 1),
      );
      before.rowHeights.forEach((height, row) =>
        expect(rowHeights[row]).toBeCloseTo(height * scale, 1),
      );
      expect(getSheet().cellScale).toBeCloseTo(cellScale, 5);
      expectSettled();
    };

    it("is resized with all of its cells scaled as one, and what's in them", async () => {
      await createFilledSheet();
      const { x, y, width, height } = getSheet();
      const grid = gridOf();
      const chart = boundsOf(inCell(2, 2));
      selectSheet();
      const [x1, y1, x2, y2] = getCommonBounds(alive());
      expect([x1, y1, x2, y2]).toEqual([x, y, x + width, y + height]);
      UI.resize(alive(), "se", [width * 3, height * 3]);

      expectScaled(grid, 4);
      expect(getSheet()).toMatchObject({ x, y });
      expect(boundsOf(inCell(2, 2)).width).toBeCloseTo(chart.width * 4, 0);
      expectCenteredInCell(inCell(2, 2), 2, 2);
      expect(textIn(0, 0)!.fontSize).toBeCloseTo(20 * 4, 0);
      expect(textIn(0, 0)!.text).toBe("Total");

      // and they stay so, whatever is put in them, or taken out
      const large = gridOf();
      focusSheet();
      await type(1, 1, "a");
      expect(gridOf().columnWidths[1]).toBeCloseTo(large.columnWidths[1], 1);
      expect(gridOf().rowHeights[1]).toBeCloseTo(large.rowHeights[1], 1);
      mouse.clickAt(...cellCenter(2, 2));
      Keyboard.keyPress(KEYS.DELETE);
      expect(inCell(2, 2)).toEqual([]);
      expect(gridOf().columnWidths[2]).toBeCloseTo(
        SPREADSHEET_COLUMN_WIDTH * 4,
        1,
      );
      expect(gridOf().rowHeights[2]).toBeCloseTo(SPREADSHEET_ROW_HEIGHT * 4, 1);
      expectSettled();
    });

    it("is resized while there's nothing in it, from its sides too", () => {
      const { x, y, width, height } = insertSheet();
      const grid = gridOf();
      // (as a user does: more to one side than to the other)
      UI.resize(getSheet(), "se", [width, 10]);
      expectScaled(grid, 2);
      expect(getSheet()).toMatchObject({ x, y });
      expect(getSheet().width).toBeCloseTo(width * 2, 1);
      expect(getSheet().height).toBeCloseTo(height * 2, 1);

      Keyboard.undo();
      expectScaled(grid, 1);
      Keyboard.redo();
      expectScaled(grid, 2);

      selectSheet();
      UI.resize(getSheet(), "nw", [width, height]);
      expectScaled(grid, 1);
      expect(getSheet().x).toBeCloseTo(x + width, 1);
      expect(getSheet().y).toBeCloseTo(y + height, 1);

      drag(
        [getSheet().x + width + 4, getSheet().y + 30],
        [getSheet().x + width * 1.5 + 4, getSheet().y + 30],
      );
      expectScaled(grid, 1.5);
    });

    it("keeps its text on the same lines at any scale", async () => {
      // (text is as wide in any size otherwise, in tests)
      setCustomTextMetricsProvider({
        getLineWidth: (line, font) => (line.length * parseFloat(font)) / 2,
      });
      try {
        insertSheet();
        focusSheet();
        const words = "some words that take several lines in here ".repeat(2);
        await type(0, 0, words);
        await type(1, 1, "as wide as this");
        const { text } = textIn(0, 0)!;
        expect(text.split("\n").length).toBeGreaterThan(1);
        const grid = gridOf();
        expect(grid.columnWidths[1]).toBeGreaterThan(SPREADSHEET_COLUMN_WIDTH);

        const resize = (scale: number) => {
          mouse.clickAt(5, 5);
          selectSheet();
          const { width, height } = getSheet();
          UI.resize(alive(), "se", [width * (scale - 1), height * (scale - 1)]);
          expect(textIn(0, 0)!.text).toBe(text);
          expect(textIn(1, 1)!.text).toBe("as wide as this");
          expectSettled();
        };
        resize(0.5);
        expect(getSheet().cellScale).toBeCloseTo(0.5, 5);
        const { columnWidths, rowHeights } = gridOf();
        expect(columnWidths[2]).toBeCloseTo(SPREADSHEET_COLUMN_WIDTH / 2, 1);
        expect(rowHeights[2]).toBeCloseTo(SPREADSHEET_ROW_HEIGHT / 2, 1);
        // (as much padding as it takes to edit it)
        const extra = columnWidths[1] - grid.columnWidths[1] / 2;
        expect(extra).toBeGreaterThanOrEqual(0);
        expect(extra).toBeLessThan(SPREADSHEET_CELL_PADDING + 1);

        resize(2);
        expectScaled(grid, 1);
        resize(3);
        gridOf().columnWidths.forEach((width, column) =>
          // (text is given a whole number of pixels)
          expect(Math.abs(width - grid.columnWidths[column] * 3)).toBeLessThan(
            3,
          ),
        );
      } finally {
        setCustomTextMetricsProvider(undefined);
      }
    });

    it("limits what's put in its cells by how large these are", async () => {
      const { width, height } = insertSheet();
      UI.resize(getSheet(), "se", [width, height]);
      mouse.clickAt(5, 5);
      drawChart(5, 5, 2000, 20);
      focusSheet();
      drag([10, 5], cellCenter(1, 1));
      expect(inCell(1, 1).length).toBe(2);
      expect(gridOf().columnWidths[1]).toBeCloseTo(
        SPREADSHEET_MAX_COLUMN_WIDTH * 2,
        0,
      );
      expectSettled();
    });

    it("keeps the opposite corner in place while it's resized", async () => {
      await createFilledSheet();
      const { x, y, width, height } = getSheet();
      selectSheet();
      UI.resize(alive(), "nw", [-width * 2, -height * 2]);
      const sheet = getSheet();
      expect(sheet.width).toBeGreaterThan(width);
      expect(sheet.x + sheet.width).toBeCloseTo(x + width, 1);
      expect(sheet.y + sheet.height).toBeCloseTo(y + height, 1);
      expectSettled();
    });

    it("keeps its grid while content is dragged, until it's dropped", async () => {
      insertSheet();
      focusSheet();
      const { x, y } = cellBox(1, 1);
      // two shapes, not grouped, in the same cell
      const [first] = [10, 50].map((offset) =>
        UI.createElement("ellipse", {
          x: x + offset,
          y: y + 5,
          width: 30,
          height: 30,
        }),
      );
      expect(inCell(1, 1).length).toBe(2);
      const grid = gridOf();
      const left = [first.x, first.y + 15] as const;
      mouse.clickAt(...left);
      expect(h.state.selectedElementIds).toEqual({ [first.id]: true });
      mouse.downAt(...left);
      mouse.moveTo(left[0] + 60, left[1]);
      mouse.moveTo(...cellCenter(2, 2));
      expect(first.x).toBeGreaterThan(left[0] + 60);
      expect(gridOf()).toEqual(grid);
      mouse.upAt(...cellCenter(2, 2));
      expect(inCell(1, 1).length).toBe(1);
      expect(inCell(2, 2).map(({ id }) => id)).toEqual([first.id]);
      expectSettled();
    });

    it("isn't rotated", () => {
      const sheet = insertSheet();
      expect(() => UI.rotate(sheet, [100, 100])).toThrow();
      expect(getSheet().angle).toBe(0);
    });
  });

  it("is in a frame with what's in its cells", async () => {
    UI.clickExtraTool("frame");
    drag([200, 200], [800, 600]);
    const [frame] = alive();
    expect(frame.type).toBe("frame");
    const chart = drawChart(20, 20);
    insertSheet();
    expect(getSheet().frameId).toBe(frame.id);
    focusSheet();
    await type(0, 0, "a");
    expect(inCell(0, 0)[0].frameId).toBe(frame.id);
    expect(textIn(0, 0)!.frameId).toBe(frame.id);

    // in, from outside of the frame
    drag([22, 21], cellCenter(1, 1));
    expect(inCell(1, 1).map(({ id }) => id)).toEqual(chart);
    for (const element of byIds(chart)) {
      expect(element.frameId).toBe(frame.id);
      expect(element.groupIds.length).toBe(2);
    }
    expect(isFocused()).toBe(true);

    // and out of both
    const { x, y } = boundsOf(byIds(chart));
    drag([x + 1, y + 1], [40, 40]);
    expect(inCell(1, 1)).toEqual([]);
    for (const element of byIds(chart)) {
      expect(element.frameId).toBe(null);
      expect(element.groupIds.length).toBe(1);
    }
    expect(getSheet().groupIds.length).toBe(1);

    // the frame moves all of it
    mouse.clickAt(5, 5);
    const before = getSheet();
    const { x: sheetX } = before;
    const textX = textIn(0, 0)!.x;
    drag([200, 300], [230, 300]);
    expect(getSheet().x).toBeCloseTo(sheetX + 30);
    expect(textIn(0, 0)!.x).toBeCloseTo(textX + 30);
  });

  it("undoes and redoes each step", async () => {
    insertSheet();
    focusSheet();
    await type(0, 0, "x".repeat(20));
    await type(1, 1, "second");
    const wide = gridOf().columnWidths[0];

    Keyboard.undo();
    expect(inCell(1, 1)).toEqual([]);
    expect(textIn(0, 0)!.text).toBe("x".repeat(20));
    // (what was selected before the second)
    Keyboard.undo();
    Keyboard.undo();
    expect(inCell(0, 0)).toEqual([]);
    expect(gridOf().columnWidths[0]).toBe(SPREADSHEET_COLUMN_WIDTH);
    Keyboard.redo();
    expect(gridOf().columnWidths[0]).toBe(wide);
    expectSettled();
    Keyboard.redo();
    Keyboard.redo();
    expect(textIn(1, 1)!.text).toBe("second");
    expect(inCell(1, 1)[0]).toMatchObject(cellBox(1, 1));
    expectSettled();
  });

  it("merges steps moving content through several cells into one", () => {
    let sheet: ExcalidrawSpreadsheetElement = newSpreadsheetElement({
      x: 0,
      y: 0,
      rowCount: 3,
      columnCount: 3,
    });
    const [first, second, third] = [0, 1, 2].map((col) => {
      sheet = newElementWith(sheet, {
        boundElements: [
          { type: "cell", id: "moved", row: 0, col },
          { type: "cell", id: "other", row: 2, col: 2 },
        ],
      });
      return arrayToMap([sheet as unknown as OrderedExcalidrawElement]);
    });
    const delta = ElementsDelta.calculate(first, second).squash(
      ElementsDelta.calculate(second, third),
    );
    // only what's changed, without the cell in between
    expect(delta.updated[sheet.id]).toMatchObject({
      deleted: {
        boundElements: [{ type: "cell", id: "moved", row: 0, col: 0 }],
      },
      inserted: {
        boundElements: [{ type: "cell", id: "moved", row: 0, col: 2 }],
      },
    });
  });

  describe("fonts that are still loading", () => {
    const clearWidthCaches = () => {
      for (const fontSize of [DEFAULT_FONT_SIZE, 360]) {
        charWidth.clearCache(
          getFontString({ fontSize, fontFamily: DEFAULT_FONT_FAMILY }),
        );
      }
    };

    /**
     * Text is measured in a wider fallback font until `load()`, as on a page
     * that has just been opened
     */
    const holdFonts = () => {
      let isLoaded = false;
      const releases: (() => void)[] = [];
      clearWidthCaches();
      vi.mocked(document.fonts.check).mockImplementation(() => isLoaded);
      vi.mocked(document.fonts.load).mockImplementation(
        () =>
          new Promise((resolve) => {
            const release = () => resolve([new FontFace("loaded", "")]);
            isLoaded ? release() : releases.push(release);
          }),
      );
      setCustomTextMetricsProvider({
        getLineWidth: (line, font) =>
          line.length * parseFloat(font) * (isLoaded ? 0.5 : 0.75),
      });
      return {
        load: async () => {
          isLoaded = true;
          await act(async () => {
            releases.forEach((release) => release());
            await new Promise((resolve) => setTimeout(resolve));
          });
        },
      };
    };

    afterEach(() => {
      vi.mocked(document.fonts.check).mockReset();
      vi.mocked(document.fonts.load).mockReset();
      vi.restoreAllMocks();
      setCustomTextMetricsProvider(undefined);
      clearWidthCaches();
    });

    const geometry = () =>
      alive().map((element) => {
        const { id, x, y, width, height } = element;
        return {
          id,
          x,
          y,
          width,
          height,
          ...(isTextElement(element) && {
            text: element.text,
            fontSize: element.fontSize,
          }),
        };
      });

    const createFile = async () => {
      const fonts = holdFonts();
      await fonts.load();
      await createFilledSheet();
      focusSheet();
      await type(1, 1, "a longer text");
      // larger than text that's typed can get
      await type(1, 0, "Aa");
      act(() => {
        h.app.scene.mutateElement(textIn(1, 0)!, { fontSize: 360 });
        h.app.store.scheduleCapture();
      });
      mouse.clickAt(5, 5);
      expectSettled();
      expect(textIn(1, 0)!.height).toBeGreaterThan(SPREADSHEET_MAX_ROW_HEIGHT);
      return {
        saved: geometry(),
        file: new File(
          [serializeAsJSON(alive(), h.state, {}, "local")],
          "sheet.excalidraw",
          { type: MIME_TYPES.excalidraw },
        ),
      };
    };

    const openers: [string, (file: File) => Promise<unknown>][] = [
      ["dropped", (file) => API.drop([{ kind: "file", file }])],
      ["launched", (file) => h.app.loadFileToCanvas(file, null)],
      [
        "picked",
        async (file) => {
          vi.spyOn(filesystem, "fileOpen").mockResolvedValue(file as any);
          h.app.actionManager.executeAction(actionLoadScene);
        },
      ],
    ];

    it.each(openers)(
      "leaves a spreadsheet as it was saved in a file that's %s",
      async (_, open) => {
        const { saved, file } = await createFile();
        unmountComponent();
        await render(<Excalidraw autoFocus handleKeyboardGlobally />);
        expect(alive()).toEqual([]);

        const fonts = holdFonts();
        await act(async () => {
          await open(file);
        });
        await waitFor(() => expect(alive().length).toBe(saved.length));
        expect(geometry()).toEqual(saved);
        await fonts.load();
        expect(geometry()).toEqual(saved);
        expectSettled();
      },
    );

    it("leaves it as it was saved when it's opened over what it became", async () => {
      const { saved, file } = await createFile();
      focusSheet();
      await type(1, 1, "changed to something much longer");
      await type(1, 0, "Bb");
      expect(geometry()).not.toEqual(saved);
      mouse.clickAt(5, 5);

      holdFonts();
      await act(async () => {
        await API.drop([{ kind: "file", file }]);
      });
      await waitFor(() => expect(textIn(1, 0)!.text).toBe("Aa"));
      expect(geometry()).toEqual(saved);
    });

    it("lays out again what's been typed before its font was in", async () => {
      const fonts = holdFonts();
      insertSheet();
      focusSheet();
      const before = geometry();
      await type(0, 0, "twelve chars");
      const width = () => gridOf().columnWidths[0];
      const inset = SPREADSHEET_CELL_PADDING * 2 + 1;
      expect(width()).toBeCloseTo(12 * 20 * 0.75 + inset);

      await fonts.load();
      expect(width()).toBeCloseTo(12 * 20 * 0.5 + inset);
      expectSettled();

      // (not a step of its own)
      Keyboard.undo();
      expect(geometry()).toEqual(before);
      expectSettled();
      Keyboard.redo();
      expect(textIn(0, 0)!.text).toBe("twelve chars");
    });

    it("lays out again what's been changed in a file before its fonts were in", async () => {
      const { file } = await createFile();
      unmountComponent();
      await render(<Excalidraw autoFocus handleKeyboardGlobally />);
      const fonts = holdFonts();
      await act(async () => {
        await API.drop([{ kind: "file", file }]);
      });
      await waitFor(() => expect(sheets().length).toBe(1));
      focusSheet();
      await type(0, 1, "typed too early");
      await fonts.load();
      expectSettled();
    });
  });

  describe("saving", () => {
    it("is the same once reloaded", async () => {
      await createFilledSheet();
      selectSheet();
      const { width, height } = getSheet();
      UI.resize(alive(), "se", [width, height]);
      const saved = JSON.parse(
        serializeAsJSON(h.elements, h.state, {}, "local"),
      ).elements;
      const restored = restoreElements(saved, null, { repairBindings: true });
      expect(restored).toEqual(
        alive().map((el) =>
          expect.objectContaining({
            id: el.id,
            type: el.type,
            x: el.x,
            y: el.y,
            width: el.width,
            height: el.height,
            groupIds: el.groupIds,
            ...(isSpreadsheetElement(el) && {
              rowCount: 3,
              columnCount: 3,
              cellScale: 2,
              boundElements: el.boundElements,
            }),
          }),
        ),
      );

      unmountComponent();
      await render(<Excalidraw initialData={{ elements: saved }} />);
      await waitFor(() => expect(alive().length).toBe(5));
      expect(textIn(0, 0)!.text).toBe("Total");
      expect(inCell(2, 2).length).toBe(2);
      expectSettled();
    });

    it("drops cells of what isn't there any more", async () => {
      await createFilledSheet();
      const [textCell] = inCell(0, 0);
      const chart = inCell(2, 2);
      const restored = restoreElements(
        alive().filter(({ id }) => id !== textCell.id),
        null,
        { repairBindings: true },
      );
      expect(cellsOf().length).toBe(3);
      expect(cellsOf(restored.find(isSpreadsheetElement)!)).toEqual(
        chart.map(({ id }) => ({ type: "cell", id, row: 2, col: 2 })),
      );
    });

    it("restores a spreadsheet with invalid cells", () => {
      const sheet = API.createElement({ type: "spreadsheet" });
      const restore = (props: object) =>
        restoreElements(
          [{ ...sheet, ...props }] as unknown as ExcalidrawElement[],
          null,
        )[0];
      expect(
        restore({ rowCount: undefined, columnCount: -5, boundElements: null }),
      ).toMatchObject({ rowCount: 1, columnCount: 1, boundElements: [] });
      for (const cellScale of [undefined, 0, -1, "2", NaN]) {
        expect(restore({ cellScale })).toMatchObject({ cellScale: 1 });
      }
      expect(restore({ cellScale: 2.5 })).toMatchObject({ cellScale: 2.5 });
      const valid = { type: "cell", id: "a", row: 2, col: 0 };
      expect(
        restore({
          boundElements: [
            valid,
            { type: "cell", id: "b", row: 3, col: 0 },
            { type: "cell", id: "c", row: 0, col: -1 },
            { type: "cell", id: "d", row: 0.5, col: 0 },
            { type: "cell", id: "e" },
          ],
        }),
      ).toMatchObject({ rowCount: 3, columnCount: 3, boundElements: [valid] });
    });

    it("leaves text on its own in a cell unbound", async () => {
      const text = API.createElement({
        type: "text",
        text: "alone",
        x: 20,
        y: 20,
      });
      API.setElements([text]);
      insertSheet();
      focusSheet();
      drag([text.x + 5, text.y + 5], cellCenter(1, 1));
      expect(inCell(1, 1).map(({ id }) => id)).toEqual([text.id]);

      const restored = restoreElements(
        JSON.parse(JSON.stringify(alive())),
        null,
        {
          repairBindings: true,
        },
      );
      expect(restored.find(isTextElement)!.containerId).toBe(null);
      expect(cellsOf(restored.find(isSpreadsheetElement)!)).toEqual(cellsOf());
    });

    it("is exported to SVG with its grid and content", async () => {
      await createFilledSheet();
      const svg = await exportScene({
        type: "svg",
        data: { elements: alive(), files: null },
        config: { skipInliningFonts: true },
      });
      const sheet = getSheet();
      const grid = svg.querySelector(`[data-id="${sheet.id}"]`)!;
      expect(grid.tagName).toBe("path");
      // the frame, sketched in two strokes, and the lines between the cells
      expect(grid.getAttribute("d")!.match(/M/g)!.length).toBe(4 * 2 + 2 + 2);
      expect(grid.getAttribute("stroke")).toBe(sheet.strokeColor);
      expect(grid.getAttribute("stroke-dasharray")).toBe(null);
      expect(svg.textContent).toContain("Total");

      const dashed = await exportScene({
        type: "svg",
        data: {
          elements: [
            newElementWith(sheet, {
              strokeStyle: "dashed",
              strokeWidth: 4,
              strokeColor: "#ff0000",
            }) as NonDeletedExcalidrawElement,
          ],
          files: null,
        },
        config: { skipInliningFonts: true },
      });
      const path = dashed.querySelector(`[data-id="${sheet.id}"]`)!;
      expect(path.getAttribute("stroke")).toBe("#ff0000");
      expect(path.getAttribute("stroke-width")).toBe("4");
      expect(path.getAttribute("stroke-dasharray")).toBe("8 12");
      expect(path.getAttribute("stroke-linecap")).toBe("round");
    });
  });

  describe("collaboration", () => {
    const copy = () => JSON.parse(JSON.stringify(h.elements));

    /** what another client has, once it's got ours */
    const reconcile = (
      local: readonly OrderedExcalidrawElement[],
      remote: readonly OrderedExcalidrawElement[],
    ) =>
      reconcileElements(
        local,
        restoreElements(remote, local) as unknown as RemoteExcalidrawElement[],
        h.state,
      );

    const receive = (remote: readonly OrderedExcalidrawElement[]) => {
      act(() => {
        h.app.updateScene({
          elements: reconcile(h.elements as OrderedExcalidrawElement[], remote),
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      });
    };

    it("keeps what's put in different cells at the same time", async () => {
      insertSheet();
      focusSheet();
      const base = copy();

      // ours
      await type(0, 0, "ours");
      const ours = copy();

      // theirs, made from the same state
      API.setElements(base);
      focusSheet();
      await type(1, 1, "theirs");
      const theirs = copy();

      API.setElements(ours);
      receive(theirs);
      // (but for the order in between them, which is made up on each)
      const getContent = () =>
        Object.fromEntries(
          alive().map(({ id, x, y, width, height, groupIds }) => [
            id,
            { x, y, width, height, groupIds },
          ]),
        );
      const merged = getContent();
      const cells = cellsOf();

      // and the other way around
      API.setElements(theirs);
      receive(ours);
      expect(getContent()).toEqual(merged);
      expect(cellsOf()).toEqual(cells);

      // the list of cells is one of the two's: the other is still where it was,
      // and back in its cell once the spreadsheet is edited
      expect(cells.length).toBe(1);
      expect(alive().filter(isTextElement).length).toBe(2);
      focusSheet();
      await type(2, 2, "later");
      expect(cellsOf().length).toBe(3);
      expect(textIn(0, 0)!.text).toBe("ours");
      expect(textIn(1, 1)!.text).toBe("theirs");
      expectSettled();
    });

    it("undoes only what's been put in a cell here", async () => {
      insertSheet();
      focusSheet();
      await type(0, 0, "ours");
      const [ours] = inCell(0, 0);
      const theirs = API.createElement({
        type: "ellipse",
        id: "theirs",
        ...cellBox(1, 1),
        width: 30,
        height: 30,
        groupIds: getSheet().groupIds,
      });
      receive([
        ...copy().map((element: ExcalidrawSpreadsheetElement) =>
          isSpreadsheetElement(element)
            ? {
                ...element,
                boundElements: [
                  ...cellsOf(element),
                  { type: "cell", id: theirs.id, row: 1, col: 1 },
                ],
                version: element.version + 1,
              }
            : element,
        ),
        theirs,
      ]);
      expect(cellsOf().length).toBe(2);

      Keyboard.undo();
      expect(byIds([ours.id])[0].isDeleted).toBe(true);
      expect(cellsOf()).toEqual([
        { type: "cell", id: theirs.id, row: 1, col: 1 },
      ]);
      Keyboard.redo();
      expect(textIn(0, 0)!.text).toBe("ours");
      expect(inCell(1, 1).map(({ id }) => id)).toEqual([theirs.id]);
    });

    it("isn't laid out for remote changes", async () => {
      insertSheet();
      focusSheet();
      await type(0, 0, "a");
      const text = textIn(0, 0)!;
      const versions = () => alive().map(({ id, version }) => [id, version]);
      const remote = copy().map((element: ExcalidrawTextElement) =>
        element.id === text.id
          ? {
              ...element,
              text: "x".repeat(25),
              originalText: "x".repeat(25),
              width: 250,
              version: element.version + 1,
            }
          : element,
      );
      const before = versions();
      receive(remote);
      expect(textIn(0, 0)!.text).toBe("x".repeat(25));
      expect(versions()).toEqual(
        before.map(([id, version]) =>
          id === text.id ? [id, (version as number) + 1] : [id, version],
        ),
      );
      expect(gridOf().columnWidths[0]).toBe(SPREADSHEET_COLUMN_WIDTH);
    });

    it("keeps what's been added to a row deleted at the same time", async () => {
      insertSheet();
      focusSheet();
      const base = copy();
      await type(2, 2, "kept");
      const text = textIn(2, 2)!;

      receive(
        base.map((element: ExcalidrawSpreadsheetElement) => ({
          ...element,
          rowCount: 2,
          height: 2 * SPREADSHEET_ROW_HEIGHT,
          version: element.version + 5,
        })),
      );
      expect(getSheet().rowCount).toBe(2);
      expect(cellsOf()).toEqual([]);
      expect(byIds([text.id])[0]).toMatchObject({
        isDeleted: false,
        x: text.x,
        y: text.y,
      });

      // (once the spreadsheet is edited, it's a shape as any other)
      focusSheet();
      await type(0, 0, "a");
      expect(cellsOf().length).toBe(1);
      expect(byIds([text.id])[0]).toMatchObject({
        isDeleted: false,
        groupIds: [],
      });
    });
  });
});
