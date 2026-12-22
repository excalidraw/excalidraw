import clsx from "clsx";
import fuzzy from "fuzzy";
import { useEffect, useRef, useMemo, useState } from "react";

import { EVENT, KEYS, isWritableElement } from "@excalidraw/common";

import type { MarkRequired } from "@excalidraw/common/utility-types";

import { getShortcutKey } from "../../shortcut";
import { trackEvent } from "../../analytics";
import { useUIAppState } from "../../context/ui-appState";
import { deburr } from "../../deburr";
import { atom, useAtom } from "../../editor-jotai";
import { t } from "../../i18n";
import {
  useApp,
  useAppProps,
  useExcalidrawActionManager,
  useExcalidrawSetAppState,
} from "../App.context";
import { Dialog } from "../Dialog";
import { InlineIcon } from "../InlineIcon";
import { TextField } from "../TextField";
import { searchIcon, boltIcon, historyCommandIcon } from "../icons";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useStable } from "../../hooks/useStable";

import { Ellipsify } from "../Ellipsify";

import { libraryItemsAtom } from "../../data/library";

import { getDefaultCommandPaletteItems } from "./defaultCommandPaletteItems";
import "./CommandPalette.scss";

import { DEFAULT_CATEGORIES } from "./categories";

import type { CommandPaletteItem } from "./types";
import type { AppState, UIAppState } from "../../types";

/** how many recently used commands are remembered */
const RECENT_COMMANDS_LIMIT = 5;
/** how many of them are offered at most */
const RECENT_COMMANDS_SHOWN = 3;

/** ids of recently used commands, the most recent first */
const recentPaletteItemIdsAtom = atom<readonly string[]>([]);

const getCommandId = (command: CommandPaletteItem) =>
  command.id ?? command.label;

const isSameCommand = (
  a: CommandPaletteItem | null,
  b: CommandPaletteItem | null,
) => !!a && !!b && getCommandId(a) === getCommandId(b);

const isLibraryCommand = (command: CommandPaletteItem) =>
  command.category === DEFAULT_CATEGORIES.library;

const getCategoryOrder = (category: string) => {
  switch (category) {
    case DEFAULT_CATEGORIES.app:
      return 1;
    case DEFAULT_CATEGORIES.export:
      return 2;
    case DEFAULT_CATEGORIES.editor:
      return 3;
    case DEFAULT_CATEGORIES.tools:
      return 4;
    case DEFAULT_CATEGORIES.elements:
      return 5;
    case DEFAULT_CATEGORIES.links:
      return 6;
    default:
      return 10;
  }
};

const CommandShortcutHint = ({
  shortcut,
  className,
  children,
}: {
  shortcut: string;
  className?: string;
  children?: React.ReactNode;
}) => {
  const shortcuts = shortcut.replace("++", "+$").split("+");

  return (
    <div className={clsx("shortcut", className)}>
      {shortcuts.map((item, idx) => {
        return (
          <div className="shortcut-wrapper" key={item}>
            <div className="shortcut-key">{item === "$" ? "+" : item}</div>
          </div>
        );
      })}
      <div className="shortcut-desc">{children}</div>
    </div>
  );
};

const isCommandPaletteToggleShortcut = (event: KeyboardEvent) => {
  return (
    !event.altKey &&
    event[KEYS.CTRL_OR_CMD] &&
    ((event.shiftKey && event.key.toLowerCase() === KEYS.P) ||
      event.key === KEYS.SLASH)
  );
};

type CommandPaletteProps = {
  /**
   * The commands to list: the palette lists these and nothing else. Either
   * the list itself, or a function which gets the built-in commands and
   * returns the list, e.g. `(defaultItems) => [...defaultItems, ...mine]`.
   * It's called when the palette opens (and when the library changes while
   * it's open). Defaults to the built-in commands.
   */
  items?:
    | CommandPaletteItem[]
    | ((defaultItems: CommandPaletteItem[]) => CommandPaletteItem[]);
};

export const CommandPalette = (props: CommandPaletteProps) => {
  const uiAppState = useUIAppState();
  const setAppState = useExcalidrawSetAppState();

  useEffect(() => {
    const commandPaletteShortcut = (event: KeyboardEvent) => {
      if (isCommandPaletteToggleShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
        setAppState((appState) => {
          const nextState =
            appState.openDialog?.name === "commandPalette"
              ? null
              : ({ name: "commandPalette" } as const);

          if (nextState) {
            trackEvent("command_palette", "open", "shortcut");
          }

          return {
            openDialog: nextState,
          };
        });
      }
    };
    window.addEventListener(EVENT.KEYDOWN, commandPaletteShortcut, {
      capture: true,
    });
    return () =>
      window.removeEventListener(EVENT.KEYDOWN, commandPaletteShortcut, {
        capture: true,
      });
  }, [setAppState]);

  if (uiAppState.openDialog?.name !== "commandPalette") {
    return null;
  }

  return <CommandPaletteInner {...props} />;
};

