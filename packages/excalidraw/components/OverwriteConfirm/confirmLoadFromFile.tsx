import { t } from "../../i18n";
import Trans from "../Trans";

import { openConfirmModal } from "./OverwriteConfirmState";

/**
 * Asks before a file opened from disk replaces the scene. Resolves to whether
 * to go ahead.
 */
export const confirmLoadFromFile = () =>
  openConfirmModal({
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
  });
