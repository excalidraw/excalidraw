import { flushSync } from "react-dom";

import { KEYS, arrayToMap, isTransparent, randomId } from "@excalidraw/common";
import {
  SPREADSHEET_MAX_CELLS,
  canBeInSpreadsheetCell,
  fitSpreadsheetText,
  fitSpreadsheetUnit,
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
  isBoundToContainer,
  isElementInGroup,
  isEmptySpreadsheetTextCell,
  isSpreadsheetElement,
  isSpreadsheetLine,
  isSpreadsheetTextCell,
  isTextElement,
  newElement,
  newElementWith,
  newSpreadsheetElement,
  syncMovedIndices,
  updateSpreadsheetLayout,
} from "@excalidraw/element";

import type {
  SpreadsheetBox,
  SpreadsheetCellPosition,
  SpreadsheetLine,
  TransformHandleType,
} from "@excalidraw/element";
import type {
  ExcalidrawElement,
  ExcalidrawSpreadsheetElement,
  NonDeleted,
  NonDeletedExcalidrawElement,
  PointerType,
  SpreadsheetCell,
} from "@excalidraw/element/types";

import { isSelectionLikeTool } from "../appState";
import { getLanguage } from "../i18n";

import type React from "react";
import type { AppState, PointerDownState } from "../types";
import type App from "./App";

type Sheet = NonDeleted<ExcalidrawSpreadsheetElement>;

/** what's pressed to select a row or column: a small cell at the start of it */
type Knob = SpreadsheetLine & { box: SpreadsheetBox };

/** what's pressed to add a row or column: like a knob, after the last of them */
type AddButton = { type: "row" | "column"; box: SpreadsheetBox };

/** how thick the knobs are (px) */
const KNOB_SIZE = 14;
/** from the spreadsheet to its knobs (px): room for its transform handles */
const KNOB_GAP = 10;
/** how much further out a touch still presses a knob (px) */
const KNOB_TOUCH_MARGIN = 12;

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
 * With a row or column selected (by its knob), so are the elements in it, and
 * what's done to these is done to all of its cells: the empty ones get an
 * element once there's something to have it for, such as a color.
 */
export class AppSpreadsheet {
  constructor(private app: App) {}

  /** where the selection has just been dragged to, until that's settled */
  dropPoint: { x: number; y: number } | null = null;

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

