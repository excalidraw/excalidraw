import { t } from "../i18n";

import { Tooltip } from "../ui/Tooltip";

import { HelpIcon } from "./icons";

type HelpButtonProps = {
  name?: string;
  id?: string;
  onClick?(): void;
};

export const HelpButton = (props: HelpButtonProps) => (
  <Tooltip label={`${t("helpDialog.title")} — ?`} delay>
    <button
      className="help-icon"
      onClick={props.onClick}
      type="button"
      aria-label={t("helpDialog.title")}
    >
      {HelpIcon}
    </button>
  </Tooltip>
);
