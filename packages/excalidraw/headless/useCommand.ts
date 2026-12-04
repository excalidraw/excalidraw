import { useCallback, useEffect, useMemo, useState } from "react";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { useApp, useExcalidrawActionManager } from "../components/App.context";
import { useUIAppState } from "../context/ui-appState";
import { actions as builtinActions } from "../actions/register";
import { getShortcutFromShortcutName } from "../actions/shortcuts";
import { t } from "../i18n";

import type { ActionManager } from "../actions/manager";
import type { ShortcutName } from "../actions/shortcuts";
import type { TranslationKeys } from "../i18n";
import type { Action, ActionName, ActionSource } from "../actions/types";
import type { AppClassProperties, UIAppState } from "../types";

/**
 * Resolves an action's (possibly dynamic) label into a translated string.
 */
export const getCommandLabel = (
  action: Action,
  elements: readonly ExcalidrawElement[],
  appState: UIAppState,
  app: AppClassProperties,
) => {
  if (!action.label) {
    return "";
  }
  const label =
    typeof action.label === "function"
      ? action.label(elements, appState, app)
      : action.label;
  // built-in labels are translation keys; host actions' labels may also be
  // plain text, shown as-is
  return builtinActions.includes(action)
    ? t(label as unknown as TranslationKeys)
    : t(label as unknown as TranslationKeys, null, label);
};

/**
 * Resolves an action's (possibly dynamic) icon.
 */
export const getCommandIcon = (
  action: Action,
  elements: readonly ExcalidrawElement[],
  appState: UIAppState,
): React.ReactNode =>
  typeof action.icon === "function"
    ? action.icon(appState, elements)
    : action.icon;

/** A command's static metadata. */
export type CommandMeta = {
  name: ActionName;
  /** additional search keywords */
  keywords: readonly string[];
  /**
   * As declared by the command: `true` allows it in view mode, `false`
   * disallows it, `undefined` leaves it to the UI.
   */
  viewMode: boolean | undefined;
};

export type Command<TData = any> = {
  name: ActionName;
  /**
   * The command is registered and not turned off by the host
   * (`UIOptions.canvasActions`).
   */
  available: boolean;
  /** the command's predicate passes (true when it has none) */
  enabled: boolean;
  /** toggle state, for commands that have one */
  checked: boolean;
  label: string;
  icon: React.ReactNode;
  /** primary keyboard shortcut ("" when none) */
  shortcut: string;
  keywords: readonly string[];
  /**
   * Executes the command.
   *
   * Without a `source`, the command runs the way the default UI controls
   * (and the legacy `PanelComponent#updateData`) do: against the state at
   * call time, tracked as "ui". With a `source`, it goes through
   * `ActionManager#executeAction` (which also refuses user-initiated
   * commands in a non-interactive editor).
   */
  execute: (data?: TData, source?: ActionSource) => void;
};

/**
 * Re-renders when an action is registered: the host registers its actions
 * through `excalidrawAPI`, which it only gets after the editor mounted.
 */
const useActionsVersion = (actionManager: ActionManager) => {
  const [version, setVersion] = useState(actionManager.actionsVersion);

  useEffect(() => {
    const sync = () => setVersion(actionManager.actionsVersion);
    const unsubscribe = actionManager.onActionsChange.on(sync);
    // catch registrations between render and subscribing
    sync();
    return unsubscribe;
  }, [actionManager]);

  return version;
};

/**
 * The registered action, `undefined` when there's none. Re-renders only when
 * actions are registered, not with editor state.
 */
export const useAction = (name: ActionName): Action | undefined => {
  const actionManager = useExcalidrawActionManager();
  useActionsVersion(actionManager);
  return actionManager.getAction(name);
};

/**
 * Returns a function executing the command, without subscribing the component
 * to any editor state (for buttons that don't display the command's state).
 *
 * See `Command#execute()` for the semantics of `source`.
 */
export const useExecuteCommand = <TData = any>(name: ActionName) => {
  const actionManager = useExcalidrawActionManager();

  return useCallback(
    (data?: TData, source?: ActionSource) =>
      executeCommand(actionManager, name, data, source),
    [actionManager, name],
  );
};

