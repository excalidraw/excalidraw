import { t } from "../../i18n";
import { useEditorState, useProperty } from "../../headless";
import { useExcalidrawElements, useStylesPanelMode } from "../App.context";
import { ColorPicker } from "../ColorPicker/ColorPicker";

export const StrokeColorControl = () => {
  const stylesPanelMode = useStylesPanelMode();
  const appState = useEditorState();
  const elements = useExcalidrawElements();
  const property = useProperty("strokeColor");
  const { target } = property.meta;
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
        color={property.value}
        onChange={property.set}
        elements={elements}
        appState={appState}
        updateData={property.update}
      />
    </>
  );
};

export const BackgroundColorControl = () => {
  const stylesPanelMode = useStylesPanelMode();
  const appState = useEditorState();
  const elements = useExcalidrawElements();
  const property = useProperty("backgroundColor");
  const { target } = property.meta;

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
        color={property.value}
        onChange={property.set}
        elements={elements}
        appState={appState}
        updateData={property.update}
      />
    </>
  );
};

export const BucketFillColorControl = () => {
  const stylesPanelMode = useStylesPanelMode();
  const appState = useEditorState();
  const elements = useExcalidrawElements();
  const property = useProperty("bucketFillColor");
  const meta = property.meta;

  return (
    <>
      {stylesPanelMode === "full" && (
        <h3 aria-hidden="true">{t("labels.background")}</h3>
      )}
      <ColorPicker
        topPicks={meta.topPicks}
        palette={meta.palette}
        excludedColors={meta.excludedColors}
        customizableTopPicks={meta.customizableTopPicks}
        type="elementBackground"
        label={t("labels.background")}
        color={property.value}
        onChange={property.set}
        elements={elements}
        appState={appState}
        updateData={property.update}
      />
    </>
  );
};

export const CanvasBackgroundColorControl = () => {
  const appState = useEditorState();
  const elements = useExcalidrawElements();
  const property = useProperty("canvasBackgroundColor");
  const meta = property.meta;

  return (
    <ColorPicker
      palette={meta.palette}
      topPicks={meta.topPicks}
      label={t("labels.canvasBackground")}
      type="canvasBackground"
      color={property.value}
      onChange={property.set}
      data-testid="canvas-background-picker"
      elements={elements}
      appState={appState}
      updateData={property.update}
    />
  );
};
