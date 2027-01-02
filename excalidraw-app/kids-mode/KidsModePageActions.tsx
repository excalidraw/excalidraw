import { CaptureUpdateAction, useExcalidrawAPI } from "@excalidraw/excalidraw";
import { useExcalidrawActionManager } from "@excalidraw/excalidraw/components/App.context";
import { checkIcon, CloseIcon } from "@excalidraw/excalidraw/components/icons";
import { useI18n } from "@excalidraw/excalidraw/i18n";
import { newElementWith } from "@excalidraw/element";
import { useState } from "react";

import { NewPageIcon } from "./KidsModeIcons";

/** Undo, and a new page after a confirmation kids can answer without reading. */
export const KidsModePageActions = () => {
  const { t } = useI18n();
  const excalidrawAPI = useExcalidrawAPI();
  const actionManager = useExcalidrawActionManager();
  const [isConfirming, setIsConfirming] = useState(false);

  // Unlike the "clear canvas" action, this keeps the page where it is: undo
  // doesn't restore the scroll position, and kids can't scroll back.
  const clearPage = () => {
    excalidrawAPI?.updateScene({
      elements: excalidrawAPI
        .getSceneElementsIncludingDeleted()
        .map((element) =>
          element.isDeleted
            ? element
            : newElementWith(element, { isDeleted: true }),
        ),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    setIsConfirming(false);
  };

  return (
    <>
      <div className="kids-ui__page-actions">
        {actionManager.renderAction("undo")}
        <button
          type="button"
          className="kids-ui__page-action"
          title={t("kidsMode.newPage")}
          aria-label={t("kidsMode.newPage")}
          data-testid="kids-new-page"
          onClick={() => {
            if (excalidrawAPI?.getSceneElements().length) {
              setIsConfirming(true);
            }
          }}
        >
          {NewPageIcon}
        </button>
      </div>
      {isConfirming && (
        <div
          className="kids-ui__backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setIsConfirming(false);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setIsConfirming(false);
            }
          }}
        >
          <div
            className="kids-ui__confirm"
            role="alertdialog"
            aria-modal="true"
            aria-label={t("kidsMode.newPage")}
          >
            <div className="kids-ui__confirm-picture">{NewPageIcon}</div>
            <div className="kids-ui__group">
              <button
                type="button"
                className="kids-ui__answer kids-ui__answer--no"
                title={t("buttons.cancel")}
                aria-label={t("buttons.cancel")}
                data-testid="kids-new-page-cancel"
                autoFocus
                onClick={() => setIsConfirming(false)}
              >
                {CloseIcon}
              </button>
              <button
                type="button"
                className="kids-ui__answer kids-ui__answer--yes"
                title={t("buttons.confirm")}
                aria-label={t("buttons.confirm")}
                data-testid="kids-new-page-confirm"
                onClick={clearPage}
              >
                {checkIcon}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
