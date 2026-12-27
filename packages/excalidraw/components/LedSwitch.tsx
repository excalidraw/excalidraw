import clsx from "clsx";

import "./LedSwitch.scss";

export type LedSwitchProps = {
  name: string;
  checked: boolean;
  /** short label shown on the panel, e.g. "LINK" */
  label: string;
  /** read by screen readers along with the on/off state */
  ariaLabel: string;
  onChange: (value: boolean) => void;
};

/** Retro LED-panel switch: a green light and ON when on, red and OFF when off. */
export const LedSwitch = ({
  name,
  checked,
  label,
  ariaLabel,
  onChange,
}: LedSwitchProps) => (
  <button
    type="button"
    role="switch"
    name={name}
    id={name}
    aria-checked={checked}
    aria-label={`${ariaLabel} ${checked ? "on" : "off"}`}
    data-testid={`${name}-led`}
    className={clsx("LedSwitch", checked ? "LedSwitch--on" : "LedSwitch--off")}
    onClick={() => onChange(!checked)}
  >
    <span className="LedSwitch__led" aria-hidden="true" />
    <span className="LedSwitch__label">{label}</span>
    <span className="LedSwitch__state" aria-hidden="true">
      {checked ? "ON" : "OFF"}
    </span>
  </button>
);
