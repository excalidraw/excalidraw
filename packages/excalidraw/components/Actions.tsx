import clsx from "clsx";
import { useRef, useState } from "react";
import { Popover } from "radix-ui";

import { CLASSES, MAX_ZOOM, MIN_ZOOM } from "@excalidraw/common";

import { getShortcutKey } from "../shortcut";
import { getShortcutFromShortcutName } from "../actions/shortcuts";
import { useTextEditorFocus } from "../hooks/useTextEditorFocus";
import { t } from "../i18n";
import {
  useEditorState,
  useExecuteCommand,
  useProperty,
  useShapeActionPredicates,
} from "../headless";
import { useAppStateValue } from "../hooks/useAppStateValue";

import DropdownMenu from "../ui/dropdownMenu/DropdownMenu";
import { Island } from "../ui/Island";
import { PropertiesPopover } from "../ui/PropertiesPopover";
import { Tooltip } from "../ui/Tooltip";

import {
  useExcalidrawContainer,
  useExcalidrawSetAppState,
} from "./App.context";

import "./Actions.scss";

import {
  sharpArrowIcon,
  roundArrowIcon,
  elbowArrowIcon,
  TextSizeIcon,
  adjustmentsIcon,
  DotsHorizontalIcon,
  pencilIcon,
  ZoomInIcon,
  ZoomOutIcon,
  ZoomResetIcon,
  zoomAreaIcon,
} from "./icons";

import { ActionControl } from "./ActionControl";

import type { ShapeActionPredicates } from "../headless";
import type { BuiltinActionName } from "../actions/types";
import type { JSX } from "react";

// re-exported for consumers outside the styles panel (e.g. CommandPalette)
export { canChangeStrokeColor, canChangeBackgroundColor } from "../headless";

// Common CSS class combinations
const PROPERTIES_CLASSES = clsx([
  CLASSES.SHAPE_ACTIONS_THEME_SCOPE,
  "properties-content",
]);

/**
 * The "arrange" (z-order) fieldset, identical across every styles-panel layout.
 */
const LayersFieldset = () => (
  <fieldset>
    <legend>{t("labels.layers")}</legend>
    <div className="buttonList">
      <ActionControl name="sendToBack" />
      <ActionControl name="sendBackward" />
      <ActionControl name="bringForward" />
      <ActionControl name="bringToFront" />
    </div>
  </fieldset>
);

/**
 * The align + distribute fieldset, identical across every styles-panel layout.
 * Button order is mirrored for RTL so the leftmost button always aligns left.
 */
const AlignFieldset = ({ showDistribute }: { showDistribute: boolean }) => {
  const isRTL = document.documentElement.getAttribute("dir") === "rtl";

  return (
    <fieldset>
      <legend>{t("labels.align")}</legend>
      <div className="buttonList align-buttons">
        <div className="align-buttons__row">
          {isRTL ? (
            <>
              <ActionControl name="alignRight" />
              <ActionControl name="alignHorizontallyCentered" />
              <ActionControl name="alignLeft" />
            </>
          ) : (
            <>
              <ActionControl name="alignLeft" />
              <ActionControl name="alignHorizontallyCentered" />
              <ActionControl name="alignRight" />
            </>
          )}
          {showDistribute && <ActionControl name="distributeHorizontally" />}
        </div>
        <div className="align-buttons__row">
          <ActionControl name="alignTop" />
          <ActionControl name="alignVerticallyCentered" />
          <ActionControl name="alignBottom" />
          {showDistribute && <ActionControl name="distributeVertically" />}
        </div>
      </div>
    </fieldset>
  );
};

/**
 * Full styles panel: the wide, always-expanded layout used on desktop when the
 * UI is in "full" mode.
 */
