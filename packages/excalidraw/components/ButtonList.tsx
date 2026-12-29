import clsx from "clsx";

import React from "react";

import { useArrowKeyGroup } from "../hooks/useArrowKeyGroup";

import type { ArrowKeyGroupName } from "../hooks/useArrowKeyGroup";

/** A `.buttonList` row, whose buttons and radios form a toolbar */
export const ButtonList = ({
  className,
  children,
  ...name
}: ArrowKeyGroupName & {
  className?: string;
  children: React.ReactNode;
}) => {
  const arrowKeyGroupProps = useArrowKeyGroup<HTMLDivElement>(name);
  return (
    <div className={clsx("buttonList", className)} {...arrowKeyGroupProps}>
      {children}
    </div>
  );
};
