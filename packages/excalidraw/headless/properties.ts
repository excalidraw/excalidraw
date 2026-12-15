import {
  ARROW_TYPE,
  BUCKET_FILL_BACKGROUND_PICKS,
  COLOR_PALETTE,
  DEFAULT_CANVAS_BACKGROUND_PICKS,
  DEFAULT_ELEMENT_BACKGROUND_COLOR_PALETTE,
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SIZE,
  FONT_SIZES,
  ROUNDNESS,
  STROKE_WIDTH_KEYS,
  VERTICAL_ALIGN,
  getStrokeWidthByKey,
  reduceToCommonValue,
} from "@excalidraw/common";

import {
  getArrowheadForPicker,
  getBaseFontSize,
  getBoundTextElement,
  getColorTargetElement,
  hasFillStyle,
  isArrowElement,
  isLinearElement,
  isTextElement,
  newElementWith,
  redrawTextBoundingBox,
} from "@excalidraw/element";

import type {
  ColorPaletteCustom,
  ColorTuple,
  FontFamily,
  StrokeWidthKey,
} from "@excalidraw/common";

import type {
  Arrowhead,
  ElementsMap,
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
  FillStyle,
  StrokeRoundness,
  StrokeStyle,
  StrokeVariability,
  TextAlign,
  VerticalAlign,
} from "@excalidraw/element/types";

import { resolveColorTarget } from "../actions/colorTargets";
import { canHaveArrowheads, getSelectedElements } from "../scene";
import { getSceneTargetElements } from "../scene/selection";

import type { ColorProperty, ColorTarget } from "../actions/colorTargets";

import type { BuiltinActionName } from "../actions/types";
import type {
  AppClassProperties,
  AppState,
  Primitive,
  UIAppState,
} from "../types";
import type { ShapeActionPredicates } from "./shapeActionPredicates";

/**
 * What a property descriptor reads from. Mirrors what the legacy action
 * `PanelComponent`s received.
 */
export type PropertyContext = {
  /** scene elements, including deleted ones */
  elements: readonly ExcalidrawElement[];
  appState: UIAppState;
  app: AppClassProperties;
  predicates: ShapeActionPredicates;
};

/**
 * Reads the value of a property across the edited text element, or the
 * selection (falling back to `defaultValue`).
 *
 * Returns `null` when the targeted elements have no common value.
 */
export const getFormValue = function <T extends Primitive>(
  elements: readonly ExcalidrawElement[],
  app: AppClassProperties,
  /**
   * input value (usually the element attribute value,
   * but depends on what the property's control expects)
   */
  getValue: (element: ExcalidrawElement) => T,
  elementPredicate: true | ((element: ExcalidrawElement) => boolean),
  defaultValue: T | ((isSomeElementSelected: boolean) => T),
): T {
  const editingTextElement = app.state.editingTextElement;

  let ret: T | null = null;

  if (editingTextElement) {
    ret = getValue(editingTextElement);
  }

  if (!ret) {
    // the scene's elements: from its selection cache (every property reads
    // it, on every render); others (e.g. a snapshot) are few
    const hasSelection =
      elements === app.scene.getElementsIncludingDeleted()
        ? app.scene.getSelectedElements(app.state).length > 0
        : elements.some(
            (element) =>
              !element.isDeleted && app.state.selectedElementIds[element.id],
          );

    if (hasSelection) {
      const selectedElements = app.scene.getSelectedElements(app.state);
      const targetElements =
        elementPredicate === true
          ? selectedElements
          : selectedElements.filter((el) => elementPredicate(el));

      ret =
        reduceToCommonValue(targetElements, getValue) ??
        (typeof defaultValue === "function"
          ? defaultValue(true)
          : defaultValue);
    } else {
      ret =
        typeof defaultValue === "function" ? defaultValue(false) : defaultValue;
    }
  }

  return ret;
};

/**
 * Describes an editable style property: how its current value is read from
 * the editor, which values it accepts, when it applies, and which command
 * (action) writes it.
 */
export type PropertyDescriptor<TValue, TData = TValue, TMeta = undefined> = {
  /** the command writing the property */
  action: BuiltinActionName;
  /** `null` when the targeted elements have no common value (mixed) */
  getValue: (ctx: PropertyContext) => TValue | null;
  /** the values the property accepts, if it's an enumeration */
  options?: readonly TValue[];
  isApplicable: (ctx: PropertyContext) => boolean;
  /** maps a value to the command's data (defaults to the value itself) */
  toData?: (value: TValue) => TData;
  /** property-specific derived state for controls */
  getMeta?: (ctx: PropertyContext) => TMeta;
};

