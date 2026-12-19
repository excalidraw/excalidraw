import { useEditorInterface } from "../App.context";

import { Ellipsify } from "../Ellipsify";

import type { JSX } from "react";

const MenuItemContent = ({
  textStyle,
  icon,
  shortcut,
  children,
  badge,
}: {
  icon?: JSX.Element;
  shortcut?: string;
  textStyle?: React.CSSProperties;
  children: React.ReactNode;
  badge?: React.ReactNode;
}) => {
  const editorInterface = useEditorInterface();
  return (
    <>
      {icon && <div className="exc-dropdown-menu-item__icon">{icon}</div>}
      <div style={textStyle} className="exc-dropdown-menu-item__text">
        <Ellipsify>{children}</Ellipsify>
      </div>
      {badge && <div className="exc-dropdown-menu-item__badge">{badge}</div>}
      {shortcut && editorInterface.formFactor !== "phone" && (
        <div className="exc-dropdown-menu-item__shortcut">{shortcut}</div>
      )}
    </>
  );
};
export default MenuItemContent;
