import React, { forwardRef } from "react";
import clsx from "clsx";

import "./Stack.scss";

type StackProps = {
  children: React.ReactNode;
  gap?: number;
  align?: "start" | "center" | "end" | "baseline";
  justifyContent?: "center" | "space-around" | "space-between";
  className?: string | boolean;
  style?: React.CSSProperties;
  /** stable styling hooks (see `UIPart` in types.ts) */
  "data-exc-part"?: string;
};

const RowStack = forwardRef(
  (
    {
      children,
      gap,
      align,
      justifyContent,
      className,
      style,
      "data-exc-part": part,
    }: StackProps,
    ref: React.ForwardedRef<HTMLDivElement>,
  ) => {
    return (
      <div
        className={clsx("exc-stack exc-stack_horizontal", className)}
        style={{
          "--gap": gap,
          alignItems: align,
          justifyContent,
          ...style,
        }}
        data-exc-part={part}
        ref={ref}
      >
        {children}
      </div>
    );
  },
);

const ColStack = forwardRef(
  (
    {
      children,
      gap,
      align,
      justifyContent,
      className,
      style,
      "data-exc-part": part,
    }: StackProps,
    ref: React.ForwardedRef<HTMLDivElement>,
  ) => {
    return (
      <div
        className={clsx("exc-stack exc-stack_vertical", className)}
        style={{
          "--gap": gap,
          justifyItems: align,
          justifyContent,
          ...style,
        }}
        data-exc-part={part}
        ref={ref}
      >
        {children}
      </div>
    );
  },
);

export default {
  Row: RowStack,
  Col: ColStack,
};
