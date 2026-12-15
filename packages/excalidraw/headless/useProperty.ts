import { useCallback } from "react";

import {
  useApp,
  useExcalidrawActionManager,
  useExcalidrawElements,
} from "../components/App.context";
import { useUIAppState } from "../context/ui-appState";
import { getSceneTargetElements } from "../scene/selection";

import { properties } from "./properties";
import { getShapeActionPredicates } from "./shapeActionPredicates";

import type {
  PropertyContext,
  PropertyData,
  PropertyDescriptor,
  PropertyMeta,
  PropertyName,
  PropertyValue,
} from "./properties";
import type { ShapeActionPredicates } from "./shapeActionPredicates";
import type { AppClassProperties, UIAppState } from "../types";

// -----------------------------------------------------------------------------
// shape action predicates
// -----------------------------------------------------------------------------

let predicatesCache: {
  appState: UIAppState;
  elementsMap: ReturnType<
    AppClassProperties["scene"]["getNonDeletedElementsMap"]
  >;
  app: AppClassProperties;
  predicates: ShapeActionPredicates;
} | null = null;

/**
 * The shape action predicates for the given render: memoized on the
 * (per-render) UI app state and the scene's elements map, so that every
 * control rendered in the same pass shares one computation.
 */
export const getCachedShapeActionPredicates = (
  appState: UIAppState,
  app: AppClassProperties,
) => {
  const elementsMap = app.scene.getNonDeletedElementsMap();
  if (
    predicatesCache?.appState === appState &&
    predicatesCache.elementsMap === elementsMap &&
    predicatesCache.app === app
  ) {
    return predicatesCache.predicates;
  }
  const predicates = getShapeActionPredicates(
    appState,
    getSceneTargetElements(app.scene, appState),
    elementsMap,
    app,
  );
  predicatesCache = { appState, elementsMap, app, predicates };
  return predicates;
};

/**
 * Which styles-panel controls are relevant right now, given the active tool
 * and the selection.
 */
export const useShapeActionPredicates = (): ShapeActionPredicates => {
  const app = useApp();
  const appState = useUIAppState();
  // re-render on scene changes
  useExcalidrawElements();
  return getCachedShapeActionPredicates(appState, app);
};

// -----------------------------------------------------------------------------
// properties
// -----------------------------------------------------------------------------

export type Property<N extends PropertyName> = {
  name: N;
  /** the common value of the targeted elements, `null` when mixed */
  value: PropertyValue<N> | null;
  /** the targeted elements have no common value */
  mixed: boolean;
  /** the values the property accepts, if it's an enumeration */
  options: readonly PropertyValue<N>[] | undefined;
  /** the property applies to the active tool or the selection */
  isApplicable: boolean;
  /** sets the property on the targeted elements (and the tool defaults) */
  set: (value: PropertyValue<N>) => void;
  /**
   * Sends raw data to the command writing the property — for compound
   * updates (e.g. a color picker also opening/closing its popup).
   */
  update: (data: PropertyData<N>) => void;
  /** property-specific derived state (e.g. the color picker's palette) */
  meta: PropertyMeta<N>;
};

/**
 * A style property (stroke color, fill style, font size, …) of the targeted
 * elements, or of the active tool when nothing is selected.
 *
 * Re-renders with the editor UI (`UIAppState`) and the scene — never with
 * zoom, scroll or other hot canvas state.
 */
export const useProperty = <N extends PropertyName>(name: N): Property<N> => {
  const app = useApp();
  const actionManager = useExcalidrawActionManager();
  const appState = useUIAppState();
  // re-render on scene changes
  useExcalidrawElements();

  const descriptor = properties[name] as unknown as PropertyDescriptor<
    PropertyValue<N>,
    PropertyData<N>,
    PropertyMeta<N>
  >;

  const update = useCallback(
    (data: PropertyData<N>) => {
      const action = actionManager.actions[descriptor.action];
      if (action) {
        actionManager.executeFromUI(action, data);
      }
    },
    [actionManager, descriptor],
  );

  const set = useCallback(
    (value: PropertyValue<N>) => {
      update(
        descriptor.toData
          ? descriptor.toData(value)
          : (value as unknown as PropertyData<N>),
      );
    },
    [update, descriptor],
  );

  const ctx: PropertyContext = {
    elements: actionManager.getElementsIncludingDeleted(),
    appState,
    app,
    get predicates() {
      return getCachedShapeActionPredicates(appState, app);
    },
  };

  // derived lazily: some controls read only part of it
  let value: { current: PropertyValue<N> | null } | null = null;
  const getValue = () => {
    if (!value) {
      value = { current: descriptor.getValue(ctx) };
    }
    return value.current;
  };

  return {
    name,
    get value() {
      return getValue();
    },
    get mixed() {
      return getValue() === null;
    },
    options: descriptor.options,
    get isApplicable() {
      return descriptor.isApplicable(ctx);
    },
    set,
    update,
    get meta() {
      return descriptor.getMeta?.(ctx) as PropertyMeta<N>;
    },
  };
};