export const SelectedShapeActions = () => {
  const activeToolType = useEditorState((state) => state.activeTool.type);
  const predicates = useShapeActionPredicates();

  // the bucket fill tool configures only the fill it creates: color, fill
  // style, and opacity (shared `currentItem*` values; no stroke properties)
  if (activeToolType === "bucketfill") {
    return (
      <div className="selected-shape-actions">
        <div>
          <ActionControl name="changeBucketFillBackgroundColor" />
        </div>
        <ActionControl name="changeFillStyle" />
        <ActionControl name="changeOpacity" />
      </div>
    );
  }

  return (
    <div className="selected-shape-actions">
      <div>
        {predicates.strokeColor && <ActionControl name="changeStrokeColor" />}
      </div>
      {predicates.backgroundColor && (
        <div>
          <ActionControl name="changeBackgroundColor" />
        </div>
      )}
      {predicates.fill && <ActionControl name="changeFillStyle" />}

      {predicates.strokeWidth && <ActionControl name="changeStrokeWidth" />}

      {predicates.strokeStyle && <ActionControl name="changeStrokeStyle" />}

      {predicates.freedrawMode && <ActionControl name="changeFreedrawMode" />}

      {predicates.sloppiness && <ActionControl name="changeSloppiness" />}

      {predicates.roundness && <ActionControl name="changeRoundness" />}

      {predicates.arrowType && <ActionControl name="changeArrowType" />}

      {predicates.text && (
        <>
          <fieldset>
            <ActionControl name="changeFontFamily" />
          </fieldset>
          <ActionControl name="changeFontSize" />
          {predicates.textAlign && <ActionControl name="changeTextAlign" />}
        </>
      )}

      {predicates.verticalAlign && <ActionControl name="changeVerticalAlign" />}
      {predicates.arrowheads && <ActionControl name="changeArrowhead" />}

      {predicates.opacity && <ActionControl name="changeOpacity" />}

      {predicates.layers && <LayersFieldset />}

      {predicates.align && (
        <AlignFieldset showDistribute={predicates.distribute} />
      )}
      {predicates.showExtraActions && (
        <fieldset>
          <legend>{t("labels.actions")}</legend>
          <div className="buttonList">
            <ActionControl name="duplicateSelection" />
            <ActionControl name="deleteSelectedElements" />
            <ActionControl name="group" />
            <ActionControl name="ungroup" />
            {predicates.link && <ActionControl name="hyperlink" />}
            {predicates.cropEditor && <ActionControl name="cropEditor" />}
            {predicates.lineEditor && (
              <ActionControl name="toggleLinearEditor" />
            )}
          </div>
        </fieldset>
      )}
    </div>
  );
};

const CombinedShapeProperties = ({
  predicates,
  container,
}: {
  predicates: ShapeActionPredicates;
  container: HTMLDivElement | null;
}) => {
  const activeToolType = useEditorState((state) => state.activeTool.type);
  const openPopup = useEditorState((state) => state.openPopup);
  const setAppState = useExcalidrawSetAppState();
  const shouldShowCombinedProperties =
    predicates.hasSelection ||
    (activeToolType !== "selection" &&
      activeToolType !== "eraser" &&
      activeToolType !== "hand" &&
      activeToolType !== "laser" &&
      activeToolType !== "lasso");
  const isOpen = openPopup === "compactStrokeStyles";

  if (!shouldShowCombinedProperties) {
    return null;
  }

  return (
    <div className="compact-action-item">
      <Popover.Root
        open={isOpen}
        onOpenChange={(open) => {
          if (open) {
            setAppState({ openPopup: "compactStrokeStyles" });
          } else {
            setAppState({ openPopup: null });
          }
        }}
      >
        <Popover.Trigger asChild>
          <button
            type="button"
            className={clsx("compact-action-button properties-trigger", {
              active: isOpen,
            })}
            title={t("labels.stroke")}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();

              setAppState({
                openPopup: isOpen ? null : "compactStrokeStyles",
              });
            }}
          >
            {adjustmentsIcon}
          </button>
        </Popover.Trigger>
        {isOpen && (
          <PropertiesPopover
            className={PROPERTIES_CLASSES}
            container={container}
            style={{ maxWidth: "13rem" }}
            onClose={() => {}}
          >
            <div className="selected-shape-actions">
              {predicates.fill && <ActionControl name="changeFillStyle" />}
              {predicates.strokeWidth && (
                <ActionControl name="changeStrokeWidth" />
              )}
              {
                /* in compact UI the freedraw pressure setting is rendered as a
                  standalone cycle button in the compact actions list; we render
                  it in the combined properties popup as well for clarity
                */
                predicates.freedrawMode && (
                  <ActionControl name="changeFreedrawMode" />
                )
              }
              {predicates.strokeStyle && (
                <ActionControl name="changeStrokeStyle" />
              )}
              {predicates.sloppiness && (
                <ActionControl name="changeSloppiness" />
              )}
              {predicates.roundness && <ActionControl name="changeRoundness" />}
              {predicates.opacity && <ActionControl name="changeOpacity" />}
            </div>
          </PropertiesPopover>
        )}
      </Popover.Root>
    </div>
  );
};

