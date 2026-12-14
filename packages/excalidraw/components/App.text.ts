import { flushSync } from "react-dom";

import {
  DEFAULT_VERTICAL_ALIGN,
  DRAGGING_THRESHOLD,
  TEXT_MAX_WRAP_WIDTH,
  TEXT_MAX_WRAP_WIDTH_ZOOMED_OUT,
  TEXT_TO_CENTER_SNAP_THRESHOLD,
  TEXT_VIEWPORT_PADDING,
  VERTICAL_ALIGN,
  getFontString,
  getGridPoint,
  getLineHeight,
  KEYS,
  sceneCoordsToViewportCoords,
  viewportCoordsToSceneCoords,
  type Bounds,
  type StylesPanelMode,
} from "@excalidraw/common";
import {
  pointFrom,
  pointRotateRads,
  type GlobalPoint,
  type Radians,
} from "@excalidraw/math";

import {
  DEFAULT_BOUND_TEXT_LABEL_POSITION,
  CHECKLIST_MARKERS,
  canResizeFromSides,
  computeTextElementLayout,
  deepCopyElement,
  fixBindingsAfterDeletion,
  getActiveTextElement,
  getApproxMinLineHeight,
  getApproxMinLineWidth,
  getBoundTextElement,
  getChecklistBoxAtPoint,
  getContainerCenter,
  getContainerElement,
  getCursorForResizingElement,
  getElementAbsoluteCoords,
  getElementBounds,
  getLineHeightInPx,
  getLinkRangeAt,
  getResizeOffsetXY,
  getSelectionRects,
  getStickyNoteLayout,
  getTextElementLayout,
  getTextLinkAtPoint,
  hasTextStyles,
  hitElementBoundText,
  hitElementItself,
  isArrowElement,
  isFrameLikeElement,
  isNonDeletedElement,
  isOpaqueForBinding,
  isStickyNoteElement,
  isTextBindableContainer,
  isTextElement,
  isValidTextContainer,
  makeNextSelectedElementIds,
  newElementWith,
  newTextElement,
  refreshTextDimensions,
  remapTextStyles,
  textStylesUpdate,
  transformElements,
  updateBoundElements,
} from "@excalidraw/element";

import type { ArrowEndpoint } from "@excalidraw/element";
import type {
  ExcalidrawElement,
  ExcalidrawTextContainer,
  ExcalidrawTextElement,
  NonDeleted,
  NonDeletedExcalidrawElement,
  TextStyles,
} from "@excalidraw/element/types";

import { actionTickChecklistItem } from "../actions/actionTextLists";
import { actionTextAutoResize } from "../actions/actionTextAutoResize";
import { withBatchedUpdates } from "../reactUtils";
import { SnapCache, snapResizingElements } from "../snapping";
import {
  getTextBoxPadding,
  isPointHittingTextAutoResizeHandle,
} from "../textAutoResizeHandle";
import { scrollBoundsIntoView } from "../viewport";
import { textWysiwyg } from "../wysiwyg/textWysiwyg";

import type { RichTextSession } from "../wysiwyg/richTextSession";

import type App from "./App";
import type { AppState, Offsets, ViewportUIName } from "../types";

/** a cheap check before a text's lines are looked at for checklist boxes */
const mayHaveChecklistBoxes = (text: ExcalidrawTextElement) =>
  text.originalText.includes(CHECKLIST_MARKERS.unchecked) ||
  text.originalText.includes(CHECKLIST_MARKERS.checked);

/** whether a text has a link in its styles (Tier 6) */
const hasTextLinks = (text: ExcalidrawTextElement) =>
  !!text.textStyles?.some((range) => range.link !== undefined);

/** the scene point in the (rotated) text's own axes */
const unrotatePoint = (
  point: Readonly<{ x: number; y: number }>,
  text: ExcalidrawTextElement,
) =>
  pointRotateRads(
    pointFrom<GlobalPoint>(point.x, point.y),
    pointFrom<GlobalPoint>(text.x + text.width / 2, text.y + text.height / 2),
    -text.angle as Radians,
  );

type AppTextDependencies = {
  getContainer: () => HTMLDivElement | null;
  getStylesPanelMode: () => StylesPanelMode;
};

/**
 * Texts, but for the text tool's pointer interaction (`AppTextTool`):
 *
 * - the editing session: what text to edit, or create, and where
 *   (`startTextEditing`), and the editor's lifecycle (`handleTextWysiwyg`)
 * - the part of the canvas a typed or pasted text is kept within
 *   (`getTextViewportOffsets`, `getMaxTextWidth`)
 * - the queries that find the text or container to edit at a position
 * - the handle that turns a fixed-width text back into a growing one
 *
 * Every way into editing ends up here: Enter, double-click, pointerup on a
 * selected text or container, the text tool, a drag-created text or sticky
 * note, and a sticky note dropped from the toolbar.
 */
export class AppText {
  constructor(private app: App, private dependencies: AppTextDependencies) {}

  public textWysiwygSubmitHandler: ReturnType<typeof textWysiwyg> | null = null;

  /**
   * The open editor's session: the single writer of the text and its styles
   * while it's edited. Style actions go through it.
   */
  public textEditorSession: RichTextSession | null = null;

  /**
   * Tears down an open text editor with the app: its listeners on the window
   * would otherwise outlive it.
   */
  public destroy = () => {
    this.textWysiwygSubmitHandler?.();
    this.textWysiwygSubmitHandler = null;
    this.textEditorSession = null;
  };
  private getTextCreationGridPoint = (x: number, y: number) => {
    const effectiveGridSize = this.app.getEffectiveGridSize();

    if (effectiveGridSize === null) {
      return null;
    }

    const getTextCreationGridCoordinate = (coordinate: number) => {
      const topLeftGridPoint =
        Math.floor(coordinate / effectiveGridSize) * effectiveGridSize;

      return topLeftGridPoint;
    };

    return {
      x: getTextCreationGridCoordinate(x),
      y: getTextCreationGridCoordinate(y),
    };
  };

  /**
   * The side panels, besides the sidebar, that a typed or pasted text is
   * kept clear of: the stats panel, and the full styles panel (desktop),
   * which shows next to a text while it's edited, and once it's pasted and
   * selected.
   */
  public getTextSidePanels = (): ViewportUIName[] =>
    this.dependencies.getStylesPanelMode() === "full" &&
    this.app.isDefaultUIEnabled() &&
    !this.app.state.zenModeEnabled
      ? ["stats", "stylesPanel"]
      : ["stats"];

