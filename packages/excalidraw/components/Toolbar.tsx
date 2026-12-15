import clsx from "clsx";
import { useState } from "react";

import { KEYS } from "@excalidraw/common";

import { trackEvent } from "../analytics";
import { useTunnels } from "../context/tunnels";
import { getFoldedTools } from "../hooks/useToolbarFolding";
import { t } from "../i18n";

import { useStylesPanelMode } from "./App.context";
import { Island } from "./Island";
import { LockButton } from "./LockButton";
import { PenModeButton } from "./PenModeButton";
import Stack from "./Stack";
import DropdownMenu from "./dropdownMenu/DropdownMenu";
import {
  drawShapeToolIcon,
  EmbedIcon,
  frameToolIcon,
  ImageIcon,
  LassoIcon,
  laserPointerToolIcon,
  bucketFillIcon,
  MagicIcon,
  mermaidLogoIcon,
  DotsIcon,
} from "./icons";
import {
  ArrowToolButton,
  DiamondToolButton,
  EllipseToolButton,
  EraserToolButton,
  FreedrawToolPopover,
  FreedrawToolButton,
  getToolLetter,
  getToolShortcut,
  HandToolButton,
  LassoToolButton,
  LineToolButton,
  RectangleToolButton,
  SelectionToolButton,
  SelectionToolPopover,
  StickyNoteToolButton,
  TextToolButton,
  TOOLS,
} from "./Tools";
import { isToolButtonDisabled } from "./toolButtons";

import type { FoldableToolType } from "../hooks/useToolbarFolding";
import type { ToolPopoverSide } from "./ToolPopover";

import type {
  AppClassProperties,
  AppProps,
  AppState,
  ToolbarPosition,
  UIAppState,
  ViewportUIDock,
} from "../types";

const VIEWPORT_UI_DOCK: Record<ToolbarPosition, ViewportUIDock> = {
  top: "top",
  bottom: "bottom",
  // which side is resolved from where it's rendered (see `ViewportUIDock`)
  left: "side",
  right: "side",
};

/** popovers and menus open from the toolbar toward the canvas */
const POPOVER_SIDE: Record<ToolbarPosition, ToolPopoverSide> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

