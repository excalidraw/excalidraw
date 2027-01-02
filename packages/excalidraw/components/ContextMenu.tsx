import React from "react";

import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";

import { getShortcutFromShortcutName } from "../actions/shortcuts";
import { t } from "../i18n";

import { useExcalidrawAppState, useExcalidrawElements } from "./App.context";
import DropdownMenu from "./dropdownMenu/DropdownMenu";
import { checkIcon, emptyIcon } from "./icons";

import "./ContextMenu.scss";

import type { ActionManager } from "../actions/manager";
import type { ShortcutName } from "../actions/shortcuts";
import type { Action, ActionName } from "../actions/types";

import type { TranslationKeys } from "../i18n";

export type ContextMenuSubmenu = {
  /** identifies the submenu (used as its `data-testid`) */
  name: string;
  label: TranslationKeys;
  icon?: React.ReactNode;
  items: ContextMenuItems;
};

export type ContextMenuItem =
  | typeof CONTEXT_MENU_SEPARATOR
  | Action
  | ContextMenuSubmenu;

export type ContextMenuItems = (ContextMenuItem | false | null | undefined)[];

type ContextMenuProps = {
  actionManager: ActionManager;
  items: ContextMenuItems;
  top: number;
  left: number;
  onClose: (callback?: () => void) => void;
};

export const CONTEXT_MENU_SEPARATOR = "separator";

const DANGEROUS_ACTIONS: ReadonlySet<ActionName> = new Set([
  "deleteSelectedElements",
  "removeSpreadsheetRow",
  "removeSpreadsheetColumn",
]);

const isSubmenu = (item: ContextMenuItem): item is ContextMenuSubmenu =>
  item !== CONTEXT_MENU_SEPARATOR && "items" in item;

export const ContextMenu = React.memo(
  ({ actionManager, items, top, left, onClose }: ContextMenuProps) => {
    const appState = useExcalidrawAppState();
    const elements = useExcalidrawElements();

    /**
     * Removes the items that don't apply (recursively), the submenus left
     * with no items, and the separators left with nothing to separate.
     */
    const getVisibleItems = (items: ContextMenuItems): ContextMenuItem[] => {
      const visibleItems: ContextMenuItem[] = [];

      for (const item of items) {
        if (!item) {
          continue;
        }
        if (item === CONTEXT_MENU_SEPARATOR) {
          visibleItems.push(item);
        } else if (isSubmenu(item)) {
          const submenuItems = getVisibleItems(item.items);
          if (submenuItems.length) {
            visibleItems.push({ ...item, items: submenuItems });
          }
        } else if (
          !actionManager.isActionBlockedByCells(item) &&
          (!item.predicate ||
            item.predicate(
              elements,
              appState,
              actionManager.app.props,
              actionManager.app,
            ))
        ) {
          visibleItems.push(item);
        }
      }

      return visibleItems.filter(
        (item, idx) =>
          item !== CONTEXT_MENU_SEPARATOR ||
          (idx > 0 &&
            visibleItems[idx - 1] !== CONTEXT_MENU_SEPARATOR &&
            visibleItems
              .slice(idx + 1)
              .some((nextItem) => nextItem !== CONTEXT_MENU_SEPARATOR)),
      );
    };

    const renderItems = (items: ContextMenuItems) => {
      // reserve the (trailing) checkmark column only in menus where some
      // item is checked
      const hasCheckedItems = items.some(
        (item) =>
          item &&
          item !== CONTEXT_MENU_SEPARATOR &&
          !isSubmenu(item) &&
          item.checked?.(appState),
      );

      return items.map((item, idx) => {
        if (!item) {
          return null;
        }
        if (item === CONTEXT_MENU_SEPARATOR) {
          return <DropdownMenu.Separator key={idx} />;
        }

        if (isSubmenu(item)) {
          return (
            <DropdownMenu.Sub key={item.name}>
              <DropdownMenu.Sub.Trigger
                data-testid={item.name}
                icon={item.icon ? <>{item.icon}</> : emptyIcon}
              >
                {t(item.label)}
              </DropdownMenu.Sub.Trigger>
              <DropdownMenu.Sub.Content className="context-menu-submenu">
                {renderItems(item.items)}
              </DropdownMenu.Sub.Content>
            </DropdownMenu.Sub>
          );
        }

        const actionName = item.name;
        const icon =
          typeof item.icon === "function"
            ? item.icon(appState, elements)
            : item.icon;
        let label = "";
        if (item.label) {
          if (typeof item.label === "function") {
            label = t(
              item.label(
                elements,
                appState,
                actionManager.app,
              ) as unknown as TranslationKeys,
            );
          } else {
            label = t(item.label as unknown as TranslationKeys);
          }
        }

        return (
          <DropdownMenu.Item
            key={actionName}
            data-testid={actionName}
            className={
              DANGEROUS_ACTIONS.has(actionName)
                ? "context-menu-item--dangerous"
                : undefined
            }
            icon={icon ? <>{icon}</> : emptyIcon}
            badge={
              hasCheckedItems
                ? item.checked?.(appState)
                  ? checkIcon
                  : emptyIcon
                : undefined
            }
            shortcut={getShortcutFromShortcutName(actionName as ShortcutName)}
            onSelect={() => {
              // we need update state before executing the action in case
              // the action uses the appState it's being passed (that still
              // contains a defined contextMenu) to return the next state.
              onClose(() => {
                actionManager.executeAction(item, "contextMenu");
              });
            }}
          >
            {label}
          </DropdownMenu.Item>
        );
      });
    };

    return (
      <div
        className="context-menu-container"
        onContextMenu={(event) => event.preventDefault()}
        // the menu handles its own keys (navigation, typeahead), which
        // mustn't reach the editor's shortcuts
        onKeyDown={(event) => event.stopPropagation()}
      >
        {/* re-mounted on position change so the menu is positioned (and its
            submenus closed) anew when opened elsewhere */}
        <DropdownMenuPrimitive.Root key={`${top}:${left}`} open modal={false}>
          {/* a virtual trigger that anchors the menu to the pointer position */}
          <DropdownMenuPrimitive.Trigger asChild>
            <span
              className="context-menu-anchor"
              style={{ top, left }}
              aria-hidden="true"
            />
          </DropdownMenuPrimitive.Trigger>
          <DropdownMenu.Content
            className="context-menu"
            onClickOutside={() => onClose()}
            side="right"
            align="start"
            sideOffset={2}
            collisionPadding={8}
          >
            {renderItems(getVisibleItems(items))}
          </DropdownMenu.Content>
        </DropdownMenuPrimitive.Root>
      </div>
    );
  },
);
