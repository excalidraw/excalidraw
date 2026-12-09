import type { ActionManager } from "../../actions/manager";
import type { Action } from "../../actions/types";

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
  predicate?: boolean | Action["predicate"];
  shortcut?: string | null;
  /** if false, command will not show while in view mode */
  viewMode?: boolean;
  perform: (data: {
    actionManager: ActionManager;
    event: React.MouseEvent | React.KeyboardEvent | KeyboardEvent;
  }) => void;
};