  /**
   * The part of the canvas a typed or pasted text is kept within, as offsets
   * from its edges (screen px): all of it but the sidebar and the side
   * panels (see getTextSidePanels), less some room at each side. The stats
   * panel covers the top of a side only, and counts only for a text beside
   * it: one (given by its scene bounds) with rows within that room of it.
   */
  public getTextViewportOffsets = (textBounds?: Bounds): Required<Offsets> => {
    const padding = TEXT_VIEWPORT_PADDING;
    const stats = textBounds && this.app.viewport.getSideUIRect("stats");
    const { scrollY, zoom } = this.app.state;
    const isBesideStats =
      !!stats &&
      !!textBounds &&
      (textBounds[1] + scrollY) * zoom.value < stats.bottom + padding &&
      (textBounds[3] + scrollY) * zoom.value > stats.top - padding;
    const { left, right } = this.app.viewport.getSideInsets(
      [
        "sidebar",
        ...this.getTextSidePanels().filter(
          (name) => name !== "stats" || isBesideStats,
        ),
      ],
      // the styles panel isn't shown yet when pasting with nothing selected
      { reserve: { stylesPanel: true } },
    );
    return {
      top: padding,
      right: right + padding,
      bottom: padding,
      left: left + padding,
    };
  };

  /**
   * The widest a text may grow to as it's typed or pasted, in scene units:
   * TEXT_MAX_WRAP_WIDTH — when zoomed out, that much on screen, up to
   * TEXT_MAX_WRAP_WIDTH_ZOOMED_OUT — or less, so that a text never outgrows
   * the part of the canvas it's kept within.
   */
  public getMaxTextWidth = (offsets: Required<Offsets>) => {
    const { left, right } = offsets;
    const zoom = this.app.state.zoom.value;
    const viewWidth = this.app.state.width - left - right;
    return Math.min(
      viewWidth > 0 ? viewWidth / zoom : Infinity,
      zoom < 1
        ? Math.min(TEXT_MAX_WRAP_WIDTH / zoom, TEXT_MAX_WRAP_WIDTH_ZOOMED_OUT)
        : TEXT_MAX_WRAP_WIDTH,
    );
  };

  public handleTextWysiwyg(
    element: NonDeleted<ExcalidrawTextElement>,
    {
      isExistingElement = false,
      initialCaretSceneCoords = null,
      initialSelection = null,
    }: {
      isExistingElement?: boolean;
      /**
       * supply null if no caret positioning is desired, and instead
       * text should be auto-selected
       */
      initialCaretSceneCoords?: { x: number; y: number } | null;
      /** range of the text to select (takes precedence over the caret) */
      initialSelection?: { start: number; end: number } | null;
    },
  ) {
    const elementsMap = this.app.scene.getElementsMapIncludingDeleted();

    const updateElement = (
      nextOriginalText: string,
      isDeleted: boolean,
      /** `undefined`: the text was never styled, the key isn't written */
      nextTextStyles?: TextStyles | null,
    ) => {
      const latestTextElement =
        this.app.scene.getElement<ExcalidrawTextElement>(element.id);

      if (
        !latestTextElement ||
        !isTextElement(latestTextElement) ||
        // deleted from under the edit: the submit doesn't bring it back
        latestTextElement.isDeleted
      ) {
        return;
      }

      // A session that never had styles writes no styles, but the element
      // may have gained some meanwhile (a collaborator styled it after the
      // draft stopped following the scene): re-key those to the new text
      // (I9), rather than leave them on the wrong characters.
      const textStyles =
        nextTextStyles === undefined &&
        hasTextStyles(latestTextElement.textStyles)
          ? remapTextStyles(
              latestTextElement.textStyles,
              latestTextElement.originalText,
              nextOriginalText,
            )
          : nextTextStyles;

      const container = getContainerElement(latestTextElement, elementsMap);
      const stickyContainer =
        container && isStickyNoteElement(container) ? container : null;
      // sticky notes: the fit owns both the label and the note geometry
      const stickyLayout = stickyContainer
        ? getStickyNoteLayout(stickyContainer, latestTextElement, {
            originalText: nextOriginalText,
            textStyles,
            renderEnvironment: this.app.renderEnvironment,
          })
        : null;
      // a free text stops growing at the view's width (between the side
      // panels beside its rows), or TEXT_MAX_WRAP_WIDTH, and wraps from there
      const textViewportOffsets = this.getTextViewportOffsets(
        getElementBounds(latestTextElement, elementsMap),
      );
      const maxWidth = this.getMaxTextWidth(textViewportOffsets);

      this.app.scene.replaceAllElements([
        // Not sure why we include deleted elements as well hence using deleted elements map
        ...this.app.scene.getElementsIncludingDeleted().map((_element) => {
          if (
            stickyLayout &&
            _element.id === stickyContainer?.id &&
            isStickyNoteElement(_element)
          ) {
            return newElementWith(_element, stickyLayout.container);
          }
          if (_element.id === latestTextElement.id && isTextElement(_element)) {
            return newElementWith(_element, {
              originalText: nextOriginalText,
              ...(textStyles !== undefined ? textStylesUpdate(textStyles) : {}),
              isDeleted: isDeleted ?? _element.isDeleted,
              ...(stickyLayout?.text ??
                // returns (wrapped) text and new dimensions
                refreshTextDimensions(
                  _element,
                  getContainerElement(_element, elementsMap),
                  elementsMap,
                  nextOriginalText,
                  maxWidth,
                  this.app.renderEnvironment,
                  textStyles,
                )),
            });
          }
          return _element;
        }),
      ]);

      const updatedTextElement = this.app.scene.getNonDeletedElement(
        latestTextElement.id,
      );
      if (
        latestTextElement.autoResize &&
        updatedTextElement &&
        isTextElement(updatedTextElement) &&
        !updatedTextElement.autoResize
      ) {
        // it just started wrapping: bring all of it into view, between the
        // side panels (with the same room at the edges as the width left)
        // — vertically only if it fits; the caret follows the rest
        const scroll = scrollBoundsIntoView({
          bounds: getElementBounds(
            updatedTextElement,
            this.app.scene.getNonDeletedElementsMap(),
          ),
          appState: this.app.state,
          offsets: textViewportOffsets,
          tooLarge: "leave",
        });
        if (scroll) {
          this.app.viewport.translate(scroll);
        }
      }

      if (stickyContainer) {
        // the note may have grown or shrunk — arrows bound to it must follow
        const latestContainer = this.app.scene.getNonDeletedElement(
          stickyContainer.id,
        );
        if (latestContainer) {
          updateBoundElements(latestContainer, this.app.scene, {
            renderEnvironment: this.app.renderEnvironment,
          });
        }
      }
    };

    // style actions while editing write through here too, without a capture:
    // the submit's capture makes typing and styling one undo step (§9.3)
    const onChangeBatched = withBatchedUpdates(
      ({
        nextOriginalText,
        nextTextStyles,
      }: {
        nextOriginalText: string;
        nextTextStyles?: TextStyles | null;
      }) => {
        updateElement(nextOriginalText, false, nextTextStyles);
        if (isNonDeletedElement(element)) {
          updateBoundElements(element, this.app.scene, {
            renderEnvironment: this.app.renderEnvironment,
          });
        }
      },
    );
    let ownSession: RichTextSession | null = null;

    this.textWysiwygSubmitHandler = textWysiwyg({
      canvas: this.app.canvas,
      getViewportCoords: (x, y) => {
        const { x: viewportX, y: viewportY } = sceneCoordsToViewportCoords(
          {
            sceneX: x,
            sceneY: y,
          },
          this.app.state,
        );
        return [
          viewportX - this.app.state.offsetLeft,
          viewportY - this.app.state.offsetTop,
        ];
      },
      onChange: (nextOriginalText, nextTextStyles) =>
        onChangeBatched({ nextOriginalText, nextTextStyles }),
      onSubmit: withBatchedUpdates((submitted) => {
        const { viaKeyboard, nextOriginalText } = submitted;
        this.textWysiwygSubmitHandler = null;

        const isDeleted = !nextOriginalText.trim();
        updateElement(nextOriginalText, isDeleted, submitted.nextTextStyles);

        // keyboard-submit keeps focus on the edited object. For bound text, keep
        // the container selected even if the text becomes empty and is deleted.
        // The autoshape tool stays active through the editing session and never
        // selects anything — don't fight the finalize action's selection reset.
        const elementIdToSelect =
          viaKeyboard &&
          !this.app.isToolLocked() &&
          this.app.state.activeTool.type !== "autoshape"
            ? element.containerId || (!isDeleted ? element.id : null)
            : null;

        if (elementIdToSelect) {
          // needed to ensure state is updated before "finalize" action
          // that's invoked on keyboard-submit as well
          // TODO either move this into finalize as well, or handle all state
          // updates in one place, skipping finalize action
          flushSync(() => {
            this.app.setState((prevState) => ({
              selectedElementIds: makeNextSelectedElementIds(
                {
                  ...prevState.selectedElementIds,
                  [elementIdToSelect]: true,
                },
                prevState,
              ),
            }));
          });
        }

        if (isDeleted) {
          fixBindingsAfterDeletion(this.app.scene.getNonDeletedElements(), [
            element,
          ]);
        }

        if (!isDeleted || isExistingElement) {
          this.app.store.scheduleCapture();
        }

        if (!isDeleted) {
          // measured just now - in the fallback font, if a font face for what
          // got typed is still on its way
          this.app.fonts.repairTextOnFontLoad([element], {
            keepLineHeight: true,
          });
        }

        flushSync(() => {
          this.app.setState({
            newElement: null,
            editingTextElement: null,
          });
        });

        // tools that survive the submit (locked, or autoshape's
        // double-click-to-type flow) need their cursor back
        if (
          this.app.isToolLocked() ||
          this.app.state.activeTool.type === "autoshape"
        ) {
          this.app.cursor.applyForTool();
        }

        this.app.focusContainer();
      }),
      onSession: (session) => {
        if (session) {
          ownSession = session;
          this.textEditorSession = session;
        } else if (this.textEditorSession === ownSession) {
          // (not another editor's, opened since)
          this.textEditorSession = null;
        }
      },
      element,
      excalidrawContainer: this.dependencies.getContainer(),
      app: this.app,
      initialCaretSceneCoords,
      initialSelection,
      // when text is selected, it's hard (at least on iOS) to re-position the
      // caret (i.e. deselect). There's not much use for always selecting
      // the text on edit anyway (and users can select-all from contextmenu
      // if needed)
      autoSelect: !this.app.editorInterface.isTouchScreen,
    });
    // deselect all other elements when inserting text
    this.app.selection.clear();
    // the canvas keeps the cursor of what was hovered (the selected text's
    // move cursor, a resize handle's…) until the pointer next moves over it:
    // it would flash once the pointer leaves the editor
    this.app.cursor.reset();
    // (the linear element editor stays up, to come back to on submit — but
    // without the hover affordances, which are for the selection)
    if (this.app.state.selectedLinearElement) {
      this.app.setState({
        selectedLinearElement: {
          ...this.app.state.selectedLinearElement,
          hoverPointIndex: -1,
          segmentMidPointHoveredCoords: null,
          hoveredFocusPointBinding: null,
        },
      });
    }

    // do an initial update to re-initialize element position since we were
    // modifying element's x/y for sake of editor (case: syncing to remote)
    updateElement(element.originalText, false);
  }

