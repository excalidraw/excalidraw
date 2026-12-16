import { useMemo } from "react";

import { ARROW_TYPE } from "@excalidraw/common";

import {
  getArrowheadForPicker,
  isArrowElement,
  isLinearElement,
} from "@excalidraw/element";

import type { Arrowhead } from "@excalidraw/element/types";

import {
  actionChangeArrowType,
  actionChangeArrowhead,
  getFormValue,
} from "../../actions/actionProperties";
import { useUIAppState } from "../../context/ui-appState";
import { getLanguage, t } from "../../i18n";
import { canHaveArrowheads } from "../../scene";
import { ActionControl } from "../ActionControl";
import { useApp, useExcalidrawActionManager } from "../App.context";
import { IconPicker } from "../IconPicker";
import { RadioSelection } from "../RadioSelection";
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
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: {
    position: "start" | "end";
    type: Arrowhead | null;
  }) => actionManager.executeInteractiveAction(actionChangeArrowhead, value);

  const isRTL = getLanguage().rtl;
  const startArrowheadOptions = useMemo(
    () => getArrowheadOptions(!isRTL),
    [isRTL],
  );
  const endArrowheadOptions = useMemo(
    () => getArrowheadOptions(!!isRTL),
    [isRTL],
  );

  return (
    <fieldset>
      <legend>{t("labels.arrowheads")}</legend>
      <div className="iconSelectList buttonList">
        <IconPicker
          visibleSections={startArrowheadOptions.visibleSections}
          hiddenSections={startArrowheadOptions.hiddenSections}
          label="arrowhead_start"
          value={getFormValue<Arrowhead | null>(
            elements,
            app,
            (element) =>
              isLinearElement(element) && canHaveArrowheads(element.type)
                ? getArrowheadForPicker(element.startArrowhead)
                : appState.currentItemStartArrowhead,
            true,
            (hasSelection) =>
              hasSelection ? null : appState.currentItemStartArrowhead,
          )}
          onChange={(value) => updateData({ position: "start", type: value })}
        />
        <IconPicker
          visibleSections={endArrowheadOptions.visibleSections}
          hiddenSections={endArrowheadOptions.hiddenSections}
          label="arrowhead_end"
          value={getFormValue<Arrowhead | null>(
            elements,
            app,
            (element) =>
              isLinearElement(element) && canHaveArrowheads(element.type)
                ? getArrowheadForPicker(element.endArrowhead)
                : appState.currentItemEndArrowhead,
            true,
            (hasSelection) =>
              hasSelection ? null : appState.currentItemEndArrowhead,
          )}
          onChange={(value) => updateData({ position: "end", type: value })}
        />
      </div>
    </fieldset>
  );
};

export const ArrowPropertiesControl = () => {
  return (
    <div className="selected-shape-actions">
      <ActionControl name="changeArrowhead" />
      <ActionControl name="changeArrowType" />
    </div>
  );
};

export const ArrowTypeControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: keyof typeof ARROW_TYPE) =>
    actionManager.executeInteractiveAction(actionChangeArrowType, value);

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
          value={getFormValue(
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
            (hasSelection) =>
              hasSelection ? null : appState.currentItemArrowType,
          )}
          onChange={(value) => updateData(value)}
        />
      </div>
    </fieldset>
  );
};
