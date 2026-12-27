import { actionClearCanvas } from "../actions";
import { useAtomValue, useSetAtom } from "../editor-jotai";
import { t } from "../i18n";

import { useApp, useExcalidrawActionManager } from "./App.context";
import ConfirmDialog from "./ConfirmDialog";
import {
  confirmDialogRequestsAtom,
  resolveConfirmDialogRequestAtom,
} from "./confirmDialogRequests";

import type { Action } from "../actions/types";
import type { ConfirmDialogName } from "./confirmDialogRequests";

type ConfirmDialogConfig = {
  title: () => string;
  body: () => React.ReactNode;
  /** runs in the requesting editor once the user confirms */
  action: Action;
};

// an annotation rather than `satisfies` (unsupported by the repo's prettier):
// either way, a ConfirmDialogName without an entry here fails to compile
const CONFIRM_DIALOGS: Record<ConfirmDialogName, ConfirmDialogConfig> = {
  clearCanvas: {
    title: () => t("clearCanvasDialog.title"),
    body: () => (
      <p className="clear-canvas__content"> {t("alerts.clearReset")}</p>
    ),
    action: actionClearCanvas,
  },
};

/** renders this editor's own pending confirmation request, if any */
export const ActiveConfirmDialog = () => {
  const app = useApp();
  const requests = useAtomValue(confirmDialogRequestsAtom);
  const resolveRequest = useSetAtom(resolveConfirmDialogRequestAtom);
  const actionManager = useExcalidrawActionManager();

  const request = Object.prototype.hasOwnProperty.call(requests, app.id)
    ? requests[app.id]
    : null;

  if (!request) {
    return null;
  }

  const { name, requestId } = request;
  const dialog = CONFIRM_DIALOGS[name];

  return (
    <ConfirmDialog
      onConfirm={() => {
        // only the request this dialog was rendered for, and only once
        if (resolveRequest(app.id, requestId)) {
          actionManager.executeAction(dialog.action);
        }
      }}
      onCancel={() => {
        resolveRequest(app.id, requestId);
      }}
      title={dialog.title()}
    >
      {dialog.body()}
    </ConfirmDialog>
  );
};