function CommandPaletteInner({ items }: CommandPaletteProps) {
  const app = useApp();
  const uiAppState = useUIAppState();
  const setAppState = useExcalidrawSetAppState();
  const appProps = useAppProps();
  const actionManager = useExcalidrawActionManager();

  const [recentIds, setRecentIds] = useAtom(recentPaletteItemIdsAtom);
  const [allCommands, setAllCommands] = useState<
    MarkRequired<CommandPaletteItem, "haystack" | "order">[] | null
  >(null);

  const inputRef = useRef<HTMLInputElement>(null);

  const stableDeps = useStable({
    uiAppState,
    items,
  });

  const [{ libraryItems }] = useAtom(libraryItemsAtom);

  useEffect(() => {
    // these props change often and we don't want them to re-run the effect
    // which would renew `allCommands`, cascading down and resetting state.
    //
    // This means that the commands won't update on appState/appProps changes
    // while the command palette is open
    const { uiAppState, items } = stableDeps;

    const getDefaultItems = () =>
      getDefaultCommandPaletteItems({
        app,
        actionManager,
        setAppState,
        uiAppState,
        libraryItems,
      });
    const commands = !items
      ? getDefaultItems()
      : typeof items === "function"
      ? items(getDefaultItems())
      : items;

    setAllCommands(
      commands.map((command) => ({
        ...command,
        icon: command.icon || boltIcon,
        order: command.order ?? getCategoryOrder(command.category),
        haystack: `${deburr(command.label.toLocaleLowerCase())} ${
          command.keywords?.join(" ") || ""
        }`,
      })),
    );
  }, [
    stableDeps,
    app,
    actionManager,
    setAllCommands,
    setAppState,
    libraryItems,
  ]);

  const [commandSearch, setCommandSearch] = useState("");
  const lastCommandSearchRef = useRef(commandSearch);
  const [currentCommand, setCurrentCommand] =
    useState<CommandPaletteItem | null>(null);
  const [commandsByCategory, setCommandsByCategory] = useState<
    Record<string, CommandPaletteItem[]>
  >({});

  const closeCommandPalette = (cb?: () => void) => {
    setAppState(
      {
        openDialog: null,
      },
      cb,
    );
    setCommandSearch("");
  };

  const isCommandAvailable = useStableCallback(
    (
      command: CommandPaletteItem,
      appState: UIAppState | AppState = uiAppState,
    ) => {
      if (command.viewMode === false && appState.viewModeEnabled) {
        return false;
      }

      return typeof command.predicate === "function"
        ? command.predicate(
            app.scene.getNonDeletedElements(),
            appState as AppState,
            appProps,
            app,
          )
        : command.predicate === undefined || command.predicate;
    },
  );

  // What the commands' availability depends on. The lists are recomputed when
  // it changes so that they don't go stale while the palette is open (e.g. a
  // collaborator deletes the selected element).
  const availabilityKey = `${app.scene.getSceneNonce()}:${
    uiAppState.viewModeEnabled
  }:${Object.keys(uiAppState.selectedElementIds).join()}`;

  // The commands offered as "recently used", the most recent first: those
  // that apply right now (e.g. to the current selection). If none does, the
  // most recent one alone, which then renders as disabled.
  //
  // Looked up by id so that commands whose label flips with state
  // (e.g. "Dark mode" ↔ "Light mode") are still found.
  const recentCommands = useMemo(() => {
    const commands: CommandPaletteItem[] = allCommands ?? [];
    const remembered = recentIds
      .map((id) => commands.find((command) => getCommandId(command) === id))
      .filter((command): command is CommandPaletteItem => !!command);
    const available = remembered
      .filter((command) => isCommandAvailable(command))
      .slice(0, RECENT_COMMANDS_SHOWN);

    return available.length ? available : remembered.slice(0, 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see availabilityKey
  }, [recentIds, allCommands, isCommandAvailable, availabilityKey]);

  const executeCommand = (
    command: CommandPaletteItem,
    event: React.MouseEvent | React.KeyboardEvent | KeyboardEvent,
  ) => {
    if (uiAppState.openDialog?.name === "commandPalette") {
      event.stopPropagation();
      event.preventDefault();
      document.body.classList.add("excalidraw-animations-disabled");
      closeCommandPalette(() => {
        try {
          // the scene may have changed while the palette was open
          // (e.g. a collaborator deleted the selected element)
          if (isCommandAvailable(command, app.state)) {
            command.perform({ actionManager, event });
            const id = getCommandId(command);
            setRecentIds((ids) =>
              [id, ...ids.filter((recentId) => recentId !== id)].slice(
                0,
                RECENT_COMMANDS_LIMIT,
              ),
            );
          }
        } finally {
          requestAnimationFrame(() => {
            document.body.classList.remove("excalidraw-animations-disabled");
          });
        }
      });
    }
  };

  const handleKeyDown = useStableCallback((event: KeyboardEvent) => {
    const ignoreAlphanumerics =
      isWritableElement(event.target) ||
      isCommandPaletteToggleShortcut(event) ||
      event.key === KEYS.ESCAPE;

    if (
      ignoreAlphanumerics &&
      event.key !== KEYS.ARROW_UP &&
      event.key !== KEYS.ARROW_DOWN &&
      event.key !== KEYS.ENTER
    ) {
      return;
    }

    if (event.key === KEYS.ARROW_UP || event.key === KEYS.ARROW_DOWN) {
      event.preventDefault();
      // in the order they're rendered (the recently used ones aren't
      // repeated in the categories)
      const selectableCommands = [
        ...(commandSearch
          ? []
          : recentCommands.filter((command) => isCommandAvailable(command))),
        ...Object.values(commandsByCategory).flat(),
      ];
      const index = selectableCommands.findIndex((item) =>
        isSameCommand(item, currentCommand),
      );
      const nextIndex =
        event.key === KEYS.ARROW_DOWN
          ? (index + 1) % selectableCommands.length
          : index <= 0
          ? selectableCommands.length - 1
          : index - 1;
      const nextItem = selectableCommands[nextIndex];
      if (nextItem) {
        setCurrentCommand(nextItem);
      }

      return;
    }

    if (event.key === KEYS.ENTER) {
      if (currentCommand) {
        setTimeout(() => {
          executeCommand(currentCommand, event);
        });
      }
    }

    if (ignoreAlphanumerics) {
      return;
    }

    // prevent regular editor shortcuts
    event.stopPropagation();

    // if alphanumeric keypress and we're not inside the input, focus it
    if (/^[a-zA-Z0-9]$/.test(event.key)) {
      inputRef?.current?.focus();
      return;
    }

    event.preventDefault();
  });

  useEffect(() => {
    window.addEventListener(EVENT.KEYDOWN, handleKeyDown, {
      capture: true,
    });
    return () =>
      window.removeEventListener(EVENT.KEYDOWN, handleKeyDown, {
        capture: true,
      });
  }, [handleKeyDown]);

  useEffect(() => {
    if (!allCommands) {
      return;
    }

    const getNextCommandsByCategory = (commands: CommandPaletteItem[]) => {
      const nextCommandsByCategory: Record<string, CommandPaletteItem[]> = {};
      for (const command of commands) {
        if (nextCommandsByCategory[command.category]) {
          nextCommandsByCategory[command.category].push(command);
        } else {
          nextCommandsByCategory[command.category] = [command];
        }
      }

      return nextCommandsByCategory;
    };

    // Unless the search changed, stay on the selected command if it's still
    // there (the lists are also recomputed when the commands' availability
    // changes).
    const searchChanged = lastCommandSearchRef.current !== commandSearch;
    lastCommandSearchRef.current = commandSearch;
    const selectCommand = (
      selectableCommands: CommandPaletteItem[],
      defaultCommand: CommandPaletteItem | null,
    ) => {
      setCurrentCommand(
        (current) =>
          (!searchChanged &&
            selectableCommands.find((command) =>
              isSameCommand(command, current),
            )) ||
          defaultCommand,
      );
    };

    const availableCommands = allCommands.filter((command) =>
      isCommandAvailable(command),
    );
    // library items are listed only when searching
    let matchingCommands = [
      ...availableCommands
        .filter((command) => !isLibraryCommand(command))
        .sort((a, b) => a.order - b.order),
      ...(commandSearch?.length > 1
        ? availableCommands.filter(isLibraryCommand)
        : []),
    ];

    if (!commandSearch) {
      const availableRecentCommands = recentCommands.filter((command) =>
        isCommandAvailable(command),
      );
      setCommandsByCategory(
        getNextCommandsByCategory(
          matchingCommands.filter(
            (command) => !availableRecentCommands.includes(command),
          ),
        ),
      );
      selectCommand(
        // the recently used ones can also be library items, which are
        // otherwise listed only when searching
        [...availableRecentCommands, ...matchingCommands],
        availableRecentCommands[0] ?? matchingCommands[0] ?? null,
      );
      return;
    }

    const _query = deburr(
      commandSearch.toLocaleLowerCase().replace(/[<>_| -]/g, ""),
    );
    matchingCommands = fuzzy
      .filter(_query, matchingCommands, {
        extract: (command) => command.haystack ?? "",
      })
      .sort((a, b) => b.score - a.score)
      .map((item) => item.original);

    setCommandsByCategory(getNextCommandsByCategory(matchingCommands));
    selectCommand(matchingCommands, matchingCommands[0] ?? null);
  }, [
    commandSearch,
    allCommands,
    isCommandAvailable,
    recentCommands,
    availabilityKey,
  ]);

  return (
    <Dialog
      onCloseRequest={() => closeCommandPalette()}
      closeOnClickOutside
      title={false}
      size={720}
      autofocus
      className="command-palette-dialog"
    >
      <TextField
        value={commandSearch}
        placeholder={t("commandPalette.search.placeholder")}
        onChange={(value) => {
          setCommandSearch(value);
        }}
        selectOnRender
        ref={inputRef}
      />

      {app.editorInterface.formFactor !== "phone" && (
        <div className="shortcuts-wrapper">
          <CommandShortcutHint shortcut="↑↓">
            {t("commandPalette.shortcuts.select")}
          </CommandShortcutHint>
          <CommandShortcutHint shortcut="↵">
            {t("commandPalette.shortcuts.confirm")}
          </CommandShortcutHint>
          <CommandShortcutHint shortcut={getShortcutKey("Esc")}>
            {t("commandPalette.shortcuts.close")}
          </CommandShortcutHint>
        </div>
      )}

      <div className="commands">
        {recentCommands.length > 0 && !commandSearch && (
          <div className="command-category">
            <div className="command-category-title">
              {t("commandPalette.recents")}
              <div
                className="icon"
                style={{
                  marginLeft: "6px",
                }}
              >
                {historyCommandIcon}
              </div>
            </div>
            {recentCommands.map((command) => (
              <CommandItem
                key={getCommandId(command)}
                command={command}
                isSelected={isSameCommand(command, currentCommand)}
                onClick={(event) => executeCommand(command, event)}
                disabled={!isCommandAvailable(command)}
                onMouseMove={() => setCurrentCommand(command)}
                showShortcut={app.editorInterface.formFactor !== "phone"}
                appState={uiAppState}
              />
            ))}
          </div>
        )}

        {Object.keys(commandsByCategory).length > 0 ? (
          Object.keys(commandsByCategory).map((category, idx) => {
            return (
              <div className="command-category" key={category}>
                <div className="command-category-title">{category}</div>
                {commandsByCategory[category].map((command) => (
                  <CommandItem
                    key={getCommandId(command)}
                    command={command}
                    isSelected={isSameCommand(command, currentCommand)}
                    onClick={(event) => executeCommand(command, event)}
                    onMouseMove={() => setCurrentCommand(command)}
                    showShortcut={app.editorInterface.formFactor !== "phone"}
                    appState={uiAppState}
                    size={
                      category === DEFAULT_CATEGORIES.library
                        ? "large"
                        : "small"
                    }
                  />
                ))}
              </div>
            );
          })
        ) : allCommands ? (
          <div className="no-match">
            <div className="icon">{searchIcon}</div>{" "}
            {t("commandPalette.search.noMatch")}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

const CommandItem = ({
  command,
  isSelected,
  disabled,
  onMouseMove,
  onClick,
  showShortcut,
  appState,
  size = "small",
}: {
  command: CommandPaletteItem;
  isSelected: boolean;
  disabled?: boolean;
  onMouseMove: () => void;
  onClick: (event: React.MouseEvent) => void;
  showShortcut: boolean;
  appState: UIAppState;
  size?: "small" | "large";
}) => {
  const noop = () => {};

  return (
    <div
      className={clsx("command-item", {
        "item-selected": isSelected,
        "item-disabled": disabled,
        "command-item-large": size === "large",
      })}
      ref={(ref) => {
        if (isSelected && !disabled) {
          ref?.scrollIntoView?.({
            block: "nearest",
          });
        }
      }}
      onClick={disabled ? noop : onClick}
      onMouseMove={disabled ? noop : onMouseMove}
      title={disabled ? t("commandPalette.itemNotAvailable") : ""}
    >
      <div className="name">
        {command.icon && (
          <InlineIcon
            className="icon"
            size="var(--icon-size, 1rem)"
            icon={
              typeof command.icon === "function"
                ? command.icon(appState, [])
                : command.icon
            }
          />
        )}
        <Ellipsify>{command.label}</Ellipsify>
      </div>
      {showShortcut && command.shortcut && (
        <CommandShortcutHint shortcut={command.shortcut} />
      )}
    </div>
  );
};