const defineProperty = <TValue, TData = TValue, TMeta = undefined>(
  descriptor: PropertyDescriptor<TValue, TData, TMeta>,
) => descriptor;

// -----------------------------------------------------------------------------
// helpers
// -----------------------------------------------------------------------------

const getBoundOrSelfTextValue = <T extends Primitive>(
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
  getValue: (element: ExcalidrawElement) => T | null,
) => {
  if (isTextElement(element)) {
    return getValue(element);
  }
  const boundTextElement = getBoundTextElement(element, elementsMap);
  if (boundTextElement) {
    return getValue(boundTextElement);
  }
  return null;
};

const hasTextOrBoundText = (
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
) =>
  isTextElement(element) || getBoundTextElement(element, elementsMap) !== null;

const getStrokeWidthKeyForElement = (
  element: ExcalidrawElement,
): StrokeWidthKey | null => {
  return (
    STROKE_WIDTH_KEYS.find(
      (key) => getStrokeWidthByKey(element.type, key) === element.strokeWidth,
    ) ?? null
  );
};

export const getArrowTypeValue = (
  elements: readonly ExcalidrawElement[],
  appState: Pick<UIAppState, "currentItemArrowType">,
  app: AppClassProperties,
) =>
  getFormValue(
    elements,
    app,
    (element) => {
      if (isArrowElement(element)) {
        return element.elbowed
          ? ARROW_TYPE.elbow
          : element.roundness
          ? ARROW_TYPE.round
          : ARROW_TYPE.sharp;
      }

      return null;
    },
    (element) => isArrowElement(element),
    (hasSelection) => (hasSelection ? null : appState.currentItemArrowType),
  );

const colorTargets = new WeakMap<
  PropertyContext,
  Partial<Record<ColorProperty, ColorTarget>>
>();

/**
 * The color target of a color property, resolved once per property context:
 * its value and its meta both need it, and resolving scans the scene.
 */
const getColorTarget = (ctx: PropertyContext, property: ColorProperty) => {
  let targets = colorTargets.get(ctx);
  if (!targets) {
    targets = {};
    colorTargets.set(ctx, targets);
  }
  return (targets[property] ??= resolveColorTarget(
    ctx.appState,
    ctx.elements,
    property,
    ctx.app.scene,
  ));
};

export type ColorPickerMeta = {
  palette: ColorPaletteCustom | null;
  topPicks: ColorTuple;
  customizableTopPicks?: keyof AppState["colorTopPicks"];
  excludedColors?: readonly string[];
  /** set when the property's color target is resolved per selection */
  target?: ColorTarget;
};

// -----------------------------------------------------------------------------
// descriptors
// -----------------------------------------------------------------------------

const strokeColor = defineProperty<
  string,
  Partial<AppState> & { color?: string },
  ColorPickerMeta & { target: ColorTarget }
>({
  action: "changeStrokeColor",
  getValue: (ctx) => {
    const { elements, app } = ctx;
    const target = getColorTarget(ctx, "strokeColor");
    return getFormValue(
      elements,
      app,
      (element) => element.strokeColor,
      true,
      (hasSelection) => (!hasSelection ? target.currentValue : null),
    );
  },
  isApplicable: ({ predicates }) => predicates.strokeColor,
  toData: (color) => ({ color }),
  getMeta: (ctx) => {
    const target = getColorTarget(ctx, "strokeColor");
    return {
      target,
      palette: target.palette,
      topPicks: target.topPicks,
      customizableTopPicks: target.customizableTopPicks,
      excludedColors: target.excludedColors,
    };
  },
});

const backgroundColor = defineProperty<
  string,
  Partial<AppState> & { color?: string },
  ColorPickerMeta & { target: ColorTarget }
