import {
  POINTER_BUTTON,
  TOUCH_CTX_MENU_TIMEOUT,
  viewportCoordsToSceneCoords,
} from "@excalidraw/common";

import {
  actionAddSpreadsheetColumnRight,
  actionAddSpreadsheetRowBelow,
  actionAddToLibrary,
  actionAlignBottom,
  actionAlignHorizontallyCentered,
  actionAlignLeft,
  actionAlignRight,
  actionAlignTop,
  actionAlignVerticallyCentered,
  actionBindText,
  actionBringForward,
  actionBringToFront,
  actionCopy,
  actionCopyAsPng,
  actionCopyAsSvg,
  actionCopyStyles,
  actionCut,
  actionDeleteSelected,
  actionDuplicateSelection,
  actionFlipHorizontal,
  actionFlipVertical,
  actionGroup,
  actionLink,
  actionPasteStyles,
  actionRemoveSpreadsheetColumn,
  actionRemoveSpreadsheetRow,
  actionSelectAll,
  actionSendBackward,
  actionSendToBack,
  actionToggleArrowBinding,
  actionConvertToPieSlice,
  actionToggleCropEditor,
  actionToggleElementLock,
  actionToggleGridMode,
  actionToggleLinearEditor,
  actionToggleMidpointSnapping,
  actionToggleMinimap,
  actionToggleObjectsSnapMode,
  actionToggleStats,
  actionToggleZenMode,
  actionUnbindText,
  actionUngroup,
  copyText,
  distributeHorizontally,
  distributeVertically,
} from "../actions";
import { actionWrapTextInContainer } from "../actions/actionBoundText";
import { actionPaste } from "../actions/actionClipboard";
import { actionCopyElementLink } from "../actions/actionElementLink";
import { actionUnlockAllElements } from "../actions/actionElementLock";
import {
  actionRemoveAllElementsFromFrame,
  actionSelectAllElementsInFrame,
  actionWrapSelectionInFrame,
} from "../actions/actionFrame";
import { actionTextAutoResize } from "../actions/actionTextAutoResize";
import { actionToggleViewMode } from "../actions/actionToggleViewMode";
import { trackEvent } from "../analytics";

import { ContextMenu, CONTEXT_MENU_SEPARATOR } from "./ContextMenu";
import { arrangeIcon } from "./icons";

import type App from "./App";
import type { ContextMenuItems } from "./ContextMenu";

type AppContextMenuDependencies = {
  getContainer: () => HTMLDivElement | null;
};

/**
 * The context menu of the canvas: what opens it (a right-click, or a
 * long-press on touch devices), the items it offers for the canvas or for
 * the elements under the pointer, and its rendering.
 */
export class AppContextMenu {
  constructor(
    private app: App,
    private dependencies: AppContextMenuDependencies,
  ) {}

  /** the timer of the long-press in progress */
  private touchTimeout = 0;
  /** whether the long-press in progress no longer opens the menu */
  private isLongPressInvalidated = false;

  handleCanvasContextMenu = (
    event: React.MouseEvent<HTMLElement | HTMLCanvasElement>,
  ) => {
    // Always suppress the native menu over the canvas.
    event.preventDefault();
    // a secondary-button press is a pan session: this event is not a click
    // when it comes with the press (macOS and Linux fire it on mousedown,
    // and the session opens the menu on release if no drag follows), nor
    // when it follows a release that was a drag
    if (this.app.pan.consumesContextMenuEvent()) {
      return;
    }
    this.open({
      clientX: event.clientX,
      clientY: event.clientY,
      button: event.button,
      pointerType:
        "pointerType" in event.nativeEvent
          ? (event.nativeEvent as PointerEvent).pointerType
          : undefined,
    });
  };

