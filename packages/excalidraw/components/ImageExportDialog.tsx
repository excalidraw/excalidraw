import React, { useEffect, useMemo, useRef, useState } from "react";

import {
  DEFAULT_EXPORT_PADDING,
  EXPORT_IMAGE_TYPES,
  THEME,
  isFirefox,
  cloneJSON,
} from "@excalidraw/common";

import type { NonDeletedExcalidrawElement } from "@excalidraw/element/types";

import {
  actionExportWithDarkMode,
  actionChangeExportBackground,
  actionChangeExportEmbedScene,
  actionChangeExportScale,
  actionChangeProjectName,
} from "../actions/actionExport";
import { getDeviceExportScale, getExportScales } from "../appState";
import { probablySupportsClipboardBlob } from "../clipboard";
import { prepareElementsForExport } from "../data";
import { canvasToBlob } from "../data/blob";
import { nativeFileSystemSupported } from "../data/filesystem";
import { getErrorMessage } from "../errors";
import { useCopyStatus } from "../hooks/useCopiedIndicator";

import { t } from "../i18n";
import { isSomeElementSelected } from "../scene";
import {
  exportScene,
  getExportConfigFromAppState,
  getExportContentSize,
  getExportSize,
} from "../scene/export";

import { useApp } from "./App.context";
import { copyIcon, DeviceDesktopIcon, downloadIcon, helpIcon } from "./icons";
import { Dialog } from "./Dialog";
import { RadioGroup } from "./RadioGroup";
import { Switch } from "./Switch";
import { Tooltip } from "./Tooltip";
import { FilledButton } from "./FilledButton";

import "./ImageExportDialog.scss";

import type { ActionManager } from "../actions/manager";

import type { FontResolvers } from "../fonts";
import type { AppClassProperties, BinaryFiles, UIAppState } from "../types";

/** ms before the dialog's tooltips show */
const EXPORT_DIALOG_TOOLTIP_DELAY = 200;

const useDeviceExportScale = (ownerWindow: Window | null | undefined) => {
  const [rawDpr, setRawDpr] = useState(() => ownerWindow?.devicePixelRatio);

  useEffect(() => {
    const update = () => setRawDpr(ownerWindow?.devicePixelRatio);
    update();
    if (!ownerWindow?.matchMedia) {
      return;
    }
    const mq = ownerWindow.matchMedia(
      `(resolution: ${ownerWindow.devicePixelRatio}dppx)`,
    );
    mq.addEventListener?.("change", update);
    return () => {
      mq.removeEventListener?.("change", update);
    };
  }, [ownerWindow, rawDpr]);

  return getDeviceExportScale(ownerWindow);
};

export const ErrorCanvasPreview = () => {
  return (
    <div>
      <h3>{t("canvasError.cannotShowPreview")}</h3>
      <p>
        <span>{t("canvasError.canvasTooBig")}</span>
      </p>
      <em>({t("canvasError.canvasTooBigTip")})</em>
    </div>
  );
};

type ImageExportModalProps = {
  appStateSnapshot: Readonly<UIAppState>;
  elementsSnapshot: readonly NonDeletedExcalidrawElement[];
  files: BinaryFiles;
  actionManager: ActionManager;
  onExportImage: AppClassProperties["onExportImage"];
  name: string;
  exportWithDarkMode: boolean;
  fontResolvers: FontResolvers;
  errorMessage?: React.ReactNode;
};

