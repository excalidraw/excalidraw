import React from "react";

const DropdownMenuItemCustom = ({
  children,
  className = "",
  selected,
  ...rest
}: {
  children: React.ReactNode;
  className?: string;
  selected?: boolean;
} & React.HTMLAttributes<HTMLDivElement>) => {
  return (
    <div
      {...rest}
      className={`exc-dropdown-menu-item-base exc-dropdown-menu-item-custom ${className} ${
        selected ? `exc-dropdown-menu-item--selected` : ``
      }`.trim()}
    >
      {children}
    </div>
  );
};

export default DropdownMenuItemCustom;
