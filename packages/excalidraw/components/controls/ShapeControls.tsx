import {
  ROUNDNESS,
  STROKE_WIDTH_KEYS,
  getStrokeWidthByKey,
} from "@excalidraw/common";

import {
  getNonDeletedElements,
  hasFillStyle,
  isArrowElement,
} from "@excalidraw/element";

import type { StrokeWidthKey } from "@excalidraw/common";

import type {
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
  StrokeVariability,
} from "@excalidraw/element/types";

import {
  actionChangeFillStyle,
  actionChangeFreedrawMode,
  actionChangeOpacity,
  actionChangeRoundness,
  actionChangeSloppiness,
  actionChangeStrokeStyle,
  actionChangeStrokeWidth,
  getFormValue,
} from "../../actions/actionProperties";
import { useUIAppState } from "../../context/ui-appState";
import { t } from "../../i18n";
import { getSelectedElements, getTargetElements } from "../../scene";
import { getShortcutKey } from "../../shortcut";
import { ActionControl } from "../ActionControl";
import { useApp, useExcalidrawActionManager } from "../App.context";
import { IconButton } from "../IconButton";
import { RadioSelection } from "../RadioSelection";
import { Range } from "../Range";
import {
  EdgeRoundIcon,
  EdgeSharpIcon,
  FillCrossHatchIcon,
  FillHachureIcon,
  FillSolidIcon,
  FillZigZagIcon,
  SloppinessArchitectIcon,
  SloppinessArtistIcon,
  SloppinessCartoonistIcon,
  StrokeStyleDashedIcon,
  StrokeStyleDottedIcon,
  StrokeWidthBaseIcon,
  StrokeWidthBoldIcon,
  StrokeWidthExtraBoldIcon,
  strokeVariabilityConstantIcon,
  strokeVariabilityVariableIcon,
} from "../icons";

import type { ActionControlProps } from "../ActionControl";

export const FillStyleControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: ExcalidrawElement["fillStyle"]) =>
    actionManager.executeInteractiveAction(actionChangeFillStyle, value);

  const selectedElements = getSelectedElements(elements, appState);
  const selectedFillStyleElements = selectedElements.filter((element) =>
    hasFillStyle(element.type),
  );
  const allElementsZigZag =
    selectedFillStyleElements.length > 0 &&
    selectedFillStyleElements.every((el) => el.fillStyle === "zigzag");

  return (
    <fieldset>
      <legend>{t("labels.fill")}</legend>
      <div className="buttonList">
        <RadioSelection<ExcalidrawElement["fillStyle"]>
          type="button"
          options={[
            {
              value: "hachure",
              text: `${
                allElementsZigZag ? t("labels.zigzag") : t("labels.hachure")
              } (${getShortcutKey("Alt-Click")})`,
              icon: allElementsZigZag ? FillZigZagIcon : FillHachureIcon,
              active: allElementsZigZag ? true : undefined,
              testId: `fill-hachure`,
            },
            {
              value: "cross-hatch",
              text: t("labels.crossHatch"),
              icon: FillCrossHatchIcon,
              testId: `fill-cross-hatch`,
            },
            {
              value: "solid",
              text: t("labels.solid"),
              icon: FillSolidIcon,
              testId: `fill-solid`,
            },
          ]}
          value={getFormValue(
            elements,
            app,
            (element) => element.fillStyle,
            (element) => hasFillStyle(element.type),
            (hasSelection) =>
              hasSelection ? null : appState.currentItemFillStyle,
          )}
          onClick={(value, event) => {
            const nextValue =
              event.altKey &&
              value === "hachure" &&
              selectedFillStyleElements.every(
                (el) => el.fillStyle === "hachure",
              )
                ? "zigzag"
                : value;

            updateData(nextValue);
          }}
        />
      </div>
    </fieldset>
  );
};

const getStrokeWidthKeyForElement = (
  element: ExcalidrawElement,
): StrokeWidthKey | null => {
  return (
    STROKE_WIDTH_KEYS.find(
      (key) => getStrokeWidthByKey(element.type, key) === element.strokeWidth,
    ) ?? null
  );
};

export const StrokeWidthControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: StrokeWidthKey) =>
    actionManager.executeInteractiveAction(actionChangeStrokeWidth, value);

  return (
    <fieldset>
      <legend>{t("labels.strokeWidth")}</legend>
      <div className="buttonList">
        <RadioSelection<StrokeWidthKey>
          group="stroke-width"
          options={[
            {
              value: "thin",
              text: t("labels.thin"),
              icon: StrokeWidthBaseIcon,
              testId: "strokeWidth-thin",
            },
            {
              value: "medium",
              text: t("labels.medium"),
              icon: StrokeWidthBoldIcon,
              testId: "strokeWidth-medium",
            },
            {
              value: "bold",
              text: t("labels.bold"),
              icon: StrokeWidthExtraBoldIcon,
              testId: "strokeWidth-bold",
            },
          ]}
          value={getFormValue(
            elements,
            app,
            getStrokeWidthKeyForElement,
            (element) => element.hasOwnProperty("strokeWidth"),
            (hasSelection) =>
              hasSelection ? null : appState.currentItemStrokeWidthKey,
          )}
          onChange={(value) => updateData(value)}
        />
      </div>
    </fieldset>
  );
};

