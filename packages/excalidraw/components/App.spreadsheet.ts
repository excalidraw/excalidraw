import { flushSync } from "react-dom";

import {
  EVENT,
  KEYS,
  TEXT_ALIGN,
  VERTICAL_ALIGN,
  arrayToMap,
  isTransparent,
  randomId,
  viewportCoordsToSceneCoords,
} from "@excalidraw/common";
import {
  SPREADSHEET_COLUMN_WIDTH,
  SPREADSHEET_MAX_CELLS,
  Scene,
  canBeInSpreadsheetCell,
  fitSpreadsheetText,
  fitSpreadsheetUnit,
  fixBindingsAfterDeletion,
  getBoundTextElement,
  getBoundTextElementId,
  getCommonBounds,
  getContainerElement,
  getGroupIdsWithoutSpreadsheet,
  getSpreadsheetCell,
  getSpreadsheetCellAtPosition,
  getSpreadsheetCellBox,
  getSpreadsheetCells,
  getSpreadsheetContents,
  getSpreadsheetGrid,
  getSpreadsheetGroupId,
  getSpreadsheetOfElement,
  getSpreadsheetOfGroup,
  getSpreadsheetsOfElements,
  isArrowElement,
  isBoundToContainer,
  isElementInGroup,
  isEmptySpreadsheetTextCell,
  isSameSpreadsheetCell,
  isSpreadsheetElement,
  isSpreadsheetLines,
  isSpreadsheetTextCell,
  isTextElement,
  makeNextSelectedElementIds,
  newElement,
  newElementWith,
  newSpreadsheetElement,
  newTextElement,
  syncMovedIndices,
  unbindBindingElement,
  updateSpreadsheetLayout,
} from "@excalidraw/element";

import { clamp } from "@excalidraw/math";

import type {
  SpreadsheetBox,
  SpreadsheetCellPosition,
  SpreadsheetLine,
  TransformHandleType,
} from "@excalidraw/element";
import type {
  ExcalidrawElement,
  ExcalidrawSpreadsheetElement,
  ExcalidrawTextElementWithContainer,
  NonDeleted,
  NonDeletedExcalidrawElement,
  PointerType,
  SpreadsheetCell,
} from "@excalidraw/element/types";

import { isSelectionLikeTool } from "../appState";
import { getLanguage } from "../i18n";
import { withBatchedUpdates, withBatchedUpdatesThrottled } from "../reactUtils";

import type React from "react";
import type { AppState, PointerDownState } from "../types";
import type App from "./App";

type Sheet = NonDeleted<ExcalidrawSpreadsheetElement>;

type LineType = "row" | "column";

/** what's pressed to select a row or column: a small cell at the start of it */
type Knob = SpreadsheetLine & { box: SpreadsheetBox };

/** what's pressed to add a row or column, or to remove the last one */
type LineButton = {
  action: "add" | "remove";
  type: LineType;
  box: SpreadsheetBox;
};

/** how thick the knobs are (px) */
const KNOB_SIZE = 14;
/** from the spreadsheet to its knobs (px): room for its transform handles */
const KNOB_GAP = 10;
/** between the buttons that add and remove a row or column (px) */
const LINE_BUTTON_SPACING = 4;
/** how much further out a touch still presses a knob (px) */
const KNOB_TOUCH_MARGIN = 12;
/** how soon a button is to be pressed again to do the same once more (ms) */
const PRESS_AGAIN_TIMEOUT = 500;

const getLineType = (line: SpreadsheetLine): LineType =>
  line.row === null ? "column" : "row";

const getLineIndex = (line: SpreadsheetLine) =>
  line.row === null ? line.col : line.row;

const getLine = (type: LineType, index: number): SpreadsheetLine =>
  type === "row" ? { row: index, col: null } : { row: null, col: index };

/** the rows (columns) from one to another, whichever comes first */
const getLinesBetween = (type: LineType, start: number, end: number) =>
  Array.from({ length: Math.abs(end - start) + 1 }, (_, offset) =>
    getLine(type, start + offset * Math.sign(end - start)),
  );

/**
 * Spreadsheets: a grid, and elements in its cells. The two are a group, so
 * that they're selected, moved, copied etc. as one, and the spreadsheet is
 * edited as a group is: double-clicking it, or clicking a cell of it while it's
 * selected, focuses it (it's the edited group), and what's added to it, or
 * dragged over it, from then on goes in its cells. What's dropped on it
 * otherwise only lies there.
 *
 * In a focused spreadsheet, either a cell is selected or elements in the cells
 * are, and that's what handles the events: e.g. Tab and the arrow keys go to
 * another cell, but convert and move a selected shape. A cell's text (or color)
 * isn't an element of its own to the user: with its container selected, so is
 * the cell.
 *
 * With rows or columns selected (by their knobs), so are the elements in them,
 * and what's done to these is done to all of their cells: the empty ones get an
 * element once there's something to have it for, such as a color.
 */
export class AppSpreadsheet {
  constructor(private app: App) {}

  /** where the selection has just been dragged to, until that's settled */
  dropPoint: { x: number; y: number } | null = null;

  /**
   * whether what's about to be captured is a scene that has just been opened
   * (which is a change to undo, too), rather than an edit
   */
  isSceneOpened = false;

  /** the spreadsheet being edited, if any */
  get focused(): Sheet | null {
    return getSpreadsheetOfGroup(
      this.app.scene.getNonDeletedElements(),
      this.app.state.editingGroupId,
    );
  }

  /** the spreadsheet that's selected, on its own and as a whole, if any */
  private get selected(): Sheet | null {
    const elements = this.app.scene.getSelectedElements(this.app.state);
    const sheet = elements.find(isSpreadsheetElement);
    return sheet &&
      !sheet.locked &&
      elements.every((element) => this.isPartOf(sheet, element))
      ? sheet
      : null;
  }

  /** whether it's the spreadsheet, or in its group */
  private isPartOf = (sheet: Sheet, element: ExcalidrawElement) => {
    const groupId = getSpreadsheetGroupId(sheet);
    return (
      element.id === sheet.id ||
      (!!groupId && isElementInGroup(element, groupId))
    );
  };

  /** focuses the spreadsheet, with nothing selected in it, unless it is */
  private focus = (sheet: Sheet) => {
    if (this.focused?.id === sheet.id) {
      return;
    }
    // (it has no group until there's something in it)
    if (!sheet.groupIds.length) {
      this.app.scene.mutateElement(sheet, { groupIds: [randomId()] });
    }
    this.app.store.scheduleCapture();
    this.app.setState({
      editingGroupId: getSpreadsheetGroupId(sheet),
      selectedGroupIds: {},
      selectedElementIds: {},
    });
  };

  /**
   * The edited group, if it's a spreadsheet's — and, given a point, if that's
   * over the spreadsheet. For what ends the editing of any other group, but
   * not a spreadsheet's: typing, drawing and selecting in its cells.
   */
  getFocusedGroupId = (at?: Readonly<{ x: number; y: number }>) => {
    const sheet = this.focused;
    return sheet && (!at || this.getCellAtPosition(sheet, at))
      ? this.app.state.editingGroupId
      : null;
  };

  private getCellAtPosition = (
    sheet: Sheet,
    at: Readonly<{ x: number; y: number }>,
  ) =>
    getSpreadsheetCellAtPosition(
      sheet,
      at,
      this.app.scene.getNonDeletedElementsMap(),
    );

  /**
   * The topmost spreadsheet the point is over, on a line of its grid or not
   * (as opposed to `getElementAtPosition()`, which hits what's drawn)
   */
  private getSheetAtPosition = (
    at: Readonly<{ x: number; y: number }>,
  ): Sheet | null => {
    const elements = this.app.scene.getNonDeletedElements();
    for (let index = elements.length - 1; index >= 0; index--) {
      const element = elements[index];
      if (
        isSpreadsheetElement(element) &&
        !element.locked &&
        this.getCellAtPosition(element, at) &&
        !this.app.isClippedByFrameAt(at.x, at.y, element)
      ) {
        return element;
      }
    }
    return null;
  };

