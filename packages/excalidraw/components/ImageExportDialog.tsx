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
import { useCopyStatus } from "../hooks/useCopiedIndicator";

import { t } from "../i18n";
import { isSomeElementSelected } from "../scene";
import {
  exportScene,
  fitsPngClipboard,
  getReducedClipboardSize,
  MAX_CLIPBOARD_PIXELS,
  getExportConfigFromAppState,
  getExportContentSize,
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
import { Tooltip } from "./Tooltip";
import { FilledButton } from "./FilledButton";
import { ExportPrompt } from "./ExportPrompt";
import { PngExportButton, usePngExport } from "./PngExportButton";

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
  const previewRenderRequestIdRef = useRef(0);
  const [renderError, setRenderError] = useState<Error | null>(null);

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

  const png = usePngExport();
  const [confirmType, setConfirmType] = useState<
    "png" | "clipboard" | "copying" | null
  >(
    appStateSnapshot.openDialog?.name === "imageExport" &&
      appStateSnapshot.openDialog.confirmClipboardSize
      ? "clipboard"
      : null,
  );
  const large =
    exportDimensions &&
    exportDimensions.width * exportDimensions.height > LARGE_PNG_PIXELS;
  const fullSizeFits =
    !exportDimensions ||
    isPngSizeSupported(
      exportDimensions.width,
      exportDimensions.height,
      exportScale,
      true,
    );
  const reducedSize =
    exportContentSize && exportScale > 1
      ? getExportSize(exportContentSize, 1)
      : null;
  const canReduce =
    reducedSize &&
    isPngSizeSupported(reducedSize.width, reducedSize.height, 1, true);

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
      if (type === "clipboard") {
        if (exportDimensions && !fitsPngClipboard(exportDimensions)) {
          setConfirmType(type);
          return;
        }
      } else if (!fullSizeFits && !canReduce) {
        setAppState({ errorMessage: t("canvasError.pngTooLarge") });
        return;
      } else if (large || !fullSizeFits) {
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
              {canReduce && (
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
                  autoFocus={!canReduce}
                  variant={canReduce ? "outlined" : "filled"}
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
        >
          <div
            className="ImageExportModal__preview__canvas__content"
            ref={previewRef}
            hidden={!!renderError}
          />
          {renderError && <ErrorCanvasPreview />}
          {(png.phase === "encoding" || png.phase === "finishing") && (
            <button
              type="button"
              className="ImageExportModal__backgroundExport"
              onClick={() => setAppState({ openDialog: null })}
            >
              {chevronDownIcon}
              {t("imageExportDialog.backgroundExport")}
            </button>
          )}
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