const CombinedArrowProperties = ({
  predicates,
  container,
}: {
  predicates: ShapeActionPredicates;
  container: HTMLDivElement | null;
}) => {
  const openPopup = useEditorState((state) => state.openPopup);
  const setAppState = useExcalidrawSetAppState();
  const arrowType = useProperty("arrowType");

  if (!predicates.arrowType) {
    return null;
  }

  const isOpen = openPopup === "compactArrowProperties";

  return (
    <div className="compact-action-item">
      <Popover.Root
        open={isOpen}
        onOpenChange={(open) => {
          if (open) {
            setAppState({ openPopup: "compactArrowProperties" });
          } else {
            setAppState({ openPopup: null });
          }
        }}
      >
        <Popover.Trigger asChild>
          <button
            type="button"
            className={clsx("compact-action-button properties-trigger", {
              active: isOpen,
            })}
            title={t("labels.arrowtypes")}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();

              setAppState({
                openPopup: isOpen ? null : "compactArrowProperties",
              });
            }}
          >
            {(() => {
              // Show an icon based on the current arrow type
              const { targetValue } = arrowType.meta;

              if (targetValue === "elbow") {
                return elbowArrowIcon;
              }
              if (targetValue === "round") {
                return roundArrowIcon;
              }
              return sharpArrowIcon;
            })()}
          </button>
        </Popover.Trigger>
        {isOpen && (
          <PropertiesPopover
            container={container}
            className="properties-content"
            style={{ maxWidth: "13rem" }}
            onClose={() => {}}
          >
            <ActionControl name="changeArrowProperties" />
          </PropertiesPopover>
        )}
      </Popover.Root>
    </div>
  );
};

const CombinedTextProperties = ({
  predicates,
  container,
}: {
  predicates: ShapeActionPredicates;
  container: HTMLDivElement | null;
}) => {
  const openPopup = useEditorState((state) => state.openPopup);
  const editingTextElement = useEditorState(
    (state) => state.editingTextElement,
  );
  const setAppState = useExcalidrawSetAppState();
  const { saveCaretPosition, restoreCaretPosition } = useTextEditorFocus(
    container?.ownerDocument,
  );
  const isOpen = openPopup === "compactTextProperties";

  return (
    <div className="compact-action-item">
      <Popover.Root
        open={isOpen}
        onOpenChange={(open) => {
          if (open) {
            if (editingTextElement) {
              saveCaretPosition();
            }
            setAppState({ openPopup: "compactTextProperties" });
          } else {
            setAppState({ openPopup: null });
            if (editingTextElement) {
              restoreCaretPosition();
            }
          }
        }}
      >
        <Popover.Trigger asChild>
          <button
            type="button"
            className={clsx("compact-action-button properties-trigger", {
              active: isOpen,
            })}
            title={t("labels.textAlign")}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();

              if (isOpen) {
                setAppState({ openPopup: null });
              } else {
                if (editingTextElement) {
                  saveCaretPosition();
                }
                setAppState({ openPopup: "compactTextProperties" });
              }
            }}
          >
            {TextSizeIcon}
          </button>
        </Popover.Trigger>
        {openPopup === "compactTextProperties" && (
          <PropertiesPopover
            className={PROPERTIES_CLASSES}
            container={container}
            style={{ maxWidth: "13rem" }}
            // Improve focus handling for text editing scenarios
            preventAutoFocusOnTouch={!!editingTextElement}
            onClose={() => {
              // Refocus text editor when popover closes with caret restoration
              if (editingTextElement) {
                restoreCaretPosition();
              }
            }}
          >
            <div className="selected-shape-actions">
              {predicates.text && <ActionControl name="changeFontSize" />}
              {predicates.textAlign && <ActionControl name="changeTextAlign" />}
              {predicates.verticalAlign && (
                <ActionControl name="changeVerticalAlign" />
              )}
            </div>
          </PropertiesPopover>
        )}
      </Popover.Root>
    </div>
  );
};

