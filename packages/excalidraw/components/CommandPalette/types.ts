import type { ExcalidrawElement } from "@excalidraw/element/types";

import type { ActionManager } from "../../actions/manager";
import type { Action } from "../../actions/types";
import type {
  AppClassProperties,
  AppState,
  ExcalidrawProps,
} from "../../types";

/**
 * Whether a command palette item is shown, evaluated when the palette opens.
 */
export type CommandPaletteItemPredicate = (
  elements: readonly ExcalidrawElement[],
  appState: AppState,
  appProps: ExcalidrawProps,
  /**
   * @deprecated Editor internals: will be removed in the next major version.
   * Derive what you need from `elements`, `appState` and `appProps`.
   */
  app: AppClassProperties,
) => boolean;

export type CommandPaletteItem = {
  /**
   * stable identity of the command (e.g. for "last used"). Set it when the
   * label changes with state (e.g. "Mute" ↔ "Unmute"). Defaults to `label`.
   */
  id?: string;
  label: string;
  /** additional keywords to match against
   * (appended to haystack, not displayed) */
  keywords?: string[];
  /**
   * string we should match against when searching
   * (deburred name + keywords)
   */
  haystack?: string;
  icon?: Action["icon"];
  category: string;
  order?: number;
  predicate?: boolean | CommandPaletteItemPredicate;
  shortcut?: string | null;
  /** if false, command will not show while in view mode */
  viewMode?: boolean;
  perform: (data: {
    /**
     * @deprecated Editor internals: will be removed in the next major version.
     * Use `excalidrawAPI.executeAction(name)` to run an action.
     */
    actionManager: ActionManager;
    event: React.MouseEvent | React.KeyboardEvent | KeyboardEvent;
  }) => void;
};