const ImageExportModal = ({
  appStateSnapshot,
  elementsSnapshot,
  files,
  actionManager,
  onExportImage,
  name,
  exportWithDarkMode,
  fontResolvers,
  errorMessage,
}: ImageExportModalProps) => {
  const hasSelection = isSomeElementSelected(
    elementsSnapshot,
    appStateSnapshot,
  );

  const app = useApp();
  const deviceExportScale = useDeviceExportScale(app?.ownerWindow);

  const [projectName, setProjectName] = useState(name);
  const [exportSelectionOnly, setExportSelectionOnly] = useState(hasSelection);
  const [exportWithBackground, setExportWithBackground] = useState(
    appStateSnapshot.exportBackground,
  );
  const [embedScene, setEmbedScene] = useState(
    appStateSnapshot.exportEmbedScene,
  );
  const [exportScale, setExportScale] = useState(appStateSnapshot.exportScale);

  const previewContainerRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const previewRenderRequestIdRef = useRef(0);
  const [renderError, setRenderError] = useState<Error | null>(null);
  const [clipboardError, setClipboardError] = useState<string | null>(null);
  const awaitingClipboardErrorRef = useRef(false);

  const { onCopy, copyStatus, resetCopyStatus } = useCopyStatus();

  useEffect(() => {
    if (
      awaitingClipboardErrorRef.current &&
      typeof errorMessage === "string" &&
      errorMessage
    ) {
      setClipboardError(errorMessage);
      awaitingClipboardErrorRef.current = false;
    }
  }, [errorMessage]);

  useEffect(() => {
    // if user changes setting right after export to clipboard, reset the status
    // so they don't have to wait for the timeout to click the button again
    resetCopyStatus();
    setClipboardError(null);
    awaitingClipboardErrorRef.current = false;
  }, [
    projectName,
    exportSelectionOnly,
    exportWithBackground,
    exportWithDarkMode,
    exportScale,
    embedScene,
    resetCopyStatus,
  ]);

  const { exportedElements, exportingFrame } = useMemo(
    () =>
      prepareElementsForExport(
        elementsSnapshot,
        appStateSnapshot,
        exportSelectionOnly,
      ),
    [elementsSnapshot, appStateSnapshot, exportSelectionOnly],
  );

  // measured once per content change; scale changes only multiply
  const exportContentSize = useMemo(() => {
    if (exportedElements.length === 0) {
      return null;
    }
    return getExportContentSize({
      elements: exportedElements,
      exportingFrame,
      padding: DEFAULT_EXPORT_PADDING,
      frames: appStateSnapshot.frameRendering.enabled
        ? appStateSnapshot.frameRendering
        : { name: false, outline: false, clip: false },
      theme: exportWithDarkMode ? THEME.DARK : THEME.LIGHT,
      renderEnvironment: app?.renderEnvironment,
    });
  }, [
    exportedElements,
    exportingFrame,
    appStateSnapshot.frameRendering,
    exportWithDarkMode,
    app?.renderEnvironment,
  ]);
  const exportDimensions =
    exportContentSize && getExportSize(exportContentSize, exportScale);

  const exportScaleChoices = useMemo(
    () => getExportScales(deviceExportScale, exportScale),
    [deviceExportScale, exportScale],
  );

  useEffect(() => {
    const previewContainer = previewContainerRef.current;
    const previewNode = previewRef.current;
    if (!previewContainer || !previewNode) {
      return;
    }
    const maxWidth = previewContainer.offsetWidth;
    const maxHeight = previewContainer.offsetHeight;
    if (!maxWidth) {
      return;
    }

    const requestId = ++previewRenderRequestIdRef.current;
    const isStaleRequest = () => {
      return requestId !== previewRenderRequestIdRef.current;
    };

    exportScene({
      type: "canvas",
      data: {
        elements: exportedElements,
        appState: appStateSnapshot,
        files,
      },
      config: {
        ...getExportConfigFromAppState({
          ...appStateSnapshot,
          exportBackground: exportWithBackground,
          exportWithDarkMode,
          // the preview fits `maxWidthOrHeight`
          exportScale: 1,
        }),
        padding: DEFAULT_EXPORT_PADDING,
        maxWidthOrHeight: Math.max(maxWidth, maxHeight),
        exportingFrame,
        fontResolvers,
        environment: app?.renderEnvironment,
      },
    })
      .then(async (canvas) => {
        if (isStaleRequest()) {
          return;
        }

        // If converting to blob fails, there's some problem that will likely
        // prevent preview and export (e.g. canvas too big).
        try {
          await canvasToBlob(canvas);
        } catch (error: any) {
          if (error.name === "CANVAS_POSSIBLY_TOO_BIG") {
            throw new Error(t("canvasError.canvasTooBig"));
          }
          throw error;
        }

        if (isStaleRequest()) {
          return;
        }

        setRenderError(null);
        previewNode.replaceChildren(canvas);
      })
      .catch((error) => {
        if (isStaleRequest()) {
          return;
        }

        console.error(error);
        previewNode.replaceChildren();
        setRenderError(error);
      });

    return () => {
      previewRenderRequestIdRef.current += 1;
    };
    // only what the preview renders: it is always at scale 1 (fit to the
    // container) with no embedded scene, so scale/embed changes don't redraw it
  }, [
    appStateSnapshot,
    files,
    exportedElements,
    exportingFrame,
    exportWithBackground,
    exportWithDarkMode,
    fontResolvers,
    app?.renderEnvironment,
  ]);

  return (
    <div className="ImageExportModal">
      <h3>{t("imageExportDialog.header")}</h3>
      <div className="ImageExportModal__preview">
        <div
          className="ImageExportModal__preview__canvas"
          ref={previewContainerRef}
        >
          <div
            className="ImageExportModal__preview__canvas__content"
            ref={previewRef}
            hidden={!!renderError}
          />
          {renderError && <ErrorCanvasPreview />}
          {!renderError && exportDimensions && (
            <div
              className="ImageExportModal__preview__dimensions"
              data-testid="image-export-dimensions"
            >
              {`${exportDimensions.width} \u00d7 ${exportDimensions.height} px`}
            </div>
          )}
        </div>
        <div className="ImageExportModal__preview__filename">
          {!nativeFileSystemSupported && (
            <input
              type="text"
              className="TextInput"
              value={projectName}
              style={{ width: "30ch" }}
              onChange={(event) => {
                setProjectName(event.target.value);
                actionManager.executeAction(
                  actionChangeProjectName,
                  "ui",
                  event.target.value,
                );
              }}
            />
          )}
        </div>
      </div>
      <div className="ImageExportModal__settings">
        <h3>{t("imageExportDialog.header")}</h3>
        {hasSelection && (
          <ExportSetting
            label={t("imageExportDialog.label.onlySelected")}
            name="exportOnlySelected"
          >
            <Switch
              name="exportOnlySelected"
              checked={exportSelectionOnly}
              onChange={(checked) => {
                setExportSelectionOnly(checked);
              }}
            />
          </ExportSetting>
        )}
        <ExportSetting
          label={t("imageExportDialog.label.withBackground")}
          name="exportBackgroundSwitch"
        >
          <Switch
            name="exportBackgroundSwitch"
            checked={exportWithBackground}
            onChange={(checked) => {
              setExportWithBackground(checked);
              actionManager.executeAction(
                actionChangeExportBackground,
                "ui",
                checked,
              );
            }}
          />
        </ExportSetting>
        <ExportSetting
          label={t("imageExportDialog.label.darkMode")}
          name="exportDarkModeSwitch"
        >
          <Switch
            name="exportDarkModeSwitch"
            checked={exportWithDarkMode}
            onChange={(checked) => {
              actionManager.executeAction(
                actionExportWithDarkMode,
                "ui",
                checked,
              );
            }}
          />
        </ExportSetting>
        <ExportSetting
          label={t("imageExportDialog.label.embedScene")}
          tooltip={t("imageExportDialog.tooltip.embedScene")}
          name="exportEmbedSwitch"
        >
          <Switch
            name="exportEmbedSwitch"
            checked={embedScene}
            onChange={(checked) => {
              setEmbedScene(checked);
              actionManager.executeAction(
                actionChangeExportEmbedScene,
                "ui",
                checked,
              );
            }}
          />
        </ExportSetting>
        <ExportSetting
          label={t("imageExportDialog.label.scale")}
          name="exportScale"
        >
          <div className="ImageExportModal__scale">
            <RadioGroup
              name="exportScale"
              value={exportScale}
              onChange={(scale) => {
                setExportScale(scale);
                actionManager.executeAction(
                  actionChangeExportScale,
                  "ui",
                  scale,
                );
              }}
              choices={exportScaleChoices.map((scale) => {
                const matchesDisplay = scale === deviceExportScale;
                return {
                  value: scale,
                  label: matchesDisplay ? (
                    <>
                      {DeviceDesktopIcon}
                      {`${scale}\u00d7`}
                    </>
                  ) : (
                    `${scale}\u00d7`
                  ),
                  className: matchesDisplay
                    ? "ImageExportModal__scale__display"
                    : undefined,
                };
              })}
            />
            {deviceExportScale !== null && (
              <Tooltip
                className="ImageExportModal__scale__caption"
                label={t("imageExportDialog.tooltip.scaleMatchesDisplay", {
                  percent: Math.round(deviceExportScale * 100),
                })}
                long
                delay={EXPORT_DIALOG_TOOLTIP_DELAY}
              >
                {DeviceDesktopIcon}
                {t("imageExportDialog.label.yourDisplay")}
                {helpIcon}
              </Tooltip>
            )}
          </div>
        </ExportSetting>

        {clipboardError && (
          <div className="ImageExportModal__error" role="alert">
            {clipboardError}
          </div>
        )}

        <div className="ImageExportModal__settings__buttons">
          <FilledButton
            className="ImageExportModal__settings__buttons__button"
            label={t("imageExportDialog.title.exportToPng")}
            onClick={() =>
              onExportImage(EXPORT_IMAGE_TYPES.png, exportedElements, {
                exportingFrame,
              })
            }
            icon={downloadIcon}
          >
            {t("imageExportDialog.button.exportToPng")}
          </FilledButton>
          <FilledButton
            className="ImageExportModal__settings__buttons__button"
            label={t("imageExportDialog.title.exportToSvg")}
            onClick={() =>
              onExportImage(EXPORT_IMAGE_TYPES.svg, exportedElements, {
                exportingFrame,
              })
            }
            icon={downloadIcon}
          >
            {t("imageExportDialog.button.exportToSvg")}
          </FilledButton>
          {(probablySupportsClipboardBlob ||
            isFirefox ||
            supportsClipboardBlob()) && (
            <FilledButton
              className="ImageExportModal__settings__buttons__button"
              label={t("imageExportDialog.title.copyPngToClipboard")}
              status={copyStatus}
              onClick={async () => {
                setClipboardError(null);
                awaitingClipboardErrorRef.current = false;
                try {
                  const success = await onExportImage(
                    EXPORT_IMAGE_TYPES.clipboard,
                    exportedElements,
                    {
                      exportingFrame,
                    },
                  );
                  if (success !== false) {
                    onCopy();
                  } else {
                    resetCopyStatus();
                    awaitingClipboardErrorRef.current = true;
                    setClipboardError(
                      typeof errorMessage === "string" && errorMessage
                        ? errorMessage
                        : t("alerts.couldNotCopyToClipboard"),
                    );
                  }
                } catch (error: any) {
                  console.error(error);
                  resetCopyStatus();
                  setClipboardError(
                    getErrorMessage(error, t("alerts.couldNotCopyToClipboard")),
                  );
                }
              }}
              icon={copyIcon}
            >
              {t("imageExportDialog.button.copyPngToClipboard")}
            </FilledButton>
          )}
        </div>
      </div>
    </div>
  );
};

