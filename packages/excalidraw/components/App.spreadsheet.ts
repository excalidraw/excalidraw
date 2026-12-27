import { arrayToMap, randomId } from "@excalidraw/common";
import {
  canBeInSpreadsheetCell,
  fitSpreadsheetText,
  fitSpreadsheetUnit,
  getBoundTextElement,
  getCommonBounds,
  getContainerElement,
  getGroupIdsWithoutSpreadsheet,
  getSpreadsheetCell,
  getSpreadsheetCellAtPosition,
  getSpreadsheetCellBox,
  getSpreadsheetCells,
  getSpreadsheetGroupId,
  getSpreadsheetOfElement,
  getSpreadsheetOfGroup,
  getSpreadsheetsOfElements,
  isBoundToContainer,
  isElementInGroup,
  isEmptySpreadsheetTextCell,
  isSpreadsheetElement,
  isSpreadsheetTextCell,
  isTextElement,
  newElement,
  newElementWith,
  newSpreadsheetElement,
  syncMovedIndices,
  updateSpreadsheetLayout,
} from "@excalidraw/element";

import type {
  SpreadsheetCellPosition,
  TransformHandleType,
} from "@excalidraw/element";
import type {
  ExcalidrawElement,
  ExcalidrawSpreadsheetElement,
  NonDeleted,
  NonDeletedExcalidrawElement,
  SpreadsheetCell,
} from "@excalidraw/element/types";

import type App from "./App";

type Sheet = NonDeleted<ExcalidrawSpreadsheetElement>;

/**
 * Spreadsheets: a grid, and elements in its cells. The two are a group, so
 * that they're selected, moved, copied etc. as one, and the spreadsheet is
 * edited as a group is: double-clicking it focuses it (it's the edited group),
 * and what's added to it, or dragged over it, from then on goes in its cells.
 * What's dropped on it otherwise only lies there.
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
   * On a double-click of a spreadsheet, focuses it, as any group — its group
   * has no other member while it's empty, for which it wouldn't be otherwise.
   * On one of a cell while it's focused, edits the cell's text.
   *
   * An empty cell will do for either, unless something behind it is hit.
   *
   * @returns whether the double-click has been handled
   */
  handleDoubleClick = (sceneX: number, sceneY: number): boolean => {
    const at = { x: sceneX, y: sceneY };
    const hitElement = this.app.getElementAtPosition(sceneX, sceneY);
    const sheet = this.focused;
    const position = sheet && this.getCellAtPosition(sheet, at);

    const sheetToFocus =
      hitElement || position ? hitElement : this.getSheetAtPosition(at);
    if (isSpreadsheetElement(sheetToFocus)) {
      const groupId = getSpreadsheetGroupId(sheetToFocus) ?? randomId();
      if (!sheetToFocus.groupIds.length) {
        this.app.scene.mutateElement(sheetToFocus, { groupIds: [groupId] });
      }
      this.app.store.scheduleCapture();
      this.app.setState({
        editingGroupId: groupId,
        selectedGroupIds: {},
        selectedElementIds: {},
      });
      return true;
    }

    // (what's in the cell is edited as it is elsewhere, if hit)
    if (!position || hitElement) {
      return false;
    }

    const elementsMap = this.app.scene.getNonDeletedElementsMap();
    const inCell = getSpreadsheetCells(sheet, elementsMap)
      .filter(({ row, col }) => row === position.row && col === position.col)
      .map(({ id }) => elementsMap.get(id)!);
    const textCell = inCell.find((element) =>
      isSpreadsheetTextCell(element, sheet),
    );
    if (textCell) {
      this.editTextCell(textCell);
    } else if (!inCell.length) {
      this.editTextCell(this.insertTextCell(sheet, position));
    }
    // (nothing to type in next to what else there may be in the cell)
    return true;
  };

  private insertTextCell(sheet: Sheet, position: SpreadsheetCellPosition) {
    const { scene } = this.app;
    const element = newElement({
      type: "rectangle",
      ...getSpreadsheetCellBox(
        sheet,
        position,
        scene.getNonDeletedElementsMap(),
      ),
      groupIds: sheet.groupIds,
      frameId: sheet.frameId,
      // the grid is what's drawn around it
      strokeColor: "transparent",
      backgroundColor: "transparent",
      fillStyle: "solid",
      roughness: 0,
      roundness: null,
      opacity: sheet.opacity,
    });
    scene.insertElementsAtIndex(
      [element],
      this.getInsertionIndex(sheet, scene.getElementsIncludingDeleted()),
    );
    scene.mutateElement(sheet, {
      boundElements: [
        ...(sheet.boundElements ?? []),
        { type: "cell", id: element.id, ...position },
      ],
    });
    return element;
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
      scene.mutateElement(sheet, {
        boundElements: sheet.boundElements?.filter(
          ({ id }) => id !== element.id,
        ),
      });
      scene.replaceAllElements(
        scene
          .getElementsIncludingDeleted()
          .map((el) =>
            el.id === element.id ? newElementWith(el, { isDeleted: true }) : el,
          ),
      );
    }
  };

  /**
   * Lays out the spreadsheets among the elements while they're being resized:
   * what's in the cells has been, and the grid is as large as that takes.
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
          fitSpreadsheetText(label, scene, {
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
        fitSpreadsheetUnit(unit, scene, this.app.renderEnvironment);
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
