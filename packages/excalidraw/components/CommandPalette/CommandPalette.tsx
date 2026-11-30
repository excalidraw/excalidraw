import clsx from "clsx";
import fuzzy from "fuzzy";
import { useEffect, useRef, useMemo, useState } from "react";

import {
  DEFAULT_SIDEBAR,
  EVENT,
  KEYS,
  arrayToMap,
  isWritableElement,
} from "@excalidraw/common";

import type { MarkRequired } from "@excalidraw/common/utility-types";

import { getShortcutKey } from "../../shortcut";

import { getShortcutFromShortcutName } from "../../actions/shortcuts";
import { trackEvent } from "../../analytics";

import { deburr } from "../../deburr";
import { atom, useAtom, editorJotaiStore } from "../../editor-jotai";
import { t } from "../../i18n";
import { useApp, useExcalidrawActionManager } from "../App.context";
import { Dialog } from "../Dialog";
import { InlineIcon } from "../../ui/InlineIcon";
import { TextField } from "../../ui/TextField";
import { getSelectedElements } from "../../scene";
import {
  LockedIcon,
  UnlockedIcon,
  searchIcon,
  boltIcon,
  bucketFillIcon,
  ExportImageIcon,
  mermaidLogoIcon,
  brainIconThin,
  LibraryIcon,
  historyCommandIcon,
} from "../icons";

import { TOOLS, getToolLetter } from "../Tools";
import {
  canChangeBackgroundColor,
  canChangeStrokeColor,
  useCommands,
  useEditorInterface,
  useEditorProps,
  useEditorState,
  useElementsGetter,
  useInsertElements,
  useSetEditorState,
  useTool,
} from "../../headless";
import { useStableCallback } from "../../hooks/useStableCallback";
import { activeConfirmDialogAtom } from "../ActiveConfirmDialog";
import { useStable } from "../../hooks/useStable";

import { Ellipsify } from "../../ui/Ellipsify";

import {
  distributeLibraryItemsOnSquareGrid,
  libraryItemsAtom,
} from "../../data/library";

import {
  useLibraryCache,
  useLibraryItemSvg,
} from "../../hooks/useLibraryItemSvg";

import * as defaultItems from "./defaultCommandPaletteItems";
import "./CommandPalette.scss";

import { DEFAULT_CATEGORIES } from "./categories";

import type { CommandPaletteItem } from "./types";
import type { ToolbarToolType } from "../Tools";
import type { AppProps, AppState, LibraryItem, UIAppState } from "../../types";
import type { ShortcutName } from "../../actions/shortcuts";
import type { ActionName, BuiltinActionName } from "../../actions/types";

/**
 * A palette item, internally. Items made from actions carry the action's
 * name, and their availability is the command's (`useCommands().isEnabled`):
 * the palette never calls action predicates itself.
 */
type PaletteItem = CommandPaletteItem & { actionName?: ActionName };

/** how many recently used commands are remembered */
const RECENT_COMMANDS_LIMIT = 5;
/** how many of them are offered at most */
const RECENT_COMMANDS_SHOWN = 3;

/** ids of recently used commands, the most recent first */
const recentPaletteItemIdsAtom = atom<readonly string[]>([]);

/**
 * Read-only actions offered in view mode, same as in the view mode context
 * menu. They aren't `viewMode: true` actions, as that would also turn on
 * their shortcuts in view mode.
 */
const VIEW_MODE_ACTIONS: ReadonlySet<BuiltinActionName> = new Set([
  "copy",
  "copyAsPng",
  "copyAsSvg",
  "copyText",
  "copyElementLink",
]);

const getCommandId = (command: CommandPaletteItem) =>
  command.id ?? command.label;

const isSameCommand = (
  a: CommandPaletteItem | null,
  b: CommandPaletteItem | null,
) => !!a && !!b && getCommandId(a) === getCommandId(b);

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
  customCommandPaletteItems?: CommandPaletteItem[];
};