type ExportSettingProps = {
  label: string;
  children: React.ReactNode;
  tooltip?: string;
  name?: string;
};

const ExportSetting = ({
  label,
  children,
  tooltip,
  name,
}: ExportSettingProps) => {
  return (
    <div className="ImageExportModal__settings__setting">
      <label
        htmlFor={name}
        className="ImageExportModal__settings__setting__label"
      >
        {label}
        {tooltip && (
          <Tooltip label={tooltip} long delay={EXPORT_DIALOG_TOOLTIP_DELAY}>
            {helpIcon}
          </Tooltip>
        )}
      </label>
      <div className="ImageExportModal__settings__setting__content">
        {children}
      </div>
    </div>
  );
};

export const ImageExportDialog = ({
  elements,
  appState,
  files,
  actionManager,
  onExportImage,
  onCloseRequest,
  name,
  fontResolvers,
}: {
  appState: UIAppState;
  elements: readonly NonDeletedExcalidrawElement[];
  files: BinaryFiles;
  actionManager: ActionManager;
  onExportImage: AppClassProperties["onExportImage"];
  onCloseRequest: () => void;
  name: string;
  fontResolvers: FontResolvers;
}) => {
  // we need to take a snapshot so that the exported state can't be modified
  // while the dialog is open
  const [{ appStateSnapshot, elementsSnapshot }] = useState(() => {
    return {
      appStateSnapshot: cloneJSON(appState),
      elementsSnapshot: cloneJSON(elements),
    };
  });

  return (
    <Dialog onCloseRequest={onCloseRequest} size="wide" title={false}>
      <ImageExportModal
        elementsSnapshot={elementsSnapshot}
        appStateSnapshot={appStateSnapshot}
        files={files}
        actionManager={actionManager}
        onExportImage={onExportImage}
        name={name}
        exportWithDarkMode={appState.exportWithDarkMode}
        fontResolvers={fontResolvers}
        errorMessage={appState.errorMessage}
      />
    </Dialog>
  );
};
