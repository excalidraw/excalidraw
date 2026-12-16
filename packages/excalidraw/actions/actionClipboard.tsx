import { isTextElement } from "@excalidraw/element";
import { getTextFromElements } from "@excalidraw/element";

import { CODES, KEYS, isFirefox } from "@excalidraw/common";

import { CaptureUpdateAction } from "@excalidraw/history";

import {
  copyTextToSystemClipboard,
  copyToClipboard,
  createPasteEvent,
  probablySupportsClipboardBlob,
  probablySupportsClipboardWriteText,
  readSystemClipboard,
  supportsClipboardBlob,
  supportsClipboardWriteText,
} from "../clipboard";
import {
  DuplicateIcon,
  copyIcon,
  cutIcon,
  pngIcon,
  svgIcon,
  pasteIcon,
} from "../components/icons";
import { exportCanvas, prepareElementsForExport } from "../data/index";
import { getErrorMessage } from "../errors";
import { t } from "../i18n";

import { actionDeleteSelected } from "./actionDeleteSelected";
import { register } from "./register";

export const actionCopy = register<ClipboardEvent | null>({
  name: "copy",
  label: "labels.copy",
  icon: DuplicateIcon,
  trackEvent: { category: "element" },
  perform: async (elements, appState, event, app) => {
    const elementsToCopy = app.scene.getSelectedElements({
      selectedElementIds: appState.selectedElementIds,
      includeBoundTextElement: true,
      includeElementsInFrames: true,
    });

    try {
      await copyToClipboard(elementsToCopy, app.files, event);
    } catch (error: any) {
      console.error(error);
      return {
        captureUpdate: CaptureUpdateAction.NEVER,
        appState: {
          ...(app.state ?? appState),
          errorMessage:
            error?.message === "Error copying to clipboard."
              ? t("errors.copyToSystemClipboardFailed")
              : getErrorMessage(error, t("errors.copyToSystemClipboardFailed")),
        },
      };
    }

    return {
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
  // don't supply a shortcut since we handle this conditionally via onCopy event
  keyTest: undefined,
});

export const actionPaste = register({
  name: "paste",
  label: "labels.paste",
  icon: pasteIcon,
  trackEvent: { category: "element" },
  perform: async (elements, appState, data, app) => {
    let types;
    try {
      types = await readSystemClipboard();
    } catch (error: any) {
      if (error.name === "AbortError" || error.name === "NotAllowedError") {
        // user probably aborted the action. Though not 100% sure, it's best
        // to not annoy them with an error message.
        return false;
      }

      console.error(`actionPaste ${error.name}: ${error.message}`);

      if (isFirefox) {
        return {
          captureUpdate: CaptureUpdateAction.EVENTUALLY,
          appState: {
            ...appState,
            errorMessage: t("hints.firefox_clipboard_write"),
          },
        };
      }

      return {
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
        appState: {
          ...appState,
          errorMessage: t("errors.asyncPasteFailedOnRead"),
        },
      };
    }

    try {
      app.clipboard.pasteFromClipboard(createPasteEvent({ types }));
    } catch (error: any) {
      console.error(error);
      return {
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
        appState: {
          ...appState,
          errorMessage: t("errors.asyncPasteFailedOnParse"),
        },
      };
    }

    return {
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
  // don't supply a shortcut since we handle this conditionally via onCopy event
  keyTest: undefined,
});

export const actionCut = register<ClipboardEvent | null>({
  name: "cut",
  label: "labels.cut",
  icon: cutIcon,
  trackEvent: { category: "element" },
  perform: (elements, appState, event, app) => {
    Promise.resolve(actionCopy.perform(elements, appState, event, app))
      .then((result) => {
        if (result && result.appState?.errorMessage) {
          app.syncActionResult({
            appState: {
              ...(app.state ?? appState),
              errorMessage: result.appState.errorMessage,
            },
            captureUpdate: CaptureUpdateAction.NEVER,
          });
        }
      })
      .catch((error) => {
        console.error(error);
      });
    // the cut frame's children are on the clipboard with it, so go with it
    return actionDeleteSelected.perform(
      elements,
      appState,
      { withFrameChildren: true },
      app,
    );
  },
  keyTest: (event) => event[KEYS.CTRL_OR_CMD] && event.key === KEYS.X,
});

export const actionCopyAsSvg = register({
  name: "copyAsSvg",
  label: "labels.copyAsSvg",
  icon: svgIcon,
  trackEvent: { category: "element" },
  perform: async (elements, appState, _data, app) => {
    if (!app.canvas) {
      return {
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
      };
    }

    try {
      const { exportedElements, exportingFrame } = prepareElementsForExport(
        elements,
        appState,
        true,
      );

      await exportCanvas(
        "clipboard-svg",
        exportedElements,
        appState,
        app.files,
        {
          exportingFrame,
          name: app.getName(),
          fontResolvers: app.fonts.instance.fontResolvers,
          renderEnvironment: app.renderEnvironment,
        },
      );

      const currentAppState = app.state ?? appState;
      const selectedElements = app.scene.getSelectedElements({
        selectedElementIds: currentAppState.selectedElementIds,
        includeBoundTextElement: true,
        includeElementsInFrames: true,
      });

      return {
        appState: {
          ...currentAppState,
          toast: {
            message: t("toast.copyToClipboardAsSvg", {
              exportSelection: selectedElements.length
                ? t("toast.selection")
                : t("toast.canvas"),
              exportColorScheme: currentAppState.exportWithDarkMode
                ? t("buttons.darkMode")
                : t("buttons.lightMode"),
            }),
          },
        },
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
      };
    } catch (error: any) {
      console.error(error);
      return {
        appState: {
          ...(app.state ?? appState),
          errorMessage: getErrorMessage(
            error,
            t("errors.copyToSystemClipboardFailed"),
          ),
        },
        captureUpdate: CaptureUpdateAction.NEVER,
      };
    }
  },
  predicate: (elements) => {
    return (
      (probablySupportsClipboardWriteText || supportsClipboardWriteText()) &&
      elements.length > 0
    );
  },
  keywords: ["svg", "clipboard", "copy"],
});

export const actionCopyAsPng = register({
  name: "copyAsPng",
  label: "labels.copyAsPng",
  icon: pngIcon,
  trackEvent: { category: "element" },
  perform: async (elements, appState, _data, app) => {
    if (!app.canvas) {
      return {
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
      };
    }

    try {
      const selectedElements = app.scene.getSelectedElements({
        selectedElementIds: appState.selectedElementIds,
        includeBoundTextElement: true,
        includeElementsInFrames: true,
      });

      const { exportedElements, exportingFrame } = prepareElementsForExport(
        elements,
        appState,
        true,
      );

      await exportCanvas("clipboard", exportedElements, appState, app.files, {
        exportingFrame,
        name: app.getName(),
        fontResolvers: app.fonts.instance.fontResolvers,
        renderEnvironment: app.renderEnvironment,
      });
      const currentAppState = app.state ?? appState;
      return {
        appState: {
          ...currentAppState,
          toast: {
            message: t("toast.copyToClipboardAsPng", {
              exportSelection: selectedElements.length
                ? t("toast.selection")
                : t("toast.canvas"),
              exportColorScheme: currentAppState.exportWithDarkMode
                ? t("buttons.darkMode")
                : t("buttons.lightMode"),
            }),
          },
        },
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
      };
    } catch (error: any) {
      console.error(error);
      return {
        appState: {
          ...(app.state ?? appState),
          errorMessage: getErrorMessage(
            error,
            t("alerts.couldNotCopyToClipboard"),
          ),
        },
        captureUpdate: CaptureUpdateAction.NEVER,
      };
    }
  },
  predicate: (elements) => {
    return (
      (probablySupportsClipboardBlob || supportsClipboardBlob()) &&
      elements.length > 0
    );
  },
  keyTest: (event) => event.code === CODES.C && event.altKey && event.shiftKey,
  keywords: ["png", "clipboard", "copy"],
});

export const copyText = register({
  name: "copyText",
  label: "labels.copyText",
  icon: copyIcon,
  trackEvent: { category: "element" },
  perform: async (elements, appState, _, app) => {
    const selectedElements = app.scene.getSelectedElements({
      selectedElementIds: appState.selectedElementIds,
      includeBoundTextElement: true,
    });

    try {
      await copyTextToSystemClipboard(getTextFromElements(selectedElements));
    } catch (error: any) {
      console.error(error);
      return {
        appState: {
          ...(app.state ?? appState),
          errorMessage: t("errors.copyToSystemClipboardFailed"),
        },
        captureUpdate: CaptureUpdateAction.NEVER,
      };
    }
    return {
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
  predicate: (elements, appState, _, app) => {
    return (
      (probablySupportsClipboardWriteText || supportsClipboardWriteText()) &&
      app.scene
        .getSelectedElements({
          selectedElementIds: appState.selectedElementIds,
          includeBoundTextElement: true,
        })
        .some(isTextElement)
    );
  },
  keywords: ["text", "clipboard", "copy"],
});