export const SloppinessControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: ExcalidrawElement["roughness"]) =>
    actionManager.executeInteractiveAction(actionChangeSloppiness, value);

  return (
    <fieldset>
      <legend>{t("labels.sloppiness")}</legend>
      <div className="buttonList">
        <RadioSelection
          group="sloppiness"
          options={[
            {
              value: 0,
              text: t("labels.architect"),
              icon: SloppinessArchitectIcon,
            },
            {
              value: 1,
              text: t("labels.artist"),
              icon: SloppinessArtistIcon,
            },
            {
              value: 2,
              text: t("labels.cartoonist"),
              icon: SloppinessCartoonistIcon,
            },
          ]}
          value={getFormValue(
            elements,
            app,
            (element) => element.roughness,
            (element) => element.hasOwnProperty("roughness"),
            (hasSelection) =>
              hasSelection ? null : appState.currentItemRoughness,
          )}
          onChange={(value) => updateData(value)}
        />
      </div>
    </fieldset>
  );
};

export const FreedrawModeControl = ({ data }: ActionControlProps) => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: StrokeVariability) =>
    actionManager.executeInteractiveAction(actionChangeFreedrawMode, value);

  const strokeVariability =
    getFormValue(
      elements,
      app,
      (element) =>
        (element as ExcalidrawFreeDrawElement).strokeOptions?.variability,
      (element) => element.type === "freedraw",
      (hasSelection) =>
        hasSelection ? null : appState.currentItemStrokeVariability,
    ) ?? appState.currentItemStrokeVariability;

  // in the compact UI the pressure setting is rendered as a single button
  // that cycles between the two variability modes on click
  if (data?.cycle) {
    const isVariable = strokeVariability === "variable";
    return (
      <IconButton
        type="button"
        icon={
          isVariable
            ? strokeVariabilityVariableIcon
            : strokeVariabilityConstantIcon
        }
        title={t("labels.pressure")}
        aria-label={t("labels.pressure")}
        onClick={() => updateData(isVariable ? "constant" : "variable")}
      />
    );
  }

  return (
    <fieldset>
      <legend>{t("labels.pressure")}</legend>
      <div className="buttonList">
        <RadioSelection<StrokeVariability>
          group="strokeOptions.variability"
          options={[
            {
              value: "constant",
              text: t("labels.pressure_constant"),
              icon: strokeVariabilityConstantIcon,
            },
            {
              value: "variable",
              text: t("labels.pressure_variable"),
              icon: strokeVariabilityVariableIcon,
            },
          ]}
          value={strokeVariability}
          onChange={(value) => updateData(value)}
        />
      </div>
    </fieldset>
  );
};

export const StrokeStyleControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: ExcalidrawElement["strokeStyle"]) =>
    actionManager.executeInteractiveAction(actionChangeStrokeStyle, value);

  return (
    <fieldset>
      <legend>{t("labels.strokeStyle")}</legend>
      <div className="buttonList">
        <RadioSelection<ExcalidrawElement["strokeStyle"]>
          group="strokeStyle"
          options={[
            {
              value: "solid",
              text: t("labels.strokeStyle_solid"),
              icon: StrokeWidthBaseIcon,
            },
            {
              value: "dashed",
              text: t("labels.strokeStyle_dashed"),
              icon: StrokeStyleDashedIcon,
            },
            {
              value: "dotted",
              text: t("labels.strokeStyle_dotted"),
              icon: StrokeStyleDottedIcon,
            },
          ]}
          value={getFormValue(
            elements,
            app,
            (element) => element.strokeStyle,
            (element) => element.hasOwnProperty("strokeStyle"),
            (hasSelection) =>
              hasSelection ? null : appState.currentItemStrokeStyle,
          )}
          onChange={(value) => updateData(value)}
        />
      </div>
    </fieldset>
  );
};

export const OpacityControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: ExcalidrawElement["opacity"]) =>
    actionManager.executeInteractiveAction(actionChangeOpacity, value);

  const opacity = getFormValue(
    elements,
    app,
    (element) => element.opacity,
    true,
    (hasSelection) => (hasSelection ? null : appState.currentItemOpacity),
  );

  return (
    <Range
      label={t("labels.opacity")}
      value={opacity ?? appState.currentItemOpacity}
      hasCommonValue={opacity !== null}
      onChange={updateData}
      min={0}
      max={100}
      step={10}
      testId="opacity"
    />
  );
};

export const RoundnessControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: "sharp" | "round") =>
    actionManager.executeInteractiveAction(actionChangeRoundness, value);

  const targetElements = getTargetElements(
    getNonDeletedElements(elements),
    appState,
  );

  const hasLegacyRoundness = targetElements.some(
    (el) => el.roundness?.type === ROUNDNESS.LEGACY,
  );

  return (
    <fieldset>
      <legend>{t("labels.edges")}</legend>
      <div className="buttonList">
        <RadioSelection<"sharp" | "round">
          group="edges"
          options={[
            {
              value: "sharp",
              text: t("labels.sharp"),
              icon: EdgeSharpIcon,
            },
            {
              value: "round",
              text: t("labels.round"),
              icon: EdgeRoundIcon,
            },
          ]}
          value={getFormValue(
            elements,
            app,
            (element) =>
              hasLegacyRoundness ? null : element.roundness ? "round" : "sharp",
            (element) =>
              !isArrowElement(element) && element.hasOwnProperty("roundness"),
            (hasSelection) =>
              hasSelection ? null : appState.currentItemRoundness,
          )}
          onChange={(value) => updateData(value)}
        />
        <ActionControl name="togglePolygon" />
      </div>
    </fieldset>
  );
};
