import clsx from "clsx";

import "./RadioGroup.scss";

export type RadioGroupChoice<T> = {
  value: T;
  label: React.ReactNode;
  ariaLabel?: string;
  className?: string;
};

export type RadioGroupProps<T> = {
  choices: RadioGroupChoice<T>[];
  value: T;
  onChange: (value: T) => void;
  name: string;
  /** e.g. to make it an arrow key group */
  containerProps?: React.HTMLAttributes<HTMLDivElement> & {
    ref?: React.Ref<HTMLDivElement>;
  };
};

export const RadioGroup = function <T>({
  onChange,
  value,
  choices,
  name,
  containerProps,
}: RadioGroupProps<T>) {
  return (
    <div {...containerProps} className="RadioGroup">
      {choices.map((choice) => (
        <div
          className={clsx("RadioGroup__choice", choice.className, {
            active: choice.value === value,
          })}
          key={String(choice.value)}
          title={choice.ariaLabel}
        >
          <input
            name={name}
            type="radio"
            checked={choice.value === value}
            onChange={() => onChange(choice.value)}
            aria-label={choice.ariaLabel}
          />
          {choice.label}
        </div>
      ))}
    </div>
  );
};
