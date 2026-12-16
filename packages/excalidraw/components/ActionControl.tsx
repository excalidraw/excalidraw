import React, { createContext, useContext } from "react";

import { actions as builtInActions } from "../actions/register";
import { useUIAppState } from "../context/ui-appState";

import { useApp, useExcalidrawActionManager } from "./App.context";

import type { ActionManager } from "../actions/manager";
import type { Action, ActionName } from "../actions/types";

export type ActionControlProps = {
  /** additional data for the control, i.e. which collaborator to show */
  data?: Record<string, any>;
};

/** The UI control of each built-in action, by action name. */
export type ActionControls = Partial<
  Record<ActionName, React.ComponentType<ActionControlProps>>
>;

/**
 * The default control of each built-in action (`ACTION_CONTROLS` from
 * `./controls`), provided by LayerUI.
 *
 * Injected rather than imported, so the control files can render
 * `<ActionControl>` themselves (e.g. for nested actions) without an import
 * cycle.
 */
export const ActionControlsContext = createContext<ActionControls>({});
ActionControlsContext.displayName = "ActionControlsContext";

/**
 * Renders the UI control of an action: the action's own `PanelComponent` (a
 * host action's), else the default control of the built-in action.
 *
 * Renders nothing when the action isn't registered, the host turned it off
 * (`UIOptions.canvasActions`), or a host action without a `PanelComponent`
 * replaced the built-in one.
 */
export const ActionControl = ({
  name,
  data,
}: ActionControlProps & { name: ActionName }) => {
  const actionManager = useExcalidrawActionManager();
  const defaultControls = useContext(ActionControlsContext);

  return renderActionControl(actionManager, defaultControls, name, data);
};

/**
 * The element `<ActionControl>` renders, or `null` when there's none. Also
 * the `renderAction` prop of `PanelComponent`s, which has always returned
 * `null` then.
 */
const renderActionControl = (
  actionManager: ActionManager,
  defaultControls: ActionControls,
  name: ActionName,
  data: ActionControlProps["data"],
) => {
  const action = actionManager.actions[name];

  if (!action || !actionManager.isActionAllowedByCanvasActions(name)) {
    return null;
  }

  // built-in actions have no PanelComponent, so this is a host action's
  // (possibly one replacing a built-in action of the same name)
  if (action.PanelComponent) {
    return <PanelComponentControl action={action} data={data} />;
  }

  // the default control runs the built-in action, so it's no UI for a host
  // action replacing it
  if (!builtInActions.includes(action)) {
    return null;
  }

  const DefaultControl = defaultControls[name];
  return DefaultControl ? <DefaultControl data={data} /> : null;
};

/**
 * A host action's `PanelComponent`, rendered with the props it always
 * received.
 */
const PanelComponentControl = ({
  action,
  data,
}: {
  action: Action;
  data: ActionControlProps["data"];
}) => {
  const app = useApp();
  const actionManager = useExcalidrawActionManager();
  const defaultControls = useContext(ActionControlsContext);
  // re-render with the editor UI, like it used to
  useUIAppState();

  const PanelComponent = action.PanelComponent!;

  return (
    <PanelComponent
      elements={actionManager.getElementsIncludingDeleted()}
      appState={actionManager.getAppState()}
      updateData={(formState?: any) =>
        actionManager.executeInteractiveAction(action, formState)
      }
      appProps={app.props}
      app={app}
      data={data}
      renderAction={(name, data) =>
        renderActionControl(actionManager, defaultControls, name, data)
      }
    />
  );
};
