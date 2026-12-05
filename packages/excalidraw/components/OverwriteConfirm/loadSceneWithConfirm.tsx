import { actionLoadScene } from "../../actions/actionExport";
import { t } from "../../i18n";
import Trans from "../Trans";

import { openConfirmModal } from "./OverwriteConfirmState";

import type { ActionManager } from "../../actions/manager";

/**
 * Opens a scene from a file, asking for confirmation first when that would
 * replace a non-empty canvas.
 */
export const loadSceneWithConfirm = async (
  actionManager: ActionManager,
  elements: readonly unknown[],
) => {
  if (
    !elements.length ||
    (await openConfirmModal({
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
    actionManager.executeAction(actionLoadScene);
  }
};