  /** the spreadsheet that's hit, itself or what's in one of its cells */
  private getSheetOfHitElement = (
    element: NonDeletedExcalidrawElement,
  ): Sheet | null => {
    if (isSpreadsheetElement(element)) {
      return element;
    }
    const elementsMap = this.app.scene.getNonDeletedElementsMap();
    return getSpreadsheetOfElement(
      (isBoundToContainer(element) &&
        getContainerElement(element, elementsMap)) ||
        element,
      elementsMap,
    );
  };

  /** what's in the cell (or the rows or columns), but for bound text */
  private getElementsInCell = (
    sheet: Sheet,
    cells: SpreadsheetCellPosition | readonly SpreadsheetLine[],
  ) => {
    const elementsMap = this.app.scene.getNonDeletedElementsMap();
    const positions = isSpreadsheetLines(cells) ? cells : [cells];
    return getSpreadsheetCells(sheet, elementsMap)
      .filter((cell) =>
        positions.some(
          ({ row, col }) =>
            (row === null || cell.row === row) &&
            (col === null || cell.col === col),
        ),
      )
      .map(({ id }) => elementsMap.get(id)!);
  };

  /** whether the element (or its container) is in a cell, but not in that one */
  isInOtherCell = (
    sheet: Sheet,
    element: NonDeletedExcalidrawElement,
    at: Readonly<{ x: number; y: number }>,
  ) => {
    const container =
      isBoundToContainer(element) &&
      getContainerElement(element, this.app.scene.getNonDeletedElementsMap());
    const cell = getSpreadsheetCell(sheet, container || element);
    const position = cell && this.getCellAtPosition(sheet, at);
    return !!position && !isSameSpreadsheetCell(position, cell);
  };

  /**
   * The cell that a click selects.
   *
   * In the focused spreadsheet, that's for a point that hits none of the
   * elements in it — or that hits a handle of the selection, which is left as
   * it is if it's in the same cell.
   *
   * In a selected one, which the click then focuses, it's for any point of it:
   * see `selectCell()` for when it's an element in the cell that's hit.
   */
  getCellToSelect = (
    at: Readonly<{ x: number; y: number }>,
    event: Pick<
      React.PointerEvent<HTMLElement>,
      "shiftKey" | "altKey" | "ctrlKey" | "metaKey"
    >,
    {
      hitElement = null,
      isHandle = false,
    }: { hitElement?: ExcalidrawElement | null; isHandle?: boolean } = {},
  ): PointerDownState["hit"]["spreadsheetCell"] => {
    const { focused } = this;
    const sheet =
      focused ||
      // (these change the selection in other ways)
      (event.shiftKey || event.altKey || event[KEYS.CTRL_OR_CMD]
        ? null
        : this.selected);
    if (
      !sheet ||
      (hitElement && (focused || !this.isPartOf(sheet, hitElement)))
    ) {
      return null;
    }
    const position = this.getCellAtPosition(sheet, at);
    if (
      !position ||
      (focused &&
        isHandle &&
        this.getElementsInCell(sheet, position).some(
          ({ id }) => this.app.state.selectedElementIds[id],
        ))
    ) {
      return null;
    }
    return { sheetId: sheet.id, ...position };
  };

  /**
   * Selects a cell, focusing its spreadsheet.
   *
   * @param hitElement what's been clicked, if anything: an element in the cell
   *   is selected rather than the cell
   * @param toggle add what's in it to the selection, or remove it from there
   *   if it's selected, as a shift-click of an element does
   */
  selectCell = (
    {
      sheetId,
      row,
      col,
    }: NonNullable<PointerDownState["hit"]["spreadsheetCell"]>,
    {
      hitElement = null,
      toggle = false,
    }: {
      hitElement?: NonDeletedExcalidrawElement | null;
      toggle?: boolean;
    } = {},
  ) => {
    const { selection, state, store, scene } = this.app;
    const sheet = scene.getNonDeletedElementsMap().get(sheetId);
    if (!isSpreadsheetElement(sheet)) {
      return;
    }
    const position = { row, col };
    this.focus(sheet);
    const elements = this.getElementsInCell(sheet, position);
    if (toggle) {
      if (elements.every(({ id }) => state.selectedElementIds[id])) {
        selection.remove(elements);
      } else {
        selection.add(elements);
      }
    } else if (
      hitElement &&
      !isSpreadsheetElement(hitElement) &&
      !isSpreadsheetTextCell(hitElement, sheet)
    ) {
      selection.select(hitElement);
    } else if (
      elements.length &&
      elements.every((element) => isSpreadsheetTextCell(element, sheet))
    ) {
      selection.select(elements);
    } else {
      selection.clear({ editingGroupId: getSpreadsheetGroupId(sheet) });
      this.app.setState({ selectedSpreadsheetCell: position });
    }
    store.scheduleCapture();
  };

  /** the spreadsheet that has knobs, if any: the focused or selected one */
  private get sheetWithKnobs(): Sheet | null {
    const { activeTool, viewModeEnabled, openDialog } = this.app.state;
    return isSelectionLikeTool(activeTool.type) &&
      !viewModeEnabled &&
      openDialog?.name !== "elementLinkSelector"
      ? this.focused ?? this.selected
      : null;
  }

  /**
   * How thick the knobs are, how far from the spreadsheet, the x of those of
   * rows, and the y of columns'
   */
  private getKnobPlacement = (sheet: Sheet) => {
    const zoom = this.app.state.zoom.value;
    const size = KNOB_SIZE / zoom;
    const gap = KNOB_GAP / zoom;
    return {
      size,
      gap,
      x: getLanguage().rtl ? sheet.x + sheet.width + gap : sheet.x - gap - size,
      y: sheet.y - gap - size,
    };
  };

  /**
   * The knobs that select the rows and columns: above the spreadsheet, and next
   * to where its rows start (on the right in right-to-left languages)
   */
  getKnobs = (): Knob[] => {
    const sheet = this.sheetWithKnobs;
    if (!sheet) {
      return [];
    }
    const { size, x, y } = this.getKnobPlacement(sheet);
    const { rowHeights, columnWidths } = getSpreadsheetGrid(
      sheet,
      this.app.scene.getNonDeletedElementsMap(),
    );
    const knobs: Knob[] = [];
    let rowY = sheet.y;
    rowHeights.forEach((height, row) => {
      knobs.push({ row, col: null, box: { x, y: rowY, width: size, height } });
      rowY += height;
    });
    let columnX = sheet.x;
    columnWidths.forEach((width, col) => {
      knobs.push({
        row: null,
        col,
        box: { x: columnX, y, width, height: size },
      });
      columnX += width;
    });
    return knobs;
  };

  /** the row or column whose knob the point is over, if any */
  getLineOfKnobAt = (
    { x, y }: Readonly<{ x: number; y: number }>,
    pointerType: PointerType = "mouse",
  ): SpreadsheetLine | null => {
    const margin =
      pointerType === "touch"
        ? KNOB_TOUCH_MARGIN / this.app.state.zoom.value
        : 0;
    const isRTL = getLanguage().rtl;
    const knob = this.getKnobs().find(({ row, box }) => {
      const isOfRow = row !== null;
      return (
        x >= box.x - (isOfRow && !isRTL ? margin : 0) &&
        x < box.x + box.width + (isOfRow && isRTL ? margin : 0) &&
        y >= box.y - (isOfRow ? 0 : margin) &&
        y < box.y + box.height
      );
    });
    return !knob
      ? null
      : knob.row === null
      ? { row: null, col: knob.col }
      : { row: knob.row, col: null };
  };

