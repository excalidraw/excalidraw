import React, { useEffect, useMemo, useRef, useState } from "react";

import {
  DEFAULT_EXPORT_PADDING,
  EXPORT_IMAGE_TYPES,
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
import { nativeFileSystemSupported } from "../data/filesystem";
import { useCopyStatus } from "../hooks/useCopiedIndicator";

import { t } from "../i18n";
import { isSomeElementSelected } from "../scene";
import {
  fitsPngClipboard,
  getReducedClipboardSize,
  MAX_CLIPBOARD_PIXELS,
  getExportConfigFromAppState,
  createExportPreview,
  getExportSize,
} from "../scene/export";
import { isPngSizeSupported, LARGE_PNG_PIXELS } from "../scene/tiledPng";

import { useApp, useExcalidrawSetAppState } from "./App.context";
import {
  chevronDownIcon,
  copyIcon,
  DeviceDesktopIcon,
  downloadIcon,
  helpIcon,
} from "./icons";
import { Dialog } from "./Dialog";
import { RadioGroup } from "./RadioGroup";
import { Switch } from "./Switch";
import Spinner from "./Spinner";
import { Tooltip } from "./Tooltip";
import { FilledButton } from "./FilledButton";
import { ExportPrompt } from "./ExportPrompt";
import { PngExportButton, usePngExport } from "./PngExportButton";

import "./ImageExportDialog.scss";

import type { ExportContentSize } from "../scene/export";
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
};

