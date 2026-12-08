import { actionClearCanvas } from "../actions";
import { atom, useAtom } from "../editor-jotai";
import { t } from "../i18n";

import {
  useExcalidrawActionManager,
  useExcalidrawContainer,
} from "./App.context";
import ConfirmDialog from "./ConfirmDialog";

export const activeConfirmDialogAtom = atom<{
  type: "clearCanvas";
  editorId: string;
} | null>(null);

export const ActiveConfirmDialog = () => {
  const [activeConfirmDialog, setActiveConfirmDialog] = useAtom(
    activeConfirmDialogAtom,
  );
  const actionManager = useExcalidrawActionManager();
  const { id: editorId } = useExcalidrawContainer();

  if (!activeConfirmDialog || activeConfirmDialog.editorId !== editorId) {
    return null;
  }

  if (activeConfirmDialog.type === "clearCanvas") {
    return (
      <ConfirmDialog
        onConfirm={() => {
          actionManager.executeAction(actionClearCanvas);
          setActiveConfirmDialog(null);
        }}
        onCancel={() => setActiveConfirmDialog(null)}
        title={t("clearCanvasDialog.title")}
      >
        <p className="clear-canvas__content"> {t("alerts.clearReset")}</p>
      </ConfirmDialog>
    );
  }

  return null;
};
