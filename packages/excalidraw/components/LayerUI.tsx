import clsx from "clsx";
import React from "react";

import {
  CLASSES,
  DEFAULT_SIDEBAR,
  TOOL_TYPE,
  arrayToMap,
  capitalizeString,
  isShallowEqual,
} from "@excalidraw/common";

import { getColorUpdate, mutateElement } from "@excalidraw/element";

import { showSelectedShapeActions } from "@excalidraw/element";

import { ShapeCache } from "@excalidraw/element";

import type { NonDeletedExcalidrawElement } from "@excalidraw/element/types";

import {
  actionSetToolbarPosition,
  actionShortcuts,
  actionToggleMinimap,
  actionToggleStats,
} from "../actions";
import { trackEvent } from "../analytics";
import { TunnelsContext, useInitializeTunnels } from "../context/tunnels";
import { getEffectiveToolbarPosition, TOOLBAR_POSITIONS } from "../appState";
import { UIAppStateContext } from "../context/ui-appState";
import { useAtom, useAtomValue } from "../editor-jotai";
import { useFooterFloor } from "../hooks/useFooterFloor";
import { useToolbarFolding } from "../hooks/useToolbarFolding";

import { getLanguage, t } from "../i18n";
import { getScrollToContentState, getSelectedElements } from "../scene";
import {
  getColorTargetAppStateUpdates,
  resolveColorTarget,
  type ColorDefaultKey,
} from "../actions/colorTargets";

import {
  SelectedShapeActions,
  CompactShapeActions,
  ExitZenModeButton,
  UndoRedoActions,
  ZoomActions,
} from "./Actions";
import { LoadingMessage } from "./LoadingMessage";
import { MobileMenu } from "./MobileMenu";
import { PasteChartDialog } from "./PasteChartDialog";
import { Section } from "./Section";
import Stack from "./Stack";
import { UserList, getUserListMinWidth } from "./UserList";
import { PenModeButton } from "./PenModeButton";
import { Minimap } from "./Minimap/Minimap";
import { isSidebarDockedAtom } from "./Sidebar/Sidebar";
import MainMenu from "./main-menu/MainMenu";
import { ActiveConfirmDialog } from "./ActiveConfirmDialog";
import {
  useAppProps,
  useEditorInterface,
  useStylesPanelMode,
} from "./App.context";
import { OverwriteConfirmDialog } from "./OverwriteConfirm/OverwriteConfirm";
import { sidebarRightIcon } from "./icons";
import { DefaultSidebar } from "./DefaultSidebar";
import { TTDDialog } from "./TTDDialog/TTDDialog";
import { Stats } from "./Stats";
import ElementLinkDialog from "./ElementLinkDialog";
import { ErrorDialog } from "./ErrorDialog";
import { EyeDropper, activeEyeDropperAtom } from "./EyeDropper";
import { HelpButton } from "./HelpButton";
import { FloatingStatusStack } from "./regions/FloatingStatusStack";
import { RegionCluster } from "./regions/RegionItems";
import { HelpDialog } from "./HelpDialog";
import { ImageExportDialog } from "./ImageExportDialog";
import { HintViewer } from "./HintViewer";
import { Island } from "./Island";
import { JSONExportDialog } from "./JSONExportDialog";
import { LaserPointerButton } from "./LaserPointerButton";
import { Toast } from "./Toast";
import { Toolbar } from "./Toolbar";
import { prefersReducedMotion, ToolbarGrip } from "./ToolbarGrip";
import { measureDockPreview } from "./toolbarDock";
import {
  ViewportStatusBadge,
  ViewportStatusBorder,
} from "./ViewportStatusFrame/ViewportStatusFrame";

import "./LayerUI.scss";
import "./Toolbar.scss";

import type { ActionManager } from "../actions/manager";

import type { Language } from "../i18n";
import type {
  AppProps,
  AppState,
  ExcalidrawProps,
  BinaryFiles,
  UIAppState,
  AppClassProperties,
  ToolbarPosition,
} from "../types";
import type { ToolbarDockPreview } from "./ToolbarGrip";
import type { RegionItemSpec } from "./regions/RegionRegistry";

interface LayerUIProps {
  actionManager: ActionManager;
  appState: UIAppState;
  files: BinaryFiles;
  canvas: HTMLCanvasElement;
  setAppState: React.Component<any, AppState>["setState"];
  elements: readonly NonDeletedExcalidrawElement[];
  onLockToggle: () => void;
  onPenModeToggle: AppClassProperties["togglePenMode"];
  showExitZenModeBtn: boolean;
  langCode: Language["code"];
  renderTopLeftUI?: ExcalidrawProps["renderTopLeftUI"];
  renderTopRightUI?: ExcalidrawProps["renderTopRightUI"];
  renderCustomStats?: ExcalidrawProps["renderCustomStats"];
  UIOptions: AppProps["UIOptions"];
  onExportImage: AppClassProperties["onExportImage"];
  renderWelcomeScreen: boolean;
  children?: React.ReactNode;
  app: AppClassProperties;
  defaultUIEnabled: boolean;
  zoomUIEnabled: boolean;
  scrollBackToContentUIEnabled: boolean;
  isCollaborating: boolean;
  generateLinkForSelection?: AppProps["generateLinkForSelection"];
  currentUserControls?: ExcalidrawProps["currentUserControls"];
}