>({
  action: "changeBackgroundColor",
  getValue: (ctx) => {
    const { elements, app } = ctx;
    const target = getColorTarget(ctx, "backgroundColor");
    // while editing a note's label the picker shows and sets the note's fill
    const elementsMap = app.scene.getNonDeletedElementsMap();
    return getFormValue(
      elements,
      app,
      (element) =>
        getColorTargetElement(element, "backgroundColor", elementsMap)
          .backgroundColor,
      true,
      (hasSelection) => (!hasSelection ? target.currentValue : null),
    );
  },
  isApplicable: ({ predicates }) => predicates.backgroundColor,
  toData: (color) => ({ color }),
  getMeta: (ctx) => {
    const target = getColorTarget(ctx, "backgroundColor");
    return {
      target,
      palette: target.palette,
      topPicks: target.topPicks,
      customizableTopPicks: target.customizableTopPicks,
      excludedColors: target.excludedColors,
    };
  },
});

// module constants so the memoized pickers' identity comparisons hold
const BUCKET_FILL_EXCLUDED_COLORS: readonly string[] = [
  COLOR_PALETTE.transparent,
];

/**
 * The bucket fill tool has no element to mutate; it shares
 * `currentItemBackgroundColor` but hides `transparent` (an invisible fill
 * would be a no-op) and shows the effective fallback color instead.
 */
const bucketFillColor = defineProperty<
  string,
  Partial<Pick<AppState, "currentItemBackgroundColor" | "openPopup">>,
  ColorPickerMeta
>({
  action: "changeBucketFillBackgroundColor",
  getValue: ({ appState, app }) =>
    app.bucketFill.getBucketFillBackgroundColor(
      appState.currentItemBackgroundColor,
    ),
  isApplicable: ({ appState }) => appState.activeTool.type === "bucketfill",
  toData: (color) => ({ currentItemBackgroundColor: color }),
  getMeta: () => ({
    topPicks: BUCKET_FILL_BACKGROUND_PICKS,
    palette: DEFAULT_ELEMENT_BACKGROUND_COLOR_PALETTE,
    // hidden rather than removed from the palette so the remaining
    // colors keep their usual hotkeys (w for white etc.)
    excludedColors: BUCKET_FILL_EXCLUDED_COLORS,
    // customized independently of the background picker's picks even
    // though both drive `currentItemBackgroundColor` — the bucket
    // strip's defaults and use case differ (no transparent)
    customizableTopPicks: "bucketFill",
  }),
});

const canvasBackgroundColor = defineProperty<
  string,
  Partial<AppState>,
  ColorPickerMeta
>({
  action: "changeViewBackgroundColor",
  getValue: ({ appState }) => appState.viewBackgroundColor,
  isApplicable: ({ app, appState }) =>
    !!app.props.UIOptions.canvasActions.changeViewBackgroundColor &&
    !appState.viewModeEnabled,
  toData: (color) => ({ viewBackgroundColor: color }),
  getMeta: () => ({
    palette: null,
    topPicks: DEFAULT_CANVAS_BACKGROUND_PICKS,
  }),
});

const fillStyle = defineProperty<
  FillStyle,
  FillStyle,
  {
    /** every selected fillable element uses zigzag */
    isZigZag: boolean;
    /** every selected fillable element uses hachure (alt-click toggles) */
    canToggleZigZag: boolean;
  }
>({
  action: "changeFillStyle",
  options: ["hachure", "cross-hatch", "solid"],
  getValue: ({ elements, appState, app }) =>
    getFormValue(
      elements,
      app,
      (element) => element.fillStyle,
      (element) => hasFillStyle(element.type),
      (hasSelection) => (hasSelection ? null : appState.currentItemFillStyle),
    ),
  isApplicable: ({ predicates }) => predicates.fill,
  getMeta: ({ appState, app }) => {
    const selectedFillStyleElements = app.scene
      .getSelectedElements(appState)
      .filter((element) => hasFillStyle(element.type));
    return {
      isZigZag:
        selectedFillStyleElements.length > 0 &&
        selectedFillStyleElements.every((el) => el.fillStyle === "zigzag"),
      canToggleZigZag: selectedFillStyleElements.every(
        (el) => el.fillStyle === "hachure",
      ),
    };
  },
});

const strokeWidth = defineProperty<StrokeWidthKey>({
  action: "changeStrokeWidth",
  options: STROKE_WIDTH_KEYS,
  getValue: ({ elements, appState, app }) =>
    getFormValue(
      elements,
      app,
      getStrokeWidthKeyForElement,
      (element) => element.hasOwnProperty("strokeWidth"),
      (hasSelection) =>
        hasSelection ? null : appState.currentItemStrokeWidthKey,
    ),
  isApplicable: ({ predicates }) => predicates.strokeWidth,
});

