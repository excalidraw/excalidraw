import clsx from "clsx";
import React, { useId } from "react";

import { checkIcon } from "./icons";

import "./CheckboxItem.scss";

export const CheckboxItem: React.FC<{
  checked: boolean;
  onChange: (checked: boolean, event: React.MouseEvent) => void;
  className?: string;
  children?: React.ReactNode;
  /** accessible name for checkboxes rendered without a visible label */
  ariaLabel?: string;
}> = ({ children, checked, onChange, className, ariaLabel }) => {
  const labelId = useId();
  const hasLabel = children != null && children !== false;

  return (
    <div
      className={clsx("Checkbox", className, { "is-checked": checked })}
      onClick={(event) => {
        onChange(!checked, event);
        (
          (event.currentTarget as HTMLDivElement).querySelector(
            ".Checkbox-box",
          ) as HTMLButtonElement
        ).focus();
      }}
    >
      <button
        type="button"
        className="Checkbox-box"
        role="checkbox"
        aria-checked={checked}
        aria-labelledby={hasLabel ? labelId : undefined}
        aria-label={hasLabel ? undefined : ariaLabel}
      >
        {checkIcon}
      </button>
      <div className="Checkbox-label" id={labelId}>
        {children}
      </div>
    </div>
  );
};