export const CommandPalette = Object.assign(
  (props: CommandPaletteProps) => {
    const uiAppState = useEditorState();
    const setAppState = useSetEditorState();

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
  },
  {
    defaultItems,
  },
);

function CommandPaletteInner({
  customCommandPaletteItems,
}: CommandPaletteProps) {
  const uiAppState = useEditorState();
  const setAppState = useSetEditorState();
  const appProps = useEditorProps();
  const commands = useCommands();
  const { getNonDeletedElements } = useElementsGetter();
  const insertElements = useInsertElements();
  const { setActiveTool, toggleLock } = useTool();
  const editorInterface = useEditorInterface();
  // Handed to host callbacks: `CommandPaletteItem#perform` (actionManager)
  // and the deprecated `app` argument of `CommandPaletteItem#predicate`.
  // Remove both in the next major. `app` is also read for the live state
  // (rechecking a command before it runs).
  const app = useApp();
  const actionManager = useExcalidrawActionManager();

  const [recentIds, setRecentIds] = useAtom(recentPaletteItemIdsAtom);
  const [allCommands, setAllCommands] = useState<
    MarkRequired<PaletteItem, "haystack" | "order">[] | null
  >(null);

  const inputRef = useRef<HTMLInputElement>(null);

  const stableDeps = useStable({
    uiAppState,
    customCommandPaletteItems,
    appProps,
  });

  const [libraryItemsData] = useAtom(libraryItemsAtom);
  const libraryCommands: PaletteItem[] = useMemo(() => {
    return (
      libraryItemsData.libraryItems
        ?.filter(
          (libraryItem): libraryItem is MarkRequired<LibraryItem, "name"> =>
            !!libraryItem.name,
        )
        .map((libraryItem) => ({
          id: libraryItem.id,
          label: libraryItem.name,
          icon: (
            <LibraryItemIcon
              id={libraryItem.id}
              elements={libraryItem.elements}
            />
          ),
          category: "Library",
          order: getCategoryOrder("Library"),
          haystack: deburr(libraryItem.name),
          // inserts elements
          viewMode: false,
          perform: () => {
            insertElements(distributeLibraryItemsOnSquareGrid([libraryItem]));
          },
        })) || []
    );
  }, [insertElements, libraryItemsData.libraryItems]);

  useEffect(() => {
    // these props change often and we don't want them to re-run the effect
    // which would renew `allCommands`, cascading down and resetting state.
    //
    // This means that the commands won't update on appState/appProps changes
    // while the command palette is open
    const { uiAppState, customCommandPaletteItems, appProps } = stableDeps;

    let commandsFromActions: PaletteItem[] = [];

    const actionToCommand = (
      name: BuiltinActionName,
      category: string,
      transformer?: (
        command: PaletteItem,
        name: BuiltinActionName,
      ) => PaletteItem,
    ): PaletteItem | null => {
      const meta = commands.getMeta(name);
      if (!meta) {
        return null;
      }
      const command: PaletteItem = {
        id: name,
        label: commands.getLabel(name),
        icon: commands.getIcon(name),
        category,
        shortcut: getShortcutFromShortcutName(name as ShortcutName),
        keywords: [...meta.keywords],
        // availability is the command's (see `isCommandAvailable`)
        actionName: name,
        // same rule as for the action's shortcut: in view mode only actions
        // which opt in can run
        viewMode: meta.viewMode === true || VIEW_MODE_ACTIONS.has(name),
        perform: () => {
          commands.execute(name, undefined, "commandPalette");
        },
      };

      return transformer ? transformer(command, name) : command;
    };

    const actionsToCommands = (
      names: readonly BuiltinActionName[],
      category: string,
      transformer?: (
        command: PaletteItem,
        name: BuiltinActionName,
      ) => PaletteItem,
    ) =>
      names
        .map((name) => actionToCommand(name, category, transformer))
        .filter((command): command is PaletteItem => !!command);

    if (uiAppState) {
      const elementsCommands = actionsToCommands(
        [
          "group",
          "ungroup",
          "cut",
          "copy",
          "deleteSelectedElements",
          "wrapSelectionInFrame",
          "toggleWrap",
          "copyStyles",
          "pasteStyles",
          "bringToFront",
          "bringForward",
          "sendBackward",
          "sendToBack",
          "alignTop",
          "alignBottom",
          "alignLeft",
          "alignRight",
          "alignVerticallyCentered",
          "alignHorizontallyCentered",
          "duplicateSelection",
          "flipHorizontal",
          "flipVertical",
          "zoomToFitSelection",
          "zoomToFitSelectionInViewport",
          "increaseFontSize",
          "decreaseFontSize",
          "toggleLinearEditor",
          "cropEditor",
          "togglePolygon",
          "hyperlink",
          "copyElementLink",
          "linkToElement",
          "distributeHorizontally",
          "distributeVertically",
          "addToLibrary",
          "selectAllElementsInFrame",
          "removeAllElementsFromFrame",
          "wrapTextInContainer",
          "bindText",
          "unbindText",
          "copyText",
        ],
        DEFAULT_CATEGORIES.elements,
        (command, name) => ({
          ...command,
          // without the context menu's selection, "Add to library" is vague
          label:
            name === "addToLibrary"
              ? t("labels.addSelectionToLibrary")
              : command.label,
          // element commands act on the selection, on top of whatever else
          // the action requires (checked as the command's availability)
          predicate: (elements, appState) =>
            getSelectedElements(elements, appState).length > 0,
        }),
      );
      const editorCommands = actionsToCommands(
        [
          "undo",
          "redo",
          "zoomIn",
          "zoomOut",
          "resetZoom",
          "zoomToFit",
          // with nothing selected, "Zoom to selection" fits the whole scene
          // and, unlike "Zoom to fit all elements", also zooms in past 100%
          "zoomToFitSelection",
          "zenMode",
          "viewMode",
          "gridMode",
          "minimap",
          "objectsSnapMode",
          "showHints",
          "toggleShortcuts",
          "selectAll",
          "toggleElementLock",
          "unlockAllElements",
          "stats",
        ],
        DEFAULT_CATEGORIES.editor,
        (command, name) =>
          name === "zoomToFitSelection"
            ? {
                ...command,
                // a command of its own, next to the "Zoom to selection" one
                // which needs a selection
                id: "zoomToFitEnlarge",
                label: t("labels.zoomToFitEnlarge"),
                // on top of the action's own availability
                predicate: (elements, appState) =>
                  getSelectedElements(elements, appState).length === 0,
              }
            : command,
      );

      const exportCommands = actionsToCommands(
        [
          "loadScene",
          "saveToActiveFile",
          "saveFileToDisk",
          "copyAsPng",
          "copyAsSvg",
        ],
        DEFAULT_CATEGORIES.export,
      );

      commandsFromActions = [
        ...elementsCommands,
        ...editorCommands,
        {
          id: "clearCanvas",
          label: commands.getLabel("clearCanvas"),
          icon: commands.getIcon("clearCanvas"),
          shortcut: getShortcutFromShortcutName("clearCanvas"),
          category: DEFAULT_CATEGORIES.editor,
          keywords: ["delete", "destroy"],
          viewMode: false,
          perform: () => {
            editorJotaiStore.set(activeConfirmDialogAtom, "clearCanvas");
          },
        },
        {
          label: t("buttons.exportImage"),
          category: DEFAULT_CATEGORIES.export,
          icon: ExportImageIcon,
          shortcut: getShortcutFromShortcutName("imageExport"),
          keywords: [
            "export",
            "image",
            "png",
            "jpeg",
            "svg",
            "clipboard",
            "picture",
          ],
          perform: () => {
            setAppState({ openDialog: { name: "imageExport" } });
          },
        },
        ...exportCommands,
      ];

      const additionalCommands: PaletteItem[] = [
        ...actionsToCommands(["toggleTheme"], DEFAULT_CATEGORIES.app),
        {
          label: t("toolBar.library"),
          category: DEFAULT_CATEGORIES.app,
          icon: LibraryIcon,
          viewMode: false,
          perform: () => {
            // close only when the library itself is showing, otherwise
            // switch to it (from another tab or sidebar)
            setAppState((state) => ({
              openSidebar:
                state.openSidebar?.name === DEFAULT_SIDEBAR.name &&
                state.openSidebar.tab === DEFAULT_SIDEBAR.defaultTab
                  ? null
                  : {
                      name: DEFAULT_SIDEBAR.name,
                      tab: DEFAULT_SIDEBAR.defaultTab,
                    },
            }));
          },
        },
        {
          label: t("search.title"),
          category: DEFAULT_CATEGORIES.app,
          icon: searchIcon,
          viewMode: true,
          perform: () => {
            commands.execute("searchMenu", undefined, "api");
          },
        },
        {
          label: t("labels.shapeSwitch"),
          category: DEFAULT_CATEGORIES.elements,
          icon: boltIcon,
          viewMode: false,
          actionName: "toggleShapeSwitch",
          perform: () => {
            commands.execute("toggleShapeSwitch", undefined, "api");
          },
        },
        {
          label: t("labels.changeStroke"),
          keywords: ["color", "outline"],
          category: DEFAULT_CATEGORIES.elements,
          icon: bucketFillIcon,
          viewMode: false,
          predicate: (elements, appState) => {
            const selectedElements = getSelectedElements(elements, appState);
            return (
              selectedElements.length > 0 &&
              canChangeStrokeColor(appState, selectedElements)
            );
          },
          perform: () => {
            setAppState((prevState) => ({
              openPopup: "elementStroke",
            }));
          },
        },
        {
          label: t("labels.changeBackground"),
          keywords: ["color", "fill"],
          icon: bucketFillIcon,
          category: DEFAULT_CATEGORIES.elements,
          viewMode: false,
          predicate: (elements, appState) => {
            const selectedElements = getSelectedElements(elements, appState);
            return (
              selectedElements.length > 0 &&
              canChangeBackgroundColor(
                appState,
                selectedElements,
                arrayToMap(elements),
              )
            );
          },
          perform: () => {
            setAppState((prevState) => ({
              openPopup: "elementBackground",
            }));
          },
        },
        {
          label: t("labels.canvasBackground"),
          keywords: ["color"],
          icon: bucketFillIcon,
          category: DEFAULT_CATEGORIES.editor,
          viewMode: false,
          perform: () => {
            setAppState((prevState) => ({
              openMenu: prevState.openMenu === "canvas" ? null : "canvas",
              openPopup: "canvasBackground",
            }));
          },
        },
        ...(Object.keys(TOOLS) as ToolbarToolType[]).reduce(
          (acc: PaletteItem[], value) => {
            const config = TOOLS[value];

            if (
              appProps.UIOptions.tools?.[
                value as Extract<
                  typeof value,
                  keyof AppProps["UIOptions"]["tools"]
                >
              ] === false
            ) {
              return acc;
            }

            const shortcut = getToolLetter(value) || config.numericKey;

            const command: PaletteItem = {
              label: t(`toolBar.${value}`),
              category: DEFAULT_CATEGORIES.tools,
              shortcut,
              icon: config.icon,
              keywords: ["toolbar"],
              viewMode: false,
              perform: () => {
                setActiveTool({ type: value }, { toggle: false });
              },
            };

            acc.push(command);

            return acc;
          },
          [],
        ),
        {
          label: t("toolBar.lock"),
          category: DEFAULT_CATEGORIES.tools,
          icon: uiAppState.activeTool.locked ? LockedIcon : UnlockedIcon,
          shortcut: KEYS.Q.toLocaleUpperCase(),
          viewMode: false,
          perform: () => {
            toggleLock();
          },
        },
        {
          label: `${t("labels.textToDiagram")}...`,
          category: DEFAULT_CATEGORIES.tools,
          icon: brainIconThin,
          viewMode: false,
          predicate: appProps.aiEnabled,
          perform: () => {
            setAppState((state) => ({
              ...state,
              openDialog: {
                name: "ttd",
                tab: "text-to-diagram",
              },
            }));
          },
        },
        {
          label: `${t("toolBar.mermaidToExcalidraw")}...`,
          category: DEFAULT_CATEGORIES.tools,
          icon: mermaidLogoIcon,
          viewMode: false,
          predicate: appProps.aiEnabled,
          perform: () => {
            setAppState((state) => ({
              ...state,
              openDialog: {
                name: "ttd",
                tab: "mermaid",
              },
            }));
          },
        },
        // {
        //   label: `${t("toolBar.magicframe")}...`,
        //   category: DEFAULT_CATEGORIES.tools,
        //   icon: MagicIconThin,
        //   viewMode: false,
        //   predicate: appProps.aiEnabled,
        //   perform: () => {
        //     app.onMagicframeToolSelect();
        //   },
        // },
      ];

      const allCommands = [
        ...commandsFromActions,
        ...additionalCommands,
        ...(customCommandPaletteItems || []),
      ].map((command) => {
        return {
          ...command,
          icon: command.icon || boltIcon,
          order: command.order ?? getCategoryOrder(command.category),
          haystack: `${deburr(command.label.toLocaleLowerCase())} ${
            command.keywords?.join(" ") || ""
          }`,
        };
      });

      setAllCommands(allCommands);
    }
  }, [
    stableDeps,
    commands,
    setActiveTool,
    toggleLock,
    setAllCommands,
    setAppState,
  ]);

  const [commandSearch, setCommandSearch] = useState("");
  const lastCommandSearchRef = useRef(commandSearch);
  const [currentCommand, setCurrentCommand] = useState<PaletteItem | null>(
    null,
  );
  const [commandsByCategory, setCommandsByCategory] = useState<
    Record<string, PaletteItem[]>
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
    (command: PaletteItem, appState: UIAppState | AppState = uiAppState) => {
      if (command.viewMode === false && appState.viewModeEnabled) {
        return false;
      }

      // checked against the live state, whatever `appState` is
      if (command.actionName && !commands.isEnabled(command.actionName)) {
        return false;
      }

      return typeof command.predicate === "function"
        ? command.predicate(
            getNonDeletedElements(),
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
    const items: PaletteItem[] = [...(allCommands ?? []), ...libraryCommands];
    const remembered = recentIds
      .map((id) => items.find((command) => getCommandId(command) === id))
      .filter((command): command is PaletteItem => !!command);
    const available = remembered
      .filter((command) => isCommandAvailable(command))
      .slice(0, RECENT_COMMANDS_SHOWN);

    return available.length ? available : remembered.slice(0, 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see availabilityKey
  }, [
    recentIds,
    allCommands,
    libraryCommands,
    isCommandAvailable,
    availabilityKey,
  ]);

  const executeCommand = (
    command: PaletteItem,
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

    const getNextCommandsByCategory = (items: PaletteItem[]) => {
      const nextCommandsByCategory: Record<string, PaletteItem[]> = {};
      for (const command of items) {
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

    let matchingCommands =
      commandSearch?.length > 1
        ? [
            ...allCommands
              .filter((command) => isCommandAvailable(command))
              .sort((a, b) => a.order - b.order),
            ...libraryCommands.filter((command) => isCommandAvailable(command)),
          ]
        : allCommands
            .filter((command) => isCommandAvailable(command))
            .sort((a, b) => a.order - b.order);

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
    libraryCommands,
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

      {editorInterface.formFactor !== "phone" && (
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
                showShortcut={editorInterface.formFactor !== "phone"}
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
                    showShortcut={editorInterface.formFactor !== "phone"}
                    appState={uiAppState}
                    size={category === "Library" ? "large" : "small"}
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
const LibraryItemIcon = ({
  id,
  elements,
}: {
  id: LibraryItem["id"] | null;
  elements: LibraryItem["elements"] | undefined;
}) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const { svgCache } = useLibraryCache();

  useLibraryItemSvg(id, elements, svgCache, ref);

  return <div className="library-item-icon" ref={ref} />;
};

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