const roughness = defineProperty<ExcalidrawElement["roughness"]>({
  action: "changeSloppiness",
  options: [0, 1, 2],
  getValue: ({ elements, appState, app }) =>
    getFormValue(
      elements,
      app,
      (element) => element.roughness,
      (element) => element.hasOwnProperty("roughness"),
      (hasSelection) => (hasSelection ? null : appState.currentItemRoughness),
    ),
  isApplicable: ({ predicates }) => predicates.sloppiness,
});

const strokeVariability = defineProperty<StrokeVariability>({
  action: "changeFreedrawMode",
  options: ["constant", "variable"],
  getValue: ({ elements, appState, app }) =>
    getFormValue(
      elements,
      app,
      (element) =>
        (element as ExcalidrawFreeDrawElement).strokeOptions?.variability,
      (element) => element.type === "freedraw",
      (hasSelection) =>
        hasSelection ? null : appState.currentItemStrokeVariability,
    ) ?? appState.currentItemStrokeVariability,
  isApplicable: ({ predicates }) => predicates.freedrawMode,
});

const strokeStyle = defineProperty<StrokeStyle>({
  action: "changeStrokeStyle",
  options: ["solid", "dashed", "dotted"],
  getValue: ({ elements, appState, app }) =>
    getFormValue(
      elements,
      app,
      (element) => element.strokeStyle,
      (element) => element.hasOwnProperty("strokeStyle"),
      (hasSelection) => (hasSelection ? null : appState.currentItemStrokeStyle),
    ),
  isApplicable: ({ predicates }) => predicates.strokeStyle,
});

const opacity = defineProperty<ExcalidrawElement["opacity"]>({
  action: "changeOpacity",
  getValue: ({ elements, appState, app }) =>
    getFormValue(
      elements,
      app,
      (element) => element.opacity,
      true,
      (hasSelection) => (hasSelection ? null : appState.currentItemOpacity),
    ),
  isApplicable: ({ predicates }) => predicates.opacity,
});

const fontSize = defineProperty<number>({
  action: "changeFontSize",
  options: [FONT_SIZES.sm, FONT_SIZES.md, FONT_SIZES.lg, FONT_SIZES.xl],
  getValue: ({ elements, appState, app }) =>
    getFormValue(
      elements,
      app,
      (element) => {
        const elementsMap = app.scene.getNonDeletedElementsMap();
        return getBoundOrSelfTextValue(element, elementsMap, (element) =>
          isTextElement(element) ? getBaseFontSize(element, elementsMap) : null,
        );
      },
      (element) =>
        hasTextOrBoundText(element, app.scene.getNonDeletedElementsMap()),
      (hasSelection) =>
        hasSelection ? null : appState.currentItemFontSize || DEFAULT_FONT_SIZE,
    ),
  isApplicable: ({ predicates }) => predicates.text,
});

/**
 * Reads the font family of the given elements. Exposed separately because the
 * font picker previews fonts on hover, reading the value from cached elements
 * while the picker is open.
 */
export const getFontFamilyValue = (
  elements: readonly ExcalidrawElement[],
  elementsMap: ElementsMap,
  appState: Pick<UIAppState, "currentItemFontFamily">,
  app: AppClassProperties,
) =>
  getFormValue<FontFamily | null>(
    elements,
    app,
    (element) =>
      getBoundOrSelfTextValue(element, elementsMap, (element) =>
        isTextElement(element) ? element.fontFamily : null,
      ),
    (element) => hasTextOrBoundText(element, elementsMap),
    (hasSelection) =>
      hasSelection
        ? null
        : appState.currentItemFontFamily || DEFAULT_FONT_FAMILY,
  );

export type FontFamilyData = Partial<
  Pick<
    AppState,
    | "openPopup"
    | "currentItemFontFamily"
    | "currentHoveredFontFamily"
    | "fontTopPicks"
  >
> & {
  /** cache of selected & editing elements populated on opened popup */
  cachedElements?: ElementsMap;
  /** flag to reset all elements to their cached versions  */
  resetAll?: true;
  /** flag to reset all containers to their cached versions */
  resetContainers?: true;
  /**
   * re-snapshots the cache from the scene, once the elements have settled -
   * called again after an async font load, whose redraw lands after the action.
   *
   * `activeHoveredFontFamily` is for callers knowing the hover state better
   * than the (asynchronously committed) app state does.
   */
  refreshCache?: (activeHoveredFontFamily?: FontFamily | null) => void;
};