  /**
   * The buttons that add a row or column, or remove the last one, side by side
   * in the middle of the side that's at: the bottom, and the right (the left in
   * right-to-left languages). There's only what can be done: there's at least
   * one row and column, and no more cells than there can be.
   */
  getLineButtons = (): LineButton[] => {
    const sheet = this.sheetWithKnobs;
    if (!sheet) {
      return [];
    }
    const { size, gap } = this.getKnobPlacement(sheet);
    const spacing = LINE_BUTTON_SPACING / this.app.state.zoom.value;
    /** from the middle of the side, which they're centered at together */
    const getOffset = (index: number, count: number) =>
      index * (size + spacing) - (count * (size + spacing) - spacing) / 2;
    const buttons: LineButton[] = [];

    const rowActions: LineButton["action"][] = [];
    if (this.canChangeLineCount(sheet, "row", -1)) {
      rowActions.push("remove");
    }
    if (this.canChangeLineCount(sheet, "row", 1)) {
      rowActions.push("add");
    }
    rowActions.forEach((action, index) => {
      buttons.push({
        action,
        type: "row",
        box: {
          x: sheet.x + sheet.width / 2 + getOffset(index, rowActions.length),
          y: sheet.y + sheet.height + gap,
          width: size,
          height: size,
        },
      });
    });

    const columnActions: LineButton["action"][] = [];
    if (this.canChangeLineCount(sheet, "column", 1)) {
      columnActions.push("add");
    }
    if (this.canChangeLineCount(sheet, "column", -1)) {
      columnActions.push("remove");
    }
    columnActions.forEach((action, index) => {
      buttons.push({
        action,
        type: "column",
        box: {
          x: getLanguage().rtl
            ? sheet.x - gap - size
            : sheet.x + sheet.width + gap,
          y:
            sheet.y + sheet.height / 2 + getOffset(index, columnActions.length),
          width: size,
          height: size,
        },
      });
    });
    return buttons;
  };

  /**
   * The button that adds or removes a row or column the point is over, if any.
   *
   * To be checked before the transform handles: a touch presses these from
   * further away, which is where the buttons are.
   */
  getLineButtonAt = (
    { x, y }: Readonly<{ x: number; y: number }>,
    pointerType: PointerType = "mouse",
  ): LineButton | null => {
    const zoom = this.app.state.zoom.value;
    const isTouch = pointerType === "touch";
    const { pressedLineButton: pressed } = this;
    if (
      pressed &&
      pressed.sheetId === this.sheetWithKnobs?.id &&
      Date.now() - pressed.time < PRESS_AGAIN_TIMEOUT &&
      Math.hypot(x - pressed.at.x, y - pressed.at.y) <=
        (isTouch ? KNOB_TOUCH_MARGIN : KNOB_SIZE / 2) / zoom
    ) {
      return pressed.button;
    }

    // (but for the side that faces the spreadsheet)
    const margin = isTouch ? KNOB_TOUCH_MARGIN / zoom : 0;
    // (the space between two buttons is the closer one's, not the canvas')
    const marginAlong = Math.max(margin, LINE_BUTTON_SPACING / 2 / zoom);
    const isRTL = getLanguage().rtl;
    const distanceTo = ({ box }: LineButton) =>
      Math.hypot(x - box.x - box.width / 2, y - box.y - box.height / 2);
    const [closest] = this.getLineButtons()
      .filter(({ type, box }) =>
        type === "row"
          ? x >= box.x - marginAlong &&
            x < box.x + box.width + marginAlong &&
            y >= box.y &&
            y < box.y + box.height + margin
          : x >= box.x - (isRTL ? margin : 0) &&
            x < box.x + box.width + (isRTL ? 0 : margin) &&
            y >= box.y - marginAlong &&
            y < box.y + box.height + marginAlong,
      )
      .sort((a, b) => distanceTo(a) - distanceTo(b));
    return closest ?? null;
  };

  /**
   * The button that has just been pressed, and where: it moves along with its
   * side, but pressed again in the same place right away it does the same once
   * more. (A double-click would otherwise go on to what's there now: edit a
   * cell, or deselect the spreadsheet.)
   */
  private pressedLineButton: {
    button: LineButton;
    at: Readonly<{ x: number; y: number }>;
    sheetId: Sheet["id"];
    time: number;
  } | null = null;

  pressLineButton = (
    button: LineButton,
    at: Readonly<{ x: number; y: number }>,
  ) => {
    // what's being typed is a step of its own, for it to be back on undo
    this.app.text.textWysiwygSubmitHandler?.();

    const sheet = this.sheetWithKnobs;
    if (sheet) {
      this.pressedLineButton = {
        button,
        at,
        sheetId: sheet.id,
        time: Date.now(),
      };
      if (button.action === "add") {
        this.addLine(button.type);
      } else {
        this.removeLine(button.type);
      }
    }
  };

  /** whether the point is over a knob, or a button that adds or removes one */
  isOverKnob = (
    at: Readonly<{ x: number; y: number }>,
    pointerType?: PointerType,
  ) =>
    !!this.getLineButtonAt(at, pointerType) ||
    !!this.getLineOfKnobAt(at, pointerType);

  /** whether there can be that many more rows (columns), or less */
  private canChangeLineCount = (
    { rowCount, columnCount }: Sheet,
    type: LineType,
    change: number,
  ) => {
    const rows = rowCount + (type === "row" ? change : 0);
    const columns = columnCount + (type === "column" ? change : 0);
    return rows > 0 && columns > 0 && rows * columns <= SPREADSHEET_MAX_CELLS;
  };

  /**
   * Adds an empty row or column after the last one, if there can be one more.
   * What's selected stays selected.
   */
  addLine = (type: LineType) => {
    const sheet = this.sheetWithKnobs;
    if (sheet && this.canChangeLineCount(sheet, type, 1)) {
      this.changeLines(sheet, type, {
        action: "add",
        index:
          type === "row"
            ? sheet.rowCount
            : // (columns are counted from the left, which is where the last one
            // is in right-to-left languages)
            getLanguage().rtl
            ? 0
            : sheet.columnCount,
        count: 1,
      });
    }
  };

  /** the selected rows, or columns, if any */
  private get selectedLines(): readonly SpreadsheetLine[] {
    const { selectedSpreadsheetCell: selected } = this.app.state;
    return isSpreadsheetLines(selected) ? selected : [];
  }

  /** the indexes of the selected rows, or of the selected columns, if any */
  private getSelectedLineIndexes = (type: LineType): number[] =>
    this.selectedLines
      .filter((line) => getLineType(line) === type)
      .map(getLineIndex);

  isLineSelected = (line: SpreadsheetLine) =>
    this.getSelectedLineIndexes(getLineType(line)).includes(getLineIndex(line));

  /** whether the point is over a cell of the selected rows or columns, if any */
  isOverSelectedLines = (at: Readonly<{ x: number; y: number }>) => {
    const { sheetWithKnobs: sheet } = this;
    const cell = sheet && this.getCellAtPosition(sheet, at);
    return (
      !!cell &&
      (this.isLineSelected({ row: cell.row, col: null }) ||
        this.isLineSelected({ row: null, col: cell.col }))
    );
  };

  /**
   * Whether rows (columns) are selected, and there can be as many more, or they
   * can be removed
   */
  canChangeSelectedLines = (
    action: LineButton["action"],
    type: LineType,
  ): boolean => {
    const { sheetWithKnobs: sheet } = this;
    const { length: count } = this.getSelectedLineIndexes(type);
    return (
      !!sheet &&
      count > 0 &&
      this.canChangeLineCount(sheet, type, action === "add" ? count : -count)
    );
  };

  /**
   * Adds as many empty rows as are selected below these, or as many empty
   * columns on the right of them (in right-to-left languages, too). They stay
   * selected.
   *
   * @returns whether they've been added
   */
  addLinesAfterSelected = (type: LineType): boolean => {
    const sheet = this.sheetWithKnobs;
    if (!sheet || !this.canChangeSelectedLines("add", type)) {
      return false;
    }
    const indexes = this.getSelectedLineIndexes(type);
    this.changeLines(sheet, type, {
      action: "add",
      index: Math.max(...indexes) + 1,
      count: indexes.length,
    });
    return true;
  };

  /**
   * Removes the last row or column with all that's in it, unless it's the only
   * one. What else is selected stays selected.
   */
  removeLine = (type: LineType) => {
    const sheet = this.sheetWithKnobs;
    if (sheet && this.canChangeLineCount(sheet, type, -1)) {
      this.removeLines(sheet, type, [
        type === "row"
          ? sheet.rowCount - 1
          : this.mirrorIfRTL(sheet, sheet.columnCount - 1),
      ]);
    }
  };

  /**
   * Removes the selected rows or columns with all that's in them, unless there
   * are no others. The spreadsheet stays focused, with nothing selected in it.
   *
   * @returns whether they've been removed
   */
  removeSelectedLines = (type: LineType): boolean => {
    const sheet = this.sheetWithKnobs;
    if (!sheet || !this.canChangeSelectedLines("remove", type)) {
      return false;
    }
    this.removeLines(sheet, type, this.getSelectedLineIndexes(type));
    return true;
  };

