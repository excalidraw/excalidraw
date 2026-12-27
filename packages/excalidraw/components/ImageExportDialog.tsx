import clsx from "clsx";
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
  actionChangeExportWithAttribution,
  actionChangeExportAttributionLink,
  actionChangeExportAttributionStrength,
  actionChangeExportAttributionStyle,
  actionChangeExportFileType,
  actionChangeExportScale,
  actionChangeProjectName,
  getExportAttributionLabel,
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
  ExcalLogo,
  ImageIcon,
  vectorIcon,
} from "./icons";
import { Dialog } from "./Dialog";
import { RadioGroup } from "./RadioGroup";
import { LedSwitch } from "./LedSwitch";
import { Switch } from "./Switch";
import Spinner from "./Spinner";
import { FilledButton } from "./FilledButton";
import { ExportPrompt } from "./ExportPrompt";
import { PngExportBar, PngExportButton, usePngExport } from "./PngExportButton";

import "./ImageExportDialog.scss";

import type { ExportContentSize } from "../scene/export";
import type { ActionManager } from "../actions/manager";

import type { FontResolvers } from "../fonts";
import type { AppClassProperties, BinaryFiles, UIAppState } from "../types";

const FILE_TYPES = [
  { value: "png", name: "PNG", icon: ImageIcon },
  { value: "svg", name: "SVG", icon: vectorIcon },
] as const;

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
  const [exportWithAttribution, setExportWithAttribution] = useState(
    appStateSnapshot.exportWithAttribution,
  );
  const [attributionStyle, setAttributionStyle] = useState(
    appStateSnapshot.exportAttributionStyle,
  );
  const [attributionStrength, setAttributionStrength] = useState(
    appStateSnapshot.exportAttributionStrength,
  );
  const [attributionLink, setAttributionLink] = useState(
    appStateSnapshot.exportAttributionLink !== false,
  );
  const attributionLabel = getExportAttributionLabel();
  const confirmClipboardSize =
    appStateSnapshot.openDialog?.name === "imageExport" &&
    appStateSnapshot.openDialog.confirmClipboardSize;
  const [fileType, setFileType] = useState(
    confirmClipboardSize ? "png" : appStateSnapshot.exportFileType,
  );

  const previewContainerRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [renderError, setRenderError] = useState(false);

  const { onCopy, copyStatus, resetCopyStatus } = useCopyStatus();

  const copyOptionsVersion = useRef(0);

  useEffect(() => {
    // Once an option that affects the copied image changes, what's in the
    // clipboard (or on its way there) no longer matches the dialog. Reset the
    // status, so that the user can copy again without waiting for the timeout.
    copyOptionsVersion.current++;
    resetCopyStatus();
  }, [
    exportSelectionOnly,
    exportWithBackground,
    exportWithDarkMode,
    exportScale,
    fileType,
    exportWithAttribution,
    attributionStyle,
    attributionStrength,
    attributionLink,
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
          attribution: exportWithAttribution,
          attributionStyle,
          attributionStrength,
          attributionLink,
        },
      ),
    [
      attributionLink,
      attributionStyle,
      attributionStrength,
      exportedElements,
      appStateSnapshot,
      files,
      exportWithDarkMode,
      exportWithAttribution,
      exportingFrame,
      fontResolvers,
      app.renderEnvironment,
    ],
  );

  const [measuredSize, setMeasuredSize] = useState<ExportContentSize>();
  const png = usePngExport();
  const [confirmType, setConfirmType] = useState<
    "png" | "clipboard" | "copying" | null
  >(confirmClipboardSize ? "clipboard" : null);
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

  const copyImage = async (
    type: "clipboard" | "clipboard-svg",
    options: Parameters<typeof onExportImage>[2],
  ) => {
    const version = copyOptionsVersion.current;
    if (
      (await onExportImage(type, exportedElements, options)) &&
      version === copyOptionsVersion.current
    ) {
      onCopy();
    }
  };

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
        await copyImage(type, options);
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
          maxWidthOrHeight:
            Math.max(offsetWidth, offsetHeight) *
            Math.min(ownerWindow.devicePixelRatio || 1, 2),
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
      <h2 className="ImageExportModal__title">
        {t("imageExportDialog.header")}
      </h2>
      <div
        className="ImageExportModal__types"
        role="radiogroup"
        aria-label={t("imageExportDialog.label.fileType")}
      >
        <RadioGroup
          name="exportFileType"
          value={fileType}
          onChange={(type) => {
            setFileType(type);
            actionManager.executeAction(actionChangeExportFileType, "ui", type);
          }}
          choices={FILE_TYPES.map(({ value, name, icon }) => ({
            value,
            ariaLabel: name,
            label: (
              <>
                {icon}
                {name}
                {value === "png" && fileType !== "png" && <PngExportBar />}
              </>
            ),
          }))}
        />
      </div>
      <div
        className={clsx("ImageExportModal__preview", {
          "ImageExportModal__preview--transparent": !exportWithBackground,
        })}
        ref={previewContainerRef}
        aria-busy={previewLoading}
      >
        <div
          className="ImageExportModal__preview__content"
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
        {exportWithAttribution && attributionLink && (
          <div
            className="ImageExportModal__preview__link"
            data-testid="export-attribution-link-note"
          >
            <span aria-hidden="true">↗</span>{" "}
            {t("imageExportDialog.attributionLinkNote")}
          </div>
        )}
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
      <div className="ImageExportModal__settings">
        {!nativeFileSystemSupported && (
          <label className="ImageExportModal__filename">
            <span className="ImageExportModal__label">
              {t("labels.fileTitle")}
            </span>
            <span className="ImageExportModal__filename__field">
              <input
                type="text"
                className="TextInput"
                value={projectName}
                onChange={(event) => {
                  setProjectName(event.target.value);
                  actionManager.executeAction(
                    actionChangeProjectName,
                    "ui",
                    event.target.value,
                  );
                }}
              />
              {embedScene && ".excalidraw"}.{fileType}
            </span>
          </label>
        )}
        <div className="ImageExportModal__scale">
          <div className="ImageExportModal__label">
            {t("imageExportDialog.label.scale")}
            {deviceExportScale !== null && (
              <small>
                {t("imageExportDialog.label.scaleMatchesDisplay", {
                  scale: deviceExportScale,
                })}
              </small>
            )}
          </div>
          <RadioGroup
            name="exportScale"
            value={exportScale}
            onChange={(scale) => {
              setExportScale(scale);
              actionManager.executeAction(actionChangeExportScale, "ui", scale);
            }}
            choices={exportScaleChoices.map((scale) => ({
              value: scale,
              label: (
                <>
                  {scale === deviceExportScale && DeviceDesktopIcon}
                  {`${scale}\u00d7`}
                </>
              ),
            }))}
          />
        </div>
        <div className="ImageExportModal__switches">
          {hasSelection && (
            <ExportSetting
              label={t("imageExportDialog.label.onlySelected")}
              name="exportOnlySelected"
              checked={exportSelectionOnly}
              onChange={setExportSelectionOnly}
            />
          )}
          <ExportSetting
            label={t("imageExportDialog.label.withBackground")}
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
          <ExportSetting
            label={t("imageExportDialog.label.darkMode")}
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
          <ExportSetting
            label={t("imageExportDialog.label.embedScene")}
            hint={t("imageExportDialog.hint.embedScene")}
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
        </div>
        <div
          className={clsx("ImageExportModal__attribution", {
            "ImageExportModal__attribution--off": !exportWithAttribution,
          })}
          data-testid="image-export-attribution"
        >
          <div className="ImageExportModal__attribution__row">
            <label
              htmlFor="exportAttributionSwitch"
              className="ImageExportModal__attribution__label"
            >
              <span
                className="ImageExportModal__attribution__icon"
                aria-hidden="true"
              >
                {ExcalLogo}
              </span>
              {attributionLabel.label}
            </label>
            <Switch
              name="exportAttributionSwitch"
              checked={exportWithAttribution}
              describedBy={
                attributionLabel.captionOn
                  ? "exportAttributionCaption"
                  : undefined
              }
              onChange={(checked) => {
                setExportWithAttribution(checked);
                actionManager.executeAction(
                  actionChangeExportWithAttribution,
                  "ui",
                  checked,
                );
              }}
            />
          </div>
          {attributionLabel.captionOn &&
            (() => {
              // every caption shares one cell and the card takes the tallest
              // one's height, so flipping the switch doesn't move the layout
              const captions = [
                attributionLabel.captionOn,
                attributionLabel.captionCenter,
                attributionLabel.captionOff,
              ];
              const current = !exportWithAttribution
                ? attributionLabel.captionOff
                : attributionStyle === "center"
                ? attributionLabel.captionCenter
                : attributionLabel.captionOn;
              return (
                <div className="ImageExportModal__attribution__captions">
                  <p
                    id="exportAttributionCaption"
                    className="ImageExportModal__attribution__caption"
                    aria-live="polite"
                  >
                    {current}
                  </p>
                  {captions
                    .filter((caption) => caption !== current)
                    .map((caption) => (
                      <p
                        key={caption}
                        className="ImageExportModal__attribution__caption ImageExportModal__attribution__caption--spacer"
                        aria-hidden="true"
                      >
                        {caption}
                      </p>
                    ))}
                </div>
              );
            })()}
          {/* kept in place (dimmed) when the credit is off, so the card
              doesn't change height */}
          <div
            className="ImageExportModal__attribution__options"
            inert={!exportWithAttribution}
          >
            <div className="ImageExportModal__attribution__option">
              <span className="ImageExportModal__attribution__optionLabel">
                {t("imageExportDialog.label.attributionStyle")}
              </span>
              <RadioGroup
                name="exportAttributionStyle"
                value={attributionStyle}
                onChange={(style) => {
                  setAttributionStyle(style);
                  actionManager.executeAction(
                    actionChangeExportAttributionStyle,
                    "ui",
                    style,
                  );
                }}
                choices={[
                  {
                    value: "corner" as const,
                    label: t("imageExportDialog.label.attributionCorner"),
                  },
                  {
                    value: "center" as const,
                    label: t("imageExportDialog.label.attributionCenter"),
                  },
                ]}
              />
            </div>
            {attributionStyle === "center" && (
              <div className="ImageExportModal__attribution__option">
                <span className="ImageExportModal__attribution__optionLabel">
                  {t("imageExportDialog.label.attributionStrength")}
                </span>
                <RadioGroup
                  name="exportAttributionStrength"
                  value={attributionStrength}
                  onChange={(strength) => {
                    setAttributionStrength(strength);
                    actionManager.executeAction(
                      actionChangeExportAttributionStrength,
                      "ui",
                      strength,
                    );
                  }}
                  choices={[
                    {
                      value: "faint" as const,
                      label: t("imageExportDialog.label.attributionFaint"),
                    },
                    {
                      value: "medium" as const,
                      label: t("imageExportDialog.label.attributionMedium"),
                    },
                    {
                      value: "strong" as const,
                      label: t("imageExportDialog.label.attributionStrong"),
                    },
                  ]}
                />
              </div>
            )}
            <div className="ImageExportModal__attribution__option">
              <span
                className="ImageExportModal__attribution__optionLabel"
                title={t("imageExportDialog.tooltip.attributionLink")}
              >
                {t("imageExportDialog.label.attributionLink")}
              </span>
              <LedSwitch
                name="exportAttributionLink"
                label="LINK"
                ariaLabel={t("imageExportDialog.label.attributionLink")}
                checked={attributionLink}
                onChange={(checked) => {
                  setAttributionLink(checked);
                  actionManager.executeAction(
                    actionChangeExportAttributionLink,
                    "ui",
                    checked,
                  );
                }}
              />
            </div>
          </div>
        </div>
      </div>
      <div className="ImageExportModal__buttons">
        {fileType === "png" ? (
          <PngExportButton
            onExport={() => void exportPng(EXPORT_IMAGE_TYPES.png)}
          />
        ) : (
          <FilledButton
            label={t("imageExportDialog.title.exportToSvg")}
            onClick={() =>
              onExportImage(EXPORT_IMAGE_TYPES.svg, exportedElements, {
                exportingFrame,
              })
            }
            icon={downloadIcon}
          >
            {t("imageExportDialog.button.download", { type: "SVG" })}
          </FilledButton>
        )}
        {(fileType === "svg" || probablySupportsClipboardBlob || isFirefox) && (
          <FilledButton
            className="ImageExportModal__copy"
            label={t(
              fileType === "svg"
                ? "imageExportDialog.title.copySvgToClipboard"
                : "imageExportDialog.title.copyPngToClipboard",
            )}
            status={copyStatus}
            onClick={
              fileType === "svg"
                ? () => copyImage("clipboard-svg", { exportingFrame })
                : () => exportPng("clipboard")
            }
            icon={copyIcon}
          >
            {t("labels.copy")}
          </FilledButton>
        )}
      </div>
    </div>
  );
};

const ExportSetting = ({
  label,
  hint,
  name,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  name: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) => (
  <div className="ImageExportModal__switch">
    <label htmlFor={name}>
      {label}
      {hint && <small>{hint}</small>}
    </label>
    <Switch name={name} checked={checked} onChange={onChange} />
  </div>
);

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
      className="ImageExportDialog"
      size={1080}
      title={false}
      showCloseButton
      autofocus={
        appStateSnapshot.openDialog?.name === "imageExport" &&
        appStateSnapshot.openDialog.confirmClipboardSize
          ? false
          : "dialog"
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