const fontFamily = defineProperty<
  FontFamily,
  FontFamilyData,
  {
    /**
     * Snapshots the targeted text elements (the edited text, or the selection
     * including bound text), so that hover previews can be reverted.
     *
     * Reads the live editor state, not the one this property was rendered
     * with: the font picker is memoized, so its handlers may be from an older
     * render than the state they act on.
     */
    snapshotTargetElements: () => Map<string, ExcalidrawElement>;
    /** re-snapshots each element of the snapshot from the live scene */
    refreshSnapshot: (snapshot: Map<string, ExcalidrawElement>) => void;
    /**
     * lays the snapshot's texts out again (i.e. after their font faces loaded),
     * kept out of the next action's undo delta
     */
    relayoutSnapshotTexts: (snapshot: ElementsMap) => void;
    /** reads the font family from a snapshot */
    getValueFromSnapshot: (snapshot: ElementsMap) => FontFamily | null;
  }
>({
  action: "changeFontFamily",
  getValue: ({ elements, appState, app }) =>
    getFontFamilyValue(
      elements,
      app.scene.getNonDeletedElementsMap(),
      appState,
      app,
    ),
  isApplicable: ({ predicates }) => predicates.text,
  toData: (fontFamily) => ({
    openPopup: null,
    currentHoveredFontFamily: null,
    currentItemFontFamily: fontFamily,
  }),
  getMeta: ({ appState, app }) => ({
    snapshotTargetElements: () => {
      const snapshot = new Map<string, ExcalidrawElement>();
      const { editingTextElement } = app.state;

      // still check type to be safe
      if (editingTextElement?.type === "text") {
        // retrieve the latest version from the scene, as `editingTextElement`
        // isn't mutated
        const latestEditingTextElement = app.scene.getElement(
          editingTextElement.id,
        );

        // inside the wysiwyg editor
        snapshot.set(
          editingTextElement.id,
          newElementWith(
            latestEditingTextElement || editingTextElement,
            {},
            true,
          ),
        );
      } else {
        const selectedElements = getSelectedElements(
          app.scene.getNonDeletedElements(),
          app.state,
          { includeBoundTextElement: true },
        );

        for (const element of selectedElements) {
          snapshot.set(element.id, newElementWith(element, {}, true));
        }
      }
      return snapshot;
    },
    refreshSnapshot: (snapshot) => {
      for (const id of snapshot.keys()) {
        const element = app.scene.getElement(id);
        if (element) {
          snapshot.set(id, newElementWith(element, {}, true));
        }
      }
    },
    relayoutSnapshotTexts: (snapshot) => {
      if (!snapshot.size) {
        return;
      }
      // keep the repair out of the next action's undo delta. NOT via
      // `runSceneRepair`: a hover-clear can't coincide with a gesture, and
      // the caller's re-snapshot must follow synchronously
      app.fonts.instance.onBeforeSceneMutation();

      for (const id of snapshot.keys()) {
        const element = app.scene.getElement(id);
        if (element && isTextElement(element)) {
          redrawTextBoundingBox(
            element,
            app.scene.getContainerElement(element),
            app.scene,
            app.renderEnvironment,
          );
        }
      }
    },
    getValueFromSnapshot: (snapshot) =>
      getFontFamilyValue(
        Array.from(snapshot.values()),
        snapshot,
        appState,
        app,
      ),
  }),
});

const textAlign = defineProperty<TextAlign>({
  action: "changeTextAlign",
  options: ["left", "center", "right"],
  getValue: ({ elements, appState, app }) => {
    const elementsMap = app.scene.getNonDeletedElementsMap();
    return getFormValue(
      elements,
      app,
      (element) =>
        getBoundOrSelfTextValue(element, elementsMap, (element) =>
          isTextElement(element) ? element.textAlign : null,
        ),
      (element) => hasTextOrBoundText(element, elementsMap),
      (hasSelection) => (hasSelection ? null : appState.currentItemTextAlign),
    );
  },
  isApplicable: ({ predicates }) => predicates.textAlign,
});