  private getSelectedTextElement(
    container?: ExcalidrawTextContainer | null,
  ): NonDeleted<ExcalidrawTextElement> | null {
    const selectedElements = this.app.scene.getSelectedElements(this.app.state);

    if (selectedElements.length !== 1) {
      return null;
    }

    const selectedElement = selectedElements[0]!;

    if (isTextElement(selectedElement)) {
      return selectedElement;
    }

    if (!container) {
      return null;
    }

    return getBoundTextElement(
      selectedElement,
      this.app.scene.getNonDeletedElementsMap(),
    ) as NonDeleted<ExcalidrawTextElement> | null;
  }

  public getSelectedTextEditingContainerAtPosition(
    hitElement: NonDeletedExcalidrawElement | null,
    sceneCoords: { x: number; y: number },
  ): ExcalidrawTextContainer | null | undefined {
    const selectedElements = this.app.scene.getSelectedElements(this.app.state);

    if (
      selectedElements.length !== 1 ||
      !hitElement ||
      hitElement.id !== selectedElements[0]!.id
    ) {
      return null;
    }

    const selectedElement = selectedElements[0]!;

    if (isTextElement(selectedElement)) {
      return null;
    }

    if (!isValidTextContainer(selectedElement)) {
      return undefined;
    }

    const textElement = this.getSelectedTextElement(selectedElement);
    const hitTextElement = this.getTextElementAtPosition(
      sceneCoords.x,
      sceneCoords.y,
    );

    if (!textElement || hitTextElement?.id !== textElement.id) {
      return undefined;
    }

    return selectedElement;
  }

  /**
   * The texts of the scene that may have a checklist box, and those with a
   * link, by scene version: a pointer move hit-tests the scene for a box or
   * a link only when it is near one of them (the usual move is near none).
   */
  private hoverTargetsCache: {
    nonce: number | undefined;
    checklists: readonly ExcalidrawTextElement[];
    links: readonly ExcalidrawTextElement[];
  } = { nonce: undefined, checklists: [], links: [] };