  /** opens the context menu for the element under the pointer, or the canvas */
  open = (pointer: {
    clientX: number;
    clientY: number;
    button?: number;
    pointerType?: string;
  }) => {
    // In non-interactive mode there is no menu, so the native one cannot be
    // mistaken for Excalidraw's own.
    if (!this.app.isInteractionEnabled()) {
      return;
    }

    // a context menu during a press (touch long-press) means the user is
    // not committing a bucket click
    this.app.bucketFill.cancel();

    if (
      (pointer.pointerType === "touch" ||
        (pointer.pointerType === "pen" &&
          // always allow if user uses a pen secondary button
          pointer.button !== POINTER_BUTTON.SECONDARY)) &&
      this.app.state.activeTool.type !==
        this.app.state.preferredSelectionTool.type
    ) {
      return;
    }

    const { x, y } = viewportCoordsToSceneCoords(pointer, this.app.state);
    // the knob of a spreadsheet's row or column has a menu of its own, which is
    // for that one, selected as it is by any other press of the knob, or for all
    // the selected ones, if it's one of these
    const spreadsheetLine = this.app.spreadsheet.getLineOfKnobAt(
      { x, y },
      pointer.pointerType === "touch" ? "touch" : "mouse",
    );
    if (
      spreadsheetLine &&
      !this.app.spreadsheet.isLineSelected(spreadsheetLine)
    ) {
      this.app.spreadsheet.selectLines([spreadsheetLine]);
    }
    const element = spreadsheetLine
      ? null
      : this.app.getElementAtPosition(x, y, {
          preferSelected: true,
          includeLockedElements: true,
        });

    const selectedElements = this.app.scene.getSelectedElements(this.app.state);
    const isHittingCommonBoundBox =
      this.app.selection.isHittingCommonBoundingBoxOfSelectedElements(
        { x, y },
        selectedElements,
      );

    const type = spreadsheetLine
      ? "spreadsheetLines"
      : // any of their cells, with something in it or not (but not what's in
      // there without being selected, as it's locked)
      (!element || this.app.state.selectedElementIds[element.id]) &&
        this.app.spreadsheet.isOverSelectedLines({ x, y })
      ? "spreadsheetCells"
      : element || isHittingCommonBoundBox
      ? "element"
      : "canvas";

    const container = this.dependencies.getContainer()!;
    const { top: offsetTop, left: offsetLeft } =
      container.getBoundingClientRect();
    const left = pointer.clientX - offsetLeft;
    const top = pointer.clientY - offsetTop;

    trackEvent("contextMenu", "openContextMenu", type);

    if (element && !this.app.state.selectedElementIds[element.id]) {
      // (locked ones too, for the menu to offer unlocking them)
      this.app.selection.select(element, { includeLocked: true });
    }
    this.app.setState(
      {
        showHyperlinkPopup: false,
      },
      () => {
        const items = this.getItems(type);
        if (items.length) {
          this.app.setState({ contextMenu: { top, left, items } });
        }
      },
    );
  };

  /** starts the long-press which opens the menu on touch devices */
  handlePointerDown = (event: React.PointerEvent<HTMLElement>): void => {
    // deal with opening context menu on touch devices
    if (event.pointerType === "touch") {
      this.isLongPressInvalidated = false;

      if (this.touchTimeout) {
        // If there's already a timer, this means that there's another
        // touch down and we are doing another touch, so we shouldn't open the
        // context menu.
        this.isLongPressInvalidated = true;
      } else {
        // open the context menu with the first touch's clientX and clientY
        // if the touch is not moving
        this.touchTimeout = this.app.ownerWindow.setTimeout(() => {
          this.touchTimeout = 0;
          if (!this.isLongPressInvalidated) {
            this.handleCanvasContextMenu(event);
          }
        }, TOUCH_CTX_MENU_TIMEOUT);
      }
    }
  };

  /** cancels the long-press in progress, if any */
  resetLongPress = () => {
    clearTimeout(this.touchTimeout);
    this.touchTimeout = 0;
    this.isLongPressInvalidated = false;
  };

  /** a moving touch is not a long-press */
  handleTouchMove = (_event: React.TouchEvent<HTMLCanvasElement>) => {
    if (!this.app.isInteractionEnabled()) {
      return;
    }
    this.isLongPressInvalidated = true;
  };

