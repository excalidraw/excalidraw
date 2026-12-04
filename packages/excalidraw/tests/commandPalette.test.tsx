import React from "react";
import { vi } from "vitest";

import { THEME } from "@excalidraw/common";

import { CommandPalette, Excalidraw } from "../index";

import { API } from "./helpers/api";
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

const getPalette = () =>
  document.querySelector(".command-palette-dialog") as HTMLElement;

const openPalette = () =>
  act(() => {
    API.setAppState({ openDialog: { name: "commandPalette" } });
  });

const getCommandItem = (label: string) =>
  Array.from(document.querySelectorAll<HTMLElement>(".command-item")).find(
    (item) => item.querySelector(".name")?.textContent === label,
  );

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
    openPalette();

    // needs a multi-element selection
    expect(queryByText(getPalette(), "Group selection")).toBeNull();
    expect(queryByText(getPalette(), "Align top")).toBeNull();
    // no predicate
    expect(queryByText(getPalette(), "Select all")).not.toBeNull();
  });

  it("lists selection-dependent action commands with a selection", async () => {
    await renderWithPalette();
    selectTwoRectangles();
    openPalette();

    expect(queryByText(getPalette(), "Group selection")).not.toBeNull();
    expect(queryByText(getPalette(), "Align top")).not.toBeNull();
  });

  // action predicates get all elements, deleted ones included
  // (`ActionManager#isActionEnabled`): those must not make a command available
  it("doesn't count deleted elements in action commands' predicates", async () => {
    await renderWithPalette();
    const rect = API.createElement({ type: "rectangle", locked: true });
    API.setElements([rect]);
    openPalette();

    expect(queryByText(getPalette(), "Unlock all")).not.toBeNull();

    act(() => {
      API.setAppState({ openDialog: null });
    });
    API.setElements([{ ...rect, isDeleted: true }]);
    openPalette();

    expect(queryByText(getPalette(), "Unlock all")).toBeNull();
  });

  it("executes action commands", async () => {
    await renderWithPalette();
    selectTwoRectangles();
    openPalette();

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
    openPalette();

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
    openPalette();

    fireEvent.click(queryByText(getPalette(), "Host command")!);

    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1));
    expect(perform.mock.calls[0][0].actionManager.actions.group).toBeDefined();
  });

  it("keeps a command as last used when its label changes", async () => {
    await renderWithPalette();
    expect(h.state.theme).toBe(THEME.LIGHT);

    openPalette();
    await waitFor(() => expect(getCommandItem("Dark mode")).toBeDefined());
    fireEvent.click(getCommandItem("Dark mode")!);
    await waitFor(() => expect(h.state.theme).toBe(THEME.DARK));

    openPalette();
    await waitFor(() => expect(getRecentItems()).toEqual(["Light mode"]));
  });
});
