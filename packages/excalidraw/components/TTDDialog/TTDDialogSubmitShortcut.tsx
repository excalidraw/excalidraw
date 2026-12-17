import { getShortcutKey } from "../../shortcut";

export const TTDDialogSubmitShortcut = () => {
  return (
    <div className="exc-ttd-dialog-submit-shortcut">
      <div className="exc-ttd-dialog-submit-shortcut__key">
        {getShortcutKey("CtrlOrCmd")}
      </div>
      <div className="exc-ttd-dialog-submit-shortcut__key">
        {getShortcutKey("Enter")}
      </div>
    </div>
  );
};
