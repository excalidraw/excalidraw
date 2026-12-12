import { KEYS } from "@excalidraw/common";

import { isGridModeEnabled } from "../snapping";

import type { AppClassProperties } from "../types";

/**
 * The grid settings' actions are disabled while the grid is hidden (shown,
 * but they do nothing): their settings are kept for when it's shown.
 */
export const isGridSettingDisabled = (app: AppClassProperties) =>
  !isGridModeEnabled(app);

/** Alt + the key at `code`, and no other modifier */
export const isAltShortcut = (
  event: React.KeyboardEvent | KeyboardEvent,
  code: string,
) =>
  event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey &&
  !event[KEYS.CTRL_OR_CMD] &&
  event.code === code;
