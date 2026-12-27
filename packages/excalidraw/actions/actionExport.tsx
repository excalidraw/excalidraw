import { KEYS, THEME } from "@excalidraw/common";

import { CaptureUpdateAction } from "@excalidraw/history";

import type { ExcalidrawElement, Theme } from "@excalidraw/element/types";

import { useEditorInterface } from "../components/App.context";
import { CheckboxItem } from "../components/CheckboxItem";
import { DarkModeToggle } from "../components/DarkModeToggle";
import { ProjectName } from "../components/ProjectName";
import { Toast } from "../components/Toast";
import { IconButton } from "../components/IconButton";
import { Tooltip } from "../components/Tooltip";
import Trans from "../components/Trans";
import { openConfirmModal } from "../components/OverwriteConfirm/OverwriteConfirmState";
import {
  ExportIcon,
  LoadIcon,
  questionCircle,
  saveAs,
} from "../components/icons";
import { loadFromJSON, saveAsJSON } from "../data";
import { isImageFileHandle } from "../data/blob";
import { nativeFileSystemSupported } from "../data/filesystem";

import { resaveAsImageWithScene } from "../data/resave";

import { hasOwnTranslation, t } from "../i18n";

import "../components/ToolIcon.scss";

import { register } from "./register";

import type { JSONExportData } from "../data/json";

import type {
  AppClassProperties,
  AppState,
  BinaryFiles,
  ExcalidrawProps,
  OnExportProgress,
} from "../types";