  /** removes the rows or columns with all that's in them, locked or not */
  private removeLines(
    sheet: Sheet,
    type: LineType,
    indexes: readonly number[],
  ) {
    const contents = this.getElementsInCell(
      sheet,
      indexes.map((index) => getLine(type, index)),
    );
    const inLines = arrayToMap(contents);
    // these are in no cell, but would be left between nothing
    const arrows = this.app.scene
      .getNonDeletedElements()
      .filter(
        (element) =>
          isArrowElement(element) &&
          element.startBinding &&
          element.endBinding &&
          inLines.has(element.startBinding.elementId) &&
          inLines.has(element.endBinding.elementId),
      );
    const removed = [...contents, ...arrows];
    if (removed.length) {
      if (this.focused) {
        this.app.selection.remove(removed);
      }
      const removedIds = this.removeCells(sheet, removed);
      if (!this.focused) {
        // (rather than all of the spreadsheet, which they're selected with)
        this.app.setState((prevState) => ({
          selectedElementIds: makeNextSelectedElementIds(
            Object.fromEntries(
              Object.entries(prevState.selectedElementIds).filter(
                ([id]) => !removedIds.has(id),
              ),
            ),
            prevState,
          ),
        }));
      }
    }
    this.changeLines(sheet, type, { action: "remove", indexes });
  }

  /**
   * Adds empty rows or columns at the index, or removes the (empty) ones at the
   * indexes. What's in the others, and what's selected, moves along.
   */
  private changeLines(
    sheet: Sheet,
    type: LineType,
    change:
      | { action: "add"; index: number; count: number }
      | { action: "remove"; indexes: readonly number[] },
  ) {
    const { scene, state, store, renderEnvironment } = this.app;
    const isRow = type === "row";
    const count = isRow ? sheet.rowCount : sheet.columnCount;
    const isAdded = change.action === "add";
    const nextCount = isAdded
      ? count + change.count
      : count - change.indexes.length;
    const firstIndex = isAdded ? change.index : Math.min(...change.indexes);

    /** where the cells are from then on, or `null` if they're removed */
    const move = <T extends SpreadsheetCellPosition | SpreadsheetLine>(
      cells: T,
    ): T | null => {
      const index = isRow ? cells.row : cells.col;
      if (index === null || index < firstIndex) {
        return cells;
      }
      if (!isAdded && change.indexes.includes(index)) {
        return null;
      }
      const offset = isAdded
        ? change.count
        : -change.indexes.filter((removed) => removed < index).length;
      return { ...cells, [isRow ? "row" : "col"]: index + offset };
    };

    scene.mutateElement(sheet, {
      ...(isRow ? { rowCount: nextCount } : { columnCount: nextCount }),
      // (there's nothing after the last one)
      ...(firstIndex < Math.min(count, nextCount) && {
        boundElements: sheet.boundElements?.flatMap(
          (bound) => (bound.type === "cell" ? move(bound) : bound) ?? [],
        ),
      }),
    });
    const { selectedSpreadsheetCell: selected } = state;
    if (isSpreadsheetLines(selected)) {
      const lines = selected.flatMap((line) => move(line) ?? []);
      this.app.setState({
        selectedSpreadsheetCell: lines.length ? lines : null,
      });
    } else if (selected) {
      this.app.setState({ selectedSpreadsheetCell: move(selected) });
    }
    updateSpreadsheetLayout(sheet, scene, {
      renderEnvironment,
      // (the top left stays where it is, but for the last column in
      // right-to-left languages, which is on the left)
      anchor: {
        x: !isRow && firstIndex === 0 && getLanguage().rtl ? 1 : 0,
        y: 0,
      },
    });
    store.scheduleCapture();
  }

  /**
   * What's selected along with the rows or columns: the elements in them, but
   * for locked ones, which aren't to be changed
   */
  private getElementsInLines = (
    sheet: Sheet,
    lines: readonly SpreadsheetLine[],
  ) =>
    this.getElementsInCell(sheet, lines).filter((element) => !element.locked);

  /**
   * Selects rows or columns, focusing the spreadsheet they're (the knobs) of
   *
   * @param capture whether that's a step to undo of its own
   */
  selectLines = (
    lines: readonly SpreadsheetLine[],
    { capture = true }: { capture?: boolean } = {},
  ) => {
    const sheet = this.sheetWithKnobs;
    if (sheet) {
      this.focus(sheet);
      this.selectElementsInLines(sheet, lines);
      if (capture) {
        this.app.store.scheduleCapture();
      }
    }
  };

  private selectElementsInLines(
    sheet: Sheet,
    lines: readonly SpreadsheetLine[],
  ) {
    this.app.selection.select(this.getElementsInLines(sheet, lines));
    this.app.setState({
      selectedSpreadsheetCell: lines.length ? lines : null,
      // (that's for elements selected on their own)
      selectedLinearElement: null,
      showHyperlinkPopup: false,
    });
  }

  /** the index of the row (column) next to the point, or of the closest one */
  private getLineIndexNextTo = (
    type: LineType,
    { x, y }: Readonly<{ x: number; y: number }>,
  ): number | null => {
    const knobs = this.getKnobs().filter((knob) => getLineType(knob) === type);
    const knob =
      knobs.find(({ box }) =>
        type === "row" ? y < box.y + box.height : x < box.x + box.width,
      ) ?? knobs.at(-1);
    return knob ? getLineIndex(knob) : null;
  };

  /**
   * On a press of a knob, selects its row or column, and as it's dragged, all
   * from there to where the pointer is. With shift, that's from the one that the
   * selection started at. With ctrl/cmd, the pressed one is added to the
   * selection, or removed from it.
   *
   * @returns whether there's a knob
   */
  handleKnobPointerDown = (
    pointerDownEvent: React.PointerEvent<HTMLElement>,
    origin: Readonly<{ x: number; y: number }>,
  ): boolean => {
    const { app } = this;
    const line = this.getLineOfKnobAt(origin, pointerDownEvent.pointerType);
    if (!line) {
      return false;
    }

    const type = getLineType(line);
    const pressed = getLineIndex(line);
    const selected = this.getSelectedLineIndexes(type);
    const isToggled = pointerDownEvent[KEYS.CTRL_OR_CMD];
    const isExtended = pointerDownEvent.shiftKey && !isToggled;
    const start = (isExtended ? selected[0] : null) ?? pressed;
    let end = pressed;
    const select = () =>
      this.selectLines(getLinesBetween(type, start, end), { capture: false });

    if (isToggled) {
      const others = selected.filter((index) => index !== pressed);
      this.selectLines(
        (others.length < selected.length ? others : [pressed, ...others]).map(
          (index) => getLine(type, index),
        ),
        { capture: false },
      );
    } else if (isExtended || !selected.includes(pressed)) {
      select();
    }
    // (or else it may be a long press, for the menu of all that's selected: only
    // the pressed one is from when it's released)

    // (where the pointer was last, for when it's gone without an event to say
    // where: a press that's cancelled)
    let lastPointer: Readonly<{ clientX: number; clientY: number }> =
      pointerDownEvent;

    const onPointerMove = withBatchedUpdatesThrottled((event: PointerEvent) => {
      lastPointer = event;
      const index = this.getLineIndexNextTo(
        type,
        viewportCoordsToSceneCoords(event, app.state),
      );
      if (
        index !== null &&
        index !== end &&
        !isToggled &&
        !app.state.contextMenu
      ) {
        end = index;
        select();
      }
    }, app.ownerWindow);

    const onPointerUp = withBatchedUpdates((event?: PointerEvent) => {
      app.host.setPointerUp(null);
      app.ownerWindow.removeEventListener(EVENT.POINTER_MOVE, onPointerMove);
      app.ownerWindow.removeEventListener(EVENT.POINTER_UP, onPointerUp);
      onPointerMove.flush();

      if (event && !isToggled && !app.state.contextMenu) {
        select();
      }
      app.store.scheduleCapture();
      const { clientX, clientY } = event ?? lastPointer;
      app.setState({ cursorButton: "up" });
      app.savePointer(clientX, clientY, "up");
    });

    app.host.setPointerUp(onPointerUp);
    app.ownerWindow.addEventListener(EVENT.POINTER_MOVE, onPointerMove);
    app.ownerWindow.addEventListener(EVENT.POINTER_UP, onPointerUp);
    return true;
  };

