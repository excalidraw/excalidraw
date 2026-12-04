import { useMemo } from "react";

import { ARROW_TYPE } from "@excalidraw/common";

import { getLanguage, t } from "../../i18n";
import { useProperty } from "../../headless";
import { IconPicker } from "../IconPicker";
import { RadioSelection } from "../../ui/RadioSelection";
import { ActionControl } from "../ActionControl";
import {
  ArrowheadArrowIcon,
  ArrowheadBarIcon,
  ArrowheadCardinalityExactlyOneIcon,
  ArrowheadCardinalityManyIcon,
  ArrowheadCardinalityOneIcon,
  ArrowheadCardinalityOneOrManyIcon,
  ArrowheadCardinalityZeroOrManyIcon,
  ArrowheadCardinalityZeroOrOneIcon,
  ArrowheadCircleIcon,
  ArrowheadCircleOutlineIcon,
  ArrowheadDiamondIcon,
  ArrowheadDiamondOutlineIcon,
  ArrowheadNoneIcon,
  ArrowheadTriangleIcon,
  ArrowheadTriangleOutlineIcon,
  elbowArrowIcon,
  roundArrowIcon,
  sharpArrowIcon,
} from "../icons";

const getArrowheadOptions = (flip: boolean) => {
  return {
    visibleSections: [
      {
        name: "default",
        options: [
          {
            value: null,
            text: t("labels.arrowhead_none"),
            keyBinding: "q",
            icon: <ArrowheadNoneIcon flip={flip} />,
          },
          {
            value: "arrow",
            text: t("labels.arrowhead_arrow"),
            keyBinding: "w",
            icon: <ArrowheadArrowIcon flip={flip} />,
          },
          {
            value: "triangle",
            text: t("labels.arrowhead_triangle"),
            icon: <ArrowheadTriangleIcon flip={flip} />,
            keyBinding: "e",
          },
          {
            value: "triangle_outline",
            text: t("labels.arrowhead_triangle_outline"),
            icon: <ArrowheadTriangleOutlineIcon flip={flip} />,
            keyBinding: "r",
          },
        ],
      },
    ],
    hiddenSections: [
      {
        name: "default",
        options: [
          {
            value: "circle",
            text: t("labels.arrowhead_circle"),
            keyBinding: "a",
            icon: <ArrowheadCircleIcon flip={flip} />,
          },
          {
            value: "circle_outline",
            text: t("labels.arrowhead_circle_outline"),
            keyBinding: "s",
            icon: <ArrowheadCircleOutlineIcon flip={flip} />,
          },
          {
            value: "diamond",
            text: t("labels.arrowhead_diamond"),
            icon: <ArrowheadDiamondIcon flip={flip} />,
            keyBinding: "d",
          },
          {
            value: "diamond_outline",
            text: t("labels.arrowhead_diamond_outline"),
            icon: <ArrowheadDiamondOutlineIcon flip={flip} />,
            keyBinding: "f",
          },
          {
            value: "bar",
            text: t("labels.arrowhead_bar"),
            keyBinding: "z",
            icon: <ArrowheadBarIcon flip={flip} />,
          },
        ],
      },
      {
        name: t("labels.cardinality"),
        options: [
          {
            value: "cardinality_one",
            text: t("labels.arrowhead_cardinality_one"),
            icon: <ArrowheadCardinalityOneIcon flip={flip} />,
            keyBinding: "x",
          },
          {
            value: "cardinality_many",
            text: t("labels.arrowhead_cardinality_many"),
            icon: <ArrowheadCardinalityManyIcon flip={flip} />,
            keyBinding: "c",
          },
          {
            value: "cardinality_one_or_many",
            text: t("labels.arrowhead_cardinality_one_or_many"),
            icon: <ArrowheadCardinalityOneOrManyIcon flip={flip} />,
            keyBinding: "v",
          },
          {
            value: "cardinality_exactly_one",
            text: t("labels.arrowhead_cardinality_exactly_one"),
            icon: <ArrowheadCardinalityExactlyOneIcon flip={flip} />,
            keyBinding: null,
          },
          {
            value: "cardinality_zero_or_one",
            text: t("labels.arrowhead_cardinality_zero_or_one"),
            icon: <ArrowheadCardinalityZeroOrOneIcon flip={flip} />,
            keyBinding: null,
          },
          {
            value: "cardinality_zero_or_many",
            text: t("labels.arrowhead_cardinality_zero_or_many"),
            icon: <ArrowheadCardinalityZeroOrManyIcon flip={flip} />,
            keyBinding: null,
          },
        ],
      },
    ],
  } as const;
};

export const ArrowheadControl = () => {
  const isRTL = getLanguage().rtl;
  const startArrowheadOptions = useMemo(
    () => getArrowheadOptions(!isRTL),
    [isRTL],
  );
  const endArrowheadOptions = useMemo(
    () => getArrowheadOptions(!!isRTL),
    [isRTL],
  );
  const startArrowhead = useProperty("startArrowhead");
  const endArrowhead = useProperty("endArrowhead");

  return (
    <fieldset>
      <legend>{t("labels.arrowheads")}</legend>
      <div className="iconSelectList buttonList">
        <IconPicker
          visibleSections={startArrowheadOptions.visibleSections}
          hiddenSections={startArrowheadOptions.hiddenSections}
          label="arrowhead_start"
          value={startArrowhead.value}
          onChange={startArrowhead.set}
        />
        <IconPicker
          visibleSections={endArrowheadOptions.visibleSections}
          hiddenSections={endArrowheadOptions.hiddenSections}
          label="arrowhead_end"
          value={endArrowhead.value}
          onChange={endArrowhead.set}
        />
      </div>
    </fieldset>
  );
};

export const ArrowTypeControl = () => {
  const property = useProperty("arrowType");

  return (
    <fieldset>
      <legend>{t("labels.arrowtypes")}</legend>
      <div className="buttonList">
        <RadioSelection
          group="arrowtypes"
          options={[
            {
              value: ARROW_TYPE.sharp,
              text: t("labels.arrowtype_sharp"),
              icon: sharpArrowIcon,
              testId: "sharp-arrow",
            },
            {
              value: ARROW_TYPE.round,
              text: t("labels.arrowtype_round"),
              icon: roundArrowIcon,
              testId: "round-arrow",
            },
            {
              value: ARROW_TYPE.elbow,
              text: t("labels.arrowtype_elbowed"),
              icon: elbowArrowIcon,
              testId: "elbow-arrow",
            },
          ]}
          value={property.value}
          onChange={property.set}
        />
      </div>
    </fieldset>
  );
};

/**
 * arrowheads + arrow type, as shown in the compact arrow popover. Rendered
 * through `<ActionControl>` so overrides and `UIOptions` apply here too.
 */
export const ArrowPropertiesControl = () => (
  <div className="selected-shape-actions">
    <ActionControl name="changeArrowhead" />
    <ActionControl name="changeArrowType" />
  </div>
);