export const actionChangeProjectName = register<AppState["name"]>({
  name: "changeProjectName",
  label: "labels.fileTitle",
  trackEvent: false,
  perform: (_elements, appState, value) => {
    return {
      appState: { ...appState, name: value },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
  PanelComponent: ({ appState, updateData, appProps, data, app }) => (
    <ProjectName
      label={t("labels.fileTitle")}
      value={app.getName()}
      onChange={(name: string) => updateData(name)}
      ignoreFocus={data?.ignoreFocus ?? false}
    />
  ),
});

export const actionChangeExportFileType = register<AppState["exportFileType"]>({
  name: "changeExportFileType",
  label: "imageExportDialog.label.fileType",
  trackEvent: { category: "export", action: "fileType" },
  perform: (_elements, appState, value) => {
    return {
      appState: { ...appState, exportFileType: value },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
});

export const actionChangeExportScale = register<AppState["exportScale"]>({
  name: "changeExportScale",
  label: "imageExportDialog.scale",
  trackEvent: { category: "export", action: "scale" },
  perform: (_elements, appState, value) => {
    return {
      appState: { ...appState, exportScale: value },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
});

export const actionChangeExportBackground = register<
  AppState["exportBackground"]
>({
  name: "changeExportBackground",
  label: "imageExportDialog.label.withBackground",
  trackEvent: { category: "export", action: "toggleBackground" },
  perform: (_elements, appState, value) => {
    return {
      appState: { ...appState, exportBackground: value },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
  PanelComponent: ({ appState, updateData }) => (
    <CheckboxItem
      checked={appState.exportBackground}
      onChange={(checked) => updateData(checked)}
    >
      {t("imageExportDialog.label.withBackground")}
    </CheckboxItem>
  ),
});

export const actionChangeExportEmbedScene = register<
  AppState["exportEmbedScene"]
>({
  name: "changeExportEmbedScene",
  label: "imageExportDialog.tooltip.embedScene",
  trackEvent: { category: "export", action: "embedScene" },
  perform: (_elements, appState, value) => {
    return {
      appState: { ...appState, exportEmbedScene: value },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
  PanelComponent: ({ appState, updateData }) => (
    <CheckboxItem
      checked={appState.exportEmbedScene}
      onChange={(checked) => updateData(checked)}
    >
      {t("imageExportDialog.label.embedScene")}
      <Tooltip label={t("imageExportDialog.tooltip.embedScene")} long={true}>
        <div className="excalidraw-tooltip-icon">{questionCircle}</div>
      </Tooltip>
    </CheckboxItem>
  ),
});

/**
 * The switch label invites people to keep the badge on. It is only written in
 * English so far, so other languages keep the already translated
 * "Made with Excalidraw" label rather than showing an English sentence.
 */
const getExportAttributionLabelKey = () =>
  hasOwnTranslation("imageExportDialog.label.attribution")
    ? "imageExportDialog.label.attribution"
    : "labels.addWatermark";

export const getExportAttributionLabel = () =>
  getExportAttributionLabelKey() === "imageExportDialog.label.attribution"
    ? {
        label: t("imageExportDialog.label.attribution"),
        tooltip: t("imageExportDialog.tooltip.attribution"),
        captionOn: t("imageExportDialog.caption.attributionOn"),
        captionCenter: t("imageExportDialog.caption.attributionCenter"),
        captionOff: t("imageExportDialog.caption.attributionOff"),
      }
    : {
        label: t("labels.addWatermark"),
        tooltip: undefined,
        captionOn: undefined,
        captionCenter: undefined,
        captionOff: undefined,
      };

/**
 * The watermark switch on the board. It flips the same setting as the export
 * dialog's switch, but is counted with "source:canvas" so board flips stay
 * apart from export choices in the analytics.
 */
export const actionToggleCanvasWatermark = register<
  AppState["exportWithAttribution"]
>({
  name: "toggleCanvasWatermark",
  label: getExportAttributionLabelKey,
  trackEvent: {
    category: "export",
    action: "toggleAttribution",
    getLabelSuffix: (_appState, value) =>
      `attribution:${value ? "on" : "off"} | source:canvas`,
  },
  perform: (_elements, appState, value) => {
    return {
      appState: { ...appState, exportWithAttribution: value },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
});

export const actionChangeExportAttributionStyle = register<
  AppState["exportAttributionStyle"]
>({
  name: "changeExportAttributionStyle",
  label: "imageExportDialog.label.attributionStyle",
  trackEvent: {
    category: "export",
    action: "attributionStyle",
    getLabelSuffix: (_appState, value) => `style:${value}`,
  },
  perform: (_elements, appState, value) => {
    return {
      appState: { ...appState, exportAttributionStyle: value },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
});

export const actionChangeExportAttributionStrength = register<
  AppState["exportAttributionStrength"]
>({
  name: "changeExportAttributionStrength",
  label: "imageExportDialog.label.attributionStrength",
  trackEvent: {
    category: "export",
    action: "attributionStrength",
    getLabelSuffix: (_appState, value) => `strength:${value}`,
  },
  perform: (_elements, appState, value) => {
    return {
      appState: { ...appState, exportAttributionStrength: value },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
});

export const actionChangeExportAttributionLink = register<
  AppState["exportAttributionLink"]
>({
  name: "changeExportAttributionLink",
  label: "imageExportDialog.label.attributionLink",
  trackEvent: {
    category: "export",
    action: "attributionLink",
    getLabelSuffix: (_appState, value) => `link:${value ? "on" : "off"}`,
  },
  perform: (_elements, appState, value) => {
    return {
      appState: { ...appState, exportAttributionLink: value },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
});

export const actionChangeExportWithAttribution = register<
  AppState["exportWithAttribution"]
>({
  name: "changeExportWithAttribution",
  label: getExportAttributionLabelKey,
  trackEvent: {
    category: "export",
    action: "toggleAttribution",
    getLabelSuffix: (_appState, value) => `attribution:${value ? "on" : "off"}`,
  },
  perform: (_elements, appState, value) => {
    return {
      appState: { ...appState, exportWithAttribution: value },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
  PanelComponent: ({ appState, updateData }) => {
    const { label, tooltip } = getExportAttributionLabel();
    return (
      <CheckboxItem
        checked={appState.exportWithAttribution}
        onChange={(checked) => updateData(checked)}
      >
        {label}
        {tooltip && (
          <Tooltip label={tooltip} long={true}>
            <div className="excalidraw-tooltip-icon">{questionCircle}</div>
          </Tooltip>
        )}
      </CheckboxItem>
    );
  },
});

// ---------------------------------------------------------------------------
// onExport interception helpers
// ---------------------------------------------------------------------------

let onExportInProgress = false;

const onProgressToast = (
  app: AppClassProperties,
  progress: {
    message?: OnExportProgress["message"];
    progress?: number | null;
  },
) => {
  const message = progress.message ?? t("progressDialog.defaultMessage");
  app.setAppState({
    toast: {
      message:
        progress.progress != null ? (
          <>
            {message}
            <Toast.ProgressBar progress={progress.progress} />
          </>
        ) : (
          message
        ),
      duration: Infinity,
    },
  });
};

/** awaits host app's onExport result, and renders progress to the UI */
async function handleOnExportResult(
  onExportResult: ReturnType<NonNullable<ExcalidrawProps["onExport"]>>,
  opts: {
    signal: AbortSignal;
    app: AppClassProperties;
  },
): Promise<void> {
  if (opts.app.state.isLoading) {
    onProgressToast(opts.app, { progress: null });
    await opts.app.onStateChange({ predicate: (state) => !state.isLoading });
  }

  if (
    onExportResult != null &&
    typeof onExportResult === "object" &&
    Symbol.asyncIterator in onExportResult
  ) {
    for await (const value of onExportResult) {
      if (opts.signal.aborted) {
        onExportResult.return();
        return;
      }
      if (value.type === "progress") {
        onProgressToast(opts.app, {
          message: value.message,
          progress: value.progress ?? null,
        });
      } else if (value.type === "done") {
        return;
      }
    }

    // Generator completed without explicit "done" message
    return;
  }

  if (onExportResult instanceof Promise) {
    onProgressToast(opts.app, { progress: null });
    await onExportResult;
  }
}

function prepareDataForJSONExport(
  elements: readonly ExcalidrawElement[],
  appState: AppState,
  files: BinaryFiles,
  app: AppClassProperties,
): { abortController: AbortController; data: Promise<JSONExportData> } {
  const abortController = new app.ownerWindow.AbortController();
  const signal = abortController.signal;

  const dataPromise = new Promise<JSONExportData>(async (resolve) => {
    try {
      if (app.props.onExport) {
        await handleOnExportResult(
          app.props.onExport(
            "json",
            {
              elements,
              appState,
              files,
            },
            {
              signal,
            },
          ),
          {
            app,
            signal,
          },
        );
      }
    } catch (error: any) {
      if (error?.name === "AbortError") {
        // if abort error, assume it's a reaction on the signal being aborted
        console.warn(
          `onExport() aborted by host app (signal aborted: ${signal.aborted})`,
        );
      } else {
        // non-abort error
        //
        console.error("Error during props.onExport() handling", error);
      }

      // either way, we currently don't allow host apps to cancel save actions
      // so we resolve to orig data
    }

    resolve({
      elements,
      appState,
      // return latest files in case they finished loading during onExport
      files: app.files,
    });
  });

  return {
    abortController,
    data: dataPromise,
  };
}

// ---------------------------------------------------------------------------
// Save actions
// ---------------------------------------------------------------------------

export const actionSaveToActiveFile = register({
  name: "saveToActiveFile",
  label: "buttons.save",
  icon: ExportIcon,
  trackEvent: { category: "export" },
  predicate: (elements, appState, props, app) => {
    return (
      !!app.props.UIOptions.canvasActions.saveToActiveFile &&
      !!appState.fileHandle &&
      !appState.viewModeEnabled
    );
  },
  perform: async (elements, appState, value, app) => {
    if (onExportInProgress) {
      return false;
    }
    onExportInProgress = true;

    const previousFileHandle = appState.fileHandle;
    const filename = app.getName();

    const { abortController, data: exportedDataPromise } =
      prepareDataForJSONExport(elements, appState, app.files, app);

    try {
      const { fileHandle } = isImageFileHandle(previousFileHandle)
        ? await resaveAsImageWithScene(
            exportedDataPromise,
            previousFileHandle,
            filename,
            app,
            abortController,
          )
        : await saveAsJSON({
            data: exportedDataPromise,
            filename,
            fileHandle: previousFileHandle,
          });

      if (app.state.fileHandle !== previousFileHandle) {
        return false;
      }
      return {
        captureUpdate: CaptureUpdateAction.NEVER,
        appState: {
          fileHandle,
          toast: {
            message:
              previousFileHandle && fileHandle?.name
                ? t("toast.fileSavedToFilename").replace(
                    "{filename}",
                    `"${fileHandle.name}"`,
                  )
                : t("toast.fileSaved"),
            duration: 1500,
          },
        },
      };
    } catch (error: any) {
      abortController.abort();

      if (error?.name === "AbortError") {
        return {
          captureUpdate: CaptureUpdateAction.NEVER,
          appState: { toast: null },
        };
      }
      console.error(error);
      return {
        captureUpdate: CaptureUpdateAction.NEVER,
        appState: {
          toast: null,
          errorMessage:
            error?.name === "CANVAS_POSSIBLY_TOO_BIG"
              ? t("canvasError.pngTooLarge")
              : error?.message || t("errors.saveFileError"),
        },
      };
    } finally {
      onExportInProgress = false;
    }
  },
  keyTest: (event) =>
    event.key === KEYS.S && event[KEYS.CTRL_OR_CMD] && !event.shiftKey,
});

export const actionSaveFileToDisk = register({
  name: "saveFileToDisk",
  label: "exportDialog.disk_title",
  icon: ExportIcon,
  viewMode: true,
  trackEvent: { category: "export" },
  perform: async (elements, appState, value, app) => {
    if (onExportInProgress) {
      return false;
    }
    onExportInProgress = true;

    const { abortController, data: exportedDataPromise } =
      prepareDataForJSONExport(elements, appState, app.files, app);

    try {
      const { fileHandle: savedFileHandle } = await saveAsJSON({
        data: exportedDataPromise,
        filename: app.getName(),
        fileHandle: null,
      });

      return {
        captureUpdate: CaptureUpdateAction.NEVER,
        appState: {
          openDialog: null,
          fileHandle: savedFileHandle,
          toast: { message: t("toast.fileSaved"), duration: 3000 },
        },
      };
    } catch (error: any) {
      abortController.abort();
      if (error?.name !== "AbortError") {
        console.error(error);
      } else {
        console.warn(error);
      }
      return {
        captureUpdate: CaptureUpdateAction.NEVER,
        appState: {
          toast: null,
        },
      };
    } finally {
      onExportInProgress = false;
    }
  },
  keyTest: (event) =>
    event.key.toLowerCase() === KEYS.S &&
    event.shiftKey &&
    event[KEYS.CTRL_OR_CMD],
  PanelComponent: ({ updateData }) => (
    <IconButton
      type="button"
      icon={saveAs}
      title={t("buttons.saveAs")}
      aria-label={t("buttons.saveAs")}
      showAriaLabel={useEditorInterface().formFactor === "phone"}
      hidden={!nativeFileSystemSupported}
      onClick={() => updateData(null)}
      data-testid="save-as-button"
    />
  ),
});

const canLoadScene = (
  appState: Pick<AppState, "viewModeEnabled">,
  app: AppClassProperties,
) => !!app.props.UIOptions.canvasActions.loadScene && !appState.viewModeEnabled;

export const actionLoadScene = register({
  name: "loadScene",
  label: "buttons.load",
  icon: LoadIcon,
  trackEvent: { category: "export" },
  predicate: (elements, appState, props, app) => canLoadScene(appState, app),
  perform: async (_elements, _appState, _, app) => {
    // the file replaces the scene, so ask first unless the canvas is empty
    // (whichever way the action was run: menu, shortcut, command palette)
    if (
      app.scene.getNonDeletedElements().length &&
      !(await openConfirmModal({
        title: t("overwriteConfirm.modal.loadFromFile.title"),
        actionLabel: t("overwriteConfirm.modal.loadFromFile.button"),
        color: "warning",
        description: (
          <Trans
            i18nKey="overwriteConfirm.modal.loadFromFile.description"
            bold={(text) => <strong>{text}</strong>}
            br={() => <br />}
          />
        ),
      }))
    ) {
      return false;
    }

    // the editor may have changed while the confirmation was open
    // (e.g. the host switched it to view mode)
    if (!canLoadScene(app.state, app)) {
      return false;
    }
    const elements = app.scene.getElementsIncludingDeleted();
    const appState = app.state;

    try {
      const {
        elements: loadedElements,
        appState: loadedAppState,
        files,
      } = await loadFromJSON(appState, elements);
      return {
        elements: loadedElements,
        appState: loadedAppState,
        files,
        loadFonts: true,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      };
    } catch (error: any) {
      if (error?.name === "AbortError") {
        console.warn(error);
        return false;
      }
      return {
        elements,
        appState: { ...appState, errorMessage: error.message },
        files: app.files,
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
      };
    }
  },
  keyTest: (event) => event[KEYS.CTRL_OR_CMD] && event.key === KEYS.O,
});

export const actionExportWithDarkMode = register<
  AppState["exportWithDarkMode"]
>({
  name: "exportWithDarkMode",
  label: "imageExportDialog.label.darkMode",
  trackEvent: { category: "export", action: "toggleTheme" },
  perform: (_elements, appState, value, app) => {
    app.sessionExportThemeOverride = value ? THEME.DARK : THEME.LIGHT;
    return {
      appState: { ...appState, exportWithDarkMode: value },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
  PanelComponent: ({ appState, updateData }) => (
    <div
      style={{
        display: "flex",
        justifyContent: "flex-end",
        marginTop: "-45px",
        marginBottom: "10px",
      }}
    >
      <DarkModeToggle
        value={appState.exportWithDarkMode ? THEME.DARK : THEME.LIGHT}
        onChange={(theme: Theme) => {
          updateData(theme === THEME.DARK);
        }}
        title={t("imageExportDialog.label.darkMode")}
      />
    </div>
  ),
});
