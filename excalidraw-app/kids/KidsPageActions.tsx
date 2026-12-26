import { CaptureUpdateAction, useExcalidrawAPI } from "@excalidraw/excalidraw";
import { useExcalidrawActionManager } from "@excalidraw/excalidraw/components/App.context";
import { checkIcon, CloseIcon } from "@excalidraw/excalidraw/components/icons";
import { useI18n } from "@excalidraw/excalidraw/i18n";
import { newElementWith } from "@excalidraw/element";
import { useState } from "react";

const NewPageIcon = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M14 3v4a1 1 0 0 0 1 1h4" />
    <path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2z" />
    <path d="M12 11v6M9 14h6" />
  </svg>
);

/** Undo, and a new page after a confirmation kids can answer without reading. */
export const KidsPageActions = () => {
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