const verticalAlign = defineProperty<VerticalAlign>({
  action: "changeVerticalAlign",
  options: [VERTICAL_ALIGN.TOP, VERTICAL_ALIGN.MIDDLE, VERTICAL_ALIGN.BOTTOM],
  getValue: ({ elements, app }) =>
    getFormValue(
      elements,
      app,
      (element) => {
        if (isTextElement(element) && element.containerId) {
          return element.verticalAlign;
        }
        const boundTextElement = getBoundTextElement(
          element,
          app.scene.getNonDeletedElementsMap(),
        );
        if (boundTextElement) {
          return boundTextElement.verticalAlign;
        }
        return null;
      },
      (element) =>
        hasTextOrBoundText(element, app.scene.getNonDeletedElementsMap()),
      (hasSelection) => (hasSelection ? null : VERTICAL_ALIGN.MIDDLE),
    ),
  isApplicable: ({ predicates }) => predicates.verticalAlign,
});

const roundness = defineProperty<StrokeRoundness>({
  action: "changeRoundness",
  options: ["sharp", "round"],
  getValue: ({ elements, appState, app }) => {
    const targetElements = getSceneTargetElements(app.scene, appState);

    const hasLegacyRoundness = targetElements.some(
      (el) => el.roundness?.type === ROUNDNESS.LEGACY,
    );

    return getFormValue(
      elements,
      app,
      (element) =>
        hasLegacyRoundness ? null : element.roundness ? "round" : "sharp",
      (element) =>
        !isArrowElement(element) && element.hasOwnProperty("roundness"),
      (hasSelection) => (hasSelection ? null : appState.currentItemRoundness),
    );
  },
  isApplicable: ({ predicates }) => predicates.roundness,
});

const getArrowheadValue = (
  { elements, appState, app }: PropertyContext,
  position: "start" | "end",
) => {
  const currentItemArrowhead =
    position === "start"
      ? appState.currentItemStartArrowhead
      : appState.currentItemEndArrowhead;
  return getFormValue<Arrowhead | null>(
    elements,
    app,
    (element) =>
      isLinearElement(element) && canHaveArrowheads(element.type)
        ? getArrowheadForPicker(
            position === "start"
              ? element.startArrowhead
              : element.endArrowhead,
          )
        : currentItemArrowhead,
    true,
    (hasSelection) => (hasSelection ? null : currentItemArrowhead),
  );
};

type ArrowheadData = { position: "start" | "end"; type: Arrowhead | null };

const startArrowhead = defineProperty<Arrowhead | null, ArrowheadData>({
  action: "changeArrowhead",
  getValue: (ctx) => getArrowheadValue(ctx, "start"),
  isApplicable: ({ predicates }) => predicates.arrowheads,
  toData: (type) => ({ position: "start", type }),
});

const endArrowhead = defineProperty<Arrowhead | null, ArrowheadData>({
  action: "changeArrowhead",
  getValue: (ctx) => getArrowheadValue(ctx, "end"),
  isApplicable: ({ predicates }) => predicates.arrowheads,
  toData: (type) => ({ position: "end", type }),
});

const arrowType = defineProperty<
  keyof typeof ARROW_TYPE,
  keyof typeof ARROW_TYPE,
  {
    /**
     * the arrow type of the styles panel's target elements (the edited or
     * new element, or the selection including bound text)
     */
    targetValue: keyof typeof ARROW_TYPE | null;
  }
>({
  action: "changeArrowType",
  options: [ARROW_TYPE.sharp, ARROW_TYPE.round, ARROW_TYPE.elbow],
  getValue: ({ elements, appState, app }) =>
    getArrowTypeValue(elements, appState, app),
  isApplicable: ({ predicates }) => predicates.arrowType,
  getMeta: ({ appState, app }) => ({
    targetValue: getArrowTypeValue(
      getSceneTargetElements(app.scene, appState),
      appState,
      app,
    ),
  }),
});

export const properties = {
  strokeColor,
  backgroundColor,
  bucketFillColor,
  canvasBackgroundColor,
  fillStyle,
  strokeWidth,
  roughness,
  strokeVariability,
  strokeStyle,
  opacity,
  fontSize,
  fontFamily,
  textAlign,
  verticalAlign,
  roundness,
  startArrowhead,
  endArrowhead,
  arrowType,
} as const;

export type Properties = typeof properties;
export type PropertyName = keyof Properties;

export type PropertyValue<N extends PropertyName> =
  Properties[N] extends PropertyDescriptor<infer V, any, any> ? V : never;
export type PropertyData<N extends PropertyName> =
  Properties[N] extends PropertyDescriptor<any, infer D, any> ? D : never;
export type PropertyMeta<N extends PropertyName> =
  Properties[N] extends PropertyDescriptor<any, any, infer M> ? M : never;