const executeCommand = (
  actionManager: ReturnType<typeof useExcalidrawActionManager>,
  name: ActionName,
  data: unknown,
  source: ActionSource | undefined,
) => {
  // look the action up at call time — it may have been re-registered
  const action = actionManager.getAction(name);
  if (!action) {
    return;
  }
  if (source) {
    actionManager.executeAction(action, source, data);
  } else {
    actionManager.executeFromUI(action, data);
  }
};

/**
 * Resolves commands by name at call time, without subscribing the component
 * to editor state. For UIs that list many commands at once (e.g. the command
 * palette), where calling `useCommand()` per command isn't possible.
 *
 * Values match the corresponding `useCommand()` fields.
 */
export const useCommands = () => {
  const app = useApp();
  const actionManager = useExcalidrawActionManager();
  // a new resolver when actions are registered, so consumers update
  const actionsVersion = useActionsVersion(actionManager);

  return useMemo(() => {
    const getAction = (name: ActionName) => actionManager.getAction(name);

    return {
      /** the command's static metadata, `null` when it isn't registered */
      getMeta: (name: ActionName): CommandMeta | null => {
        const action = getAction(name);
        return action
          ? {
              name,
              keywords: action.keywords ?? [],
              viewMode: action.viewMode,
            }
          : null;
      },
      isEnabled: (name: ActionName) => {
        const action = getAction(name);
        return !!action && actionManager.isActionEnabled(action);
      },
      getLabel: (name: ActionName) => {
        const action = getAction(name);
        return action
          ? getCommandLabel(
              action,
              actionManager.getElementsIncludingDeleted(),
              actionManager.getAppState(),
              app,
            )
          : "";
      },
      getIcon: (name: ActionName): React.ReactNode => {
        const action = getAction(name);
        return action
          ? getCommandIcon(
              action,
              actionManager.getElementsIncludingDeleted(),
              actionManager.getAppState(),
            )
          : null;
      },
      /** see `Command#execute()` */
      execute: <TData = any>(
        name: ActionName,
        data?: TData,
        source?: ActionSource,
      ) => executeCommand(actionManager, name, data, source),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- actionsVersion: a new resolver when actions are registered
  }, [app, actionManager, actionsVersion]);
};

export type Commands = ReturnType<typeof useCommands>;

/**
 * A command: the logic half of an action (perform, predicate, checked, …)
 * along with its metadata, ready to bind to any UI.
 *
 * Re-renders with the editor UI (`UIAppState`) — not with the scene, nor with
 * hot canvas state (zoom, scroll, …). Derived values are read at render time.
 */
export const useCommand = <TData = any>(name: ActionName): Command<TData> => {
  const app = useApp();
  const actionManager = useExcalidrawActionManager();
  // NOTE deliberately not subscribed to scene changes: like the legacy
  // PanelComponents, commands re-render with the editor UI and read
  // scene-derived values (predicate, dynamic label/icon) at render time
  const appState = useUIAppState();
  useActionsVersion(actionManager);

  const action = actionManager.getAction(name) as Action<TData> | undefined;

  const execute = useExecuteCommand<TData>(name);

  if (!action) {
    return {
      name,
      available: false,
      enabled: false,
      checked: false,
      label: "",
      icon: null,
      shortcut: "",
      keywords: [],
      execute,
    };
  }

  // derived lazily: most consumers read only a couple of these
  return {
    name,
    get available() {
      return actionManager.isActionAllowedByCanvasActions(name);
    },
    get enabled() {
      return actionManager.isActionEnabled(action);
    },
    get checked() {
      return !!action.checked?.(appState);
    },
    get label() {
      return getCommandLabel(
        action,
        actionManager.getElementsIncludingDeleted(),
        appState,
        app,
      );
    },
    get icon() {
      return getCommandIcon(
        action,
        actionManager.getElementsIncludingDeleted(),
        appState,
      );
    },
    get shortcut() {
      return getShortcutFromShortcutName(name as ShortcutName);
    },
    keywords: action.keywords ?? [],
    execute,
  };
};