const CombinedExtraActions = ({
  predicates,
  container,
  showDuplicate,
  showDelete,
}: {
  predicates: ShapeActionPredicates;
  container: HTMLDivElement | null;
  showDuplicate?: boolean;
  showDelete?: boolean;
}) => {
  const openPopup = useEditorState((state) => state.openPopup);
  const setAppState = useExcalidrawSetAppState();
  const isOpen = openPopup === "compactOtherProperties";

  if (!predicates.showExtraActions) {
    return null;
  }

  return (
    <div className="compact-action-item">
      <Popover.Root
        open={isOpen}
        onOpenChange={(open) => {
          if (open) {
            setAppState({ openPopup: "compactOtherProperties" });
          } else {
            setAppState({ openPopup: null });
          }
        }}
      >
        <Popover.Trigger asChild>
          <button
            type="button"
            className={clsx("compact-action-button properties-trigger", {
              active: isOpen,
            })}
            title={t("labels.actions")}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setAppState({
                openPopup: isOpen ? null : "compactOtherProperties",
              });
            }}
          >
            {DotsHorizontalIcon}
          </button>
        </Popover.Trigger>
        {isOpen && (
          <PropertiesPopover
            className={PROPERTIES_CLASSES}
            container={container}
            style={{
              maxWidth: "12rem",
              justifyContent: "center",
              alignItems: "center",
            }}
            onClose={() => {}}
          >
            <div className="selected-shape-actions">
              {predicates.layers && <LayersFieldset />}

              {predicates.align && (
                <AlignFieldset showDistribute={predicates.distribute} />
              )}
              <fieldset>
                <legend>{t("labels.actions")}</legend>
                <div className="buttonList">
                  <ActionControl name="group" />
                  <ActionControl name="ungroup" />
                  {predicates.linkSingleOnly && (
                    <ActionControl name="hyperlink" />
                  )}
                  {predicates.cropEditor && <ActionControl name="cropEditor" />}
                  {showDuplicate && <ActionControl name="duplicateSelection" />}
                  {showDelete && (
                    <ActionControl name="deleteSelectedElements" />
                  )}
                </div>
              </fieldset>
            </div>
          </PropertiesPopover>
        )}
      </Popover.Root>
    </div>
  );
};

const LinearEditorAction = ({
  predicates,
}: {
  predicates: ShapeActionPredicates;
}) => {
  if (!predicates.lineEditor) {
    return null;
  }

  return (
    <div className="compact-action-item">
      <ActionControl name="toggleLinearEditor" />
    </div>
  );
};

/**
 * Compact styles panel — the collapsed, popover-driven layout used on tablets
 * and on desktop when the UI is in "compact" mode.
 */
export const CompactShapeActions = () => {
  const activeToolType = useEditorState((state) => state.activeTool.type);
  const predicates = useShapeActionPredicates();
  const { container } = useExcalidrawContainer();

  return (
    <div className="compact-shape-actions">
      {/* Stroke Color */}
      {predicates.strokeColor && (
        <div className={clsx("compact-action-item")}>
          <ActionControl name="changeStrokeColor" />
        </div>
      )}

      {/* Background Color (the bucket fill variant excludes `transparent`) */}
      {predicates.backgroundColor && (
        <div className="compact-action-item">
          {activeToolType === "bucketfill" ? (
            <ActionControl name="changeBucketFillBackgroundColor" />
          ) : (
            <ActionControl name="changeBackgroundColor" />
          )}
        </div>
      )}

      {/* Freedraw pressure: standalone button cycling the variability mode */}
      {predicates.freedrawMode && (
        <div className="compact-action-item">
          <ActionControl name="changeFreedrawMode" data={{ cycle: true }} />
        </div>
      )}

      <CombinedShapeProperties predicates={predicates} container={container} />

      <CombinedArrowProperties predicates={predicates} container={container} />
      {/* Linear Editor */}
      {predicates.lineEditor && (
        <div className="compact-action-item">
          <ActionControl name="toggleLinearEditor" />
        </div>
      )}

      {/* Text Properties */}
      {predicates.text && (
        <>
          <div className="compact-action-item">
            <ActionControl name="changeFontFamily" />
          </div>
          <CombinedTextProperties
            predicates={predicates}
            container={container}
          />
        </>
      )}

      {/* Dedicated Copy Button */}
      {predicates.showExtraActions && (
        <div className="compact-action-item">
          <ActionControl name="duplicateSelection" />
        </div>
      )}

      {/* Dedicated Delete Button */}
      {predicates.showExtraActions && (
        <div className="compact-action-item">
          <ActionControl name="deleteSelectedElements" />
        </div>
      )}

      <CombinedExtraActions predicates={predicates} container={container} />
    </div>
  );
};

/**
 * Mobile styles panel — the horizontal action bar used on phones, with an
 * overflow measurement that promotes duplicate/delete out of the popover when
 * there is room.
 */
