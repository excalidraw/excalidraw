import React from "react";

import { Emitter, isPromiseLike } from "@excalidraw/common";

import type {
  ExcalidrawElement,
  OrderedExcalidrawElement,
} from "@excalidraw/element/types";

import { trackEvent } from "../analytics";

import type { AppClassProperties, AppState } from "../types";
import type {
  Action,
  UpdaterFn,
  ActionName,
  BuiltinActionName,
  ActionResult,
  PanelComponentProps,
  PanelControl,
  ActionSource,
} from "./types";

const trackAction = (
  action: Action,
  source: ActionSource,
  appState: Readonly<AppState>,
  elements: readonly ExcalidrawElement[],
  app: AppClassProperties,
  value: any,
) => {
  if (action.trackEvent) {
    try {
      if (typeof action.trackEvent === "object") {
        const shouldTrack = action.trackEvent.predicate
          ? action.trackEvent.predicate(appState, elements, value)
          : true;
        if (shouldTrack) {
          trackEvent(
            action.trackEvent.category,
            action.trackEvent.action || action.name,
            `${source} (${
              app.editorInterface.formFactor === "phone" ? "mobile" : "desktop"
            })`,
          );
        }
      }
    } catch (error) {
      console.error("error while logging action:", error);
    }
  }
};

export class ActionManager {
  /**
   * The registered actions. Typed by the built-in ones; look up any action,
   * including host-registered ones, with `getAction()`.
   */
  actions = {} as Record<BuiltinActionName, Action>;

  updater: (actionResult: ActionResult | Promise<ActionResult>) => void;

  getAppState: () => Readonly<AppState>;
  getElementsIncludingDeleted: () => readonly OrderedExcalidrawElement[];
  app: AppClassProperties;

  constructor(
    updater: UpdaterFn,
    getAppState: () => AppState,
    getElementsIncludingDeleted: () => readonly OrderedExcalidrawElement[],
    app: AppClassProperties,
  ) {
    this.updater = (actionResult) => {
      if (isPromiseLike(actionResult)) {
        actionResult.then((actionResult) => {
          return updater(actionResult);
        });
      } else {
        return updater(actionResult);
      }
    };
    this.getAppState = getAppState;
    this.getElementsIncludingDeleted = getElementsIncludingDeleted;
    this.app = app;
  }

  /** emits after an action is registered (also by the host, after mount) */
  onActionsChange = new Emitter();
  /** incremented on every registration */
  actionsVersion = 0;

  registerAction(action: Action) {
    (this.actions as Record<string, Action>)[action.name] = action;
    this.actionsVersion++;
    this.onActionsChange.trigger();
  }

  /** a registered action, built-in or registered by the host */
  getAction(name: ActionName): Action | undefined {
    // own properties only: any string is a valid name ("toString", …)
    return Object.prototype.hasOwnProperty.call(this.actions, name)
      ? (this.actions as Record<string, Action>)[name]
      : undefined;
  }

  registerAll(actions: readonly Action[]) {
    actions.forEach((action) => this.registerAction(action));
  }

  private isActionBlockedByViewportTransition = (action: Action) =>
    action.navigation === true && this.app.viewport.isLockedTransitionPending;

  handleKeyDown(event: React.KeyboardEvent | KeyboardEvent) {
    if (!this.app.isInteractionEnabled() && !this.app.isNavigationEnabled()) {
      return false;
    }

    const canvasActions = this.app.props.UIOptions.canvasActions;
    const data = Object.values(this.actions)
      .sort((a, b) => (b.keyPriority || 0) - (a.keyPriority || 0))
      .filter(
        (action) =>
          (action.name in canvasActions
            ? canvasActions[action.name as keyof typeof canvasActions]
            : true) &&
          action.keyTest &&
          action.keyTest(
            event,
            this.getAppState(),
            this.getElementsIncludingDeleted(),
            this.app,
          ),
      );

    if (data.length !== 1) {
      if (data.length > 1) {
        console.warn("Canceling as multiple actions match this shortcut", data);
      }
      return false;
    }

    const action = data[0];

    // in the non-interactive editor, only navigation actions are allowed
    // (when navigation itself is)
    if (!this.app.isInteractionEnabled() && action.navigation !== true) {
      return false;
    }

    if (this.getAppState().viewModeEnabled && action.viewMode !== true) {
      return false;
    }

    if (this.isActionBlockedByViewportTransition(action)) {
      event.preventDefault();
      event.stopPropagation();
      return true;
    }

    const elements = this.getElementsIncludingDeleted();
    const appState = this.getAppState();
    const value = null;

    trackAction(action, "keyboard", appState, elements, this.app, null);

    event.preventDefault();
    event.stopPropagation();
    this.updater(data[0].perform(elements, appState, value, this.app));
    return true;
  }