const ExtraToolsDropdown = ({
  app,
  activeTool,
  setAppState,
  UIOptions,
  foldedTools,
  side,
}: {
  app: AppClassProperties;
  activeTool: UIAppState["activeTool"];
  setAppState: React.Component<any, AppState>["setState"];
  UIOptions: AppProps["UIOptions"];
  /** toolbar tools that didn't fit the toolbar, in toolbar order */
  foldedTools: readonly FoldableToolType[];
  side: ToolPopoverSide;
}) => {
  const [isExtraToolsMenuOpen, setIsExtraToolsMenuOpen] = useState(false);
  const isFullStylesPanel = useStylesPanelMode() === "full";
  const { TTDDialogTriggerTunnel } = useTunnels();

  const imageToolSelected = activeTool.type === "image";
  const frameToolSelected = activeTool.type === "frame";
  const drawShapeToolSelected = activeTool.type === "autoshape";
  const laserToolSelected = activeTool.type === "laser";
  const bucketFillToolSelected = activeTool.type === "bucketfill";
  const lassoToolSelected =
    isFullStylesPanel &&
    activeTool.type === "lasso" &&
    app.state.preferredSelectionTool.type !== "lasso";
  const embeddableToolSelected = activeTool.type === "embeddable";
  const foldedToolSelected = foldedTools.find(
    (type) => activeTool.type === type,
  );

  return (
    <DropdownMenu open={isExtraToolsMenuOpen}>
      <DropdownMenu.Trigger
        className={clsx("App-toolbar__extra-tools-trigger", {
          "App-toolbar__extra-tools-trigger--selected":
            !!foldedToolSelected ||
            imageToolSelected ||
            frameToolSelected ||
            embeddableToolSelected ||
            (isFullStylesPanel && drawShapeToolSelected) ||
            lassoToolSelected ||
            bucketFillToolSelected ||
            // in collab we're already highlighting the laser button
            // outside toolbar, so let's not highlight extra-tools button
            // on top of it
            (laserToolSelected && !app.props.isCollaborating),
        })}
        onToggle={() => {
          setIsExtraToolsMenuOpen(!isExtraToolsMenuOpen);
          setAppState({ openMenu: null, openPopup: null });
        }}
        title={t("toolBar.extraTools")}
      >
        {foldedToolSelected
          ? TOOLS[foldedToolSelected].icon
          : imageToolSelected
          ? ImageIcon
          : frameToolSelected
          ? frameToolIcon
          : embeddableToolSelected
          ? EmbedIcon
          : isFullStylesPanel && drawShapeToolSelected
          ? drawShapeToolIcon
          : laserToolSelected && !app.props.isCollaborating
          ? laserPointerToolIcon
          : lassoToolSelected
          ? LassoIcon
          : bucketFillToolSelected
          ? bucketFillIcon
          : DotsIcon}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        onClickOutside={() => setIsExtraToolsMenuOpen(false)}
        onSelect={() => setIsExtraToolsMenuOpen(false)}
        className="App-toolbar__extra-tools-dropdown"
        side={side}
        sideOffset={14}
      >
        {foldedTools.map((type) => (
          <DropdownMenu.Item
            key={type}
            onSelect={() => {
              if (app.state.activeTool.type !== type) {
                trackEvent("toolbar", type, "ui");
                app.setActiveTool({ type });
              }
            }}
            icon={<>{TOOLS[type].icon}</>}
            shortcut={getToolLetter(type) || TOOLS[type].numericKey}
            data-testid={`toolbar-${type}`}
            selected={activeTool.type === type}
            disabled={isToolButtonDisabled(app, type)}
          >
            {t(`toolBar.${type}`)}
          </DropdownMenu.Item>
        ))}
        {foldedTools.length > 0 && <DropdownMenu.Separator />}
        {UIOptions.tools?.image !== false && (
          <DropdownMenu.Item
            onSelect={() => app.setActiveTool({ type: "image" })}
            icon={ImageIcon}
            shortcut={KEYS["9"]}
            data-testid="toolbar-image"
            selected={imageToolSelected}
            disabled={isToolButtonDisabled(app, "image")}
          >
            {t("toolBar.image")}
          </DropdownMenu.Item>
        )}
        <DropdownMenu.Item
          onSelect={() => app.setActiveTool({ type: "frame" })}
          icon={frameToolIcon}
          shortcut={KEYS.F.toLocaleUpperCase()}
          data-testid="toolbar-frame"
          selected={frameToolSelected}
          disabled={isToolButtonDisabled(app, "frame")}
        >
          {t("toolBar.frame")}
        </DropdownMenu.Item>
        <DropdownMenu.Item
          onSelect={() => app.setActiveTool({ type: "embeddable" })}
          icon={EmbedIcon}
          data-testid="toolbar-embeddable"
          selected={embeddableToolSelected}
          disabled={isToolButtonDisabled(app, "embeddable")}
        >
          {t("toolBar.embeddable")}
        </DropdownMenu.Item>
        <DropdownMenu.Item
          onSelect={() => app.setActiveTool({ type: "autoshape" })}
          icon={drawShapeToolIcon}
          shortcut={getToolShortcut("autoshape")}
          data-testid="toolbar-autoshape"
          selected={drawShapeToolSelected}
          disabled={isToolButtonDisabled(app, "autoshape")}
        >
          {t("toolBar.autoshape")}
        </DropdownMenu.Item>
        <DropdownMenu.Item
          onSelect={() => app.setActiveTool({ type: "laser" })}
          icon={laserPointerToolIcon}
          data-testid="toolbar-laser"
          selected={laserToolSelected}
          shortcut={KEYS.K.toLocaleUpperCase()}
          disabled={isToolButtonDisabled(app, "laser")}
        >
          {t("toolBar.laser")}
        </DropdownMenu.Item>
        <DropdownMenu.Item
          onSelect={() => app.setActiveTool({ type: "bucketfill" })}
          icon={bucketFillIcon}
          data-testid="toolbar-bucketfill"
          selected={bucketFillToolSelected}
          shortcut={KEYS.B.toLocaleUpperCase()}
          disabled={isToolButtonDisabled(app, "bucketfill")}
        >
          {t("toolBar.bucketfill")}
        </DropdownMenu.Item>
        {isFullStylesPanel && (
          <DropdownMenu.Item
            onSelect={() => app.setActiveTool({ type: "lasso" })}
            icon={LassoIcon}
            data-testid="toolbar-lasso"
            selected={lassoToolSelected}
            disabled={isToolButtonDisabled(app, "lasso")}
          >
            {t("toolBar.lasso")}
          </DropdownMenu.Item>
        )}
        <div style={{ margin: "6px 0", fontSize: 14, fontWeight: 600 }}>
          Generate
        </div>
        {app.props.aiEnabled !== false && <TTDDialogTriggerTunnel.Out />}
        <DropdownMenu.Item
          onSelect={() => app.setOpenDialog({ name: "ttd", tab: "mermaid" })}
          icon={mermaidLogoIcon}
          data-testid="toolbar-embeddable"
        >
          {t("toolBar.mermaidToExcalidraw")}
        </DropdownMenu.Item>
        {app.props.aiEnabled !== false && app.plugins.diagramToCode && (
          <DropdownMenu.Item
            onSelect={() => app.onMagicframeToolSelect()}
            icon={MagicIcon}
            data-testid="toolbar-magicframe"
            badge={<DropdownMenu.Item.Badge>AI</DropdownMenu.Item.Badge>}
            disabled={isToolButtonDisabled(app, "magicframe")}
          >
            {t("toolBar.magicframe")}
          </DropdownMenu.Item>
        )}
      </DropdownMenu.Content>
    </DropdownMenu>
  );
};