export const MobileShapeActions = () => {
  const activeToolType = useEditorState((state) => state.activeTool.type);
  const predicates = useShapeActionPredicates();
  const { container } = useExcalidrawContainer();
  const mobileActionsRef = useRef<HTMLDivElement>(null);

  const ACTIONS_WIDTH =
    mobileActionsRef.current?.getBoundingClientRect()?.width ?? 0;

  // 7 actions + 2 for undo/redo
  const MIN_ACTIONS = 9;

  const GAP = 6;
  const WIDTH = 32;

  const MIN_WIDTH = MIN_ACTIONS * WIDTH + (MIN_ACTIONS - 1) * GAP;

  const ADDITIONAL_WIDTH = WIDTH + GAP;

  const showDeleteOutside = ACTIONS_WIDTH >= MIN_WIDTH + ADDITIONAL_WIDTH;
  const showDuplicateOutside =
    ACTIONS_WIDTH >= MIN_WIDTH + 2 * ADDITIONAL_WIDTH;

  return (
    <Island
      className="compact-shape-actions mobile-shape-actions"
      style={{
        flexDirection: "row",
        boxShadow: "none",
        padding: 0,
        zIndex: 2,
        backgroundColor: "transparent",
        height: WIDTH * 1.35,
        marginBottom: 4,
        alignItems: "center",
        gap: GAP,
        pointerEvents: "none",
      }}
      ref={mobileActionsRef}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "row",
          gap: GAP,
          flex: 1,
        }}
      >
        {predicates.strokeColor && (
          <div className={clsx("compact-action-item")}>
            <ActionControl name="changeStrokeColor" />
          </div>
        )}
        {/* Background Color (the bucket fill variant excludes `transparent`) */}
        {predicates.backgroundColor && (
          <div className="compact-action-item">
            {activeToolType === "bucketfill" ? (
              <ActionControl name="changeBucketFillBackgroundColor" />
            ) : (
              <ActionControl name="changeBackgroundColor" />
            )}
          </div>
        )}
        <CombinedShapeProperties
          predicates={predicates}
          container={container}
        />
        {/* Combined Arrow Properties */}
        <CombinedArrowProperties
          predicates={predicates}
          container={container}
        />
        {/* Linear Editor */}
        <LinearEditorAction predicates={predicates} />
        {/* Text Properties */}
        {predicates.text && (
          <>
            <div className="compact-action-item">
              <ActionControl name="changeFontFamily" />
            </div>
            <CombinedTextProperties
              predicates={predicates}
              container={container}
            />
          </>
        )}

        {/* Combined Other Actions */}
        <CombinedExtraActions
          predicates={predicates}
          container={container}
          showDuplicate={!showDuplicateOutside}
          showDelete={!showDeleteOutside}
        />
      </div>
      <div
        style={{
          display: "flex",
          flexDirection: "row",
          gap: GAP,
        }}
      >
        <div className="compact-action-item">
          <ActionControl name="undo" />
        </div>
        <div className="compact-action-item">
          <ActionControl name="redo" />
        </div>
        {showDuplicateOutside && (
          <div className="compact-action-item">
            <ActionControl name="duplicateSelection" />
          </div>
        )}
        {showDeleteOutside && (
          <div className="compact-action-item">
            <ActionControl name="deleteSelectedElements" />
          </div>
        )}
      </div>
    </Island>
  );
};

/**
 * The zoom level, opening a menu of the zoom actions, along with the minimap
 * toggle. Without the minimap toggle (removed by the host's `ui` config), the
 * zoom out / zoom level (resetting it) / zoom in buttons instead.
 */
export const ZoomActions = ({
  zoomUIEnabled,
  minimapUIEnabled,
  zenModeEnabled,
}: {
  zoomUIEnabled: boolean;
  minimapUIEnabled: boolean;
  zenModeEnabled: boolean;
}) => (
  <div className={CLASSES.ZOOM_ACTIONS}>
    {zoomUIEnabled &&
      (minimapUIEnabled ? (
        <ZoomMenu />
      ) : (
        <>
          <ActionControl name="zoomOut" />
          <ActionControl name="resetZoom" />
          <ActionControl name="zoomIn" />
        </>
      ))}
    {minimapUIEnabled && (
      <div
        className={clsx("minimap-toggle zen-mode-transition", {
          "transition-bottom": zenModeEnabled,
        })}
      >
        <ActionControl name="minimap" />
      </div>
    )}
  </div>
);