const DefaultMainMenu: React.FC<{
  UIOptions: AppProps["UIOptions"];
}> = ({ UIOptions }) => {
  return (
    <MainMenu __fallback>
      <MainMenu.DefaultItems.LoadScene />
      <MainMenu.DefaultItems.SaveToActiveFile />
      {/* FIXME we should to test for this inside the item itself */}
      {UIOptions.canvasActions.export && <MainMenu.DefaultItems.Export />}
      {/* FIXME we should to test for this inside the item itself */}
      {UIOptions.canvasActions.saveAsImage && (
        <MainMenu.DefaultItems.SaveAsImage />
      )}
      <MainMenu.DefaultItems.SearchMenu />
      <MainMenu.DefaultItems.Help />
      <MainMenu.DefaultItems.ClearCanvas />
      <MainMenu.Separator />
      <MainMenu.Group title="Excalidraw links">
        <MainMenu.DefaultItems.Socials />
      </MainMenu.Group>
      <MainMenu.Separator />
      <MainMenu.DefaultItems.ToggleTheme allowSystemTheme={false} />
      <MainMenu.DefaultItems.ChangeCanvasBackground />
    </MainMenu>
  );
};

const DefaultOverwriteConfirmDialog = () => {
  return (
    <OverwriteConfirmDialog __fallback>
      <OverwriteConfirmDialog.Actions.SaveToDisk />
      <OverwriteConfirmDialog.Actions.ExportToImage />
    </OverwriteConfirmDialog>
  );
};