  /**
   * Once the selection, or what's in the cells, has changed: a cell is selected
   * instead of elements, and rows or columns along with those in them, only
   * while their spreadsheet is edited.
   */
  syncSelection = (prevState: AppState) => {
    const { state, scene } = this.app;
    const { selectedSpreadsheetCell: selected, selectedElementIds } = state;
    if (!selected) {
      return;
    }
    const { focused: sheet } = this;
    const isNew = prevState.selectedSpreadsheetCell !== selected;
    // it's gone, e.g. since adding its row or column has been undone
    const isGone = ({ row, col }: SpreadsheetCellPosition | SpreadsheetLine) =>
      !!sheet &&
      ((row ?? 0) >= sheet.rowCount || (col ?? 0) >= sheet.columnCount);
    let isLeft =
      // (it may have been selected along with the spreadsheet being focused)
      !isNew && prevState.editingGroupId !== state.editingGroupId;

    if (!isSpreadsheetLines(selected)) {
      isLeft ||= isGone(selected) || Object.keys(selectedElementIds).length > 0;
    } else if (!isLeft) {
      const lines = selected.filter((line) => !isGone(line));
      const elements = sheet ? this.getElementsInLines(sheet, lines) : [];
      const inLines = arrayToMap(elements);
      const isPartlySelected = elements.some(
        ({ id }) => !selectedElementIds[id],
      );
      isLeft =
        !sheet ||
        !lines.length ||
        scene
          .getSelectedElements(state)
          .some(
            (element) =>
              !inLines.has(
                isBoundToContainer(element) ? element.containerId : element.id,
              ),
          ) ||
        (isPartlySelected &&
          !isNew &&
          prevState.selectedElementIds !== selectedElementIds);
      if (
        !isLeft &&
        sheet &&
        (isPartlySelected || lines.length < selected.length)
      ) {
        // there's more in them now, e.g. from someone else, or less of them
        this.selectElementsInLines(sheet, lines);
      }
    }
    if (isLeft) {
      this.app.setState({ selectedSpreadsheetCell: null });
    }
  };

  /** the cells with nothing in them of the selected rows or columns, if any */
  getSelectedEmptyCells = (): SpreadsheetCellPosition[] => {
    const { sheetWithKnobs: sheet, selectedLines } = this;
    if (!sheet || !selectedLines.length) {
      return [];
    }
    const contents = getSpreadsheetContents(
      sheet,
      this.app.scene.getNonDeletedElementsMap(),
    );
    const cells = selectedLines.flatMap((line) =>
      line.row === null
        ? Array.from({ length: sheet.rowCount }, (_, row) => ({
            row,
            col: line.col,
          }))
        : Array.from({ length: sheet.columnCount }, (_, col) => ({
            row: line.row,
            col,
          })),
    );
    return cells.filter(
      ({ row, col }) => !contents.has(row * sheet.columnCount + col),
    );
  };

  /**
   * For a background color to color the empty cells of the selected rows or
   * columns, too: puts the elements there which it's the color of.
   *
   * @returns the selection with them
   */
  withCellsToColor = (appState: AppState, color: string): AppState => {
    const { focused: sheet } = this;
    const cells = isTransparent(color) ? [] : this.getSelectedEmptyCells();
    if (!sheet || !cells.length) {
      return appState;
    }
    return {
      ...appState,
      selectedElementIds: {
        ...appState.selectedElementIds,
        ...Object.fromEntries(
          this.insertTextCells(sheet, cells).map(({ id }) => [
            id,
            true as const,
          ]),
        ),
      },
    };
  };

  /** from the column to its place in the row as it's read, and back */
  private mirrorIfRTL = (sheet: Sheet, col: number) =>
    getLanguage().rtl ? sheet.columnCount - 1 - col : col;

  /**
   * The one cell of the focused spreadsheet that's selected, if any (rather
   * than an element in it). Of selected rows or columns, that's the first one of
   * where the selection started.
   */
  private get selectedCell(): SpreadsheetCellPosition | null {
    const { focused: sheet } = this;
    const { state, scene } = this.app;
    const { selectedSpreadsheetCell: selected } = state;
    if (!sheet || selected) {
      const first = isSpreadsheetLines(selected) ? selected[0] : selected;
      return (
        sheet &&
        first && {
          row: first.row ?? 0,
          col: first.col ?? this.mirrorIfRTL(sheet, 0),
        }
      );
    }
    const [cell, ...others] = scene
      .getSelectedElements(state)
      .map((element) =>
        isSpreadsheetTextCell(element, sheet)
          ? getSpreadsheetCell(sheet, element)
          : null,
      );
    return cell &&
      others.every((other) => other?.row === cell.row && other.col === cell.col)
      ? cell
      : null;
  }

  /**
   * The selection for what's done to a selected cell to be done to what's in
   * it, such as deleting or copying that
   */
  withSelectedCellContent = (appState: AppState): AppState => {
    const { focused: sheet } = this;
    const { selectedSpreadsheetCell } = appState;
    // (what's in rows or columns is selected already)
    return sheet &&
      selectedSpreadsheetCell &&
      !isSpreadsheetLines(selectedSpreadsheetCell)
      ? {
          ...appState,
          selectedElementIds: Object.fromEntries(
            this.getElementsInCell(sheet, selectedSpreadsheetCell).map(
              ({ id }) => [id, true as const],
            ),
          ),
        }
      : appState;
  };

  /**
   * Selects the cell after the selected one (or before it): the next one in the
   * row, and from its end the first one of the next row. Rows are read from the
   * right in right-to-left languages. The last cell (or the first) stays
   * selected.
   *
   * @returns whether there's a selected cell to go from
   */
  selectNextCell = (backwards = false): boolean => {
    const { focused: sheet, selectedCell } = this;
    if (!sheet || !selectedCell) {
      return false;
    }
    const { rowCount, columnCount } = sheet;
    const index =
      selectedCell.row * columnCount +
      this.mirrorIfRTL(sheet, selectedCell.col) +
      (backwards ? -1 : 1);
    if (index >= 0 && index < rowCount * columnCount) {
      this.selectAndRevealCell(sheet, {
        row: Math.floor(index / columnCount),
        col: this.mirrorIfRTL(sheet, index % columnCount),
      });
    }
    return true;
  };

  /**
   * Selects the cell next to the selected one, on the side the arrow key points
   * to (in right-to-left languages, too). At the edge of the spreadsheet, the
   * cell stays selected.
   *
   * @param extend select more of the rows or columns on that side instead, or
   *   less of them, if that's what's selected
   * @returns whether there's a selected cell to go from
   */
  selectCellInDirection = (arrowKey: string, extend = false): boolean => {
    const { focused: sheet, selectedCell, selectedLines } = this;
    if (!sheet || !selectedCell) {
      return false;
    }
    if (extend && selectedLines.length) {
      this.extendSelectedLines(sheet, selectedLines, arrowKey);
      return true;
    }
    let { row, col } = selectedCell;
    if (arrowKey === KEYS.ARROW_LEFT) {
      col--;
    } else if (arrowKey === KEYS.ARROW_RIGHT) {
      col++;
    } else if (arrowKey === KEYS.ARROW_UP) {
      row--;
    } else if (arrowKey === KEYS.ARROW_DOWN) {
      row++;
    }
    if (
      row >= 0 &&
      row < sheet.rowCount &&
      col >= 0 &&
      col < sheet.columnCount
    ) {
      this.selectAndRevealCell(sheet, { row, col });
    }
    return true;
  };

  /**
   * Selects the rows (columns) from the one the selection started at to one
   * further than it goes, on the side that the arrow key points to
   */
  private extendSelectedLines(
    sheet: Sheet,
    lines: readonly SpreadsheetLine[],
    arrowKey: string,
  ) {
    const type = getLineType(lines[0]);
    const start = getLineIndex(lines[0]);
    const last = getLineIndex(lines[lines.length - 1]);
    // (picked one by one, there's only the last picked one to go on from)
    const end = Math.abs(last - start) === lines.length - 1 ? last : start;
    const [backwards, forwards] =
      type === "row"
        ? [KEYS.ARROW_UP, KEYS.ARROW_DOWN]
        : [KEYS.ARROW_LEFT, KEYS.ARROW_RIGHT];
    const nextEnd =
      arrowKey === backwards ? end - 1 : arrowKey === forwards ? end + 1 : end;
    const count = type === "row" ? sheet.rowCount : sheet.columnCount;
    if (nextEnd !== end && nextEnd >= 0 && nextEnd < count) {
      this.selectLines(getLinesBetween(type, start, nextEnd));
      this.revealCell(
        sheet,
        type === "row"
          ? { row: nextEnd, col: this.mirrorIfRTL(sheet, 0) }
          : { row: 0, col: nextEnd },
      );
    }
  }