  executeAction<T extends Action>(
    action: T,
    source: ActionSource = "api",
    value: Parameters<T["perform"]>[2] = null,
  ) {
    // the user must not be able to affect a non-interactive editor
    // (programmatic execution by the host remains allowed, as are
    // navigation actions when navigation is)
    if (
      source !== "api" &&
      !this.app.isInteractionEnabled() &&
      !(this.app.isNavigationEnabled() && action.navigation === true)
    ) {
      return;
    }

    if (this.isActionBlockedByViewportTransition(action)) {
      return;
    }

    const elements = this.getElementsIncludingDeleted();
    const appState = this.getAppState();

    trackAction(action, source, appState, elements, this.app, value);

    this.updater(action.perform(elements, appState, value, this.app));
  }

  /**
   * Default UI controls rendered by `renderAction()` for actions that don't
   * ship a (deprecated) `PanelComponent` of their own. Registered by the
   * editor (see App) so that actions stay free of UI code.
   */
  private panelControls: Partial<Record<string, PanelControl>> = {};

  registerPanelControls(
    controls: Partial<Record<BuiltinActionName, PanelControl>>,
  ) {
    Object.assign(this.panelControls, controls);
  }

  /**
   * Performs the action the way the styles-panel controls (and the legacy
   * `PanelComponent#updateData`) do: no interaction gating, tracked as `ui`,
   * and always against the state at call time — memoized controls may invoke
   * a callback minted by an earlier render.
   */
  executeFromUI = (action: Action, formData?: any) => {
    if (this.isActionBlockedByViewportTransition(action)) {
      return;
    }

    trackAction(
      action,
      "ui",
      this.getAppState(),
      this.getElementsIncludingDeleted(),
      this.app,
      formData,
    );

    this.updater(
      action.perform(
        this.getElementsIncludingDeleted(),
        this.getAppState(),
        formData,
        this.app,
      ),
    );
  };

  /**
   * Whether the host's `UIOptions.canvasActions` allow rendering the action.
   */
  isActionAllowedByCanvasActions = (name: ActionName) => {
    const canvasActions = this.app.props.UIOptions.canvasActions;
    return Object.prototype.hasOwnProperty.call(canvasActions, name)
      ? !!canvasActions[name as keyof typeof canvasActions]
      : true;
  };

  /**
   * @deprecated render the default UI control (components/controls) or build
   * your own on top of `useCommand()` / `useProperty()` instead.
   *
   * @param data additional data sent to the PanelComponent
   */
  renderAction = (name: ActionName, data?: PanelComponentProps["data"]) => {
    const action = this.getAction(name);

    if (!action || !this.isActionAllowedByCanvasActions(name)) {
      return null;
    }

    if (action.PanelComponent) {
      const PanelComponent = action.PanelComponent;
      PanelComponent.displayName = "PanelComponent";
      const updateData = (formState?: any) => {
        this.executeFromUI(action, formState);
      };

      return (
        <PanelComponent
          elements={this.getElementsIncludingDeleted()}
          appState={this.getAppState()}
          updateData={updateData}
          appProps={this.app.props}
          app={this.app}
          data={data}
          renderAction={this.renderAction}
        />
      );
    }

    const Control = this.panelControls[name];
    if (Control) {
      return <Control data={data} />;
    }

    return null;
  };

  isActionEnabled = (action: Action) => {
    const elements = this.getElementsIncludingDeleted();
    const appState = this.getAppState();

    return (
      !action.predicate ||
      action.predicate(elements, appState, this.app.props, this.app)
    );
  };
}
