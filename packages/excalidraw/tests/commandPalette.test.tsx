import React from "react";

import { THEME } from "@excalidraw/common";

import { CommandPalette, Excalidraw } from "../index";

import { API } from "./helpers/api";
import { act, fireEvent, render, waitFor } from "./test-utils";

const { h } = window;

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

describe("command palette", () => {
  it("keeps a command as last used when its label changes", async () => {
    await render(
      <Excalidraw>
        <CommandPalette />
      </Excalidraw>,
    );
    expect(h.state.theme).toBe(THEME.LIGHT);

    await openCommandPalette();
    await waitFor(() => expect(getCommandItem("Dark mode")).toBeDefined());
    fireEvent.click(getCommandItem("Dark mode")!);
    await waitFor(() => expect(h.state.theme).toBe(THEME.DARK));

    await openCommandPalette();
    await waitFor(() => expect(getRecentItems()).toEqual(["Light mode"]));
  });
});