  /** selects the cell, scrolling to it if it's out of view */
  private selectAndRevealCell(sheet: Sheet, position: SpreadsheetCellPosition) {
    this.selectCell({ sheetId: sheet.id, ...position });
    this.revealCell(sheet, position);
  }

  private revealCell(sheet: Sheet, position: SpreadsheetCellPosition) {
    this.app.revealIfHidden([
      newElement({
        type: "rectangle",
        ...getSpreadsheetCellBox(
          sheet,
          position,
          this.app.scene.getNonDeletedElementsMap(),
        ),
      }),
    ]);
  }

  /**
   * The boxes of what's selected but for elements: a cell, or rows or columns.
   * Those next to each other are in one box.
   */
  getSelectedBoxes = (): SpreadsheetBox[] => {
    const { focused: sheet } = this;
    const { state, scene } = this.app;
    const { selectedSpreadsheetCell: selected } = state;
    if (!sheet || !selected) {
      return [];
    }
    const getBox = (cells: SpreadsheetCellPosition | SpreadsheetLine) =>
      getSpreadsheetCellBox(sheet, cells, scene.getNonDeletedElementsMap());
    if (!isSpreadsheetLines(selected)) {
      return [getBox(selected)];
    }
    const type = getLineType(selected[0]);
    const indexes = this.getSelectedLineIndexes(type).sort((a, b) => a - b);
    const ends = indexes.filter((index, i) => indexes[i + 1] !== index + 1);
    return indexes
      .filter((index, i) => indexes[i - 1] !== index - 1)
      .map((start, i) => {
        const first = getBox(getLine(type, start));
        const last = getBox(getLine(type, ends[i]));
        return {
          x: first.x,
          y: first.y,
          width: last.x + last.width - first.x,
          height: last.y + last.height - first.y,
        };
      });
  };

  /**
   * How many rows and columns a new spreadsheet has: fewer columns on a screen
   * too narrow for them, and for what's next to them (at a zoom of 100%, for
   * it not to depend on where the user happens to be)
   */
  get defaultSize() {
    const width = this.app.state.width - (KNOB_GAP + KNOB_SIZE) * 2;
    return {
      rowCount: 5,
      columnCount: clamp(Math.floor(width / SPREADSHEET_COLUMN_WIDTH), 1, 4),
    };
  }

  /** the middle of the view */
  private get viewCenter() {
    const { width, height, zoom, scrollX, scrollY } = this.app.state;
    return {
      x: width / 2 / zoom.value - scrollX,
      y: height / 2 / zoom.value - scrollY,
    };
  }

  private newSheet(
    rowCount: number,
    columnCount: number,
    center: Readonly<{ x: number; y: number }>,
  ) {
    const { state } = this.app;
    const sheet = newSpreadsheetElement({
      x: 0,
      y: 0,
      rowCount,
      columnCount,
      strokeColor: state.currentItemStrokeColor,
      strokeWidth: this.app.getCurrentItemStrokeWidth("spreadsheet"),
      strokeStyle: state.currentItemStrokeStyle,
      roughness: state.currentItemRoughness,
      roundness: this.app.getCurrentItemRoundness("spreadsheet"),
      opacity: state.currentItemOpacity,
    });
    return newElementWith(sheet, {
      x: center.x - sheet.width / 2,
      y: center.y - sheet.height / 2,
      frameId: this.app.getTopLayerFrameAtSceneCoords(center)?.id ?? null,
    });
  }

  /**
   * Inserts an empty spreadsheet in the middle of the view, selected, for the
   * selection tool to go on with
   */
  insert = (
    rowCount = this.defaultSize.rowCount,
    columnCount = this.defaultSize.columnCount,
  ) => {
    const sheet = this.newSheet(rowCount, columnCount, this.viewCenter);
    this.app.insertNewElement(sheet);
    this.selectInserted(sheet);
  };

  /**
   * Inserts a spreadsheet with the texts in its cells, selected as above
   *
   * @param rows all as long
   */
  insertTable = (
    rows: readonly (readonly string[])[],
    center: Readonly<{ x: number; y: number }> = this.viewCenter,
  ): Sheet => {
    const { sheet, elements } = this.createTable(rows, center);
    this.app.insertNewElements(elements);
    this.selectInserted(sheet);
    return sheet;
  };

  private selectInserted(sheet: Sheet) {
    this.app.store.scheduleCapture();
    this.app.setActiveTool(
      { type: this.app.state.preferredSelectionTool.type },
      { keepSelection: true },
    );
    // (ending the editing of another one, or of a group)
    this.app.selection.clear();
    this.app.selection.select(sheet.id);
  }

  /**
   * A spreadsheet with the texts in its cells, as if they'd been typed there,
   * laid out around the point: all its elements, not in the scene yet.
   *
   * @param rows all as long
   */
  createTable = (
    rows: readonly (readonly string[])[],
    center: Readonly<{ x: number; y: number }> = this.viewCenter,
  ): { sheet: Sheet; elements: NonDeletedExcalidrawElement[] } => {
    const { state, renderEnvironment } = this.app;
    const sheet = this.newSheet(rows.length, rows[0].length, center);
    const cells = rows.flatMap((texts, row) =>
      texts.flatMap((text, col) => (text ? [{ row, col, text }] : [])),
    );
    const scene = new Scene([sheet], { skipValidation: true });
    const labels: NonDeleted<ExcalidrawTextElementWithContainer>[] = [];
    const contents = this.insertTextCells(
      sheet,
      cells.map(({ row, col }) => ({ row, col })),
      scene,
    ).flatMap((container, index) => {
      const label = newTextElement({
        x: container.x + container.width / 2,
        y: container.y + container.height / 2,
        text: cells[index].text,
        strokeColor: state.currentItemStrokeColor,
        backgroundColor: state.currentItemBackgroundColor,
        fillStyle: state.currentItemFillStyle,
        strokeWidth: this.app.getCurrentItemStrokeWidth("text"),
        strokeStyle: state.currentItemStrokeStyle,
        roughness: state.currentItemRoughness,
        opacity: state.currentItemOpacity,
        fontSize: state.currentItemFontSize,
        fontFamily: state.currentItemFontFamily,
        textAlign: TEXT_ALIGN.CENTER,
        verticalAlign: VERTICAL_ALIGN.MIDDLE,
        containerId: container.id,
        groupIds: container.groupIds,
        frameId: container.frameId,
        renderEnvironment,
      }) as NonDeleted<ExcalidrawTextElementWithContainer>;
      labels.push(label);
      scene.mutateElement(container, {
        boundElements: [{ type: "text", id: label.id }],
      });
      return [container, label];
    });
    scene.replaceAllElements([sheet, ...contents], { skipValidation: true });

    for (const label of labels) {
      fitSpreadsheetText(label, sheet, scene, { renderEnvironment });
    }
    updateSpreadsheetLayout(sheet, scene, {
      renderEnvironment,
      anchor: { x: 0.5, y: 0.5 },
    });
    return { sheet, elements: [sheet, ...contents] };
  };

  /**
   * On a double-click of a spreadsheet, focuses it, and edits the text of the
   * cell it's over, if any (it's over none on the outside of the frame).
   *
   * An empty cell will do, unless something behind it is hit.
   *
   * @returns whether the double-click has been handled
   */
  handleDoubleClick = (sceneX: number, sceneY: number): boolean => {
    const at = { x: sceneX, y: sceneY };
    const hitElement = this.app.getElementAtPosition(sceneX, sceneY);
    const sheet = this.focused;
    const position = sheet && this.getCellAtPosition(sheet, at);

    const sheetToFocus = hitElement
      ? this.getSheetOfHitElement(hitElement)
      : !position && this.getSheetAtPosition(at);
    if (sheetToFocus && sheetToFocus.id !== sheet?.id) {
      // (captured on its own, and focused for the text to be edited in it)
      flushSync(() => this.focus(sheetToFocus));
      const cell = this.getCellAtPosition(sheetToFocus, at);
      if (cell) {
        this.editCell(sheetToFocus, cell);
      }
      return true;
    }

    // (what's in the cell is edited as it is elsewhere, if hit)
    if (!position || hitElement) {
      return false;
    }

    this.editCell(sheet, position);
    return true;
  };

