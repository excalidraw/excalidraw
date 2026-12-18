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

// Automatic saving configuration.
const AUTOSAVE_DELAY_MS = 3000;
const AUTOSAVE_MAX_DELAY_MS = 30000;

let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
let autosaveFirstChangeTime: number | null = null;
let autosaveInProgress = false;

let lastSavedDrawing: string | null = null;

let pendingAutosave: {
  filePath: string;
  drawingJson: string;
} | null = null;

// Cancel pending automatic saves when switching projects.
export const cancelExcalibrrrAutosave = () => {
  if (autosaveTimer !== null) {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }

  pendingAutosave = null;
  autosaveFirstChangeTime = null;
};

// Write the pending drawing directly to its project file.
export const flushExcalibrrrAutosave = async () => {
  if (autosaveInProgress || !pendingAutosave) {
    return;
  }

  if (autosaveTimer !== null) {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }

  const drawingToSave = pendingAutosave;

  pendingAutosave = null;
  autosaveFirstChangeTime = null;

  // Never save a pending drawing into a different project.
  if (drawingToSave.filePath !== activeFilePath) {
    return;
  }

  // Avoid writing an unchanged document.
  if (drawingToSave.drawingJson === lastSavedDrawing) {
    return;
  }

  autosaveInProgress = true;

  try {
    await invoke<void>("save_existing_project", {
      filePath: drawingToSave.filePath,
      drawingJson: drawingToSave.drawingJson,
    });

    if (activeFilePath === drawingToSave.filePath) {
      lastSavedDrawing = drawingToSave.drawingJson;
    }

    console.info(
      "[Excalibrrr] AutoSaved:",
      drawingToSave.filePath,
    );
  } catch (error) {
    console.error("[Excalibrrr] AutoSave failed:", error);

    // Retain the failed snapshot unless a newer one is available.
    if (
      activeFilePath === drawingToSave.filePath &&
      !pendingAutosave
    ) {
      pendingAutosave = drawingToSave;
    }
  } finally {
    autosaveInProgress = false;

    // Schedule another save if changes arrived during the write.
    if (pendingAutosave) {
      autosaveTimer = setTimeout(() => {
        void flushExcalibrrrAutosave();
      }, AUTOSAVE_DELAY_MS);
    }
  }
};

// Schedule an automatic save whenever the drawing changes.
export const scheduleExcalibrrrAutosave = (
  elements: readonly ExcalidrawElement[],
  appState: AppState,
  files: BinaryFiles,
) => {
  // Untitled drawings must first be saved manually.
  if (!isExcalibrrr() || !activeFilePath) {
    return;
  }

  const drawingJson = serializeAsJSON(
    elements,
    appState,
    files,
    "local",
  );

  // Ignore changes that do not affect the saved document.
  if (
    drawingJson === pendingAutosave?.drawingJson ||
    (!autosaveInProgress && drawingJson === lastSavedDrawing)
  ) {
    if (
      !autosaveInProgress &&
      drawingJson === lastSavedDrawing
    ) {
      cancelExcalibrrrAutosave();
    }

    return;
  }

  pendingAutosave = {
    filePath: activeFilePath,
    drawingJson,
  };

  const currentTime = Date.now();

  if (autosaveFirstChangeTime === null) {
    autosaveFirstChangeTime = currentTime;
  }

  if (autosaveTimer !== null) {
    clearTimeout(autosaveTimer);
  }

  // Save after inactivity, or after the maximum waiting period.
  const elapsedTime = currentTime - autosaveFirstChangeTime;

  const remainingDelay = Math.max(
    0,
    Math.min(
      AUTOSAVE_DELAY_MS,
      AUTOSAVE_MAX_DELAY_MS - elapsedTime,
    ),
  );

  autosaveTimer = setTimeout(() => {
    void flushExcalibrrrAutosave();
  }, remainingDelay);
};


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
export const setActiveExcalibrrrProject = async (
  filePath: string,
) => {
  // Discard pending saves belonging to the previous project.
  cancelExcalibrrrAutosave();
  lastSavedDrawing = null;

  activeFilePath = filePath;
  projectPath = null;

  // Persist the active project for session restoration.
  localStorage.setItem(LAST_PROJECT_KEY, filePath);

  // Update the native window title.
  await getCurrentWindow().setTitle(
    `Excalibrrr: ${filePath}`,
  );
};

// Detach the previous project when creating a new drawing.
export const clearActiveExcalibrrrProject = async () => {
  activeFilePath = null;
  projectPath = null;
  cancelExcalibrrrAutosave();
  lastSavedDrawing = null;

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

// Create a new empty project in a user-selected directory.
export const createExcalibrrrProject = async (
  filename: string,
): Promise<string> => {
  // Ask the user where the new project should be created.
  const selectedDirectory = await open({
    directory: true,
    multiple: false,
    title: "Choose directory for new Excalibrrr project",
  });

  // Abort without modifying the currently opened project.
  if (!selectedDirectory || typeof selectedDirectory !== "string") {
    throw new DOMException("Project creation cancelled", "AbortError");
  }

  // Create the empty project using the native Rust backend.
  const newFilePath = await invoke<string>("create_project", {
    projectPath: selectedDirectory,
    filename,
  });

  // Return the path without changing the currently active project.
  return newFilePath;
};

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
