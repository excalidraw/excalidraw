import { isIframeElement, isMagicFrameElement } from "@excalidraw/element";

import type {
  ElementsMap,
  ExcalidrawEmbeddableElement,
  ExcalidrawIframeElement,
  ExcalidrawMagicFrameElement,
  NonDeleted,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import { convertElementTypePopupAtom } from "../convertElementType";
import { editorJotaiStore } from "../editor-jotai";
import { t } from "../i18n";

import ConvertElementTypePopup from "./ConvertElementTypePopup";
import { ContextMenu } from "./ContextMenu";
import { CursorHint } from "./CursorHint";
import { ElementCanvasButtons } from "./ElementCanvasButtons";
import { FileDropOverlay } from "./FileDropOverlay";
import { Hyperlink } from "./hyperlink/Hyperlink";
import { MagicIcon, copyIcon, fullscreenIcon } from "./icons";
import { ElementCanvasButton } from "./MagicButton";
import UnlockPopup from "./UnlockPopup";
import { ViewportStatusBorder } from "./ViewportStatusFrame/ViewportStatusFrame";

import type App from "./App";

/**
 * The default UI drawn over the canvas, outside LayerUI: popups anchored to
 * elements or to the pointer, the context menu and the drop overlay.
 *
 * Rendered after the canvases, so that those of its pieces that don't set a
 * z-index above them still paint on top.
 */
export const CanvasOverlays = ({
  app,
  selectedElements,
  elementsMap,
  onMagicFrameGenerate,
  onIframeSrcCopy,
  onIframeFullscreen,
  updateEmbedValidationStatus,
}: {
  app: App;
  selectedElements: readonly NonDeletedExcalidrawElement[];
  /** the elements rendered on the canvas */
  elementsMap: ElementsMap;
  onMagicFrameGenerate: (
    magicFrame: Readonly<NonDeleted<ExcalidrawMagicFrameElement>>,
  ) => void;
  onIframeSrcCopy: (element: ExcalidrawIframeElement) => void;
  onIframeFullscreen: (element: NonDeleted<ExcalidrawIframeElement>) => void;
  updateEmbedValidationStatus: (
    element: ExcalidrawEmbeddableElement,
    status: boolean,
  ) => void;
}) => {
  const { state, props } = app;
  const defaultUIEnabled = app.isDefaultUIEnabled();
  const firstSelectedElement = selectedElements[0];

  const showShapeSwitchPanel =
    editorJotaiStore.get(convertElementTypePopupAtom)?.type === "panel";

  return (
    <>
      {defaultUIEnabled && <CursorHint />}
      {defaultUIEnabled &&
        app.isInteractionEnabled() &&
        !state.viewModeEnabled && <FileDropOverlay />}
      {defaultUIEnabled &&
        selectedElements.length === 1 &&
        state.openDialog?.name !== "elementLinkSelector" &&
        state.showHyperlinkPopup && (
          <Hyperlink
            key={firstSelectedElement.id}
            element={firstSelectedElement}
            scene={app.scene}
            setAppState={app.setAppState}
            onLinkOpen={props.onLinkOpen}
            setToast={app.setToast}
            updateEmbedValidationStatus={updateEmbedValidationStatus}
          />
        )}
      {defaultUIEnabled &&
        props.aiEnabled !== false &&
        selectedElements.length === 1 &&
        isMagicFrameElement(firstSelectedElement) && (
          <ElementCanvasButtons
            element={firstSelectedElement}
            elementsMap={elementsMap}
          >
            <ElementCanvasButton
              title={t("labels.convertToCode")}
              icon={MagicIcon}
              checked={false}
              onChange={() => onMagicFrameGenerate(firstSelectedElement)}
            />
          </ElementCanvasButtons>
        )}
      {defaultUIEnabled &&
        selectedElements.length === 1 &&
        isIframeElement(firstSelectedElement) &&
        firstSelectedElement.customData?.generationData?.status === "done" && (
          <ElementCanvasButtons
            element={firstSelectedElement}
            elementsMap={elementsMap}
          >
            <ElementCanvasButton
              title={t("labels.copySource")}
              icon={copyIcon}
              checked={false}
              onChange={() => onIframeSrcCopy(firstSelectedElement)}
            />
            <ElementCanvasButton
              title="Enter fullscreen"
              icon={fullscreenIcon}
              checked={false}
              onChange={() => onIframeFullscreen(firstSelectedElement)}
            />
          </ElementCanvasButtons>
        )}
      {defaultUIEnabled && state.contextMenu && (
        <ContextMenu
          items={state.contextMenu.items}
          top={state.contextMenu.top}
          left={state.contextMenu.left}
          actionManager={app.actionManager}
          onClose={(callback) => {
            app.setState({ contextMenu: null }, () => {
              app.focusContainer();
              callback?.();
            });
          }}
        />
      )}
      {props.viewportStatusFrame?.border &&
        app.editorInterface.formFactor === "phone" && (
          <ViewportStatusBorder border={props.viewportStatusFrame.border} />
        )}
      {defaultUIEnabled && state.activeLockedId && (
        <UnlockPopup app={app} activeLockedId={state.activeLockedId} />
      )}
      {defaultUIEnabled && showShapeSwitchPanel && (
        <ConvertElementTypePopup app={app} />
      )}
    </>
  );
};