const getPngSizes = (content: ExportContentSize, scale: number) => {
  const exportDimensions = getExportSize(content, scale);
  const { width, height } = exportDimensions;
  const atOne = scale > 1 ? getExportSize(content, 1) : null;
  return {
    exportDimensions,
    large: width * height > LARGE_PNG_PIXELS,
    fullSizeFits: isPngSizeSupported(width, height, scale, true),
    reducedSize:
      atOne && isPngSizeSupported(atOne.width, atOne.height, 1, true)
        ? atOne
        : null,
  };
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
}: ImageExportModalProps) => {
  const hasSelection = isSomeElementSelected(
    elementsSnapshot,
    appStateSnapshot,
  );

  const app = useApp();
  const setAppState = useExcalidrawSetAppState();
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
  const [previewLoading, setPreviewLoading] = useState(false);
  const [renderError, setRenderError] = useState(false);

  const { onCopy, copyStatus, resetCopyStatus } = useCopyStatus();

  useEffect(() => {
    // if user changes setting right after export to clipboard, reset the status
    // so they don't have to wait for the timeout to click the button again
    resetCopyStatus();
  }, [
    projectName,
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
        { alreadyCloned: true },
      ),
    [elementsSnapshot, appStateSnapshot, exportSelectionOnly],
  );

  const preview = useMemo(
    () =>
      createExportPreview(
        { elements: exportedElements, appState: appStateSnapshot, files },
        {
          ...getExportConfigFromAppState({
            ...appStateSnapshot,
            exportWithDarkMode,
          }),
          padding: DEFAULT_EXPORT_PADDING,
          exportingFrame,
          fontResolvers,
          environment: app.renderEnvironment,
        },
      ),
    [
      exportedElements,
      appStateSnapshot,
      files,
      exportWithDarkMode,
      exportingFrame,
      fontResolvers,
      app.renderEnvironment,
    ],
  );

  const [measuredSize, setMeasuredSize] = useState<ExportContentSize>();
  const png = usePngExport();
  const [confirmType, setConfirmType] = useState<
    "png" | "clipboard" | "copying" | null
  >(
    appStateSnapshot.openDialog?.name === "imageExport" &&
      appStateSnapshot.openDialog.confirmClipboardSize
      ? "clipboard"
      : null,
  );
  // A click before the first paint still needs the exact size for the
  // warning and the clipboard limit. Otherwise defer measuring until paint.
  const exportContentSize = confirmType ? preview.getSize() : measuredSize;
  const { exportDimensions, fullSizeFits, reducedSize } = exportContentSize
    ? getPngSizes(exportContentSize, exportScale)
    : {};
  const copying = confirmType === "copying";
  const showClipboardWarning = confirmType === "clipboard" || copying;
  const canSavePng = fullSizeFits && png.phase === "idle";
  const reducedCopy =
    showClipboardWarning && exportContentSize
      ? getReducedClipboardSize(exportContentSize, exportScale)
      : null;

  const exportPng = async (
    type: "png" | "clipboard",
    confirmedScale?: number,
  ) => {
    if (confirmedScale == null) {
      const size = getPngSizes(preview.getSize(), exportScale);
      if (type === "clipboard") {
        if (!fitsPngClipboard(size.exportDimensions)) {
          setConfirmType(type);
          return;
        }
      } else if (!size.fullSizeFits && !size.reducedSize) {
        setAppState({ errorMessage: t("canvasError.pngTooLarge") });
        return;
      } else if (size.large || !size.fullSizeFits) {
        setConfirmType(type);
        return;
      }
    }
    const options = {
      exportingFrame,
      exportScale: confirmedScale ?? exportScale,
      allowLargeScene: confirmedScale != null,
    };
    if (type === EXPORT_IMAGE_TYPES.png) {
      setConfirmType(null);
      png.start((pngExport) =>
        onExportImage(type, exportedElements, { ...options, pngExport }),
      );
    } else {
      if (confirmedScale != null) {
        setConfirmType("copying");
      }
      try {
        if (await onExportImage(type, exportedElements, options)) {
          onCopy();
        }
      } finally {
        if (confirmedScale != null) {
          setConfirmType(null);
        }
      }
    }
  };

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
    const { ownerWindow } = app;
    const controller = new ownerWindow.AbortController();
    const { signal } = controller;

    // Keep the previous preview until its replacement is complete.
    const spinner = ownerWindow.setTimeout(() => setPreviewLoading(true), 200);
    const draw = async () => {
      try {
        setMeasuredSize(preview.getSize());
        const { offsetWidth, offsetHeight } = previewContainer;
        if (!offsetWidth) {
          return;
        }
        const canvas = await preview.render({
          ownerWindow,
          signal,
          maxWidthOrHeight: Math.max(offsetWidth, offsetHeight),
          withBackground: exportWithBackground,
        });
        if (canvas && !signal.aborted) {
          setRenderError(false);
          previewNode.replaceChildren(canvas);
        }
      } catch (error) {
        if (!signal.aborted) {
          console.error(error);
          previewNode.replaceChildren();
          setRenderError(true);
        }
      } finally {
        ownerWindow.clearTimeout(spinner);
        if (!signal.aborted) {
          setPreviewLoading(false);
        }
      }
    };

    // An effect can run before paint. Start in a task after the next frame.
    let timer: number | undefined;
    const frame = ownerWindow.requestAnimationFrame(() => {
      timer = ownerWindow.setTimeout(draw, 0);
    });
    return () => {
      controller.abort();
      ownerWindow.cancelAnimationFrame(frame);
      ownerWindow.clearTimeout(timer);
      ownerWindow.clearTimeout(spinner);
    };
  }, [app, preview, exportWithBackground]);

  return (
    <div className="ImageExportModal">
      {showClipboardWarning && exportDimensions && (
        <ExportPrompt
          title={t("imageExportDialog.largeClipboard.title")}
          onClose={() => !copying && setConfirmType(null)}
          actions={
            <>
              <FilledButton
                variant="outlined"
                color="muted"
                disabled={copying}
                onClick={() => setConfirmType(null)}
              >
                {t("buttons.cancel")}
              </FilledButton>
              {canSavePng && (
                <FilledButton
                  variant="outlined"
                  disabled={copying}
                  onClick={() => void exportPng("png")}
                >
                  {t("imageExportDialog.savePng")}
                </FilledButton>
              )}
              {reducedCopy && (
                <FilledButton
                  autoFocus
                  status={copying ? "loading" : null}
                  onClick={() => void exportPng("clipboard", reducedCopy.scale)}
                  label={t("imageExportDialog.largeClipboard.copy", {
                    width: reducedCopy.width,
                    height: reducedCopy.height,
                  })}
                />
              )}
            </>
          }
        >
          <strong className="ExportPrompt__size">
            {exportDimensions.width} × {exportDimensions.height} px
          </strong>{" "}
          {t("imageExportDialog.largeClipboard.message", {
            limit: MAX_CLIPBOARD_PIXELS / 1_000_000,
          })}
          {canSavePng && <> {t("imageExportDialog.largeClipboard.saveHint")}</>}
        </ExportPrompt>
      )}
      {confirmType === "png" && exportDimensions && (
        <ExportPrompt
          title={t(
            fullSizeFits
              ? "imageExportDialog.largePng.title"
              : "imageExportDialog.largePng.overLimit",
          )}
          onClose={() => setConfirmType(null)}
          actions={
            <>
              <FilledButton
                variant="outlined"
                color="muted"
                onClick={() => setConfirmType(null)}
              >
                {t("buttons.cancel")}
              </FilledButton>
              {reducedSize && (
                <FilledButton
                  autoFocus
                  onClick={() => void exportPng(confirmType, 1)}
                >
                  {t("imageExportDialog.largePng.atOne", {
                    width: reducedSize.width,
                    height: reducedSize.height,
                  })}
                </FilledButton>
              )}
              {fullSizeFits && (
                <FilledButton
                  autoFocus={!reducedSize}
                  variant={reducedSize ? "outlined" : "filled"}
                  onClick={() => void exportPng(confirmType, exportScale)}
                >
                  {t("imageExportDialog.largePng.proceed")}
                </FilledButton>
              )}
            </>
          }
        >
          <strong className="ExportPrompt__size">
            {exportDimensions.width} × {exportDimensions.height} px
          </strong>{" "}
          {t(
            fullSizeFits
              ? "imageExportDialog.largePng.message"
              : "imageExportDialog.largePng.reduce",
          )}
        </ExportPrompt>
      )}
      <h3>{t("imageExportDialog.header")}</h3>
      <div className="ImageExportModal__preview">
        <div
          className="ImageExportModal__preview__canvas"
          ref={previewContainerRef}
          aria-busy={previewLoading}
        >
          <div
            className="ImageExportModal__preview__canvas__content"
            ref={previewRef}
            hidden={renderError}
          />
          {previewLoading && (
            <Spinner
              size="1.75rem"
              className="ImageExportModal__preview__spinner"
            />
          )}
          {renderError && <ErrorCanvasPreview />}
          {png.canRunInBackground && (
            <button
              type="button"
              className="ImageExportModal__backgroundExport"
              onClick={() => setAppState({ openDialog: null })}
            >
              {chevronDownIcon}
              {t("imageExportDialog.backgroundExport")}
            </button>
          )}
          {!renderError && exportDimensions && exportedElements.length > 0 && (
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

        <div className="ImageExportModal__settings__buttons">
          <PngExportButton
            onExport={() => void exportPng(EXPORT_IMAGE_TYPES.png)}
          />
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
          {(probablySupportsClipboardBlob || isFirefox) && (
            <FilledButton
              className="ImageExportModal__settings__buttons__button"
              label={t("imageExportDialog.title.copyPngToClipboard")}
              status={copyStatus}
              onClick={() => exportPng(EXPORT_IMAGE_TYPES.clipboard)}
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
    <Dialog
      onCloseRequest={onCloseRequest}
      size="wide"
      title={false}
      autofocus={
        appStateSnapshot.openDialog?.name !== "imageExport" ||
        !appStateSnapshot.openDialog.confirmClipboardSize
      }
    >
      <ImageExportModal
        elementsSnapshot={elementsSnapshot}
        appStateSnapshot={appStateSnapshot}
        files={files}
        actionManager={actionManager}
        onExportImage={onExportImage}
        name={name}
        exportWithDarkMode={appState.exportWithDarkMode}
        fontResolvers={fontResolvers}
      />
    </Dialog>
  );
};