const ZoomMenuItem = ({
  name,
  icon,
  label,
  shortcut,
  disabled = false,
}: {
  name: Extract<
    BuiltinActionName,
    | "zoomIn"
    | "zoomOut"
    | "resetZoom"
    | "zoomToFit"
    | "zoomToFitSelectionInViewport"
  >;
  icon: JSX.Element;
  label: string;
  shortcut: string;
  disabled?: boolean;
}) => {
  const execute = useExecuteCommand(name);
  return (
    <DropdownMenu.Item
      icon={icon}
      shortcut={shortcut}
      disabled={disabled}
      data-testid={`zoom-menu-${name}`}
      onSelect={() => execute(undefined, "ui")}
    >
      {label}
    </DropdownMenu.Item>
  );
};

const ZoomMenu = () => {
  const [isOpen, setIsOpen] = useState(false);
  const setAppState = useExcalidrawSetAppState();
  const zoomValue = useAppStateValue((appState) => appState.zoom.value);
  const zoomLevel = `${(zoomValue * 100).toFixed(0)}%`;

  return (
    <DropdownMenu open={isOpen}>
      <DropdownMenu.Trigger
        className="zoom-menu-trigger"
        aria-label={`${t("labels.zoom")}: ${zoomLevel}`}
        data-testid="zoom-menu-trigger"
        onToggle={() => {
          setIsOpen(!isOpen);
          setAppState({ openMenu: null, openPopup: null });
        }}
      >
        {zoomLevel}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        className="zoom-menu"
        align="start"
        onClickOutside={() => setIsOpen(false)}
        onSelect={() => setIsOpen(false)}
      >
        <ZoomMenuItem
          name="zoomIn"
          icon={ZoomInIcon}
          label={t("buttons.zoomIn")}
          shortcut={getShortcutFromShortcutName("zoomIn")}
          disabled={zoomValue >= MAX_ZOOM}
        />
        <ZoomMenuItem
          name="zoomOut"
          icon={ZoomOutIcon}
          label={t("buttons.zoomOut")}
          shortcut={getShortcutFromShortcutName("zoomOut")}
          disabled={zoomValue <= MIN_ZOOM}
        />
        <DropdownMenu.Separator />
        <ZoomMenuItem
          name="zoomToFit"
          icon={zoomAreaIcon}
          label={t("buttons.zoomToFit")}
          shortcut={getShortcutFromShortcutName("zoomToFit")}
        />
        <ZoomMenuItem
          name="zoomToFitSelectionInViewport"
          icon={zoomAreaIcon}
          label={t("helpDialog.zoomToSelection")}
          shortcut={getShortcutFromShortcutName("zoomToFitSelectionInViewport")}
        />
        {/* Shift+0 rather than its primary CtrlOrCmd+0, in line with the
            Shift+1/2 above (it accepts both) */}
        <ZoomMenuItem
          name="resetZoom"
          icon={ZoomResetIcon}
          label={t("buttons.resetZoom")}
          shortcut={getShortcutKey("Shift+0")}
        />
      </DropdownMenu.Content>
    </DropdownMenu>
  );
};

export const UndoRedoActions = ({ className }: { className?: string }) => (
  <div className={`undo-redo-buttons ${className}`}>
    <div className="undo-button-container">
      <Tooltip label={t("buttons.undo")} delay>
        <ActionControl name="undo" />
      </Tooltip>
    </div>
    <div className="redo-button-container">
      <Tooltip label={t("buttons.redo")} delay>
        <ActionControl name="redo" />
      </Tooltip>
    </div>
  </div>
);

export const ExitZenModeButton = ({
  showExitZenModeBtn,
}: {
  showExitZenModeBtn: boolean;
}) => {
  const toggleZenMode = useExecuteCommand("zenMode");
  return (
    <button
      type="button"
      className={clsx("disable-zen-mode", {
        "disable-zen-mode--visible": showExitZenModeBtn,
      })}
      onClick={() => toggleZenMode(undefined, "api")}
    >
      {t("buttons.exitZenMode")}
    </button>
  );
};

export const ExitViewModeButton = () => {
  const toggleViewMode = useExecuteCommand("viewMode");
  return (
    <button
      type="button"
      className="disable-view-mode"
      onClick={() => toggleViewMode(undefined, "api")}
    >
      {pencilIcon}
    </button>
  );
};
