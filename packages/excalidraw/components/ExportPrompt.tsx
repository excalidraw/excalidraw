import React from "react";

import { Dialog } from "./Dialog";
import { alertTriangleIcon } from "./icons";

import "./ExportPrompt.scss";

/** A question on top of the export. Set `autoFocus` on the safest action. */
export const ExportPrompt = ({
  title,
  warning,
  actions,
  onClose,
  children,
}: {
  title: string;
  warning?: boolean;
  actions: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}) => (
  <Dialog
    size="small"
    className="exc-export-prompt"
    autofocus={false}
    title={
      <>
        {warning && alertTriangleIcon}
        {title}
      </>
    }
    onCloseRequest={onClose}
  >
    <p>{children}</p>
    <div className="exc-export-prompt__actions">{actions}</div>
  </Dialog>
);