  private getHoverTargets() {
    const nonce = this.app.scene.getSceneNonce();
    if (nonce === undefined || nonce !== this.hoverTargetsCache.nonce) {
      const checklists: ExcalidrawTextElement[] = [];
      const links: ExcalidrawTextElement[] = [];
      for (const element of this.app.scene.getNonDeletedElements()) {
        if (isTextElement(element)) {
          if (mayHaveChecklistBoxes(element)) {
            checklists.push(element);
          }
          if (hasTextLinks(element)) {
            links.push(element);
          }
        }
      }
      this.hoverTargetsCache = { nonce, checklists, links };
    }
    return this.hoverTargetsCache;
  }

  /** whether `point` is in (or a font size around) one of `texts`' boxes */
  private static isNearAnyText(
    point: Readonly<{ x: number; y: number }>,
    texts: readonly ExcalidrawTextElement[],
  ) {
    return texts.some((text) => {
      const [x, y] = unrotatePoint(point, text);
      const margin = text.fontSize;
      return (
        x >= text.x - margin &&
        x <= text.x + text.width + margin &&
        y >= text.y - margin &&
        y <= text.y + text.height + margin
      );
    });
  }

  /**
   * Whether a checklist box may be at `point`: false, without hit-testing
   * the scene, away from every text that may have one.
   */
  public mayHaveChecklistBoxAt(point: Readonly<{ x: number; y: number }>) {
    return AppText.isNearAnyText(point, this.getHoverTargets().checklists);
  }

  /**
   * Whether a text link may be at `point`: false, without hit-testing
   * the scene, away from every text with a link.
   */
  public mayHaveTextLinkAt(point: Readonly<{ x: number; y: number }>) {
    return AppText.isNearAnyText(point, this.getHoverTargets().links);
  }

  /**
   * The checklist box (D23) a click with the selection tool at `point`
   * would tick: in the topmost element there, a text or a container's label
   * (a sticky note's too), where its layout draws the box character, the
   * point un-rotated into the text's own box. Not with a modifier key (they
   * select), while editing, in view mode, nor for text with RTL characters
   * (no layout says where its glyphs are).
   */
  public getChecklistBoxAtPosition = (
    point: Readonly<{ x: number; y: number }>,
    modifiers: Readonly<{
      shiftKey: boolean;
      altKey: boolean;
      ctrlKey: boolean;
      metaKey: boolean;
    }>,
  ): { element: NonDeleted<ExcalidrawTextElement>; offset: number } | null => {
    const { state } = this.app;
    if (
      modifiers.shiftKey ||
      modifiers.altKey ||
      modifiers.ctrlKey ||
      modifiers.metaKey ||
      state.activeTool.type !== "selection" ||
      state.viewModeEnabled ||
      state.editingTextElement ||
      state.newElement ||
      state.multiElement ||
      state.croppingElementId ||
      state.selectedLinearElement?.isEditing ||
      state.openDialog?.name === "elementLinkSelector"
    ) {
      return null;
    }
    if (!this.mayHaveChecklistBoxAt(point)) {
      return null;
    }
    const elementsMap = this.app.scene.getNonDeletedElementsMap();
    const hit = this.app.getElementAtPosition(point.x, point.y, {
      includeBoundTextElement: true,
    });
    const text =
      hit && (isTextElement(hit) ? hit : getBoundTextElement(hit, elementsMap));
    if (
      !text ||
      text.isDeleted ||
      !mayHaveChecklistBoxes(text) ||
      getContainerElement(text, elementsMap)?.locked
    ) {
      return null;
    }
    const layout = computeTextElementLayout(text, this.app.renderEnvironment);
    if (!layout) {
      return null;
    }
    const [x, y] = unrotatePoint(point, text);
    const box = getChecklistBoxAtPoint(
      layout,
      text.originalText,
      text.textAlign,
      text.width,
      x - text.x,
      y - text.y,
      this.app.renderEnvironment,
    );
    return box
      ? {
          element: text as NonDeleted<ExcalidrawTextElement>,
          offset: box.offset,
        }
      : null;
  };

  /** a press on a checklist box, which ticks it when it's released there */
  private pressedChecklistBox: {
    elementId: string;
    point: Readonly<{ x: number; y: number }>;
    modifiers: Parameters<AppText["getChecklistBoxAtPosition"]>[1];
    pointerId: number;
    clientX: number;
    clientY: number;
  } | null = null;

  /**
   * A press on the checklist box `box` (see `getChecklistBoxAtPosition`)
   * at `point`: the box ticks when the press is released
   * (`releaseChecklistBox`) without having moved further than a drag
   * starts, and without another pointer having joined it (the first finger
   * of a pinch). The press itself does nothing else: no selection, no drag,
   * no editing.
   */
  public pressChecklistBox = (
    box: { element: NonDeleted<ExcalidrawTextElement> },
    point: Readonly<{ x: number; y: number }>,
    event: Parameters<AppText["getChecklistBoxAtPosition"]>[1] &
      Readonly<{ pointerId: number; clientX: number; clientY: number }>,
  ) => {
    this.pressedChecklistBox = {
      elementId: box.element.id,
      point: { x: point.x, y: point.y },
      modifiers: {
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
      },
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
    };
  };

  /** forgets a press on a checklist box: it won't tick */
  public cancelChecklistBoxPress = () => {
    this.pressedChecklistBox = null;
  };