  /**
   * Edits the text of the selected cell (the first one of rows or columns),
   * unless it's selected as the container of its text is, which is edited as
   * any other
   *
   * @returns whether there's such a cell
   */
  editSelectedCell = (): boolean => {
    const { focused, selectedCell } = this;
    if (!focused || !selectedCell || !this.app.state.selectedSpreadsheetCell) {
      return false;
    }
    this.editCell(focused, selectedCell);
    return true;
  };

  /** edits the text of a cell of the focused spreadsheet */
  private editCell(sheet: Sheet, position: SpreadsheetCellPosition) {
    const inCell = this.getElementsInCell(sheet, position);
    const textCell = inCell.find((element) =>
      isSpreadsheetTextCell(element, sheet),
    );
    if (textCell) {
      this.editTextCell(textCell);
    } else if (!inCell.length) {
      this.editTextCell(this.insertTextCells(sheet, [position])[0]);
    } else {
      // nothing to type in next to what else there is in the cell: go on to
      // that
      this.app.selection.select(inCell);
    }
  }

  /**
   * The text cells of all spreadsheets, and their texts: with no outline of
   * their own, they don't get as sloppy or round as their spreadsheet, which
   * they're selected with
   */
  getTextCellIds = (): ReadonlySet<ExcalidrawElement["id"]> => {
    const { scene } = this.app;
    const elementsMap = scene.getNonDeletedElementsMap();
    return new Set(
      scene
        .getNonDeletedElements()
        .filter(isSpreadsheetElement)
        .flatMap((sheet) =>
          getSpreadsheetCells(sheet, elementsMap)
            .map(({ id }) => elementsMap.get(id)!)
            .filter((element) => isSpreadsheetTextCell(element, sheet))
            .flatMap((element) => [element.id, getBoundTextElementId(element)])
            .filter((id) => id !== null),
        ),
    );
  };

  private insertTextCells(
    sheet: Sheet,
    positions: readonly SpreadsheetCellPosition[],
    scene = this.app.scene,
  ) {
    const elementsMap = scene.getNonDeletedElementsMap();
    const elements = positions.map((position) =>
      newElement({
        type: "rectangle",
        ...getSpreadsheetCellBox(sheet, position, elementsMap),
        groupIds: sheet.groupIds,
        frameId: sheet.frameId,
        // the grid is what's drawn around it
        strokeColor: "transparent",
        backgroundColor: "transparent",
        fillStyle: "solid",
        // (these stay that way, for its color to fill the cell: see
        // `getTextCellIds()`)
        roughness: 0,
        roundness: null,
        opacity: sheet.opacity,
      }),
    );
    scene.insertElementsAtIndex(
      elements,
      this.getInsertionIndex(sheet, scene.getElementsIncludingDeleted()),
    );
    scene.mutateElement(sheet, {
      boundElements: [
        ...(sheet.boundElements ?? []),
        ...elements.map(({ id }, index) => ({
          type: "cell" as const,
          id,
          ...positions[index],
        })),
      ],
    });
    return elements;
  }

  private editTextCell(element: NonDeletedExcalidrawElement) {
    if (element.type !== "rectangle") {
      return;
    }
    this.app.text.startTextEditing({
      sceneX: element.x + element.width / 2,
      sceneY: element.y + element.height / 2,
      container: element,
    });
  }

  /**
   * Once a cell's text has been edited: there's no element for a cell with
   * nothing in it.
   */
  removeTextCellIfEmpty = (containerId: ExcalidrawElement["id"] | null) => {
    const { scene } = this.app;
    const elementsMap = scene.getNonDeletedElementsMap();
    const element = containerId && elementsMap.get(containerId);
    const sheet = element && getSpreadsheetOfElement(element, elementsMap);
    if (sheet && isEmptySpreadsheetTextCell(element, sheet, elementsMap)) {
      this.removeCells(sheet, [element]);
    }
  };

  /**
   * Removes the elements, and their texts, with the cells they're in.
   *
   * @returns the ids of all that's been removed
   */
  private removeCells(sheet: Sheet, elements: readonly ExcalidrawElement[]) {
    const { scene } = this.app;
    const removedIds: ReadonlySet<ExcalidrawElement["id"] | null> = new Set(
      elements.flatMap((element) => [
        element.id,
        getBoundTextElementId(element),
      ]),
    );
    scene.mutateElement(sheet, {
      boundElements: sheet.boundElements?.filter(
        ({ id }) => !removedIds.has(id),
      ),
    });
    const nextElements = scene
      .getElementsIncludingDeleted()
      .map((element) =>
        removedIds.has(element.id)
          ? newElementWith(element, { isDeleted: true })
          : element,
      );
    fixBindingsAfterDeletion(
      nextElements,
      nextElements.filter(({ id }) => removedIds.has(id)),
    );
    scene.replaceAllElements(nextElements);
    return removedIds;
  }

  /**
   * Lays out the spreadsheets among the elements while they're being resized:
   * the cells have been scaled, and so has what's in them, each on its own.
   */
  handleResize = (
    elements: readonly NonDeletedExcalidrawElement[],
    handle: TransformHandleType,
    fromCenter: boolean,
  ) => {
    // the side opposite of the handle stays where it is
    const getAnchor = (start: string, end: string) =>
      fromCenter || handle.includes(start) === handle.includes(end)
        ? 0.5
        : handle.includes(start)
        ? 1
        : 0;
    for (const sheet of elements) {
      if (isSpreadsheetElement(sheet)) {
        updateSpreadsheetLayout(sheet, this.app.scene, {
          renderEnvironment: this.app.renderEnvironment,
          anchor: { x: getAnchor("w", "e"), y: getAnchor("n", "s") },
        });
      }
    }
  };