  private getItems = (
    type: "canvas" | "element" | "spreadsheetLines" | "spreadsheetCells",
  ): ContextMenuItems => {
    // contextMenu of selected spreadsheet rows or columns, and of their cells
    // -------------------------------------------------------------------------

    if (type === "spreadsheetLines" || type === "spreadsheetCells") {
      const { canChangeSelectedLines } = this.app.spreadsheet;
      // (there may be none: for the only row, with as many cells as there can
      // be)
      const items = [
        canChangeSelectedLines("add", "row") && actionAddSpreadsheetRowBelow,
        canChangeSelectedLines("add", "column") &&
          actionAddSpreadsheetColumnRight,
        canChangeSelectedLines("remove", "row") && actionRemoveSpreadsheetRow,
        canChangeSelectedLines("remove", "column") &&
          actionRemoveSpreadsheetColumn,
      ].filter(Boolean);
      if (type === "spreadsheetLines") {
        return items;
      }
      const hasSelectedElements =
        this.app.scene.getSelectedElements(this.app.state).length > 0;
      return [
        ...items,
        CONTEXT_MENU_SEPARATOR,
        ...(hasSelectedElements
          ? this.getItems("element")
          : [actionPaste, actionPasteStyles]),
      ];
    }

    const options: ContextMenuItems = [];

    options.push(actionCopyAsPng, actionCopyAsSvg);

    // canvas contextMenu
    // -------------------------------------------------------------------------

    if (type === "canvas") {
      if (this.app.state.viewModeEnabled) {
        return [
          ...options,
          actionToggleGridMode,
          actionToggleZenMode,
          actionToggleViewMode,
          actionToggleMinimap,
          actionToggleStats,
        ];
      }

      return [
        actionPaste,
        CONTEXT_MENU_SEPARATOR,
        actionCopyAsPng,
        actionCopyAsSvg,
        copyText,
        CONTEXT_MENU_SEPARATOR,
        actionSelectAll,
        actionUnlockAllElements,
        CONTEXT_MENU_SEPARATOR,
        actionToggleGridMode,
        actionToggleObjectsSnapMode,
        actionToggleArrowBinding,
        actionToggleMidpointSnapping,
        actionToggleZenMode,
        actionToggleViewMode,
        actionToggleMinimap,
        actionToggleStats,
      ];
    }

    // element contextMenu
    // -------------------------------------------------------------------------

    options.push(copyText);

    if (this.app.state.viewModeEnabled) {
      return [actionCopy, ...options];
    }

    const zIndexActions: ContextMenuItems =
      this.app.editorInterface.formFactor === "desktop"
        ? [
            actionSendBackward,
            actionBringForward,
            actionSendToBack,
            actionBringToFront,
          ]
        : [];

    return [
      CONTEXT_MENU_SEPARATOR,
      actionCut,
      actionCopy,
      actionPaste,
      CONTEXT_MENU_SEPARATOR,
      actionSelectAllElementsInFrame,
      actionRemoveAllElementsFromFrame,
      actionWrapSelectionInFrame,
      CONTEXT_MENU_SEPARATOR,
      actionToggleCropEditor,
      actionConvertToPieSlice,
      CONTEXT_MENU_SEPARATOR,
      ...options,
      CONTEXT_MENU_SEPARATOR,
      actionCopyStyles,
      actionPasteStyles,
      CONTEXT_MENU_SEPARATOR,
      actionGroup,
      actionTextAutoResize,
      actionUnbindText,
      actionBindText,
      actionWrapTextInContainer,
      actionUngroup,
      CONTEXT_MENU_SEPARATOR,
      actionAddToLibrary,
      CONTEXT_MENU_SEPARATOR,
      {
        name: "arrange",
        label: "labels.arrange",
        icon: arrangeIcon,
        items: [
          ...zIndexActions,
          CONTEXT_MENU_SEPARATOR,
          actionAlignLeft,
          actionAlignHorizontallyCentered,
          actionAlignRight,
          CONTEXT_MENU_SEPARATOR,
          actionAlignTop,
          actionAlignVerticallyCentered,
          actionAlignBottom,
          CONTEXT_MENU_SEPARATOR,
          distributeHorizontally,
          distributeVertically,
          CONTEXT_MENU_SEPARATOR,
          actionFlipHorizontal,
          actionFlipVertical,
        ],
      },
      CONTEXT_MENU_SEPARATOR,
      actionToggleLinearEditor,
      CONTEXT_MENU_SEPARATOR,
      actionLink,
      actionCopyElementLink,
      CONTEXT_MENU_SEPARATOR,
      actionDuplicateSelection,
      actionToggleElementLock,
      CONTEXT_MENU_SEPARATOR,
      actionDeleteSelected,
    ];
  };

  render = () => {
    const { contextMenu } = this.app.state;

    if (!this.app.isDefaultUIEnabled() || !contextMenu) {
      return null;
    }

    return (
      <ContextMenu
        items={contextMenu.items}
        top={contextMenu.top}
        left={contextMenu.left}
        actionManager={this.app.actionManager}
        onClose={(callback) => {
          this.app.setState({ contextMenu: null }, () => {
            this.app.focusContainer();
            callback?.();
          });
        }}
      />
    );
  };
}