const LayerUI = ({
  actionManager,
  appState,
  files,
  setAppState,
  elements,
  canvas,
  onLockToggle,
  onPenModeToggle,
  showExitZenModeBtn,
  renderTopLeftUI,
  renderTopRightUI,
  renderCustomStats,
  UIOptions,
  onExportImage,
  renderWelcomeScreen,
  children,
  app,
  defaultUIEnabled,
  zoomUIEnabled,
  scrollBackToContentUIEnabled,
  isCollaborating,
  generateLinkForSelection,
  currentUserControls,
}: LayerUIProps) => {
  const editorInterface = useEditorInterface();
  const appProps = useAppProps();
  const stylesPanelMode = useStylesPanelMode();
  const isCompactStylesPanel = stylesPanelMode === "compact";

  const shouldRenderToolbar =
    defaultUIEnabled &&
    !appState.viewModeEnabled &&
    appState.openDialog?.name !== "elementLinkSelector";

  // The edge the toolbar is docked to, which also picks the regions' layout:
  // while the toolbar isn't rendered, the default (top) one. Phones render
  // their own toolbar (MobileMenu).
  const toolbarPosition =
    editorInterface.formFactor === "phone" || !shouldRenderToolbar
      ? "top"
      : getEffectiveToolbarPosition(appState, UIOptions);
  const isToolbarVertical =
    toolbarPosition === "left" || toolbarPosition === "right";
  // the column a left/right-docked toolbar is in: the one physically on that
  // side — the columns are mirrored in RTL
  const toolbarColumn = !isToolbarVertical
    ? null
    : (toolbarPosition === "left") !== !!getLanguage().rtl
    ? "left"
    : "right";
  const ToolbarStack = isToolbarVertical ? Stack.Col : Stack.Row;

  const regionsRef = React.useRef<HTMLDivElement>(null);
  const toolbarFoldedCount = useToolbarFolding(
    regionsRef,
    // the desktop regions (and the toolbar in them) are rendered
    editorInterface.formFactor !== "phone" && shouldRenderToolbar
      ? toolbarPosition
      : null,
    stylesPanelMode,
  );
  useFooterFloor(
    regionsRef,
    editorInterface.formFactor !== "phone" && toolbarPosition === "bottom",
  );

  // moving the toolbar with its grip (phones render their own toolbar)
  const isToolbarMovable =
    editorInterface.formFactor !== "phone" &&
    UIOptions.toolbar?.movable !== false;
  /**
   * While the grip is held: where the toolbar can dock (relative to
   * `.exc-regions`, measured once per press), and would if released now
   */
  const [dockPreview, setDockPreview] = React.useState<
    | (Omit<ToolbarDockPreview, "thickness"> & {
        rects: Partial<
          Record<
            ToolbarPosition,
            NonNullable<ReturnType<typeof measureDockPreview>>
          >
        >;
      })
    | null
  >(null);
  const showDockPreview = (preview: ToolbarDockPreview | null) => {
    if (!preview) {
      setDockPreview(null);
      return;
    }
    setDockPreview((prev) => {
      let rects = prev?.rects;
      if (!rects) {
        rects = {};
        for (const edge of TOOLBAR_POSITIONS) {
          const rect =
            regionsRef.current &&
            measureDockPreview(regionsRef.current, edge, preview.thickness);
          if (rect) {
            rects[edge] = rect;
          }
        }
      }
      return { rects, target: preview.target, dragging: preview.dragging };
    });
  };
  /** set when the grip docks the toolbar: animate it into its new slot */
  const pendingSnapRef = React.useRef<{
    from?: DOMRect;
    focus?: boolean;
  } | null>(null);
  const dockToolbar = (
    edge: ToolbarPosition,
    snap: { from?: DOMRect; focus?: boolean },
  ) => {
    pendingSnapRef.current = snap;
    actionManager.executeAction(actionSetToolbarPosition, "ui", edge);
  };
  // the toolbar remounts in its new slot: slide it in from where it was
  React.useLayoutEffect(() => {
    const snap = pendingSnapRef.current;
    pendingSnapRef.current = null;
    const row = regionsRef.current?.querySelector<HTMLElement>(
      ".App-toolbar-container",
    );
    if (!snap || !row) {
      return;
    }
    if (snap.focus) {
      row.querySelector<HTMLElement>(".App-toolbar__grip")?.focus();
    }
    if (snap.from && row.animate && !prefersReducedMotion(row)) {
      const to = row.getBoundingClientRect();
      const dx =
        snap.from.left + snap.from.width / 2 - (to.left + to.width / 2);
      const dy =
        snap.from.top + snap.from.height / 2 - (to.top + to.height / 2);
      row.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
        { duration: 250, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
      );
    }
  }, [toolbarPosition]);
  const tunnels = useInitializeTunnels();

  const spacing = isCompactStylesPanel
    ? {
        menuTopGap: 4,
        toolbarColGap: 4,
        toolbarRowGap: 1,
        toolbarInnerRowGap: 0.5,
        islandPadding: 1,
        collabMarginLeft: 8,
      }
    : {
        menuTopGap: 6,
        toolbarColGap: 4,
        toolbarRowGap: 1,
        toolbarInnerRowGap: 1,
        islandPadding: 1,
        collabMarginLeft: 8,
      };

  const TunnelsJotaiProvider = tunnels.tunnelsJotai.Provider;

  const [eyeDropperState, setEyeDropperState] = useAtom(activeEyeDropperAtom);

  const renderJSONExportDialog = () => {
    if (!UIOptions.canvasActions.export) {
      return null;
    }

    return (
      <JSONExportDialog
        elements={elements}
        appState={appState}
        files={files}
        actionManager={actionManager}
        exportOpts={UIOptions.canvasActions.export}
        canvas={canvas}
        setAppState={setAppState}
      />
    );
  };

  const renderImageExportDialog = () => {
    if (
      !UIOptions.canvasActions.saveAsImage ||
      appState.openDialog?.name !== "imageExport"
    ) {
      return null;
    }

    return (
      <ImageExportDialog
        elements={elements}
        appState={appState}
        files={files}
        actionManager={actionManager}
        onExportImage={onExportImage}
        onCloseRequest={() => setAppState({ openDialog: null })}
        name={app.getName()}
        fontResolvers={app.fonts.instance.fontResolvers}
      />
    );
  };

  const minimapUIEnabled = actionManager.isActionEnabled(actionToggleMinimap);

  // editor items of the regions, laid out (and collapsed) together with
  // host `<Region.Item>`s — see `RegionItemSpec.order` for their positions.
  // They never collapse unless `extra` says so.
  const editorItem = (
    id: string,
    order: number,
    content: React.ReactNode,
    extra?: Partial<RegionItemSpec>,
  ): RegionItemSpec => ({
    id: `editor:${id}`,
    order,
    content,
    priority: Infinity,
    collapse: "rigid",
    minWidth: 0,
    minHeight: 0,
    // the phone layout renders its own editor UI
    mobile: "hide",
    seq: -1,
    ...extra,
  });

  const renderCanvasActions = () => (
    <div
      style={{ position: "relative" }}
      className={
        // a toolbar docked below the menu, in its column: the welcome
        // screen's menu hint points at the menu from beside it instead
        // (its arrow would hang down over the toolbar)
        toolbarColumn === "left"
          ? "exc-menu-hint-anchor--toolbar-below"
          : undefined
      }
    >
      <RegionCluster
        area="top-left"
        className="exc-region-top-left-content"
        budget="region"
        floor
        editorItems={[
          ...(renderTopLeftUI
            ? [
                editorItem(
                  "host-top-left",
                  -10,
                  <div className="exc-region-top-left-host-slot">
                    {renderTopLeftUI(false, appState)}
                  </div>,
                ),
              ]
            : []),
          editorItem("main-menu", 0, <tunnels.MainMenuTunnel.Out />),
        ]}
      />
      {renderWelcomeScreen && <tunnels.WelcomeScreenMenuHintTunnel.Out />}
    </div>
  );

  const renderSelectedShapeActions = () => {
    return (
      <Section
        heading="selectedShapeActions"
        className={clsx("selected-shape-actions zen-mode-transition", {
          "transition-left": appState.zenModeEnabled,
        })}
      >
        {isCompactStylesPanel ? (
          <Island
            className={clsx("compact-shape-actions-island")}
            padding={0}
            data-viewport-ui="side"
            data-viewport-ui-name="stylesPanel"
          >
            <CompactShapeActions
              appState={appState}
              elementsMap={app.scene.getNonDeletedElementsMap()}
              renderAction={actionManager.renderAction}
              app={app}
              setAppState={setAppState}
            />
          </Island>
        ) : (
          <Island
            className={CLASSES.SHAPE_ACTIONS_MENU}
            padding={2}
            data-viewport-ui="side"
            data-viewport-ui-name="stylesPanel"
          >
            <SelectedShapeActions
              appState={appState}
              elementsMap={app.scene.getNonDeletedElementsMap()}
              renderAction={actionManager.renderAction}
              app={app}
            />
          </Island>
        )}
      </Section>
    );
  };

  /**
   * The main toolbar (+ the collab laser button). Rendered in the region of
   * the edge it's docked to: top-center, a left/right toolbar rail, or the
   * footer band's center.
   */
  const renderToolbar = () =>
    shouldRenderToolbar && (
      <Section heading="shapes">
        {(heading: React.ReactNode) => (
          <div
            className="App-toolbar-anchor"
            data-toolbar-position={toolbarPosition}
          >
            {/* the welcome-screen hint points at the toolbar from the canvas */}
            {renderWelcomeScreen && (
              <tunnels.WelcomeScreenToolbarHintTunnel.Out />
            )}
            <Stack.Col gap={spacing.toolbarColGap} align="start">
              <ToolbarStack
                gap={spacing.toolbarRowGap}
                className={clsx("App-toolbar-container", {
                  "zen-mode": appState.zenModeEnabled,
                })}
              >
                <Toolbar
                  app={app}
                  appState={appState}
                  setAppState={setAppState}
                  UIOptions={UIOptions}
                  onPenModeToggle={onPenModeToggle}
                  onLockToggle={onLockToggle}
                  heading={heading}
                  foldedCount={toolbarFoldedCount}
                  position={toolbarPosition}
                  grip={
                    isToolbarMovable && (
                      <ToolbarGrip
                        position={toolbarPosition}
                        onDock={dockToolbar}
                        onPreview={showDockPreview}
                        onExit={() => app.focusContainer()}
                      />
                    )
                  }
                />
                {isCollaborating && (
                  <Island
                    style={{
                      ...(isToolbarVertical
                        ? {
                            marginTop: spacing.collabMarginLeft,
                            justifySelf: "center",
                          }
                        : {
                            marginLeft: spacing.collabMarginLeft,
                            alignSelf: "center",
                          }),
                      height: "fit-content",
                    }}
                  >
                    <LaserPointerButton
                      title={t("toolBar.laser")}
                      checked={appState.activeTool.type === TOOL_TYPE.laser}
                      onChange={() =>
                        app.setActiveTool({ type: TOOL_TYPE.laser })
                      }
                      isMobile
                    />
                  </Island>
                )}
              </ToolbarStack>
            </Stack.Col>
          </div>
        )}
      </Section>
    );

  /**
   * The hint text: next to a top/bottom-docked toolbar (on its canvas side),
   * else at the top center.
   */
  const renderHint = () =>
    shouldRenderToolbar &&
    !appState.zenModeEnabled && (
      <div
        className={clsx("exc-toolbar-hint", {
          "exc-toolbar-hint--below-toolbar": toolbarPosition === "top",
          "exc-toolbar-hint--above-toolbar": toolbarPosition === "bottom",
        })}
      >
        <HintViewer
          appState={appState}
          isMobile={editorInterface.formFactor === "phone"}
          editorInterface={editorInterface}
          app={app}
        />
      </div>
    );

  /**
   * A left/right-docked toolbar, at the outer edge of its column's center
   * region: below the column's top region (which doesn't move), beside the
   * center region's panel (which moves aside).
   */
  const renderToolbarRail = () => (
    <div className="exc-region-toolbar-rail">{renderToolbar()}</div>
  );

  /**
   * The editor UI is laid out in 3×3 logical regions (see `.exc-regions` in
   * styles.scss for the how and why). The top and center regions stack in
   * three columns; the bottom regions form a separate footer band:
   *
   *   top-left     top-center     top-right
   *   center-left                 center-right
   *   bottom-left  bottom-center  bottom-right
   */
  const renderUIRegions = () => {
    const shouldRenderSelectedShapeActions =
      defaultUIEnabled && showSelectedShapeActions(appState, elements);

    const shouldShowStats =
      defaultUIEnabled &&
      appState.stats.open &&
      !appState.zenModeEnabled &&
      !appState.viewModeEnabled &&
      appState.openDialog?.name !== "elementLinkSelector";

    const shouldRenderCanvasActions =
      defaultUIEnabled || (zoomUIEnabled && app.isNavigationEnabled());

    const shouldRenderMinimap =
      shouldRenderCanvasActions && minimapUIEnabled && appState.minimapEnabled;

    return (
      <div
        ref={regionsRef}
        className={clsx("exc-regions", {
          "exc-regions--minimap": shouldRenderMinimap,
        })}
        style={
          {
            // gap between vertically stacked regions, e.g. between the
            // top-left menu and the styles panel below it
            "--exc-regions-row-gap": `calc(var(--space-factor) * ${spacing.menuTopGap})`,
          } as React.CSSProperties
        }
      >
        {dockPreview &&
          TOOLBAR_POSITIONS.map((edge) => {
            const rect = dockPreview.rects[edge];
            // not over the toolbar until it's dragged away from its edge
            if (!rect || (edge === toolbarPosition && !dockPreview.dragging)) {
              return null;
            }
            return (
              <div
                key={edge}
                className={clsx(
                  "exc-toolbar-dock-preview",
                  `exc-toolbar-dock-preview--${edge}`,
                  {
                    "exc-toolbar-dock-preview--active":
                      edge === dockPreview.target,
                  },
                )}
                data-testid={`toolbar-dock-preview-${edge}`}
                style={{
                  left: rect.left,
                  top: rect.top,
                  width: rect.width,
                  height: rect.height,
                }}
              />
            );
          })}
        <div className="exc-region-columns">
          <div className="exc-region-column-left">
            <div className="exc-region exc-region-top-left">
              {renderCanvasActions()}
            </div>
            <div
              className={clsx("exc-region exc-region-center-left", {
                "exc-region-center--toolbar": toolbarColumn === "left",
              })}
            >
              {toolbarColumn === "left" && renderToolbarRail()}
              <RegionCluster
                area="center-left"
                budget="column"
                editorItems={[
                  ...(shouldRenderSelectedShapeActions
                    ? [
                        editorItem(
                          "styles-panel",
                          0,
                          <div
                            className={clsx(
                              "selected-shape-actions-container",
                              {
                                "selected-shape-actions-container--compact":
                                  isCompactStylesPanel,
                              },
                            )}
                          >
                            {renderSelectedShapeActions()}
                          </div>,
                          // scrolls (down to this height) instead of
                          // collapsing
                          {
                            minHeight: 120,
                            className: "exc-region-item--self-scrolling",
                          },
                        ),
                      ]
                    : []),
                  // in compact UI the pen mode button lives outside the
                  // toolbar, as a separate floating button below the compact
                  // actions menu (same as we render it on mobile); shown
                  // alongside the compact actions island, i.e. when a
                  // drawing tool or elements are selected
                  ...(isCompactStylesPanel &&
                  !appState.viewModeEnabled &&
                  shouldRenderSelectedShapeActions
                    ? [
                        editorItem(
                          "pen-mode",
                          1,
                          <PenModeButton
                            checked={appState.penMode}
                            onChange={() => onPenModeToggle(null)}
                            title={t("toolBar.penMode")}
                            isMobile
                            penDetected={appState.penDetected}
                          />,
                          { className: "exc-region-item--pen-mode" },
                        ),
                      ]
                    : []),
                ]}
              />
            </div>
          </div>
          <div className="exc-region-column-center">
            <div className="exc-region-top-center">
              {toolbarPosition === "top" && renderToolbar()}
              {toolbarPosition !== "bottom" && renderHint()}
            </div>
          </div>
          <div className="exc-region-column-right">
            <div
              className={clsx(
                "exc-region exc-region-top-right zen-mode-transition",
                {
                  "transition-right": appState.zenModeEnabled,
                  "exc-region-top-right--compact": isCompactStylesPanel,
                },
              )}
            >
              <RegionCluster
                area="top-right"
                className="exc-region-top-right-content"
                budget="region"
                floor
                editorItems={[
                  ...(defaultUIEnabled && appState.collaborators.size > 0
                    ? [
                        editorItem(
                          "user-list",
                          0,
                          <UserList
                            collaborators={appState.collaborators}
                            userToFollow={
                              appProps.userToFollow?.socketId || null
                            }
                            currentUserControls={currentUserControls}
                          />,
                          // collapses avatars into a "+N" pill as its
                          // width shrinks
                          {
                            collapse: "shrink",
                            minWidth: getUserListMinWidth(
                              appState.collaborators,
                            ),
                          },
                        ),
                      ]
                    : []),
                  ...(renderTopRightUI
                    ? [
                        editorItem(
                          "host-top-right",
                          10,
                          <div className="exc-region-top-right-host-slot">
                            {renderTopRightUI(
                              editorInterface.formFactor === "phone",
                              appState,
                            )}
                          </div>,
                        ),
                      ]
                    : []),
                  ...(!appState.viewModeEnabled &&
                  appState.openDialog?.name !== "elementLinkSelector" &&
                  // hide button when sidebar docked
                  (!isSidebarDocked ||
                    appState.openSidebar?.name !== DEFAULT_SIDEBAR.name)
                    ? [
                        editorItem(
                          "sidebar-trigger",
                          100,
                          <tunnels.DefaultSidebarTriggerTunnel.Out />,
                        ),
                      ]
                    : []),
                ]}
              />
            </div>
            <div
              className={clsx("exc-region exc-region-center-right", {
                "exc-region-center--toolbar": toolbarColumn === "right",
              })}
            >
              <RegionCluster
                area="center-right"
                budget="column"
                editorItems={
                  shouldShowStats
                    ? [
                        editorItem(
                          "stats",
                          0,
                          <Stats
                            app={app}
                            onClose={() => {
                              actionManager.executeAction(actionToggleStats);
                            }}
                            renderCustomStats={renderCustomStats}
                          />,
                          // scrolls (down to this height) instead of
                          // collapsing
                          {
                            minHeight: 120,
                            className: "exc-region-item--self-scrolling",
                          },
                        ),
                      ]
                    : []
                }
              />
              {toolbarColumn === "right" && renderToolbarRail()}
            </div>
          </div>
        </div>

        <footer
          className={clsx("exc-region-bottom", {
            "exc-region-bottom--toolbar": toolbarPosition === "bottom",
          })}
        >
          <div className="exc-region exc-region-bottom-left">
            {shouldRenderMinimap && (
              <Minimap
                className={clsx("zen-mode-transition", {
                  "transition-bottom": appState.zenModeEnabled,
                })}
              />
            )}
            <RegionCluster
              area="bottom-left"
              budget="band"
              budgetKey={toolbarPosition === "bottom"}
              className="exc-region-row"
              editorItems={
                shouldRenderCanvasActions
                  ? [
                      editorItem(
                        "canvas-actions",
                        0,
                        <Section heading="canvasActions">
                          {(zoomUIEnabled || minimapUIEnabled) &&
                            app.isNavigationEnabled() && (
                              <ZoomActions
                                actionManager={actionManager}
                                zoomUIEnabled={zoomUIEnabled}
                                minimapUIEnabled={minimapUIEnabled}
                                zenModeEnabled={appState.zenModeEnabled}
                              />
                            )}
                          {defaultUIEnabled && !appState.viewModeEnabled && (
                            <UndoRedoActions
                              renderAction={actionManager.renderAction}
                              className={clsx("zen-mode-transition", {
                                "transition-bottom": appState.zenModeEnabled,
                              })}
                            />
                          )}
                        </Section>,
                      ),
                    ]
                  : []
              }
            />
          </div>
          {toolbarPosition === "bottom" && (
            <div className="exc-region-bottom-toolbar">
              {renderToolbar()}
              {renderHint()}
            </div>
          )}
          {/* `display: contents` — except with a bottom-docked toolbar, where
              it's the band's end column (see `.exc-region-bottom--toolbar`) */}
          <div className="exc-region-bottom-end">
            <div className="exc-region-bottom-center">
              <tunnels.FooterCenterTunnel.Out />
            </div>
            <div
              className={clsx(
                "exc-region exc-region-bottom-right zen-mode-transition",
                {
                  "transition-right": appState.zenModeEnabled,
                },
              )}
            >
              <RegionCluster
                area="bottom-right"
                budget="band"
                budgetKey={toolbarPosition === "bottom"}
                className="exc-region-row"
                editorItems={
                  defaultUIEnabled || renderWelcomeScreen
                    ? [
                        editorItem(
                          "help",
                          100,
                          <div style={{ position: "relative" }}>
                            {renderWelcomeScreen && (
                              <tunnels.WelcomeScreenHelpHintTunnel.Out />
                            )}
                            {defaultUIEnabled && (
                              <HelpButton
                                onClick={() =>
                                  actionManager.executeAction(actionShortcuts)
                                }
                              />
                            )}
                          </div>,
                        ),
                      ]
                    : []
                }
              />
            </div>
          </div>
        </footer>

        {(appState.toast ||
          (scrollBackToContentUIEnabled && appState.scrolledOutside) ||
          appProps.viewportStatusFrame?.label) && (
          <FloatingStatusStack>
            {appState.toast && (
              <Toast
                message={appState.toast.message}
                onClose={() => setAppState({ toast: null })}
                duration={appState.toast.duration}
                closable={appState.toast.closable}
                action={appState.toast.action}
                timerKey={appState.toast}
              />
            )}
            {!appState.toast &&
              scrollBackToContentUIEnabled &&
              appState.scrolledOutside && (
                <button
                  type="button"
                  className="scroll-back-to-content"
                  onClick={() => {
                    setAppState((appState) => ({
                      ...getScrollToContentState(elements, appState),
                    }));
                  }}
                >
                  {t("buttons.scrollBackToContent")}
                </button>
              )}
            {appProps.viewportStatusFrame?.label && (
              <ViewportStatusBadge
                label={appProps.viewportStatusFrame.label}
                border={appProps.viewportStatusFrame.border}
              />
            )}
          </FloatingStatusStack>
        )}

        {/* pinned to the UI area rather than docked into a region, so that it
            doesn't fade out with the bottom-right region in zen mode */}
        {defaultUIEnabled && (
          <ExitZenModeButton
            actionManager={actionManager}
            showExitZenModeBtn={showExitZenModeBtn}
          />
        )}
      </div>
    );
  };

  const renderSidebars = () => {
    if (!defaultUIEnabled) {
      return null;
    }

    return (
      <DefaultSidebar
        __fallback
        onDock={(docked) => {
          trackEvent(
            "sidebar",
            `toggleDock (${docked ? "dock" : "undock"})`,
            `(${
              editorInterface.formFactor === "phone" ? "mobile" : "desktop"
            })`,
          );
        }}
      />
    );
  };

  const isSidebarDocked = useAtomValue(isSidebarDockedAtom);
  const isSidebarDockedAndFits = !!(
    appState.openSidebar &&
    isSidebarDocked &&
    editorInterface.canFitSidebar
  );

  const layerUIJSX = (
    <>
      {/* ------------------------- tunneled UI ---------------------------- */}
      {/* make sure we render host app components first so that we can detect
          them first on initial render to optimize layout shift */}
      {children}
      {/* Fallback entry points are the default UI. Host components above keep
          rendering into the outlets below even when defaults are disabled. */}
      {defaultUIEnabled && (
        <>
          <DefaultMainMenu UIOptions={UIOptions} />
          <DefaultSidebar.Trigger
            __fallback
            icon={sidebarRightIcon}
            title={capitalizeString(t("toolBar.library"))}
            onToggle={(open) => {
              if (open) {
                trackEvent(
                  "sidebar",
                  `${DEFAULT_SIDEBAR.name} (open)`,
                  `button (${
                    editorInterface.formFactor === "phone"
                      ? "mobile"
                      : "desktop"
                  })`,
                );
              }
            }}
            tab={DEFAULT_SIDEBAR.defaultTab}
          />
        </>
      )}
      {/* Keep supporting surfaces available to host-supplied UI, including
          MainMenu.DefaultItems. */}
      <DefaultOverwriteConfirmDialog />
      {appState.openDialog?.name === "ttd" && <TTDDialog __fallback />}
      {/* ------------------------------------------------------------------ */}

      {defaultUIEnabled && appState.isLoading && <LoadingMessage delay={250} />}
      {defaultUIEnabled && appState.errorMessage && (
        <ErrorDialog onClose={() => setAppState({ errorMessage: null })}>
          {appState.errorMessage}
        </ErrorDialog>
      )}
      {defaultUIEnabled &&
        eyeDropperState &&
        editorInterface.formFactor !== "phone" && (
          <EyeDropper
            colorPickerType={eyeDropperState.colorPickerType}
            onCancel={() => {
              setEyeDropperState(null);
            }}
            onChange={(
              colorPickerType,
              color,
              selectedElements,
              { altKey },
            ) => {
              if (
                colorPickerType !== "elementBackground" &&
                colorPickerType !== "elementStroke"
              ) {
                return;
              }

              const property =
                altKey && eyeDropperState.swapPreviewOnAlt
                  ? colorPickerType === "elementBackground"
                    ? "strokeColor"
                    : "backgroundColor"
                  : colorPickerType === "elementBackground"
                  ? "backgroundColor"
                  : "strokeColor";

              if (selectedElements.length) {
                const elementsMap = arrayToMap(elements);
                // a note's visible text is its label, so stroke picks
                // include bound labels
                const targets = getSelectedElements(elements, appState, {
                  includeBoundTextElement: property === "strokeColor",
                });
                for (const element of targets) {
                  mutateElement(
                    element,
                    elementsMap,
                    getColorUpdate(element, property, color, elementsMap),
                  );
                  ShapeCache.delete(element);
                }
                app.scene.triggerUpdate();
              } else {
                setAppState(
                  getColorTargetAppStateUpdates(
                    resolveColorTarget(appState, elements, property),
                    color,
                  ) as Pick<AppState, ColorDefaultKey>,
                );
              }
            }}
            onSelect={(color, event) => {
              setEyeDropperState((state) => {
                return state?.keepOpenOnAlt && event.altKey ? state : null;
              });
              eyeDropperState?.onSelect?.(color, event);
            }}
          />
        )}
      {appState.openDialog?.name === "help" && (
        <HelpDialog
          onClose={() => {
            setAppState({ openDialog: null });
          }}
        />
      )}
      <ActiveConfirmDialog />
      {defaultUIEnabled && appState.openDialog?.name === "elementLinkSelector" && (
        <ElementLinkDialog
          sourceElementId={appState.openDialog.sourceElementId}
          onClose={() => {
            setAppState({
              openDialog: null,
            });
          }}
          scene={app.scene}
          appState={appState}
          generateLinkForSelection={generateLinkForSelection}
        />
      )}
      <tunnels.OverwriteConfirmDialogTunnel.Out />
      {renderImageExportDialog()}
      {renderJSONExportDialog()}
      {defaultUIEnabled && appState.openDialog?.name === "charts" && (
        <PasteChartDialog
          data={appState.openDialog.data}
          rawText={appState.openDialog.rawText}
          onClose={() =>
            setAppState({
              openDialog: null,
            })
          }
        />
      )}
      {editorInterface.formFactor === "phone" && (
        <MobileMenu
          app={app}
          appState={appState}
          elements={elements}
          actionManager={actionManager}
          renderJSONExportDialog={renderJSONExportDialog}
          renderImageExportDialog={renderImageExportDialog}
          setAppState={setAppState}
          onPenModeToggle={onPenModeToggle}
          renderTopLeftUI={renderTopLeftUI}
          renderTopRightUI={renderTopRightUI}
          renderSidebars={renderSidebars}
          renderWelcomeScreen={renderWelcomeScreen}
          defaultUIEnabled={defaultUIEnabled}
          scrollBackToContentUIEnabled={scrollBackToContentUIEnabled}
        />
      )}
      {editorInterface.formFactor !== "phone" && (
        <>
          {appProps.viewportStatusFrame?.border && (
            <ViewportStatusBorder
              border={appProps.viewportStatusFrame.border}
              style={
                isSidebarDockedAndFits
                  ? {
                      // flush against the sidebar's own visible edge, not
                      // just the --right-sidebar-width column it reserves
                      // (which includes the sidebar's own outer margin).
                      // Logical: the sidebar docks on the left in RTL.
                      insetInlineEnd: `calc(var(--right-sidebar-width) - var(--space-factor) * 2)`,
                    }
                  : undefined
              }
            />
          )}
          <div
            className={clsx("layer-ui__wrapper", {
              "layer-ui__wrapper--sidebar-docked": isSidebarDockedAndFits,
            })}
            style={
              isSidebarDockedAndFits
                ? {
                    // flush against the sidebar's visible edge (like the
                    // canvas underneath), not the --right-sidebar-width
                    // column it reserves — the 8px difference is the
                    // sidebar's own outer margin, which would otherwise be
                    // a dead gap between the UI area and the sidebar
                    width: `calc(100% - (var(--right-sidebar-width) - var(--space-factor) * 2))`,
                  }
                : {}
            }
          >
            {renderWelcomeScreen && <tunnels.WelcomeScreenCenterTunnel.Out />}
            {renderUIRegions()}
          </div>
          {renderSidebars()}
        </>
      )}
    </>
  );

  return (
    <UIAppStateContext.Provider value={appState}>
      <TunnelsJotaiProvider>
        <TunnelsContext.Provider value={tunnels}>
          {layerUIJSX}
        </TunnelsContext.Provider>
      </TunnelsJotaiProvider>
    </UIAppStateContext.Provider>
  );
};

const stripIrrelevantAppStateProps = (appState: AppState): UIAppState => {
  const {
    cursorButton,
    scrollX,
    scrollY,
    zoom,
    shouldCacheIgnoreZoom,
    snapLines,
    originSnapOffset,
    suggestedBinding,
    frameToHighlight,
    elementsToHighlight,
    ...ret
  } = appState;
  return ret;
};

const areEqual = (prevProps: LayerUIProps, nextProps: LayerUIProps) => {
  // short-circuit early
  if (prevProps.children !== nextProps.children) {
    return false;
  }

  const { canvas: _pC, appState: prevAppState, ...prev } = prevProps;
  const { canvas: _nC, appState: nextAppState, ...next } = nextProps;

  return (
    isShallowEqual(
      // asserting AppState because we're being passed the whole AppState
      // but resolve to only the UI-relevant props
      stripIrrelevantAppStateProps(prevAppState as AppState),
      stripIrrelevantAppStateProps(nextAppState as AppState),
      {
        selectedElementIds: isShallowEqual,
        selectedGroupIds: isShallowEqual,
      },
    ) && isShallowEqual(prev, next)
  );
};

export default React.memo(LayerUI, areEqual);
