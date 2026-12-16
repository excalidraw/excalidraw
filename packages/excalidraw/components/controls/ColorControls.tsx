import {
  BUCKET_FILL_BACKGROUND_PICKS,
  COLOR_PALETTE,
  DEFAULT_ELEMENT_BACKGROUND_COLOR_PALETTE,
} from "@excalidraw/common";

import { getColorTargetElement } from "@excalidraw/element";

import {
  actionChangeBackgroundColor,
  actionChangeBucketFillBackgroundColor,
  actionChangeStrokeColor,
  getFormValue,
} from "../../actions/actionProperties";
import { resolveColorTarget } from "../../actions/colorTargets";
import { useUIAppState } from "../../context/ui-appState";
import { t } from "../../i18n";
import {
  useApp,
  useExcalidrawActionManager,
  useStylesPanelMode,
} from "../App.context";
import { ColorPicker } from "../ColorPicker/ColorPicker";

import type { AppState } from "../../types";

type ColorData = Partial<AppState> & { color?: string };

export const StrokeColorControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: ColorData) =>
    actionManager.executeInteractiveAction(actionChangeStrokeColor, value);

  const stylesPanelMode = useStylesPanelMode();
  const target = resolveColorTarget(appState, elements, "strokeColor");
  // a note has no stroke: its "stroke" is the ink of its text and footer
  const label =
    target.kind === "sticky" ? t("labels.textColor") : t("labels.stroke");

  return (
    <>
      {stylesPanelMode === "full" && <h3 aria-hidden="true">{label}</h3>}
      <ColorPicker
        topPicks={target.topPicks}
        palette={target.palette}
        customizableTopPicks={target.customizableTopPicks}
        excludedColors={target.excludedColors}
        type="elementStroke"
        label={label}
        color={getFormValue(
          elements,
          app,
          (element) => element.strokeColor,
          true,
          (hasSelection) => (!hasSelection ? target.currentValue : null),
        )}
        onChange={(color) => updateData({ color })}
        elements={elements}
        appState={appState}
        updateData={updateData}
      />
    </>
  );
};

export const BackgroundColorControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: ColorData) =>
    actionManager.executeInteractiveAction(actionChangeBackgroundColor, value);

  const stylesPanelMode = useStylesPanelMode();
  const target = resolveColorTarget(appState, elements, "backgroundColor");
  // while editing a note's label the picker shows and sets the note's fill
  const elementsMap = app.scene.getNonDeletedElementsMap();

  return (
    <>
      {stylesPanelMode === "full" && (
        <h3 aria-hidden="true">{t("labels.background")}</h3>
      )}
      <ColorPicker
        topPicks={target.topPicks}
        palette={target.palette}
        customizableTopPicks={target.customizableTopPicks}
        excludedColors={target.excludedColors}
        type="elementBackground"
        label={t("labels.background")}
        color={getFormValue(
          elements,
          app,
          (element) =>
            getColorTargetElement(element, "backgroundColor", elementsMap)
              .backgroundColor,
          true,
          (hasSelection) => (!hasSelection ? target.currentValue : null),
        )}
        onChange={(color) => updateData({ color })}
        elements={elements}
        appState={appState}
        updateData={updateData}
      />
    </>
  );
};

export const BucketFillColorControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const elements = app.scene.getElementsIncludingDeleted();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: Partial<AppState>) =>
    actionManager.executeInteractiveAction(
      actionChangeBucketFillBackgroundColor,
      value,
    );

  const stylesPanelMode = useStylesPanelMode();

  return (
    <>
      {stylesPanelMode === "full" && (
        <h3 aria-hidden="true">{t("labels.background")}</h3>
      )}
      <ColorPicker
        topPicks={BUCKET_FILL_BACKGROUND_PICKS}
        palette={DEFAULT_ELEMENT_BACKGROUND_COLOR_PALETTE}
        // hidden rather than removed from the palette so the remaining
        // colors keep their usual hotkeys (w for white etc.)
        excludedColors={[COLOR_PALETTE.transparent]}
        // customized independently of the background picker's picks even
        // though both drive `currentItemBackgroundColor` — the bucket
        // strip's defaults and use case differ (no transparent)
        customizableTopPicks="bucketFill"
        type="elementBackground"
        label={t("labels.background")}
        color={app.bucketFill.getBucketFillBackgroundColor(
          appState.currentItemBackgroundColor,
        )}
        onChange={(color) => updateData({ currentItemBackgroundColor: color })}
        elements={elements}
        appState={appState}
        updateData={updateData}
      />
    </>
  );
};
