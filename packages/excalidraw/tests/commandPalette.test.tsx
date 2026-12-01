import React from "react";
import { vi } from "vitest";

import {
  CANVAS_SEARCH_TAB,
  DEFAULT_SIDEBAR,
  KEYS,
  THEME,
} from "@excalidraw/common";

import { CommandPalette, Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import {
  act,
  fireEvent,
  queryByText,
  render,
  unmountComponent,
  waitFor,
} from "./test-utils";

import type { CommandPaletteItem } from "../components/CommandPalette/types";

unmountComponent();

const { h } = window;

const { fileOpen } = vi.hoisted(() => ({ fileOpen: vi.fn() }));
vi.mock("../data/filesystem", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../data/filesystem")>()),
  fileOpen,
}));

const confirmOverwrite = async () => {
  await waitFor(() =>
    expect(document.querySelector(".OverwriteConfirm")).not.toBeNull(),
  );
  fireEvent.click(
    document.querySelector(".OverwriteConfirm__Description button")!,
  );
};

const getPalette = () =>
  document.querySelector(".command-palette-dialog") as HTMLElement;

const openCommandPalette = async () => {
  act(() => {
    API.setAppState({ openDialog: { name: "commandPalette" } });
  });
  await waitFor(() =>
    expect(document.querySelector(".command-palette-dialog")).not.toBeNull(),
  );
};

const getCommandItem = (label: string) =>
  Array.from(document.querySelectorAll<HTMLElement>(".command-item")).find(
    (item) => item.querySelector(".name")?.textContent === label,
  );

const getCommandNames = () =>
  Array.from(document.querySelectorAll(".command-item .name")).map(
    (name) => name.textContent,
  );

const runCommand = async (label: string) => {
  await waitFor(() => expect(getCommandItem(label)).toBeDefined());
  fireEvent.click(getCommandItem(label)!);
};

const getRecentItems = () => {
  const recents = Array.from(
    document.querySelectorAll(".commands .command-category"),
  ).find(
    (category) =>
      category.querySelector(".command-category-title")?.textContent ===
      "Recently used",
  );
  return Array.from(recents?.querySelectorAll(".command-item") ?? []).map(
    (item) => item.querySelector(".name")?.textContent,
  );
};

const renderWithPalette = async (items: CommandPaletteItem[] = []) => {
  await render(
    <Excalidraw>
      <CommandPalette customCommandPaletteItems={items} />
    </Excalidraw>,
  );
};

const selectTwoRectangles = () => {
  const rect1 = API.createElement({ type: "rectangle", x: 0, y: 0 });
  const rect2 = API.createElement({ type: "rectangle", x: 100, y: 0 });
  API.setElements([rect1, rect2]);
  API.setSelectedElements([rect1, rect2]);
};

