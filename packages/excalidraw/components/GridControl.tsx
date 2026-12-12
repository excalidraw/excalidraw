import { useState } from "react";

import {
  MAX_GRID_DARKNESS,
  MAX_GRID_SIZE,
  MAX_GRID_STEP,
  MIN_GRID_DARKNESS,
  MIN_GRID_STEP,
  MIN_STEPPED_GRID_SIZE,
} from "@excalidraw/common";

import {
  actionDecreaseGridDarkness,
  actionDecreaseGridSize,
  actionDecreaseGridStep,
  actionIncreaseGridDarkness,
  actionIncreaseGridSize,
  actionIncreaseGridStep,
} from "../actions";
import { getShortcutFromShortcutName } from "../actions/shortcuts";
import { useUIAppState } from "../context/ui-appState";
import { t } from "../i18n";

import {
  useApp,
  useExcalidrawActionManager,
  useExcalidrawSetAppState,
} from "./App.context";
import DropdownMenu from "./dropdownMenu/DropdownMenu";
import { gridIcon, ZoomInIcon, ZoomOutIcon } from "./icons";

import type { Action } from "../actions/types";
import type { ShortcutName } from "../actions/shortcuts";

/**
 * The grid's button, next to the zoom level: opens a menu of the grid's
 * darkness, size and step, a "+" and a "−" row each. Showing the grid, and
 * snapping to it, are in the preferences (and have their shortcuts).
 */
export const GridControl = () => {
  const [isOpen, setIsOpen] = useState(false);
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const setAppState = useExcalidrawSetAppState();

  // the host may control the grid's visibility (`gridModeEnabled` prop)
  const gridShown = app.props.gridModeEnabled ?? appState.gridModeEnabled;

  const renderItem = (
    action: Action & { name: ShortcutName },
    icon: React.ReactElement,
    canChange: boolean,
  ) => (
    <DropdownMenu.Item
      icon={icon}
      shortcut={getShortcutFromShortcutName(action.name)}
      // hidden, the grid's settings are shown but can't be changed
      disabled={!gridShown || !canChange}
      data-testid={`grid-menu-${action.name}`}
      onSelect={() => actionManager.executeAction(action, "ui")}
    >
      {t(action.label as Parameters<typeof t>[0])}
    </DropdownMenu.Item>
  );

  const label = t("labels.gridSettings");

  return (
    <DropdownMenu open={isOpen}>
      <DropdownMenu.Trigger
        className="zoom-menu-trigger grid-menu-trigger"
        aria-label={label}
        title={gridShown ? label : `${label} (${t("labels.gridHidden")})`}
        data-testid="grid-menu-trigger"
        onToggle={() => {
          setIsOpen(!isOpen);
          setAppState({ openMenu: null, openPopup: null });
        }}
      >
        {gridIcon}
      </DropdownMenu.Trigger>
      {/* stays open when an item is selected: a value is often nudged more
          than once */}
      <DropdownMenu.Content
        className="zoom-menu grid-menu"
        align="start"
        onClickOutside={() => setIsOpen(false)}
      >
        {renderItem(
          actionIncreaseGridDarkness,
          ZoomInIcon,
          appState.gridDarkness < MAX_GRID_DARKNESS,
        )}
        {renderItem(
          actionDecreaseGridDarkness,
          ZoomOutIcon,
          appState.gridDarkness > MIN_GRID_DARKNESS,
        )}
        <DropdownMenu.Separator />
        {renderItem(
          actionIncreaseGridSize,
          ZoomInIcon,
          appState.gridSize < MAX_GRID_SIZE,
        )}
        {renderItem(
          actionDecreaseGridSize,
          ZoomOutIcon,
          appState.gridSize > MIN_STEPPED_GRID_SIZE,
        )}
        <DropdownMenu.Separator />
        {renderItem(
          actionIncreaseGridStep,
          ZoomInIcon,
          appState.gridStep < MAX_GRID_STEP,
        )}
        {renderItem(
          actionDecreaseGridStep,
          ZoomOutIcon,
          appState.gridStep > MIN_GRID_STEP,
        )}
      </DropdownMenu.Content>
    </DropdownMenu>
  );
};
