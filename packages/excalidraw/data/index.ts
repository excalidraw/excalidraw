import {
  DEFAULT_EXPORT_PADDING,
  DEFAULT_FILENAME,
  IMAGE_MIME_TYPES,
  isFirefox,
  MIME_TYPES,
  cloneJSON,
  SVG_DOCUMENT_PREAMBLE,
  arrayToMap,
} from "@excalidraw/common";

import { getNonDeletedElements } from "@excalidraw/element";

import { isFrameLikeElement } from "@excalidraw/element";

import { getElementsOverlappingFrame } from "@excalidraw/element";

import type {
  ExcalidrawElement,
  ExcalidrawFrameLikeElement,
  NonDeleted,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";
import type { RenderEnvironment } from "@excalidraw/element";

import { copyTextToSystemClipboard } from "../clipboard";

import { AbortError, CanvasError } from "../errors";
import { t } from "../i18n";
import { getSelectedElements, isSomeElementSelected } from "../scene";
import {
  exportScene,
  exportToClipboard,
  MAX_CLIPBOARD_PIXELS,
  getExportConfigFromAppState,
  serializeSvg,
} from "../scene/export";
import { isPngSizeSupported } from "../scene/tiledPng";

import {
  EXPORT_ATTRIBUTION_LINK_TITLE,
  EXPORT_WATERMARK_TEXT,
  getExportAttributionUrl,
} from "../scene/exportAttribution";

import { fileSave, stoppableFileSave } from "./filesystem";
import { encodePngMetadata } from "./image";
import { serializeAsJSON } from "./json";

import type { FontResolvers } from "../fonts";
import type { ExportType } from "../scene/types";
import type { AppState, BinaryFiles } from "../types";
import type { StoppableSave } from "./filesystem";

export { loadFromBlob } from "./blob";
export { loadFromJSON, saveAsJSON } from "./json";

export type ExportedElements = readonly NonDeletedExcalidrawElement[] & {
  _brand: "exportedElements";
};

/** Null means indeterminate progress. */
export type PngExportControls = StoppableSave & {
  onProgress: (fraction: number | null) => void;
};

export const prepareElementsForExport = (
  allElements: readonly ExcalidrawElement[],
  { selectedElementIds }: Pick<AppState, "selectedElementIds">,
  exportSelectionOnly: boolean,
  { alreadyCloned = false } = {},
) => {
  const elements = getNonDeletedElements(allElements);

  const isExportingSelection =
    exportSelectionOnly &&
    isSomeElementSelected(elements, { selectedElementIds });

  let exportingFrame: NonDeleted<ExcalidrawFrameLikeElement> | null = null;
  let exportedElements = isExportingSelection
    ? getSelectedElements(
        elements,
        { selectedElementIds },
        {
          includeBoundTextElement: true,
        },
      )
    : elements;

  if (isExportingSelection) {
    const firstElement = exportedElements[0];
    if (exportedElements.length === 1 && isFrameLikeElement(firstElement)) {
      exportingFrame = firstElement;
      exportedElements = getElementsOverlappingFrame(
        elements,
        firstElement,
        arrayToMap(elements),
      );
    } else if (exportedElements.length > 1) {
      exportedElements = getSelectedElements(
        elements,
        { selectedElementIds },
        {
          includeBoundTextElement: true,
          includeElementsInFrames: true,
        },
      );
    }
  }

  return {
    exportingFrame,
    // The export dialog already took a snapshot of the whole drawing.
    exportedElements: (alreadyCloned
      ? exportedElements
      : cloneJSON(exportedElements)) as ExportedElements,
  };
};

// Remember a one-off export scale for subsequent saves to the same file.
const pngSaveScales = new WeakMap<FileSystemFileHandle, number>();

export const exportCanvas = async (
  type: Omit<ExportType, "backend">,
  elements: ExportedElements,
  appState: AppState,
  files: BinaryFiles,
  {
    exportPadding = DEFAULT_EXPORT_PADDING,
    name = appState.name || DEFAULT_FILENAME,
    fileHandle = null,
    exportingFrame = null,
    renderEnvironment,
    fontResolvers,
    pngExport,
    allowLargeScene,
  }: {
    exportPadding?: number;
    /** filename, if applicable */
    name?: string;
    fileHandle?: FileSystemFileHandle | null;
    exportingFrame: NonDeleted<ExcalidrawFrameLikeElement> | null;
    renderEnvironment?: RenderEnvironment;
    fontResolvers?: FontResolvers;
    pngExport?: PngExportControls;
    allowLargeScene?: boolean;
  },
) => {
  if (elements.length === 0) {
    throw new Error(t("alerts.cannotExportEmptyCanvas"));
  }

  const config = {
    ...getExportConfigFromAppState(appState),
    padding: exportPadding,
    exportingFrame,
    fontResolvers,
    attribution: appState.exportWithAttribution,
    attributionStyle: appState.exportAttributionStyle,
    attributionStrength: appState.exportAttributionStrength,
    attributionLink: appState.exportAttributionLink !== false,
  };

  if (type === "svg" || type === "clipboard-svg") {
    const svgPromise = exportScene({
      type: "svg",
      data: {
        elements,
        appState,
        files,
      },
      config: {
        ...config,
        embedScene: appState.exportEmbedScene && type === "svg",
        environment: renderEnvironment,
      },
    });

    if (type === "svg") {
      return fileSave(
        svgPromise.then((svg) => {
          // adding SVG preamble so that older software parse the SVG file
          // properly
          return new Blob([SVG_DOCUMENT_PREAMBLE + serializeSvg(svg)], {
            type: MIME_TYPES.svg,
          });
        }),
        {
          description: "Export to SVG",
          name,
          extension: appState.exportEmbedScene ? "excalidraw.svg" : "svg",
          mimeTypes: [IMAGE_MIME_TYPES.svg],
          fileHandle,
        },
      );
    } else if (type === "clipboard-svg") {
      const svg = await svgPromise.then(serializeSvg);
      try {
        await copyTextToSystemClipboard(svg);
      } catch (e) {
        throw new Error(t("errors.copyToSystemClipboardFailed"));
      }
      return;
    }
  }

  const pngOptions = {
    type: "png" as const,
    data: { elements, appState, files },
    config: { ...config, environment: renderEnvironment },
  };
  if (type === "clipboard") {
    try {
      await exportToClipboard(
        pngOptions,
        // with the badge on, also copy a linked version so rich-text apps
        // paste an image that opens excalidraw.com
        appState.exportWithAttribution &&
          appState.exportAttributionLink !== false
          ? {
              href: getExportAttributionUrl(
                "clipboard",
                appState.exportAttributionStyle,
              ),
              alt: `Diagram ${EXPORT_WATERMARK_TEXT.charAt(
                0,
              ).toLowerCase()}${EXPORT_WATERMARK_TEXT.slice(1)}`,
              title: EXPORT_ATTRIBUTION_LINK_TITLE,
              scale: appState.exportScale,
              // a text link under the image, for apps that drop image links
              caption: EXPORT_WATERMARK_TEXT,
            }
          : undefined,
      );
    } catch (error: any) {
      if (error.name === "CLIPBOARD_IMAGE_TOO_BIG") {
        throw new CanvasError(
          t("imageExportDialog.largeClipboard.message", {
            limit: MAX_CLIPBOARD_PIXELS / 1_000_000,
          }),
          "CLIPBOARD_IMAGE_TOO_BIG",
        );
      }
      console.warn(error);
      if (error.name === "CANVAS_POSSIBLY_TOO_BIG") {
        throw new Error(t("canvasError.canvasTooBig"));
      }
      // TypeError *probably* suggests ClipboardItem not defined, which
      // people on Firefox can enable through a flag, so let's tell them.
      if (isFirefox && error.name === "TypeError") {
        throw new Error(
          `${t("alerts.couldNotCopyToClipboard")}\n\n${t(
            "hints.firefox_clipboard_write",
          )}`,
        );
      } else {
        throw new Error(t("alerts.couldNotCopyToClipboard"));
      }
    }
    return;
  }
  if (type !== "png") {
    throw new Error("Unsupported export type");
  }

  let scale = (fileHandle && pngSaveScales.get(fileHandle)) ?? config.scale;
  // A reopened PNG has a new handle. Check the current scale against the
  // padded dimensions during layout so we don't have to measure twice.
  const resaveScale = (width: number, height: number) => {
    if (
      !isPngSizeSupported(
        Math.round(width * scale),
        Math.round(height * scale),
        scale,
        allowLargeScene,
      )
    ) {
      scale = 1;
    }
    return scale;
  };
  const encode = async () => {
    const checkStopped = () => {
      if (pngExport?.signal.aborted) {
        throw new AbortError();
      }
    };
    pngExport?.onProgress(null);
    const blob = await exportScene({
      ...pngOptions,
      config: {
        ...pngOptions.config,
        scale: fileHandle ? resaveScale : scale,
        allowLargeScene,
        onProgress: (fraction) => {
          checkStopped();
          pngExport?.onProgress(fraction);
        },
      },
    });
    // the browser's own encoder can't be stopped midway
    checkStopped();
    if (!appState.exportEmbedScene) {
      return blob;
    }
    // Don't leave this to `exportScene`, which restores the elements first.
    // That alters the ones we can't render, such as extremely long lines.
    return encodePngMetadata({
      blob,
      metadata: serializeAsJSON(elements, appState, files, "local"),
    });
  };
  const options: Parameters<typeof stoppableFileSave>[1] = {
    description: "Export to PNG",
    name,
    fileHandle,
    extension: appState.exportEmbedScene ? "excalidraw.png" : "png",
    mimeTypes: [IMAGE_MIME_TYPES.png],
  };
  const savedHandle = pngExport
    ? await stoppableFileSave(encode, options, pngExport)
    : await fileSave(await encode(), options);
  if (savedHandle && appState.exportEmbedScene) {
    pngSaveScales.set(savedHandle, scale);
  }
  return savedHandle;
};