  /** what's in the cell (or the row or column), but for bound text */
  private getElementsInCell = (
    sheet: Sheet,
    { row, col }: SpreadsheetCellPosition | SpreadsheetLine,
  ) => {
    const elementsMap = this.app.scene.getNonDeletedElementsMap();
    return getSpreadsheetCells(sheet, elementsMap)
      .filter(
        (cell) =>
          (row === null || cell.row === row) &&
          (col === null || cell.col === col),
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
    return (
      !!position && (position.row !== cell.row || position.col !== cell.col)
    );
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

  /** how thick the knobs are, the x of those of rows, and the y of columns' */
  private getKnobPlacement = (sheet: Sheet) => {
    const zoom = this.app.state.zoom.value;
    const size = KNOB_SIZE / zoom;
    const gap = KNOB_GAP / zoom;
    return {
      size,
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
   * The buttons that add a row or column, right after the knob of the last one
   * (on the left for columns in right-to-left languages). There's none for what
   * would be more cells than there can be.
   */
  getAddButtons = (): AddButton[] => {
    const sheet = this.sheetWithKnobs;
    if (!sheet) {
      return [];
    }
    const { rowCount, columnCount } = sheet;
    const { size, x, y } = this.getKnobPlacement(sheet);
    const buttons: AddButton[] = [];
    if ((rowCount + 1) * columnCount <= SPREADSHEET_MAX_CELLS) {
      buttons.push({
        type: "row",
        box: { x, y: sheet.y + sheet.height, width: size, height: size },
      });
    }
    if (rowCount * (columnCount + 1) <= SPREADSHEET_MAX_CELLS) {
      buttons.push({
        type: "column",
        box: {
          x: getLanguage().rtl ? sheet.x - size : sheet.x + sheet.width,
          y,
          width: size,
          height: size,
        },
      });
    }
    return buttons;
  };

  /**
   * What the button the point is over adds, if any.
   *
   * To be checked before the transform handles: a touch presses these from
   * further away, which is where the buttons are.
   */
  getAddButtonAt = (
    { x, y }: Readonly<{ x: number; y: number }>,
    pointerType: PointerType = "mouse",
  ): AddButton["type"] | null => {
    // (on the sides that face neither the spreadsheet nor a knob)
    const margin =
      pointerType === "touch"
        ? KNOB_TOUCH_MARGIN / this.app.state.zoom.value
        : 0;
    const isRTL = getLanguage().rtl;
    const button = this.getAddButtons().find(({ type, box }) => {
      const isOfRow = type === "row";
      const isOnLeft = isOfRow !== isRTL;
      return (
        x >= box.x - (isOnLeft ? margin : 0) &&
        x < box.x + box.width + (isOnLeft ? 0 : margin) &&
        y >= box.y - (isOfRow ? 0 : margin) &&
        y < box.y + box.height + (isOfRow ? margin : 0)
      );
    });
    return button?.type ?? null;
  };

  /** whether the point is over a knob, or a button that adds a row or column */
  isOverKnob = (
    at: Readonly<{ x: number; y: number }>,
    pointerType?: PointerType,
  ) =>
    !!this.getAddButtonAt(at, pointerType) ||
    !!this.getLineOfKnobAt(at, pointerType);

  /**
   * Adds an empty row or column after the last one. What's selected stays
   * selected.
   */
  addLine = (type: AddButton["type"]) => {
    const sheet = this.sheetWithKnobs;
    if (!sheet) {
      return;
    }
    const { scene, state, store, renderEnvironment } = this.app;
    // columns are counted from the left, which is where the last one is in
    // right-to-left languages
    const isAddedFirst = type === "column" && !!getLanguage().rtl;
    if (type === "row") {
      scene.mutateElement(sheet, { rowCount: sheet.rowCount + 1 });
    } else {
      scene.mutateElement(sheet, {
        columnCount: sheet.columnCount + 1,
        ...(isAddedFirst && {
          boundElements: sheet.boundElements?.map((bound) =>
            bound.type === "cell" ? { ...bound, col: bound.col + 1 } : bound,
          ),
        }),
      });
    }
    const { selectedSpreadsheetCell: selected } = state;
    if (isAddedFirst && selected && selected.col !== null) {
      this.app.setState({
        selectedSpreadsheetCell: { ...selected, col: selected.col + 1 },
      });
    }
    updateSpreadsheetLayout(sheet, scene, {
      renderEnvironment,
      // (the side opposite of what's added stays where it is)
      anchor: { x: isAddedFirst ? 1 : 0, y: 0 },
    });
    store.scheduleCapture();
  };

  /**
   * What's selected along with the row or column: the elements in it, but for
   * locked ones, which aren't to be changed
   */
  private getElementsInLine = (sheet: Sheet, line: SpreadsheetLine) =>
    this.getElementsInCell(sheet, line).filter((element) => !element.locked);

  /** selects a row or column, focusing the spreadsheet it's (a knob) of */
  selectLine = (line: SpreadsheetLine) => {
    const sheet = this.sheetWithKnobs;
    if (sheet) {
      this.focus(sheet);
      this.selectElementsInLine(sheet, line);
      this.app.store.scheduleCapture();
    }
  };

  private selectElementsInLine(sheet: Sheet, line: SpreadsheetLine) {
    this.app.selection.select(this.getElementsInLine(sheet, line));
    this.app.setState({
      selectedSpreadsheetCell: line,
      // (that's for elements selected on their own)
      selectedLinearElement: null,
      showHyperlinkPopup: false,
    });
  }

  /**
   * Once the selection, or what's in the cells, has changed: a cell is selected
   * instead of elements, and a row or column along with those in it, only while
   * its spreadsheet is edited.
   */
  syncSelection = (prevState: AppState) => {
    const { state, scene } = this.app;
    const { selectedSpreadsheetCell: selected, selectedElementIds } = state;
    if (!selected) {
      return;
    }
    const { focused: sheet } = this;
    const isNew = prevState.selectedSpreadsheetCell !== selected;
    let isLeft =
      // (it may have been selected along with the spreadsheet being focused)
      (!isNew && prevState.editingGroupId !== state.editingGroupId) ||
      // it's gone, e.g. since adding its row or column has been undone
      (!!sheet &&
        ((selected.row ?? 0) >= sheet.rowCount ||
          (selected.col ?? 0) >= sheet.columnCount));

    if (!isSpreadsheetLine(selected)) {
      isLeft ||= Object.keys(selectedElementIds).length > 0;
    } else if (!isLeft) {
      const elements = sheet ? this.getElementsInLine(sheet, selected) : [];
      const inLine = arrayToMap(elements);
      const isPartlySelected = elements.some(
        ({ id }) => !selectedElementIds[id],
      );
      isLeft =
        !sheet ||
        scene
          .getSelectedElements(state)
          .some(
            (element) =>
              !inLine.has(
                isBoundToContainer(element) ? element.containerId : element.id,
              ),
          ) ||
        (isPartlySelected &&
          !isNew &&
          prevState.selectedElementIds !== selectedElementIds);
      if (!isLeft && sheet && isPartlySelected) {
        // there's more in it now, e.g. from someone else
        this.selectElementsInLine(sheet, selected);
      }
    }
    if (isLeft) {
      this.app.setState({ selectedSpreadsheetCell: null });
    }
  };

  /** the cells with nothing in them of the selected row or column, if any */
  getSelectedEmptyCells = (): SpreadsheetCellPosition[] => {
    const { sheetWithKnobs: sheet } = this;
    const { selectedSpreadsheetCell: line } = this.app.state;
    if (!sheet || !isSpreadsheetLine(line)) {
      return [];
    }
    const contents = getSpreadsheetContents(
      sheet,
      this.app.scene.getNonDeletedElementsMap(),
    );
    const cells =
      line.row === null
        ? Array.from({ length: sheet.rowCount }, (_, row) => ({
            row,
            col: line.col,
          }))
        : Array.from({ length: sheet.columnCount }, (_, col) => ({
            row: line.row,
            col,
          }));
    return cells.filter(
      ({ row, col }) => !contents.has(row * sheet.columnCount + col),
    );
  };

  /**
   * For a background color to color the empty cells of the selected row or
   * column, too: puts the elements there which it's the color of.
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
   * than an element in it). Of a selected row or column, that's the first.
   */
  private get selectedCell(): SpreadsheetCellPosition | null {
    const { focused: sheet } = this;
    const { state, scene } = this.app;
    if (!sheet || state.selectedSpreadsheetCell) {
      return (
        sheet &&
        state.selectedSpreadsheetCell && {
          row: state.selectedSpreadsheetCell.row ?? 0,
          col: state.selectedSpreadsheetCell.col ?? this.mirrorIfRTL(sheet, 0),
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
    // (what's in a row or column is selected already)
    return sheet &&
      selectedSpreadsheetCell &&
      !isSpreadsheetLine(selectedSpreadsheetCell)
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
   * @returns whether there's a selected cell to go from
   */
  selectCellInDirection = (arrowKey: string): boolean => {
    const { focused: sheet, selectedCell } = this;
    if (!sheet || !selectedCell) {
      return false;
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

  /** selects the cell, scrolling to it if it's out of view */
  private selectAndRevealCell(sheet: Sheet, position: SpreadsheetCellPosition) {
    this.selectCell({ sheetId: sheet.id, ...position });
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

  /** inserts an empty spreadsheet in the middle of the view */
  insert = (rowCount: number, columnCount: number) => {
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
    const center = {
      x: state.width / 2 / state.zoom.value - state.scrollX,
      y: state.height / 2 / state.zoom.value - state.scrollY,
    };
    this.app.insertNewElement(
      newElementWith(sheet, {
        x: center.x - sheet.width / 2,
        y: center.y - sheet.height / 2,
        frameId: this.app.getTopLayerFrameAtSceneCoords(center)?.id ?? null,
      }),
    );
    this.app.store.scheduleCapture();
    this.app.selection.select(sheet.id);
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
   * Edits the text of the selected cell (the first one of a row or column),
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
  ) {
    const { scene } = this.app;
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

  private removeCells(sheet: Sheet, elements: readonly ExcalidrawElement[]) {
    const { scene } = this.app;
    const removed = arrayToMap(elements);
    scene.mutateElement(sheet, {
      boundElements: sheet.boundElements?.filter(({ id }) => !removed.has(id)),
    });
    scene.replaceAllElements(
      scene
        .getElementsIncludingDeleted()
        .map((element) =>
          removed.has(element.id)
            ? newElementWith(element, { isDeleted: true })
            : element,
        ),
    );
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
   * spreadsheets: what's been added to or moved within the focused one goes in
   * the cell it's over (or out of the spreadsheet), and those with changed
   * content are laid out. It's all captured along with the change.
   *
   * Not for remote changes, nor in the middle of a gesture.
   */
  settle = () => {
    const { store, scene, state } = this.app;
    const { dropPoint } = this;
    this.dropPoint = null;
    if (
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
    if (sheet && isSpreadsheetLine(state.selectedSpreadsheetCell)) {
      // cells that were only colored, and aren't any more: the row or column
      // stays selected without them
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
              // (not what moved with it, such as arrows bound to it,
              // or what's been resized in its cell)
              (state.selectedElementIds[element.id] &&
                (prev.x !== element.x || prev.y !== element.y) &&
                prev.width === element.width &&
                prev.height === element.height))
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
        if (cellSheet && isSpreadsheetTextCell(container, cellSheet)) {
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
    }
  };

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