  /**
   * Settles what a user's change, about to be captured, means for the
   * spreadsheets: what's been added to or dropped on the focused one goes in the
   * cell it's over (or out of the spreadsheet), and those with changed content
   * are laid out. It's all captured along with the change.
   *
   * Not for remote changes, nor in the middle of a gesture. Nor for a scene that
   * has been opened: it's been laid out where it was saved, and its fonts may not
   * be in yet to measure its text by.
   */
  settle = () => {
    const { store, scene, state } = this.app;
    const { dropPoint, isSceneOpened } = this;
    this.dropPoint = null;
    this.isSceneOpened = false;
    if (
      isSceneOpened ||
      !store.isCaptureScheduled ||
      state.newElement ||
      state.multiElement ||
      state.editingTextElement ||
      state.selectedElementsAreBeingDragged ||
      state.isResizing ||
      state.isRotating ||
      state.isCropping ||
      !scene.getNonDeletedElements().some(isSpreadsheetElement)
    ) {
      return;
    }
    // so that remote changes aren't taken for the user's
    store.flushMicroActions();

    const previous = store.snapshot.elements;
    const changed = scene.getElementsIncludingDeleted().filter((element) => {
      const prev = previous.get(element.id);
      return (
        !prev ||
        prev.version !== element.version ||
        prev.versionNonce !== element.versionNonce
      );
    });
    if (!changed.length) {
      return;
    }
    const changedIds = new Set(changed.map(({ id }) => id));

    const sheet = this.focused;
    if (sheet && isSpreadsheetLines(state.selectedSpreadsheetCell)) {
      // cells that were only colored, and aren't any more: the rows or columns
      // stay selected without them
      const emptied = changed.filter(
        (element) =>
          !element.isDeleted &&
          isEmptySpreadsheetTextCell(
            element,
            sheet,
            scene.getNonDeletedElementsMap(),
          ),
      );
      if (emptied.length) {
        this.removeCells(sheet, emptied);
      }
    }
    if (sheet) {
      this.updateCells(
        sheet,
        scene.getNonDeletedElements().filter((element) => {
          if (
            isElementInGroup(element, getSpreadsheetGroupId(sheet)!) &&
            !isBoundToContainer(element) &&
            canBeInSpreadsheetCell(element) &&
            !getSpreadsheetCell(sheet, element)
          ) {
            // just added, or its cell got lost: someone else put something in
            // another one at the same time
            return true;
          }
          const prev = previous.get(element.id);
          return (
            changedIds.has(element.id) &&
            (!prev ||
              prev.isDeleted ||
              // only what's dropped goes in another cell: whatever else has
              // changed its position, the layout puts it back in its own.
              // (Nor does what moved with it, such as arrows bound to it.)
              (!!dropPoint &&
                state.selectedElementIds[element.id] &&
                (prev.x !== element.x || prev.y !== element.y)))
          );
        }),
        dropPoint,
      );
    }

    const { renderEnvironment } = this.app;
    const elementsMap = scene.getNonDeletedElementsMap();
    for (const id of changedIds) {
      const label = elementsMap.get(id);
      const prev = previous.get(id);
      if (
        label &&
        isBoundToContainer(label) &&
        !(
          prev &&
          isTextElement(prev) &&
          prev.originalText === label.originalText
        )
      ) {
        const container = getContainerElement(label, elementsMap);
        const cellSheet =
          container && getSpreadsheetOfElement(container, elementsMap);
        if (
          cellSheet &&
          isSpreadsheetTextCell(container, cellSheet) &&
          // (what's come with its spreadsheet, as a copy of one does, is as
          // large as it's been made there)
          previous.has(cellSheet.id)
        ) {
          fitSpreadsheetText(label, cellSheet, scene, {
            previousHeight: prev?.height,
            renderEnvironment,
          });
        }
      }
    }

    for (const changedSheet of getSpreadsheetsOfElements(
      sheet ? [...changed, sheet] : changed,
      elementsMap,
    )) {
      updateSpreadsheetLayout(changedSheet, scene, { renderEnvironment });
      this.app.fonts.repairSpreadsheetOnFontLoad(changedSheet);
    }

    if (sheet) {
      // (last, for their ends to be where the elements have been laid out)
      const previousSheet = previous.get(sheet.id);
      this.unbindArrowsBetweenCells(
        sheet,
        changedIds,
        isSpreadsheetElement(previousSheet) ? previousSheet : null,
      );
    }
  };

  /**
   * Frees the ends of the arrows that are bound to something in another cell
   * than the arrow is, or than its other end: it stays with that, and not with
   * what's been moved.
   */
  private unbindArrowsBetweenCells(
    sheet: Sheet,
    ids: ReadonlySet<ExcalidrawElement["id"]>,
    previousSheet: ExcalidrawSpreadsheetElement | null,
  ) {
    const { scene } = this.app;
    const elementsMap = scene.getNonDeletedElementsMap();
    for (const id of ids) {
      const arrow = elementsMap.get(id);
      if (!isArrowElement(arrow)) {
        continue;
      }
      const ends = (["start", "end"] as const).flatMap((startOrEnd) => {
        const binding =
          startOrEnd === "start" ? arrow.startBinding : arrow.endBinding;
        const element = binding && elementsMap.get(binding.elementId);
        const cell = element && getSpreadsheetCell(sheet, element);
        if (!cell) {
          return [];
        }
        const previousCell =
          previousSheet && getSpreadsheetCell(previousSheet, element);
        const isMoved =
          !previousCell || !isSameSpreadsheetCell(previousCell, cell);
        return [{ startOrEnd, cell, isMoved }];
      });
      const cell =
        getSpreadsheetCell(sheet, arrow) ??
        (ends.find(({ isMoved }) => !isMoved) ?? ends[0])?.cell;
      for (const end of ends) {
        if (!isSameSpreadsheetCell(end.cell, cell)) {
          unbindBindingElement(arrow, end.startOrEnd, scene);
        }
      }
    }
  }

  /**
   * Puts the elements in the cells they're over, or out of the spreadsheet.
   *
   * What's been dragged is over the cell the pointer is (as with frames), or
   * else, and if there's more of it, each is over the cell its center is.
   */
  private updateCells(
    sheet: Sheet,
    moved: readonly NonDeletedExcalidrawElement[],
    dropPoint: { x: number; y: number } | null,
  ) {
    const { scene } = this.app;
    const elementsMap = scene.getNonDeletedElementsMap();
    // what's grouped goes in one cell, or none, as a whole
    const units = new Map<string, NonDeletedExcalidrawElement[]>();
    for (const element of moved) {
      if (isBoundToContainer(element)) {
        continue;
      }
      const cell = getSpreadsheetCell(sheet, element);
      if (cell && isSpreadsheetTextCell(element, sheet)) {
        // still at the top left of its cell: it only grew, with its text
        const box = getSpreadsheetCellBox(sheet, cell, elementsMap);
        if (element.x === box.x && element.y === box.y) {
          continue;
        }
      }
      const groupId = getGroupIdsWithoutSpreadsheet(element, sheet).at(-1);
      const key = groupId ?? element.id;
      if (!units.has(key)) {
        units.set(
          key,
          scene
            .getNonDeletedElements()
            .filter(
              (el) =>
                !isBoundToContainer(el) &&
                (groupId ? el.groupIds.includes(groupId) : el.id === key),
            ),
        );
      }
    }

    const cells = new Map<ExcalidrawElement["id"], SpreadsheetCell | null>();
    for (const unit of units.values()) {
      if (!unit.length || !unit.every(canBeInSpreadsheetCell)) {
        continue;
      }
      const [x1, y1, x2, y2] = getCommonBounds(unit, elementsMap);
      const position = this.getCellAtPosition(
        sheet,
        dropPoint && units.size === 1
          ? dropPoint
          : { x: (x1 + x2) / 2, y: (y1 + y2) / 2 },
      );
      if (
        !position &&
        !unit.some((element) =>
          isElementInGroup(element, getSpreadsheetGroupId(sheet)!),
        )
      ) {
        continue;
      }
      const wasInCell = unit.some((element) =>
        getSpreadsheetCell(sheet, element),
      );
      const members: ExcalidrawElement[] = [];
      for (const element of unit) {
        const groupIds = [
          ...getGroupIdsWithoutSpreadsheet(element, sheet),
          ...(position ? sheet.groupIds : []),
        ];
        const frameId = position ? sheet.frameId : element.frameId;
        scene.mutateElement(element, { groupIds, frameId });
        members.push(element);
        const label = getBoundTextElement(element, elementsMap);
        if (label) {
          scene.mutateElement(label, { groupIds, frameId });
          members.push(label);
        }
        cells.set(
          element.id,
          position && { type: "cell", id: element.id, ...position },
        );
      }
      if (position && !wasInCell) {
        fitSpreadsheetUnit(unit, sheet, scene, this.app.renderEnvironment);
      }
      if (!position || !wasInCell) {
        this.moveAbove(sheet, members);
      }
    }
    if (cells.size) {
      // (last, for all to be put in the cells there were: see
      // `getSpreadsheetGrid()`)
      scene.mutateElement(sheet, {
        boundElements: [
          ...(sheet.boundElements ?? []).filter(({ id }) => !cells.has(id)),
          ...Array.from(cells.values()).filter((cell) => cell !== null),
        ],
      });
    }
  }

  /** moves the elements right above the spreadsheet and what's in its cells */
  private moveAbove(sheet: Sheet, elements: readonly ExcalidrawElement[]) {
    const { scene } = this.app;
    const moved = arrayToMap(elements);
    const others = scene
      .getElementsIncludingDeleted()
      .filter((element) => !moved.has(element.id));
    const nextElements: ExcalidrawElement[] = others.slice();
    nextElements.splice(this.getInsertionIndex(sheet, others), 0, ...elements);
    scene.replaceAllElements(syncMovedIndices(nextElements, moved));
  }

  /** the index above the spreadsheet and what's in its cells */
  private getInsertionIndex(
    sheet: Sheet,
    elements: readonly ExcalidrawElement[],
  ) {
    const groupId = getSpreadsheetGroupId(sheet);
    return (
      elements.findLastIndex(
        (element) =>
          element.id === sheet.id ||
          (!!groupId && element.groupIds.includes(groupId)),
      ) + 1
    );
  }
}
