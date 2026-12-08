import clsx from "clsx";
import { createPortal } from "react-dom";

import { CLASSES, THEME } from "@excalidraw/common";
import { showSelectedShapeActions } from "@excalidraw/element";

import { useUIAppState } from "../context/ui-appState";

import { SelectedShapeActions } from "./Actions";
import {
  StylesPanelModeContext,
  useApp,
  useExcalidrawActionManager,
  useExcalidrawElements,
} from "./App.context";

export type StylesPanelProps = {
  /**
   * An element outside the editor to render the panel into, for a host that
   * docks it in its own layout. Omitted, the panel renders in place, which
   * must be inside the editor (e.g. in a `<Sidebar>`). `null` renders
   * nothing, for an element that isn't there yet.
   */
  container?: HTMLElement | null;
  className?: string;
};

/**
 * The styles panel (the properties and actions of the selected elements, or
 * of the active drawing tool) for a host to render where it wants, as a child
 * of `<Excalidraw>`. It's always the full panel, whatever the editor's own
 * would be (compact on tablets, a bottom bar on phones), fills the width it's
 * given, and renders nothing when there's nothing to style, so its container
 * is then `:empty`.
 *
 * Remove the editor's own panel with `ui={{ disabled: { stylesPanel: true } }}`.
 */
export const StylesPanel = ({ container, className }: StylesPanelProps) => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = useExcalidrawElements();
  const actionManager = useExcalidrawActionManager();

  if (container === null || !showSelectedShapeActions(appState, elements)) {
    return null;
  }

  const panel = (
    <StylesPanelModeContext.Provider value="full">
      <div
        className={clsx(
          CLASSES.SHAPE_ACTIONS_MENU,
          "excalidraw-styles-panel",
          className,
        )}
      >
        <SelectedShapeActions
          appState={appState}
          elementsMap={app.scene.getNonDeletedElementsMap()}
          renderAction={actionManager.renderAction}
          app={app}
        />
      </div>
    </StylesPanelModeContext.Provider>
  );

  if (!container) {
    return panel;
  }

  // outside the editor's container, so it brings the editor's styles and
  // theme along
  return createPortal(
    <div
      className={clsx("excalidraw", "excalidraw-styles-panel-container", {
        "theme--dark": appState.theme === THEME.DARK,
      })}
    >
      {panel}
    </div>,
    container,
  );
};

StylesPanel.displayName = "StylesPanel";
