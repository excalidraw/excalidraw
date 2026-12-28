import type { MaybePromise } from "@excalidraw/common/utility-types";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { getFileHandleType, isImageFileHandleType } from "./blob";

// eslint-disable-next-line @typescript-eslint/no-restricted-imports
import {
  exportCanvas,
  prepareElementsForExport,
  type PngExportControls,
} from ".";

import type { AppClassProperties, AppState, BinaryFiles } from "../types";

export type PngSaveEvent =
  | { type: "start"; fileHandle: FileSystemFileHandle; cancel: () => void }
  | { type: "progress"; fraction: number | null }
  | { type: "write" }
  | { type: "end"; saved: boolean };

export const resaveAsImageWithScene = async (
  data: MaybePromise<{
    elements: readonly ExcalidrawElement[];
    appState: AppState;
    files: BinaryFiles;
  }>,
  fileHandle: FileSystemFileHandle,
  filename: string,
  app: AppClassProperties,
  abortController: AbortController,
) => {
  const fileHandleType = getFileHandleType(fileHandle);

  if (!isImageFileHandleType(fileHandleType)) {
    throw new Error(
      "fileHandle should exist and should be of type svg or png when resaving",
    );
  }

  let { elements, appState, files } = await data;

  appState = {
    ...appState,
    exportEmbedScene: true,
  };

  const { exportedElements, exportingFrame } = prepareElementsForExport(
    elements,
    appState,
    false,
  );

  const { onPngSaveEmitter } = app;
  const pngExport: PngExportControls | undefined =
    fileHandleType === "png"
      ? {
          ownerWindow: app.ownerWindow,
          signal: abortController.signal,
          onFileSelected: () => {
            onPngSaveEmitter.trigger({
              type: "start",
              fileHandle,
              cancel: () => abortController.abort(),
            });
          },
          onProgress: (fraction) => {
            onPngSaveEmitter.trigger({ type: "progress", fraction });
          },
          onCommit: async () => {
            onPngSaveEmitter.trigger({ type: "write" });
          },
        }
      : undefined;

  let saved = false;
  try {
    const savedHandle = await exportCanvas(
      fileHandleType,
      exportedElements,
      appState,
      files,
      {
        name: filename,
        fileHandle,
        exportingFrame,
        fontResolvers: app.fonts.instance.fontResolvers,
        renderEnvironment: app.renderEnvironment,
        pngExport,
        allowLargeScene: fileHandleType === "png",
      },
    );
    saved = true;
    return { fileHandle: savedHandle ?? fileHandle };
  } finally {
    if (pngExport) {
      onPngSaveEmitter.trigger({ type: "end", saved });
    }
  }
};
