import React, { useEffect, useState } from "react";

import { CaptureUpdateAction } from "@excalidraw/history";

import type { NonDeletedExcalidrawElement } from "@excalidraw/element/types";

import {
  applyPreparedLayout,
  captureLayoutSelection,
  isLayoutSelectionCurrent,
  prepareAutoLayout,
  type AutoLayoutOptions,
} from "../diagram/autoLayout";
import { t } from "../i18n";
import { exportScene } from "../scene/export";

import DialogActionButton from "./DialogActionButton";
import { Dialog } from "./Dialog";
import { useApp } from "./App.context";

import "./AutoLayoutDialog.scss";

export const AutoLayoutDialog = ({ onClose }: { onClose: () => void }) => {
  const app = useApp();
  const [selection] = useState(() =>
    captureLayoutSelection(app.scene.getSelectedElements(app.state), app.scene),
  );
  const [direction, setDirection] =
    useState<AutoLayoutOptions["direction"]>("horizontal");
  const [gap, setGap] = useState<AutoLayoutOptions["gap"]>(100);
  const [prepared, setPrepared] = useState<
    readonly NonDeletedExcalidrawElement[] | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [previewNode, setPreviewNode] = useState<HTMLDivElement | null>(null);
  const theme = app.state.theme;

  useEffect(() => {
    let cancelled = false;
    const preview = previewNode;
    setPrepared(null);
    setError(null);
    preview?.replaceChildren();

    if (!preview) {
      return;
    }
    if (!selection) {
      setError(t("autoLayoutDialog.invalidSelection"));
      return;
    }

    (async () => {
      try {
        const elements = await prepareAutoLayout(
          selection,
          { direction, gap },
          app.renderEnvironment,
        );
        if (cancelled) {
          return;
        }
        const svg = await exportScene({
          type: "svg",
          data: { elements, files: null },
          config: {
            skipInliningFonts: true,
            theme,
            canvasBackgroundColor: false,
            environment: app.renderEnvironment,
          },
        });
        if (cancelled) {
          return;
        }
        svg.querySelector(".style-fonts")?.remove();
        svg.setAttribute("role", "img");
        svg.setAttribute("aria-label", t("autoLayoutDialog.preview"));
        preview?.replaceChildren(svg);
        setPrepared(elements);
      } catch {
        if (!cancelled) {
          setError(t("autoLayoutDialog.failed"));
        }
      }
    })();

    return () => {
      cancelled = true;
      preview?.replaceChildren();
    };
  }, [selection, direction, gap, theme, app.renderEnvironment, previewNode]);

  const current = () =>
    !!selection &&
    !app.state.viewModeEnabled &&
    app.isInteractionEnabled() &&
    isLayoutSelectionCurrent(
      selection,
      app.scene.getSelectedElements(app.state),
      app.scene,
    );

  const apply = () => {
    if (!prepared || !selection || !current()) {
      setError(t("autoLayoutDialog.stale"));
      return;
    }
    const result = applyPreparedLayout(
      selection,
      prepared,
      app.scene.getSelectedElements(app.state),
      app.scene,
    );
    if (!result) {
      setError(t("autoLayoutDialog.stale"));
      return;
    }
    if (result.changed) {
      app.syncActionResult({
        elements: result.elements,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    }
    onClose();
  };

  return (
    <Dialog
      className="AutoLayoutDialog"
      title={t("labels.autoLayout")}
      size="wide"
      onCloseRequest={onClose}
      showCloseButton
    >
      <div className="AutoLayoutDialog__options">
        <label>
          {t("autoLayoutDialog.direction")}
          <select
            value={direction}
            onChange={(event) => {
              setPrepared(null);
              setDirection(
                event.target.value as AutoLayoutOptions["direction"],
              );
            }}
          >
            <option value="horizontal">
              {t("autoLayoutDialog.horizontal")}
            </option>
            <option value="vertical">{t("autoLayoutDialog.vertical")}</option>
          </select>
        </label>
        <label>
          {t("autoLayoutDialog.spacing")}
          <select
            value={gap}
            onChange={(event) => {
              setPrepared(null);
              setGap(Number(event.target.value) as AutoLayoutOptions["gap"]);
            }}
          >
            <option value={60}>{t("autoLayoutDialog.compact")}</option>
            <option value={100}>{t("autoLayoutDialog.normal")}</option>
            <option value={140}>{t("autoLayoutDialog.airy")}</option>
          </select>
        </label>
      </div>
      <div
        className="AutoLayoutDialog__preview"
        aria-busy={!prepared && !error}
        data-testid="auto-layout-preview"
      >
        <div className="AutoLayoutDialog__image" ref={setPreviewNode} />
        {!prepared && !error && (
          <p role="status">{t("autoLayoutDialog.calculating")}</p>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      {prepared && !current() && (
        <p role="alert">{t("autoLayoutDialog.stale")}</p>
      )}
      <div className="AutoLayoutDialog__footer">
        <DialogActionButton label={t("buttons.cancel")} onClick={onClose} />
        <DialogActionButton
          label={t("autoLayoutDialog.apply")}
          onClick={apply}
          disabled={!prepared || !current()}
          actionType="primary"
        />
      </div>
    </Dialog>
  );
};
