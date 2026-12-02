import React, { createContext, useContext, useMemo } from "react";

import { useAction } from "../headless";
import { useUIAppState } from "../context/ui-appState";

import { useApp, useAppProps, useExcalidrawActionManager } from "./App.context";

import type { Action, ActionName } from "../actions/types";

export type ActionControlProps = {
  /** additional data for the control, i.e. which collaborator to show */
  data?: Record<string, any>;
};

/**
 * The UI control rendered for each action, by action name. Controls read and
 * write editor state through the headless hooks (`useCommand`, `useProperty`,
 * …) rather than through props.
 */
export type ActionControls = Partial<
  Record<ActionName, React.ComponentType<ActionControlProps>>
>;

/** only the controls set by `<ActionControlsProvider>`s, not the defaults */
const ActionControlsContext = createContext<ActionControls>({});

/**
 * The default control of each built-in action, provided by the editor
 * (`defaultActionControls` from `./controls`).
 *
 * Injected rather than imported, so the control files can render
 * `<ActionControl>` themselves (e.g. for nested actions) without an import
 * cycle.
 */
export const DefaultActionControlsContext = createContext<ActionControls>({});
DefaultActionControlsContext.displayName = "DefaultActionControlsContext";

const getOwnControl = (controls: ActionControls, name: ActionName) =>
  Object.prototype.hasOwnProperty.call(controls, name)
    ? controls[name]
    : undefined;

/**
 * Overrides the controls `<ActionControl>` renders for the given actions, for
 * everything below it — the editor's default UI included, when it wraps
 * `<Excalidraw>`. Actions it doesn't list keep the control from further up
 * (eventually the action's `PanelComponent`, or the default one).
 *
 * Keep `controls` referentially stable: a new object re-renders every control.
 */
export const ActionControlsProvider = ({
  controls,
  children,
}: {
  controls: ActionControls;
  children: React.ReactNode;
}) => {
  const parent = useContext(ActionControlsContext);
  const value = useMemo(() => ({ ...parent, ...controls }), [parent, controls]);
  return (
    <ActionControlsContext.Provider value={value}>
      {children}
    </ActionControlsContext.Provider>
  );
};

/**
 * Renders the UI control of an action: the one `<ActionControlsProvider>`
 * set, else the action's (deprecated) `PanelComponent`, else the default one.
 *
 * Renders nothing when the action isn't registered, or the host turned it off
 * (`UIOptions.canvasActions`).
 */
export const ActionControl = ({
  name,
  data,
}: ActionControlProps & { name: ActionName }) => {
  const action = useAction(name);
  const controls = useContext(ActionControlsContext);
  const defaultControls = useContext(DefaultActionControlsContext);
  const actionManager = useExcalidrawActionManager();
  // re-render when the host changes `UIOptions.canvasActions`
  useAppProps();

  if (!action || !actionManager.isActionAllowedByCanvasActions(name)) {
    return null;
  }

  // a control the host set wins over a host action's legacy PanelComponent,
  // as the host chose it explicitly
  const Control = getOwnControl(controls, name);
  if (Control) {
    return <Control data={data} />;
  }

  // built-in actions have no PanelComponent, so this is a host action's
  // (possibly one replacing a built-in action of the same name)
  if (action.PanelComponent) {
    return <LegacyPanelComponent action={action} data={data} />;
  }

  const DefaultControl = getOwnControl(defaultControls, name);
  return DefaultControl ? <DefaultControl data={data} /> : null;
};

const renderAction = (name: ActionName, data?: ActionControlProps["data"]) => (
  <ActionControl name={name} data={data} />
);

/**
 * An action's deprecated `PanelComponent`, rendered with the props it always
 * received. Re-renders with the editor UI and reads the scene at render time,
 * like it used to.
 */
const LegacyPanelComponent = ({
  action,
  data,
}: {
  action: Action;
  data: ActionControlProps["data"];
}) => {
  const app = useApp();
  const actionManager = useExcalidrawActionManager();
  useUIAppState();

  const PanelComponent = action.PanelComponent!;

  return (
    <PanelComponent
      elements={actionManager.getElementsIncludingDeleted()}
      appState={actionManager.getAppState()}
      updateData={(formState?: any) =>
        actionManager.executeFromUI(action, formState)
      }
      appProps={app.props}
      app={app}
      data={data}
      renderAction={renderAction}
    />
  );
};