describe("CommandPalette", () => {
  it("gates action commands by the action's predicate", async () => {
    await renderWithPalette();
    await openCommandPalette();

    // needs a multi-element selection
    expect(queryByText(getPalette(), "Group selection")).toBeNull();
    expect(queryByText(getPalette(), "Align top")).toBeNull();
    // no predicate
    expect(queryByText(getPalette(), "Select all")).not.toBeNull();
  });

  it("lists selection-dependent action commands with a selection", async () => {
    await renderWithPalette();
    selectTwoRectangles();
    await openCommandPalette();

    expect(queryByText(getPalette(), "Group selection")).not.toBeNull();
    expect(queryByText(getPalette(), "Align top")).not.toBeNull();
  });

  // action predicates get all elements, deleted ones included
  // (`ActionManager#isActionEnabled`): those must not make a command available
  it("doesn't count deleted elements in action commands' predicates", async () => {
    await renderWithPalette();
    const rect = API.createElement({ type: "rectangle", locked: true });
    API.setElements([rect]);
    await openCommandPalette();

    expect(queryByText(getPalette(), "Unlock all")).not.toBeNull();

    act(() => {
      API.setAppState({ openDialog: null });
    });
    API.setElements([{ ...rect, isDeleted: true }]);
    await openCommandPalette();

    expect(queryByText(getPalette(), "Unlock all")).toBeNull();
  });

  it("executes action commands", async () => {
    await renderWithPalette();
    selectTwoRectangles();
    await openCommandPalette();

    fireEvent.click(queryByText(getPalette(), "Group selection")!);

    await waitFor(() => {
      expect(h.elements.every((element) => element.groupIds.length === 1)).toBe(
        true,
      );
    });
    expect(h.state.openDialog).toBeNull();
  });

  it("calls host predicates with the (deprecated) app argument", async () => {
    const shownPredicate = vi.fn(() => true);
    const hiddenPredicate = vi.fn(() => false);

    await renderWithPalette([
      {
        label: "Host shown",
        category: "Host",
        predicate: shownPredicate,
        perform: () => {},
      },
      {
        label: "Host hidden",
        category: "Host",
        predicate: hiddenPredicate,
        perform: () => {},
      },
    ]);
    await openCommandPalette();

    expect(queryByText(getPalette(), "Host shown")).not.toBeNull();
    expect(queryByText(getPalette(), "Host hidden")).toBeNull();

    const [elements, appState, appProps, app] = shownPredicate.mock
      .calls[0] as unknown as Parameters<
      Extract<CommandPaletteItem["predicate"], Function>
    >;
    expect(Array.isArray(elements)).toBe(true);
    expect(appState.openDialog).toEqual({ name: "commandPalette" });
    expect(appProps).toBeDefined();
    expect(app.scene).toBeDefined();
  });

  it("hands host commands the action manager", async () => {
    const perform = vi.fn();

    await renderWithPalette([
      { label: "Host command", category: "Host", perform },
    ]);
    await openCommandPalette();

    fireEvent.click(queryByText(getPalette(), "Host command")!);

    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1));
    expect(perform.mock.calls[0][0].actionManager.actions.group).toBeDefined();
  });

  it("keeps a command as last used when its label changes", async () => {
    await renderWithPalette();
    expect(h.state.theme).toBe(THEME.LIGHT);

    await openCommandPalette();
    await waitFor(() => expect(getCommandItem("Dark mode")).toBeDefined());
    fireEvent.click(getCommandItem("Dark mode")!);
    await waitFor(() => expect(h.state.theme).toBe(THEME.DARK));

    await openCommandPalette();
    await waitFor(() => expect(getRecentItems()[0]).toBe("Light mode"));
  });

  it("opens the library when another sidebar tab is open", async () => {
    await render(
      <Excalidraw>
        <CommandPalette />
      </Excalidraw>,
    );
    API.setAppState({
      openSidebar: { name: DEFAULT_SIDEBAR.name, tab: CANVAS_SEARCH_TAB },
    });

    await openCommandPalette();
    await runCommand("Library");
    await waitFor(() =>
      expect(h.state.openSidebar).toEqual({
        name: DEFAULT_SIDEBAR.name,
        tab: DEFAULT_SIDEBAR.defaultTab,
      }),
    );
  });

  it("re-enables animations when a command throws", async () => {
    await render(
      <Excalidraw>
        <CommandPalette
          customCommandPaletteItems={[
            {
              label: "Throwing command",
              category: "App",
              perform: () => {
                throw new Error("command failed");
              },
            },
          ]}
        />
      </Excalidraw>,
    );

    await openCommandPalette();
    try {
      await runCommand("Throwing command");
    } catch {}
    await waitFor(() => expect(h.state.openDialog).toBe(null));
    await waitFor(() =>
      expect(
        document.body.classList.contains("excalidraw-animations-disabled"),
      ).toBe(false),
    );
  });

  it("lists selection commands only when something is selected", async () => {
    await render(
      <Excalidraw>
        <CommandPalette />
      </Excalidraw>,
    );
    const rectangle = API.createElement({ type: "rectangle" });
    API.setElements([rectangle]);
    const selectionCommands = [
      "Zoom to selection",
      "Zoom to fit in viewport",
      "Switch shape",
    ];

    await openCommandPalette();
    await waitFor(() => expect(getCommandNames()).toContain("Dark mode"));
    for (const label of selectionCommands) {
      expect(getCommandNames()).not.toContain(label);
    }
    // "Zoom to selection" then fits the whole scene, under another name
    const zoomToFitEnlarge = "Zoom to fit all elements (enlarge)";
    expect(getCommandNames()).toContain(zoomToFitEnlarge);

    act(() => {
      API.setAppState({ openDialog: null });
    });
    API.setSelectedElements([rectangle]);
    await openCommandPalette();
    await waitFor(() =>
      expect(getCommandNames()).toEqual(
        expect.arrayContaining(selectionCommands),
      ),
    );
    expect(getCommandNames()).not.toContain(zoomToFitEnlarge);
  });

  it("lists distribute only for 3+ elements without frames", async () => {
    await render(
      <Excalidraw>
        <CommandPalette />
      </Excalidraw>,
    );
    const rectangles = [0, 100, 300].map((x) =>
      API.createElement({ type: "rectangle", x, width: 50, height: 50 }),
    );
    const frame = API.createElement({ type: "frame", x: 500 });
    API.setElements([...rectangles, frame]);
    const distribute = ["Distribute horizontally", "Distribute vertically"];

    API.setSelectedElements(rectangles);
    await openCommandPalette();
    await waitFor(() =>
      expect(getCommandNames()).toEqual(expect.arrayContaining(distribute)),
    );
    act(() => {
      API.setAppState({ openDialog: null });
    });

    for (const selection of [rectangles.slice(0, 2), [...rectangles, frame]]) {
      API.setSelectedElements(selection);
      await openCommandPalette();
      await waitFor(() => expect(getCommandNames()).toContain("Copy"));
      for (const label of distribute) {
        expect(getCommandNames()).not.toContain(label);
      }
      act(() => {
        API.setAppState({ openDialog: null });
      });
    }
  });

  it("lists only read-only selection commands in view mode", async () => {
    await render(
      <Excalidraw>
        <CommandPalette />
      </Excalidraw>,
    );
    const text = API.createElement({ type: "text" });
    API.setElements([text]);
    API.setAppState({ viewModeEnabled: true });
    await waitFor(() => expect(h.state.viewModeEnabled).toBe(true));
    // e.g. a right-click selects the element even in view mode
    API.setSelectedElements([text]);

    await openCommandPalette();
    await waitFor(() =>
      expect(getCommandNames()).toEqual(
        expect.arrayContaining(["Copy", "Copy link to object"]),
      ),
    );
    for (const label of [
      "Delete",
      "Duplicate",
      "Lock",
      "Wrap text in a container",
      "Add selection to library",
    ]) {
      expect(getCommandNames()).not.toContain(label);
    }
  });

  describe("open", () => {
    beforeEach(async () => {
      fileOpen.mockReset();
      // as if the file dialog got cancelled
      fileOpen.mockRejectedValue(
        Object.assign(new Error("cancelled"), { name: "AbortError" }),
      );
      vi.spyOn(console, "warn").mockImplementation(() => {});
      await render(
        <Excalidraw handleKeyboardGlobally>
          <CommandPalette />
        </Excalidraw>,
      );
      API.setElements([API.createElement({ type: "rectangle" })]);
    });

    it("asks before replacing a non-empty canvas", async () => {
      await openCommandPalette();
      await runCommand("Open");
      await waitFor(() =>
        expect(document.querySelector(".OverwriteConfirm")).not.toBeNull(),
      );
      expect(fileOpen).not.toHaveBeenCalled();

      await confirmOverwrite();
      await waitFor(() => expect(fileOpen).toHaveBeenCalledTimes(1));
    });

    it("asks when run by its shortcut too", async () => {
      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyPress("o");
      });
      await waitFor(() =>
        expect(document.querySelector(".OverwriteConfirm")).not.toBeNull(),
      );
      expect(fileOpen).not.toHaveBeenCalled();
    });

    it("doesn't open a file if the editor got into view mode meanwhile", async () => {
      await openCommandPalette();
      await runCommand("Open");
      await waitFor(() =>
        expect(document.querySelector(".OverwriteConfirm")).not.toBeNull(),
      );
      API.setAppState({ viewModeEnabled: true });
      await waitFor(() => expect(h.state.viewModeEnabled).toBe(true));

      await confirmOverwrite();
      await waitFor(() =>
        expect(document.querySelector(".OverwriteConfirm")).toBeNull(),
      );
      expect(fileOpen).not.toHaveBeenCalled();
    });
  });

  it("lists library items only when they can be inserted", async () => {
    await render(
      <Excalidraw
        initialData={{
          libraryItems: [
            {
              id: "libraryItem_id0",
              status: "unpublished",
              elements: [API.createElement({ type: "rectangle" })],
              created: 0,
              name: "Sprocket",
            },
          ],
        }}
      >
        <CommandPalette />
      </Excalidraw>,
    );
    const search = () => {
      fireEvent.change(
        document.querySelector(".command-palette-dialog input")!,
        { target: { value: "sprocket" } },
      );
    };

    await openCommandPalette();
    search();
    await waitFor(() => expect(getCommandNames()).toContain("Sprocket"));
    act(() => {
      API.setAppState({ openDialog: null });
    });

    API.setAppState({ viewModeEnabled: true });
    await waitFor(() => expect(h.state.viewModeEnabled).toBe(true));
    await openCommandPalette();
    search();
    await waitFor(() =>
      expect(document.querySelector(".no-match")).not.toBeNull(),
    );
    expect(getCommandNames()).not.toContain("Sprocket");
  });

  it("doesn't run a command which became unavailable while open", async () => {
    const perform = vi.fn();
    let available = true;
    await render(
      <Excalidraw>
        <CommandPalette
          customCommandPaletteItems={[
            {
              label: "Custom command",
              category: "App",
              predicate: () => available,
              perform,
            },
          ]}
        />
      </Excalidraw>,
    );

    await openCommandPalette();
    await waitFor(() => expect(getCommandItem("Custom command")).toBeDefined());
    // e.g. a collaborator deleted the selected element
    available = false;
    fireEvent.click(getCommandItem("Custom command")!);
    await waitFor(() => expect(h.state.openDialog).toBe(null));
    expect(perform).not.toHaveBeenCalled();
  });

  describe("recently used", () => {
    const closeCommandPalette = () => {
      act(() => {
        API.setAppState({ openDialog: null });
      });
    };

    it("offers the most recent commands which apply to the selection", async () => {
      await render(
        <Excalidraw handleKeyboardGlobally>
          <CommandPalette />
        </Excalidraw>,
      );
      const rectangle = API.createElement({ type: "rectangle" });
      API.setElements([rectangle]);

      await openCommandPalette();
      await runCommand("Toggle grid");
      await waitFor(() => expect(h.state.openDialog).toBe(null));

      API.setSelectedElements([rectangle]);
      await openCommandPalette();
      await runCommand("Flip horizontal");
      await waitFor(() => expect(h.state.openDialog).toBe(null));

      const getSelectedName = () =>
        document.querySelector(".command-item.item-selected .name")
          ?.textContent;

      // most recent first, up to three
      await openCommandPalette();
      await waitFor(() =>
        expect(getRecentItems().slice(0, 2)).toEqual([
          "Flip horizontal",
          "Toggle grid",
        ]),
      );
      expect(getRecentItems().length).toBeLessThanOrEqual(3);
      // listed once only
      expect(
        getCommandNames().filter((name) => name === "Toggle grid"),
      ).toHaveLength(1);

      // arrow keys walk through them and wrap around the whole list
      expect(getSelectedName()).toBe("Flip horizontal");
      Keyboard.keyPress(KEYS.ARROW_DOWN);
      await waitFor(() => expect(getSelectedName()).toBe("Toggle grid"));
      Keyboard.keyPress(KEYS.ARROW_UP);
      await waitFor(() => expect(getSelectedName()).toBe("Flip horizontal"));
      Keyboard.keyPress(KEYS.ARROW_UP);
      await waitFor(() =>
        expect(getSelectedName()).toBe(getCommandNames().at(-1)),
      );
      Keyboard.keyPress(KEYS.ARROW_DOWN);
      await waitFor(() => expect(getSelectedName()).toBe("Flip horizontal"));
      closeCommandPalette();

      // with nothing selected, only those that still apply
      API.setSelectedElements([]);
      await openCommandPalette();
      await waitFor(() => expect(getRecentItems()[0]).toBe("Toggle grid"));
      expect(getRecentItems()).not.toContain("Flip horizontal");
    });

    it("follows a selection change while open", async () => {
      await render(
        <Excalidraw handleKeyboardGlobally>
          <CommandPalette />
        </Excalidraw>,
      );
      const rectangle = API.createElement({ type: "rectangle" });
      API.setElements([rectangle]);

      await openCommandPalette();
      await runCommand("Zen mode");
      await waitFor(() => expect(h.state.openDialog).toBe(null));
      expect(h.state.zenModeEnabled).toBe(true);

      API.setSelectedElements([rectangle]);
      await openCommandPalette();
      await runCommand("Flip horizontal");
      await waitFor(() => expect(h.state.openDialog).toBe(null));

      const getSelectedName = () =>
        document.querySelector(".command-item.item-selected .name")
          ?.textContent;

      const zoomToFitEnlarge = "Zoom to fit all elements (enlarge)";

      await openCommandPalette();
      await waitFor(() => expect(getSelectedName()).toBe("Flip horizontal"));
      expect(getCommandNames()).toContain("Zoom to selection");
      expect(getCommandNames()).not.toContain(zoomToFitEnlarge);

      // e.g. a collaborator deleted the selected element
      API.setSelectedElements([]);
      await waitFor(() => expect(getRecentItems()[0]).toBe("Zen mode"));
      expect(getRecentItems()).not.toContain("Flip horizontal");
      expect(getSelectedName()).toBe("Zen mode");
      expect(getCommandNames()).not.toContain("Zoom to selection");
      expect(getCommandNames()).toContain(zoomToFitEnlarge);

      Keyboard.keyPress(KEYS.ENTER);
      await waitFor(() => expect(h.state.zenModeEnabled).toBe(false));
    });

    it("stays on a recently used library item when the scene changes", async () => {
      await render(
        <Excalidraw
          handleKeyboardGlobally
          initialData={{
            libraryItems: [
              {
                id: "libraryItem_id0",
                status: "unpublished",
                elements: [API.createElement({ type: "rectangle" })],
                created: 0,
                name: "Sprocket",
              },
            ],
          }}
        >
          <CommandPalette />
        </Excalidraw>,
      );

      await openCommandPalette();
      fireEvent.change(
        document.querySelector(".command-palette-dialog input")!,
        { target: { value: "sprocket" } },
      );
      await runCommand("Sprocket");
      await waitFor(() => expect(h.elements.length).toBe(1));
      await openCommandPalette();
      await runCommand("Toggle grid");
      await waitFor(() => expect(h.state.openDialog).toBe(null));
      const { gridModeEnabled } = h.state;

      const getSelectedName = () =>
        document.querySelector(".command-item.item-selected .name")
          ?.textContent;

      await openCommandPalette();
      await waitFor(() =>
        expect(getRecentItems().slice(0, 2)).toEqual([
          "Toggle grid",
          "Sprocket",
        ]),
      );
      Keyboard.keyPress(KEYS.ARROW_DOWN);
      await waitFor(() => expect(getSelectedName()).toBe("Sprocket"));

      // e.g. a collaborator added an element
      API.setElements([...h.elements, API.createElement({ type: "ellipse" })]);
      await waitFor(() => expect(h.elements.length).toBe(2));
      expect(getSelectedName()).toBe("Sprocket");

      Keyboard.keyPress(KEYS.ENTER);
      await waitFor(() => expect(h.elements.length).toBe(3));
      expect(h.state.gridModeEnabled).toBe(gridModeEnabled);
    });

    it("lists the font size commands only for a selection with text", async () => {
      await render(
        <Excalidraw>
          <CommandPalette />
        </Excalidraw>,
      );
      const rectangle = API.createElement({ type: "rectangle" });
      const text = API.createElement({ type: "text" });
      API.setElements([rectangle, text]);
      const fontSize = ["Increase font size", "Decrease font size"];

      API.setSelectedElements([rectangle]);
      await openCommandPalette();
      await waitFor(() => expect(getCommandNames()).toContain("Copy"));
      for (const label of fontSize) {
        expect(getCommandNames()).not.toContain(label);
      }
      closeCommandPalette();

      API.setSelectedElements([rectangle, text]);
      await openCommandPalette();
      await waitFor(() =>
        expect(getCommandNames()).toEqual(expect.arrayContaining(fontSize)),
      );
    });
  });
});
