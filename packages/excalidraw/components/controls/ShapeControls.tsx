import type { StrokeWidthKey } from "@excalidraw/common";

import type { FillStyle, StrokeVariability } from "@excalidraw/element/types";

import { t } from "../../i18n";
import { getShortcutKey } from "../../shortcut";
import { useEditorState, useProperty } from "../../headless";
import { IconButton } from "../../ui/IconButton";
import { RadioSelection } from "../../ui/RadioSelection";
import { Range } from "../../ui/Range";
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

import { ActionControl } from "../ActionControl";

export const FillStyleControl = () => {
  const property = useProperty("fillStyle");
  const { isZigZag, canToggleZigZag } = property.meta;

  return (
    <fieldset>
      <legend>{t("labels.fill")}</legend>
      <div className="buttonList">
        <RadioSelection<FillStyle>
          type="button"
          options={[
            {
              value: "hachure",
              text: `${
                isZigZag ? t("labels.zigzag") : t("labels.hachure")
              } (${getShortcutKey("Alt-Click")})`,
              icon: isZigZag ? FillZigZagIcon : FillHachureIcon,
              active: isZigZag ? true : undefined,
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
          value={property.value}
          onClick={(value, event) => {
            const nextValue =
              event.altKey && value === "hachure" && canToggleZigZag
                ? "zigzag"
                : value;

            property.set(nextValue);
          }}
        />
      </div>
    </fieldset>
  );
};

export const StrokeWidthControl = () => {
  const property = useProperty("strokeWidth");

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
          value={property.value}
          onChange={property.set}
        />
      </div>
    </fieldset>
  );
};

export const SloppinessControl = () => {
  const property = useProperty("roughness");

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
          value={property.value}
          onChange={property.set}
        />
      </div>
    </fieldset>
  );
};

export const FreedrawModeControl = ({
  data,
}: {
  /** `cycle`: render a single button cycling between the modes */
  data?: { cycle?: boolean };
}) => {
  const property = useProperty("strokeVariability");
  const strokeVariability = property.value;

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
        onClick={() => property.set(isVariable ? "constant" : "variable")}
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
          onChange={property.set}
        />
      </div>
    </fieldset>
  );
};

export const StrokeStyleControl = () => {
  const property = useProperty("strokeStyle");

  return (
    <fieldset>
      <legend>{t("labels.strokeStyle")}</legend>
      <div className="buttonList">
        <RadioSelection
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
          value={property.value}
          onChange={property.set}
        />
      </div>
    </fieldset>
  );
};

export const OpacityControl = () => {
  const currentItemOpacity = useEditorState(
    (state) => state.currentItemOpacity,
  );
  const property = useProperty("opacity");
  const opacity = property.value;

  return (
    <Range
      label={t("labels.opacity")}
      value={opacity ?? currentItemOpacity}
      hasCommonValue={opacity !== null}
      onChange={property.set}
      min={0}
      max={100}
      step={10}
      testId="opacity"
    />
  );
};

export const RoundnessControl = () => {
  const property = useProperty("roundness");

  return (
    <fieldset>
      <legend>{t("labels.edges")}</legend>
      <div className="buttonList">
        <RadioSelection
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
          value={property.value}
          onChange={property.set}
        />
        <ActionControl name="togglePolygon" />
      </div>
    </fieldset>
  );
};