  /**
   * The release of a pointer: ticks the checklist box it pressed (see
   * `pressChecklistBox`), if it's still there and the pointer stayed on it,
   * as one history entry; the selection stays, and the text isn't edited.
   *
   * @returns whether it ticked one
   */
  public releaseChecklistBox = (
    event: Readonly<{ pointerId: number; clientX: number; clientY: number }>,
  ) => {
    const press = this.pressedChecklistBox;
    if (!press || press.pointerId !== event.pointerId) {
      return false;
    }
    this.pressedChecklistBox = null;
    if (
      Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) >
      DRAGGING_THRESHOLD
    ) {
      return false;
    }
    // (the scene may have changed meanwhile: a collaborator's edit)
    const box = this.getChecklistBoxAtPosition(press.point, press.modifiers);
    if (!box || box.element.id !== press.elementId) {
      return false;
    }
    this.app.actionManager.executeAction(actionTickChecklistItem, "ui", {
      elementId: box.element.id,
      offset: box.offset,
    });
    return true;
  };

  /**
   * The text link (Tier 6) drawn under `point`: in the topmost element
   * there, a text or a container's label (a sticky note's too), the run its
   * layout draws there with a link, the point un-rotated into the text's
   * own box. With the selection (or lasso, or hand) tool or in view mode,
   * not while editing a text (the edited one isn't drawn) nor over a
   * locked element. A Cmd/Ctrl+click on it
   * opens it (`pressTextLink`); a hover shows it.
   */
  public getTextLinkAtPosition = (
    point: Readonly<{ x: number; y: number }>,
  ): {
    element: NonDeleted<ExcalidrawTextElement>;
    link: string;
    offset: number;
  } | null => {
    const { state } = this.app;
    if (
      (state.activeTool.type !== "selection" &&
        state.activeTool.type !== "lasso" &&
        state.activeTool.type !== "hand" &&
        !state.viewModeEnabled) ||
      state.editingTextElement ||
      state.newElement ||
      state.multiElement ||
      state.croppingElementId ||
      state.selectedLinearElement?.isEditing ||
      state.openDialog?.name === "elementLinkSelector"
    ) {
      return null;
    }
    if (!this.mayHaveTextLinkAt(point)) {
      return null;
    }
    const elementsMap = this.app.scene.getNonDeletedElementsMap();
    const hit = this.app.getElementAtPosition(point.x, point.y, {
      includeBoundTextElement: true,
    });
    const text =
      hit && (isTextElement(hit) ? hit : getBoundTextElement(hit, elementsMap));
    if (
      !text ||
      text.isDeleted ||
      !hasTextLinks(text) ||
      getContainerElement(text, elementsMap)?.locked
    ) {
      return null;
    }
    // (styled text only: links are styles)
    const layout = getTextElementLayout(text, this.app.renderEnvironment);
    if (!layout) {
      return null;
    }
    const [x, y] = unrotatePoint(point, text);
    const link = getTextLinkAtPoint(
      layout,
      text.textAlign,
      text.width,
      x - text.x,
      y - text.y,
    );
    return link
      ? { element: text as NonDeleted<ExcalidrawTextElement>, ...link }
      : null;
  };

  /**
   * Where a tooltip for the text link `hit` (see `getTextLinkAtPosition`)
   * points, in viewport coordinates: the top middle of the link's box on
   * the line under `point`.
   */
  public getTextLinkTooltipAnchor = (
    hit: { element: ExcalidrawTextElement; offset: number },
    point: Readonly<{ x: number; y: number }>,
  ) => {
    const { element } = hit;
    const { state } = this.app;
    const layout = getTextElementLayout(element, this.app.renderEnvironment);
    const range = getLinkRangeAt(element.textStyles, hit.offset);
    const [, localY] = unrotatePoint(point, element);
    const rect =
      layout && range
        ? getSelectionRects(
            layout,
            element.textAlign,
            element.width,
            range.start,
            range.end,
            this.app.renderEnvironment,
          ).find(
            ({ y, height }) =>
              localY - element.y >= y && localY - element.y < y + height,
          )
        : undefined;
    const [x, y] = pointRotateRads(
      pointFrom<GlobalPoint>(
        element.x + (rect ? rect.x + rect.width / 2 : element.width / 2),
        element.y + (rect ? rect.y : 0),
      ),
      pointFrom<GlobalPoint>(
        element.x + element.width / 2,
        element.y + element.height / 2,
      ),
      element.angle,
    );
    const viewport = sceneCoordsToViewportCoords(
      { sceneX: x, sceneY: y },
      state,
    );
    return { left: viewport.x, top: viewport.y, width: 0, height: 0 };
  };

  /** a Cmd/Ctrl press on a text link, which opens it when it's released */
  private pressedTextLink: {
    elementId: string;
    point: Readonly<{ x: number; y: number }>;
    pointerId: number;
    clientX: number;
    clientY: number;
  } | null = null;

  /**
   * A Cmd/Ctrl press on the text link `hit` (see `getTextLinkAtPosition`)
   * at `point`: the link opens when the press is released
   * (`releaseTextLink`) without having moved further than a drag starts,
   * and without another pointer having joined it, as a checklist box
   * ticks. The press goes on to do what a Cmd/Ctrl press there does anyway
   * (deep select, a drag, a box selection), D29.
   */
  public pressTextLink = (
    hit: { element: NonDeleted<ExcalidrawTextElement> },
    point: Readonly<{ x: number; y: number }>,
    event: Readonly<{ pointerId: number; clientX: number; clientY: number }>,
  ) => {
    this.pressedTextLink = {
      elementId: hit.element.id,
      point: { x: point.x, y: point.y },
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
    };
  };

  /** whether the pointer `pointerId` is a press on a text link */
  public isTextLinkPress = (pointerId: number) =>
    this.pressedTextLink?.pointerId === pointerId;

  /** forgets a press on a text link: it won't open */
  public cancelTextLinkPress = () => {
    this.pressedTextLink = null;
  };

  /**
   * The release of a pointer: opens the text link it pressed (see
   * `pressTextLink`), if the pointer stayed on it and it's still there,
   * through the element link path (`openTextLink`).
   *
   * @returns whether it opened one
   */
  public releaseTextLink = (
    event: Readonly<{ pointerId: number; clientX: number; clientY: number }> &
      MouseEvent,
  ) => {
    const press = this.pressedTextLink;
    if (!press || press.pointerId !== event.pointerId) {
      return false;
    }
    this.pressedTextLink = null;
    if (
      Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) >
      DRAGGING_THRESHOLD
    ) {
      return false;
    }
    // (the scene may have changed meanwhile: a collaborator's edit)
    const hit = this.getTextLinkAtPosition(press.point);
    if (!hit || hit.element.id !== press.elementId) {
      return false;
    }
    return this.app.openTextLink(hit.element, hit.link, event);
  };

  getTextElementAtPosition(
    x: number,
    y: number,
  ): NonDeleted<ExcalidrawTextElement> | null {
    const element = this.app.getElementAtPosition(x, y, {
      includeBoundTextElement: true,
    });
    if (element && isTextElement(element) && !element.isDeleted) {
      return element;
    }
    return null;
  }

  public isHittingTextAutoResizeHandle = (
    selectedElements: NonDeleted<ExcalidrawElement>[],
    point: Readonly<{ x: number; y: number }>,
  ): boolean => {
    const activeTextElement = getActiveTextElement(
      selectedElements,
      this.app.state,
      this.app.scene.getNonDeletedElementsMap(),
    );

    if (
      activeTextElement &&
      !activeTextElement.isDeleted &&
      !activeTextElement.autoResize &&
      isPointHittingTextAutoResizeHandle(
        point,
        activeTextElement,
        this.app.state.zoom.value,
        this.app.editorInterface.formFactor,
      )
    ) {
      return true;
    }

    return false;
  };

  public handleTextAutoResizeHandlePointerDown = (
    selectedElements: NonDeleted<ExcalidrawElement>[],
    point: Readonly<{ x: number; y: number }>,
  ) => {
    const activeTextElement = getActiveTextElement(
      selectedElements,
      this.app.state,
      this.app.scene.getNonDeletedElementsMap(),
    );
    if (
      !activeTextElement ||
      !this.isHittingTextAutoResizeHandle(selectedElements, point)
    ) {
      return false;
    }

    this.app.actionManager.executeAction(
      actionTextAutoResize,
      "ui",
      // we need to pass down the element since it may already be deselected
      // due to the pointerdown
      activeTextElement,
    );
    this.app.cursor.reset();
    return true;
  };

  /**
   * The side handle, at a scene point, of the free text being edited: dragging
   * it sets the width the text wraps at, as it does for a selected text.
   *
   * A side's handle is the strip from the text's edge — where the editor
   * ends, leaving no gap between the two — to as far past the box drawn
   * around a wrapped text as the box is from the text.
   *
   * (The edited text isn't necessarily selected, and has no transform handles
   * of the selection's: see `AppSelectionTool.getTransformHandleAt()`.)
   */
  public getEditedTextResizeHandleAt = (
    point: Readonly<{ x: number; y: number }>,
  ): {
    element: NonDeleted<ExcalidrawTextElement>;
    transformHandleType: "e" | "w";
  } | null => {
    const element = this.getEditedTextResizableFromSides();
    if (!element) {
      return null;
    }

    const padding = getTextBoxPadding(this.app.state.zoom.value);
    const [x, y] = unrotatePoint(point, element);

    if (y < element.y - padding || y > element.y + element.height + padding) {
      return null;
    }

    const right = element.x + element.width;
    const transformHandleType =
      x >= right && x <= right + padding * 2
        ? "e"
        : x <= element.x && x >= element.x - padding * 2
        ? "w"
        : null;

    return transformHandleType ? { element, transformHandleType } : null;
  };

  /**
   * Gives the canvas, while the pointer is over the editor (at the scene
   * point), the cursor of what the pointer would leave the editor onto: the
   * side handle (see `getEditedTextResizeHandleAt()`) if a side is its
   * nearest edge, the canvas itself otherwise.
   *
   * The browser shows the canvas' cursor as it is when the pointer gets
   * there, and what the canvas then sets only a frame later — a flash of
   * another cursor between the editor's and the handle's.
   */
  public primeCursorAroundEditedText = (
    point: Readonly<{ x: number; y: number }>,
  ) => {
    const element = this.getEditedTextResizableFromSides();
    if (!element) {
      return;
    }
    const [x, y] = unrotatePoint(point, element);
    const toLeft = x - element.x;
    const toRight = element.x + element.width - x;
    const toSide = Math.min(toLeft, toRight);
    const toTopOrBottom = Math.min(
      y - element.y,
      element.y + element.height - y,
    );

    if (toSide < toTopOrBottom) {
      this.app.cursor.set(
        getCursorForResizingElement({
          element,
          transformHandleType: toLeft < toRight ? "w" : "e",
        }),
      );
    } else {
      this.app.cursor.reset();
    }
  };

  /** the free text being edited, where texts are resized from their sides */
  private getEditedTextResizableFromSides() {
    const { editingTextElement } = this.app.state;
    const element =
      editingTextElement &&
      this.app.scene.getNonDeletedElement(editingTextElement.id);

    return element &&
      isTextElement(element) &&
      !element.containerId &&
      canResizeFromSides(this.app.editorInterface)
      ? element
      : null;
  }

  /**
   * Resizes the text being edited for as long as the pointer, pressed on one
   * of its side handles, is dragged — without leaving the editor.
   *
   * @param onClick called on release if the pointer wasn't dragged
   * @returns `false` if the press isn't on a side handle of the edited text
   */
  public resizeEditedTextOnPointerDown = (
    event: PointerEvent,
    onClick: () => void,
  ): boolean => {
    const origin = viewportCoordsToSceneCoords(event, this.app.state);
    const handle = this.getEditedTextResizeHandleAt(origin);
    if (!handle) {
      return false;
    }

    const { element, transformHandleType } = handle;
    const { ownerWindow } = this.app;
    const originalElement = deepCopyElement(element);
    const originalElements = new Map([[element.id, originalElement]]);
    const getGridSize = (pointerEvent: PointerEvent) =>
      pointerEvent[KEYS.CTRL_OR_CMD] ? null : this.app.getEffectiveGridSize();
    const [originInGridX, originInGridY] = getGridPoint(
      origin.x,
      origin.y,
      getGridSize(event),
    );
    const [offsetX, offsetY] = getResizeOffsetXY(
      transformHandleType,
      [element],
      this.app.scene.getNonDeletedElementsMap(),
      origin.x,
      origin.y,
    );
    let dragged = false;

    // the canvas stays the pointer's target, and so does its resize cursor,
    // while the pointer is over the editor
    const canvas = event.target as HTMLCanvasElement;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {}

    const stop = () => {
      ownerWindow.removeEventListener("pointermove", onPointerMove, true);
      ownerWindow.removeEventListener("pointerup", onPointerUp, true);
      ownerWindow.removeEventListener("pointercancel", onPointerUp, true);
      SnapCache.setReferenceSnapPoints(null);
      if (this.app.state.snapLines.length) {
        this.app.setState({ snapLines: [] });
      }
    };

    const onPointerMove = (moveEvent: PointerEvent) => {
      // the editor may have been closed from the keyboard meanwhile
      if (this.app.state.editingTextElement?.id !== element.id) {
        stop();
        return;
      }
      // the canvas' own handling is for hovering and for its selection
      moveEvent.stopPropagation();

      if (
        !dragged &&
        moveEvent.clientX === event.clientX &&
        moveEvent.clientY === event.clientY
      ) {
        return;
      }
      dragged = true;

      const pointer = viewportCoordsToSceneCoords(moveEvent, this.app.state);
      const gridSize = getGridSize(moveEvent);
      const [gridX, gridY] = getGridPoint(pointer.x, pointer.y, gridSize);
      let [x, y] = getGridPoint(
        pointer.x - offsetX,
        pointer.y - offsetY,
        gridSize,
      );

      // snap the dragged side to the other elements, as when resizing on the
      // canvas
      this.app.maybeCacheReferenceSnapPoints(moveEvent, [element]);
      const { snapOffset, snapLines } = snapResizingElements(
        [element],
        [originalElement],
        this.app,
        moveEvent,
        { x: gridX - originInGridX, y: gridY - originInGridY },
        transformHandleType,
      );
      x += snapOffset.x;
      y += snapOffset.y;
      if (snapLines.length || this.app.state.snapLines.length) {
        this.app.setState({ snapLines });
      }

      transformElements(
        originalElements,
        transformHandleType,
        [element],
        this.app.scene,
        false,
        moveEvent.altKey,
        false,
        x,
        y,
        origin.x,
        origin.y,
        this.app.renderEnvironment,
      );
    };

    const onPointerUp = () => {
      stop();
      if (!dragged && this.app.state.editingTextElement?.id === element.id) {
        onClick();
      }
    };

    ownerWindow.addEventListener("pointermove", onPointerMove, true);
    ownerWindow.addEventListener("pointerup", onPointerUp, true);
    ownerWindow.addEventListener("pointercancel", onPointerUp, true);

    return true;
  };

  /**
   * The text container at a position — an arrow hit on its path, any other
   * container hit anywhere in its bounds (frames are skipped so a container
   * inside one can be hit, and a frame's children are only hit inside it,
   * where they are drawn). Purely positional: the selection plays no part.
   *
   * Only what hides the rest ends the search — a filled element or an image
   * (as for arrow binding), or an arrow — so containers below a transparent
   * one stay in reach whatever their z-order. Of the containers found, the
   * innermost one centered on the position wins, since that is where its
   * label would go (an arrow counting as innermost: it is pointed at, not just
   * enclosing); failing that, the top-most.
   */
  getTextBindableContainerAtPosition(x: number, y: number) {
    const elements = this.app.scene.getNonDeletedElements();
    const elementsMap = this.app.scene.getNonDeletedElementsMap();
    // top-most first, each with the area it is ranked by
    const hits: {
      container: NonDeleted<ExcalidrawTextContainer>;
      area: number;
    }[] = [];
    // We need to do hit testing from front (end of the array) to back (beginning of the array)
    for (let index = elements.length - 1; index >= 0; --index) {
      const element = elements[index];
      // to allow binding to containers within frames,
      // ignore frames in hit testing
      if (
        isFrameLikeElement(element) ||
        this.app.isClippedByFrameAt(x, y, element)
      ) {
        continue;
      }
      const [x1, y1, x2, y2] = getElementAbsoluteCoords(element, elementsMap);
      const isArrow = isArrowElement(element);
      if (isArrow) {
        const point = pointFrom<GlobalPoint>(x, y);
        const threshold = this.app.getElementHitThreshold(element);
        // an arrow has no inside to hit, but its label counts as a hit on it
        if (
          !hitElementBoundText(point, element, elementsMap, threshold / 2) &&
          !hitElementItself({
            point,
            element,
            elementsMap,
            threshold,
          })
        ) {
          continue;
        }
      } else if (!(x1 < x && x < x2 && y1 < y && y < y2)) {
        continue;
      }
      if (isTextBindableContainer(element, false)) {
        hits.push({
          container: element,
          area: isArrow ? 0 : (x2 - x1) * (y2 - y1),
        });
      }
      if (isArrow || isOpaqueForBinding(element)) {
        break;
      }
    }

    const innermostCentered = hits
      .filter(({ container }) =>
        this.getTextWysiwygSnappedToCenterPosition(
          x,
          y,
          this.app.state,
          container,
        ),
      )
      .reduce<typeof hits[number] | null>(
        (innermost, hit) =>
          !innermost || hit.area < innermost.area ? hit : innermost,
        null,
      );

    return (innermostCentered ?? hits[0])?.container ?? null;
  }

  /**
   * Whether a text element's content is still being authored.
   *
   * Creating a text reverts the tool to selection during pointerdown, so the
   * pointerup that follows looks like an ordinary canvas click and would
   * capture the still-empty element as a history entry of its own. Undo would
   * then rewind only the typing, restoring an invisible, zero-content element
   * (and, for an endpoint label, leaving the arrow bound to it) rather than
   * removing it. The editor's own submit captures the finished text instead,
   * so the whole create-and-type lands in a single entry.
   */
  public isEditingTextContent() {
    return (
      !!this.app.state.editingTextElement ||
      isTextElement(this.app.state.newElement)
    );
  }

  public startTextEditing = ({
    sceneX,
    sceneY,
    insertAtParentCenter = true,
    container,
    autoEdit = true,
    initialCaretSceneCoords,
    initialSelection,
    arrowEndpoint,
    textElement,
  }: {
    /** X position to insert text at */
    sceneX: number;
    /** Y position to insert text at */
    sceneY: number;
    /** whether to attempt to insert at element center if applicable */
    insertAtParentCenter?: boolean;
    container?: ExcalidrawTextContainer | null;
    autoEdit?: boolean;
    initialCaretSceneCoords?: { x: number; y: number };
    /** range of an existing text to select (takes precedence over the caret) */
    initialSelection?: { start: number; end: number };
    /**
     * creates the text as a label for this arrow endpoint: the binding then
     * dictates the text's position and alignment, overriding (sceneX, sceneY)
     */
    arrowEndpoint?: ArrowEndpoint | null;
    /**
     * the text to edit: an element to edit exactly that one; `null` to always
     * create, never adopting a selected text or one under the pointer;
     * `undefined` to resolve it here — a single selected text, the label of a
     * selected or passed arrow container, else the text at (sceneX, sceneY)
     */
    textElement?: NonDeleted<ExcalidrawTextElement> | null;
  }) => {
    let shouldBindToContainer = false;

    // Resolved here rather than by the caller so that the stroke width the
    // binding gap derives from (see `getBindingGap`) is, by construction, the
    // one the text is created with below.
    const arrowEndpointBinding =
      arrowEndpoint &&
      this.app.arrowText.getTextBinding(
        arrowEndpoint,
        this.app.getCurrentItemStrokeWidth("text"),
      );

    if (arrowEndpointBinding) {
      // an arrow endpoint is not a text container — the text is a sibling the
      // arrow binds to, not a label inside it
      container = null;
      insertAtParentCenter = false;
      // the scene position of the text's bound side midpoint, not a caret
      // position
      sceneX = arrowEndpointBinding.anchor[0];
      sceneY = arrowEndpointBinding.anchor[1];
    }

    let parentCenterPosition =
      insertAtParentCenter &&
      this.getTextWysiwygSnappedToCenterPosition(
        sceneX,
        sceneY,
        this.app.state,
        container,
      );
    if (container && parentCenterPosition) {
      const boundTextElementToContainer = getBoundTextElement(
        container,
        this.app.scene.getNonDeletedElementsMap(),
      );
      if (!boundTextElementToContainer) {
        shouldBindToContainer = true;
      }
    }
    const existingTextElement = arrowEndpointBinding
      ? null
      : textElement !== undefined
      ? textElement
      : this.getSelectedTextElement(container) ||
        (container && isArrowElement(container)
          ? getBoundTextElement(
              container,
              this.app.scene.getNonDeletedElementsMap(),
            )
          : null) ||
        this.getTextElementAtPosition(sceneX, sceneY);

    const fontFamily =
      existingTextElement?.fontFamily || this.app.state.currentItemFontFamily;

    const lineHeight =
      existingTextElement?.lineHeight || getLineHeight(fontFamily);
    const fontSize = this.app.state.currentItemFontSize;

    if (
      !existingTextElement &&
      shouldBindToContainer &&
      container &&
      !isArrowElement(container) &&
      !isStickyNoteElement(container)
    ) {
      const fontString = {
        fontSize,
        fontFamily,
      };
      const minWidth = getApproxMinLineWidth(
        getFontString(fontString),
        lineHeight,
        this.app.renderEnvironment,
      );
      const minHeight = getApproxMinLineHeight(fontSize, lineHeight);
      const newHeight = Math.max(container.height, minHeight);
      const newWidth = Math.max(container.width, minWidth);
      this.app.scene.mutateElement(container, {
        height: newHeight,
        width: newWidth,
      });
      sceneX = container.x + newWidth / 2;
      sceneY = container.y + newHeight / 2;
      if (parentCenterPosition) {
        parentCenterPosition = this.getTextWysiwygSnappedToCenterPosition(
          sceneX,
          sceneY,
          this.app.state,
          container,
        );
      }
    }

    const textCreationGridPoint = this.getTextCreationGridPoint(sceneX, sceneY);

    const newTextElementPosition = arrowEndpointBinding
      ? // the anchor is dictated by the arrow, so neither the grid nor the
        // caret-centering fudge may nudge it
        { x: sceneX, y: sceneY }
      : parentCenterPosition
      ? {
          x: parentCenterPosition.elementCenterX,
          y: parentCenterPosition.elementCenterY,
        }
      : !existingTextElement
      ? {
          x: textCreationGridPoint?.x ?? sceneX,
          y:
            textCreationGridPoint === null
              ? // Free text starts from a point cursor, so center the first line box on it.
                sceneY - getLineHeightInPx(fontSize, lineHeight) / 2
              : textCreationGridPoint.y,
        }
      : {
          x: sceneX,
          y: sceneY,
        };

    const topLayerFrame = this.app.getTopLayerFrameAtSceneCoords({
      x: newTextElementPosition.x,
      y: newTextElementPosition.y,
    });

    // container has higher priority. Only add to frame if container is in the same frame.
    const frameId =
      topLayerFrame &&
      (!shouldBindToContainer ||
        !container ||
        container.frameId === topLayerFrame.id)
        ? topLayerFrame.id
        : null;

    const element =
      existingTextElement ||
      newTextElement({
        x: newTextElementPosition.x,
        y: newTextElementPosition.y,
        // a note's stroke color is its text color: the label inherits it
        strokeColor:
          shouldBindToContainer && isStickyNoteElement(container)
            ? container.strokeColor
            : this.app.state.currentItemStrokeColor,
        backgroundColor: this.app.state.currentItemBackgroundColor,
        fillStyle: this.app.state.currentItemFillStyle,
        strokeWidth: this.app.getCurrentItemStrokeWidth("text"),
        strokeStyle: this.app.state.currentItemStrokeStyle,
        roughness: this.app.state.currentItemRoughness,
        opacity: this.app.state.currentItemOpacity,
        text: "",
        fontSize,
        baseFontSize:
          shouldBindToContainer && isStickyNoteElement(container)
            ? fontSize
            : null,
        fontFamily,
        textAlign:
          arrowEndpointBinding?.textAlign ??
          (parentCenterPosition
            ? "center"
            : this.app.state.currentItemTextAlign),
        verticalAlign:
          arrowEndpointBinding?.verticalAlign ??
          (parentCenterPosition
            ? VERTICAL_ALIGN.MIDDLE
            : DEFAULT_VERTICAL_ALIGN),
        containerId: shouldBindToContainer ? container?.id : undefined,
        labelPosition:
          shouldBindToContainer && container && isArrowElement(container)
            ? DEFAULT_BOUND_TEXT_LABEL_POSITION
            : null,
        groupIds: shouldBindToContainer ? container?.groupIds ?? [] : [],
        lineHeight,
        angle:
          shouldBindToContainer && container && !isArrowElement(container)
            ? container.angle
            : (0 as Radians),
        frameId,
        renderEnvironment: this.app.renderEnvironment,
      });

    if (!existingTextElement && shouldBindToContainer && container) {
      this.app.scene.mutateElement(container, {
        boundElements: (container.boundElements || []).concat({
          type: "text",
          id: element.id,
        }),
      });
    }
    this.app.setState({ editingTextElement: element });

    if (!existingTextElement) {
      if (container && shouldBindToContainer) {
        const containerIndex = this.app.scene.getElementIndex(container.id);
        // TODO should use insertNewElement, after we update it to handle
        // elements with containerId + frameId at the same time (containerId
        // should take precedence when it comes to z-index)
        this.app.scene.insertElementsAtIndex([element], containerIndex + 1);
      } else {
        this.app.insertNewElement(element);
      }
      // typed in the fallback font for now, if its own is still on its way
      this.app.fonts.repairTextOnFontLoad([element]);
    }

    if (arrowEndpoint && arrowEndpointBinding) {
      this.app.arrowText.bindText(
        arrowEndpoint,
        element,
        arrowEndpointBinding.fixedPoint,
      );
    }

    // A nearby container only skips drag sizing when the text binds to it.
    if (autoEdit || existingTextElement || shouldBindToContainer) {
      this.handleTextWysiwyg(element, {
        isExistingElement: !!existingTextElement,
        initialCaretSceneCoords: existingTextElement
          ? initialCaretSceneCoords
          : null,
        initialSelection: existingTextElement ? initialSelection : null,
      });
    } else {
      this.app.setState({
        newElement: element,
        multiElement: null,
      });
    }
  };

  getTextWysiwygSnappedToCenterPosition(
    x: number,
    y: number,
    appState: AppState,
    container?: ExcalidrawTextContainer | null,
  ) {
    if (container) {
      let elementCenterX = container.x + container.width / 2;
      let elementCenterY = container.y + container.height / 2;

      const elementCenter = getContainerCenter(
        container,
        this.app.scene.getNonDeletedElementsMap(),
      );
      if (elementCenter) {
        elementCenterX = elementCenter.x;
        elementCenterY = elementCenter.y;
      }
      const distanceToCenter = Math.hypot(
        x - elementCenterX,
        y - elementCenterY,
      );
      const isSnappedToCenter =
        distanceToCenter < TEXT_TO_CENTER_SNAP_THRESHOLD;
      if (isSnappedToCenter) {
        const { x: viewportX, y: viewportY } = sceneCoordsToViewportCoords(
          { sceneX: elementCenterX, sceneY: elementCenterY },
          appState,
        );
        return { viewportX, viewportY, elementCenterX, elementCenterY };
      }
    }
  }
}
