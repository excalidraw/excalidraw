import React, { useState } from "react";

import { t } from "../i18n";

import { useExcalidrawContainer } from "./App.context";
import { Dialog } from "./Dialog";

export const ErrorDialog = ({
  children,
  onClose,
}: {
  children?: React.ReactNode;
  onClose?: () => void;
}) => {
  const [modalIsShown, setModalIsShown] = useState(!!children);
  const { container: excalidrawContainer } = useExcalidrawContainer();

  const handleClose = React.useCallback(() => {
    setModalIsShown(false);

    if (onClose) {
      onClose();
    }
    // TODO: Fix the A11y issues so this is never needed since we should always focus on last active element
    // Dialog has already moved focus into another open modal, if any (e.g.
    // another editor's dialog): don't pull it back behind that modal. (This
    // dialog is still mounted here, so "another" means more than one.)
    const ownerDocument = excalidrawContainer?.ownerDocument;
    const anotherModalIsOpen =
      (ownerDocument?.querySelectorAll(".excalidraw-modal-container > .Modal")
        .length ?? 0) > 1;
    if (
      !anotherModalIsOpen ||
      !ownerDocument?.activeElement?.closest(".Modal")
    ) {
      excalidrawContainer?.focus();
    }
  }, [onClose, excalidrawContainer]);

  return (
    <>
      {modalIsShown && (
        <Dialog
          size="small"
          onCloseRequest={handleClose}
          title={t("errorDialog.title")}
        >
          <div style={{ whiteSpace: "pre-wrap" }}>{children}</div>
        </Dialog>
      )}
    </>
  );
};
