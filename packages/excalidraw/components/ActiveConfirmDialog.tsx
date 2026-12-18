import { useRef, useState } from "react";

import { actionClearCanvas } from "../actions";
import { atom, useAtom } from "../editor-jotai";
import { t } from "../i18n";

import {
  createExcalibrrrProject,
  saveExcalibrrrProject,
  setActiveExcalibrrrProject,
} from "../data/excalibrrr";

import { loadExcalibrrrProjectFromPath } from "../data/json";
import { CaptureUpdateAction } from "@excalidraw/element";

import {
  useApp,
  useExcalidrawActionManager,
  useExcalidrawAppState,
  useExcalidrawElements,
} from "./App";

import ConfirmDialog from "./ConfirmDialog";

export const activeConfirmDialogAtom = atom<
  "clearCanvas" | "newFile" | "createProject" | null
>(null);

export const ActiveConfirmDialog = () => {
  const [activeConfirmDialog, setActiveConfirmDialog] = useAtom(
    activeConfirmDialogAtom,
  );

  const [projectName, setProjectName] = useState("");
  const operationInProgress = useRef(false);

  const actionManager = useExcalidrawActionManager();
  const app = useApp();
  const appState = useExcalidrawAppState();
  const elements = useExcalidrawElements();

  // Close the dialog unless a filesystem operation is running.
  const cancelProjectCreation = () => {
    if (operationInProgress.current) {
      return;
    }

    setProjectName("");
    setActiveConfirmDialog(null);
  };

  // Save the currently opened project before switching.
  const saveCurrentProject = async () => {
    try {
      await saveExcalibrrrProject(elements, appState, app.files, app.getName());
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return false;
      }

      console.error("[Excalibrrr] Failed to save current project:", error);
      window.alert(`Failed to save current project: ${String(error)}`);

      return false;
    }
  };

  // Transition to the project name dialog.
  const showCreateProjectDialog = () => {
    setProjectName("");
    setActiveConfirmDialog("createProject");
  };

  // Create the new project using the native storage backend.
  // Create and open a new independent Excalibrrr project.
  const createNewProject = async () => {
    if (operationInProgress.current) {
      return;
    }

    const filename = projectName.trim();

    // Validate the project name before opening the folder picker.
    if (!filename || !/^[a-zA-Z0-9_ -]+$/.test(filename)) {
      window.alert(
        "Enter a valid project name using letters, numbers, spaces, hyphens or underscores.",
      );
      return;
    }

    operationInProgress.current = true;

    try {
      // Create the new project on disk.
      const newFilePath = await createExcalibrrrProject(filename);

      // Load and validate the new document before replacing the old one.
      const loadedProject = await loadExcalibrrrProjectFromPath(newFilePath);

      // Reset the previous document, including its undo/redo history.
      app.api.resetScene({
        resetLoadingState: true,
      });

      // Remove cached images belonging to the previous project.
      app.imageCache.clear();

      // Apply the newly loaded document without recording an undo action.
      app.syncActionResult({
        elements: loadedProject.elements,
        appState: {
          ...loadedProject.appState,
          name: filename,
          theme: appState.theme,
        },
        files: loadedProject.files ?? {},
        replaceFiles: true,
        captureUpdate: CaptureUpdateAction.NEVER,
      });

      // Register the new document as the active project.
      await setActiveExcalibrrrProject(newFilePath);

      // Close the project creation dialog.
      setProjectName("");
      setActiveConfirmDialog(null);
    } catch (error) {
      // Preserve the current drawing if the folder picker is cancelled.
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }

      console.error("[Excalibrrr] Failed to create project:", error);
      window.alert(`Failed to create project: ${String(error)}`);
    } finally {
      operationInProgress.current = false;
    }
  };
  if (!activeConfirmDialog) {
    return null;
  }

  // Ask whether to save the current project.
  if (activeConfirmDialog === "newFile") {
    return (
      <ConfirmDialog
        title="Save current project?"
        confirmText="Save"
        discardText="Don't Save"
        confirmActionType="primary"
        onConfirm={async () => {
          if (operationInProgress.current) {
            return;
          }

          operationInProgress.current = true;

          try {
            const projectSaved = await saveCurrentProject();

            if (projectSaved) {
              showCreateProjectDialog();
            }
          } finally {
            operationInProgress.current = false;
          }
        }}
        onDiscard={() => {
          if (!operationInProgress.current) {
            showCreateProjectDialog();
          }
        }}
        onCancel={cancelProjectCreation}
      >
        <p className="clear-canvas__content">
          Do you want to save your changes before creating a new project?
        </p>
      </ConfirmDialog>
    );
  }

  // Request the name of the new project.
  if (activeConfirmDialog === "createProject") {
    return (
      <ConfirmDialog
        title="Create new project"
        confirmText="Choose Folder"
        confirmActionType="primary"
        onConfirm={createNewProject}
        onCancel={cancelProjectCreation}
      >
        <div>
          <label htmlFor="excalibrrr-project-name">Project name</label>

          <input
            id="excalibrrr-project-name"
            type="text"
            value={projectName}
            placeholder="MyNewProject"
            onChange={(event) => setProjectName(event.target.value)}
            style={{
              width: "100%",
              boxSizing: "border-box",
              padding: "10px",
              marginTop: "8px",
              borderRadius: "6px",
              border: "1px solid var(--color-gray-40, #aaa)",
              background: "transparent",
              color: "inherit",
              fontSize: "14px",
            }}
          />

          <p>
            A new project folder will be created inside your selected directory.
          </p>
        </div>
      </ConfirmDialog>
    );
  }

  // Reset the canvas without detaching the current project.
  if (activeConfirmDialog === "clearCanvas") {
    return (
      <ConfirmDialog
        onConfirm={() => {
          actionManager.executeAction(actionClearCanvas);
          setActiveConfirmDialog(null);
        }}
        onCancel={() => setActiveConfirmDialog(null)}
        title={t("clearCanvasDialog.title")}
      >
        <p className="clear-canvas__content">{t("alerts.clearReset")}</p>
      </ConfirmDialog>
    );
  }

  return null;
};