/** the main (desktop/tablet) toolbar island */
export const Toolbar = ({
  app,
  appState,
  setAppState,
  UIOptions,
  onPenModeToggle,
  onLockToggle,
  heading,
  foldedCount = 0,
  position = "top",
  grip,
}: {
  app: AppClassProperties;
  appState: UIAppState;
  setAppState: React.Component<any, AppState>["setState"];
  UIOptions: AppProps["UIOptions"];
  onPenModeToggle: AppClassProperties["togglePenMode"];
  onLockToggle: () => void;
  heading: React.ReactNode;
  /** how many tools to move into the extra-tools dropdown (see `useToolbarFolding`) */
  foldedCount?: number;
  /** the edge the toolbar is docked to (vertical on the left/right) */
  position?: ToolbarPosition;
  /** the drag handle, at the toolbar's start (none when it can't move) */
  grip?: React.ReactNode;
}) => {
  const isCompactStylesPanel = useStylesPanelMode() === "compact";

  const isVertical = position === "left" || position === "right";
  const popoverSide = POPOVER_SIDE[position];
  const ToolStack = isVertical ? Stack.Col : Stack.Row;

  const activeTool = appState.activeTool;
  const toolProps = { app, activeTool };

  const foldedTools = getFoldedTools(foldedCount);
  const shows = (type: FoldableToolType) => !foldedTools.includes(type);

  return (
    <Island
      padding={1}
      className={clsx("App-toolbar", {
        "zen-mode": appState.zenModeEnabled,
        "App-toolbar--compact": isCompactStylesPanel,
        "App-toolbar--vertical": isVertical,
      })}
      data-viewport-ui={VIEWPORT_UI_DOCK[position]}
    >
      {heading}
      <ToolStack
        gap={isCompactStylesPanel ? 0.5 : 1}
        className="App-toolbar__tools"
      >
        {grip}
        {/* in compact UI the pen mode button is rendered as a separate
            floating button below the compact actions menu */}
        {!isCompactStylesPanel && (
          <PenModeButton
            checked={appState.penMode}
            onChange={() => onPenModeToggle(null)}
            title={t("toolBar.penMode")}
            penDetected={appState.penDetected}
          />
        )}
        {app.props.activeTool == null && (
          <>
            <LockButton
              checked={appState.activeTool.locked}
              onChange={onLockToggle}
              title={t("toolBar.lock")}
              // the active tool — including its lock state — is host-controlled
              disabled={app.props.activeTool != null}
            />

            <div
              className="App-toolbar__divider"
              style={
                isVertical
                  ? { marginBottom: "0.25rem" }
                  : { marginRight: "0.25rem" }
              }
            />
          </>
        )}

        <HandToolButton {...toolProps} hideKeyBinding />
        {isCompactStylesPanel ? (
          <SelectionToolPopover
            {...toolProps}
            setAppState={setAppState}
            popoverSide={popoverSide}
          />
        ) : appState.preferredSelectionTool.type === "lasso" ? (
          <LassoToolButton {...toolProps} />
        ) : (
          <SelectionToolButton {...toolProps} />
        )}
        {shows("rectangle") && <RectangleToolButton {...toolProps} />}
        {shows("diamond") && <DiamondToolButton {...toolProps} />}
        {shows("ellipse") && <EllipseToolButton {...toolProps} />}
        {shows("arrow") && <ArrowToolButton {...toolProps} />}
        {shows("line") && <LineToolButton {...toolProps} />}
        {shows("freedraw") &&
          (isCompactStylesPanel ? (
            <FreedrawToolPopover {...toolProps} popoverSide={popoverSide} />
          ) : (
            <FreedrawToolButton {...toolProps} />
          ))}
        {shows("text") && <TextToolButton {...toolProps} />}
        {shows("stickynote") && <StickyNoteToolButton {...toolProps} />}
        {shows("eraser") && <EraserToolButton {...toolProps} />}

        <div
          className="App-toolbar__divider"
          style={
            isVertical ? { marginTop: "0.25rem" } : { marginLeft: "0.25rem" }
          }
        />

        <ExtraToolsDropdown
          app={app}
          activeTool={activeTool}
          setAppState={setAppState}
          UIOptions={UIOptions}
          foldedTools={foldedTools}
          side={popoverSide}
        />
      </ToolStack>
    </Island>
  );
};
