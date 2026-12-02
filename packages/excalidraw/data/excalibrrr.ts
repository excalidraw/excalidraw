import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

import { readImage } from "@tauri-apps/plugin-clipboard-manager";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { serializeAsJSON } from "./json";

import type { AppState, BinaryFiles } from "../types";
let projectPath: string | null = null;
let activeFilePath: string | null = null;

const LAST_PROJECT_KEY = "excalibrrr:lastProjectPath";

// Load the last opened project directly from disk.
export const loadLastExcalibrrrProject = async () => {
  const filePath = getLastExcalibrrrProject();

  if (!filePath) {
    return null;
  }

  // Read the project using the existing Rust command.
  const drawingJson = await invoke<string>("open_project", {
    path: filePath,
  });

  // Return a File so Excalidraw can use its existing loading logic.
  const filename = filePath.split(/[\\/]/).pop() || "drawing.excalidraw";

  return new File([drawingJson], filename, {
    type: "application/json",
  });
};

// Remember the exact file opened by the user.
export const setActiveExcalibrrrProject = async (filePath: string) => {
  activeFilePath = filePath;
  projectPath = null;

  // Persist the path so it can be reopened after restarting Excalibrrr.
  localStorage.setItem(LAST_PROJECT_KEY, filePath);

  // Display the absolute path in the native window title.
  await getCurrentWindow().setTitle(`Excalibrrr: ${filePath}`);
};

// Detach the previous project when creating a new drawing.
export const clearActiveExcalibrrrProject = async () => {
  activeFilePath = null;
  projectPath = null;

  // Prevent the previous project from reopening on restart.
  localStorage.removeItem(LAST_PROJECT_KEY);

  // Restore the default application title.
  await getCurrentWindow().setTitle("Excalibrrr");
};

// Retrieve the previously opened project path.
export const getLastExcalibrrrProject = (): string | null => {
  return localStorage.getItem(LAST_PROJECT_KEY);
};

export const isExcalibrrr = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const saveExcalibrrrProject = async (
  elements: readonly ExcalidrawElement[],
  appState: AppState,
  files: BinaryFiles,
  filename: string,
  forcePicker = false,
) => {
  // Save directly to the currently opened file when Ctrl+S is pressed.
  if (activeFilePath && !forcePicker) {
    const drawingJson = serializeAsJSON(elements, appState, files, "local");

    await invoke<void>("save_existing_project", {
      filePath: activeFilePath,
      drawingJson,
    });

    return 0;
  }
  if (!projectPath || forcePicker) {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Choose Excalibrrr project directory",
    });
    if (!selected || typeof selected !== "string") {
      throw new DOMException("Save cancelled", "AbortError");
    }
    projectPath = selected;
  }

  // Save the new project using the existing Rust command.
  const drawingJson = serializeAsJSON(elements, appState, files, "local");

  const savedAttachments = await invoke<number>("save_project", {
    projectPath,
    filename,
    drawingJson,
  });

  // The Rust command creates <parent>/<name>/<name>.excalidraw>.
  const savedFilePath = `${projectPath}/${filename}/${filename}.excalidraw`;

  // Register the saved file so subsequent Ctrl+S operations use its path.
  await setActiveExcalibrrrProject(savedFilePath);

  return savedAttachments;
};

export const readExcalibrrrClipboardImage = async (): Promise<File | null> => {
  if (!isExcalibrrr()) {
    return null;
  }

  try {
    // Retrieve the image from the native system clipboard.
    const clipboardImage = await readImage();

    try {
      // Retrieve image dimensions and raw RGBA pixels.
      const { width, height } = await clipboardImage.size();
      const pixels = await clipboardImage.rgba();

      // Create a temporary canvas for PNG encoding.
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;

      const context = canvas.getContext("2d");

      if (!context) {
        return null;
      }

      // Convert raw RGBA pixels into browser-compatible image data.
      const imageData = new ImageData(
        new Uint8ClampedArray(pixels),
        width,
        height,
      );

      context.putImageData(imageData, 0, 0);

      // Encode the canvas as a PNG image.
      const imageBlob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, "image/png");
      });

      if (!imageBlob) {
        return null;
      }

      return new File([imageBlob], "clipboard.png", {
        type: "image/png",
      });
    } finally {
      // Release the native Tauri image resource.
      await clipboardImage.close();
    }
  } catch (error) {
    console.warn("[Excalibrrr] Clipboard image unavailable:", error);
    return null;
  }
};
