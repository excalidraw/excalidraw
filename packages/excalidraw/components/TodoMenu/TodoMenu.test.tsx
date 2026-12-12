import React from "react";

import { DEFAULT_SIDEBAR, TODO_SIDEBAR_TAB } from "@excalidraw/common";
import { newElementWith } from "@excalidraw/element";

import type { ExcalidrawTextElement } from "@excalidraw/element/types";

import { Excalidraw } from "../../index";
import { API } from "../../tests/helpers/api";
import { fireEvent, render, screen, waitFor } from "../../tests/test-utils";

const { h } = window;

describe("TodoMenu", () => {
  beforeEach(async () => {
    await render(
      <Excalidraw
        initialData={{
          appState: {
            openSidebar: {
              name: DEFAULT_SIDEBAR.name,
              tab: TODO_SIDEBAR_TAB,
            },
          },
        }}
      />,
    );
  });

  const setTodos = () => {
    const active = API.createElement({
      type: "text",
      text: "[ ] Write spec",
    });
    const completed = API.createElement({
      type: "text",
      text: "[x] Ship release",
    });
    const ordinary = API.createElement({
      type: "text",
      text: "A plain canvas note",
    });
    API.setElements([active, completed, ordinary]);
    return { active, completed, ordinary };
  };

  it("lists only canvas texts that start with a todo marker", async () => {
    setTodos();

    expect(
      await screen.findByRole("checkbox", { name: "Write spec" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Ship release" }),
    ).toBeChecked();
    expect(screen.queryByText("A plain canvas note")).not.toBeInTheDocument();
    expect(screen.getByText("1 remaining")).toBeInTheDocument();
  });

  it("updates the canvas text when a task is toggled", async () => {
    const { active } = setTodos();
    const checkbox = await screen.findByRole("checkbox", {
      name: "Write spec",
    });

    fireEvent.click(checkbox);

    await waitFor(() => {
      const element = API.getElement(active) as ExcalidrawTextElement;
      expect(element.originalText).toBe("[x] Write spec");
      expect(element.text).toBe("[x] Write spec");
    });
    expect(screen.getByRole("checkbox", { name: "Write spec" })).toBeChecked();
  });

  it("filters active and completed tasks", async () => {
    setTodos();
    await screen.findByRole("checkbox", { name: "Write spec" });

    fireEvent.click(screen.getByRole("button", { name: "Completed" }));
    expect(screen.queryByRole("checkbox", { name: "Write spec" })).toBeNull();
    expect(
      screen.getByRole("checkbox", { name: "Ship release" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Active" }));
    expect(
      screen.getByRole("checkbox", { name: "Write spec" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Ship release" })).toBeNull();
  });

  it("adds a new task as a canvas text element", async () => {
    setTodos();

    fireEvent.change(screen.getByLabelText("Add a task"), {
      target: { value: "Review diagrams" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));

    await waitFor(() => {
      expect(
        h.elements.some(
          (element) =>
            element.type === "text" &&
            element.originalText === "[ ] Review diagrams",
        ),
      ).toBe(true);
    });
    expect(
      await screen.findByRole("checkbox", { name: "Review diagrams" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Add a task")).toHaveValue("");
  });

  it("selects and navigates to the canvas element", async () => {
    const { active } = setTodos();

    fireEvent.click(await screen.findByRole("button", { name: "Write spec" }));

    expect(h.state.selectedElementIds).toEqual({ [active.id]: true });
  });

  it("deletes a task through a single undoable scene update", async () => {
    const { active } = setTodos();

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete task Write spec" }),
    );

    await waitFor(() => {
      expect(API.getElement(active).isDeleted).toBe(true);
      expect(API.getUndoStack()).toHaveLength(1);
    });
    expect(screen.queryByRole("checkbox", { name: "Write spec" })).toBeNull();
  });

  it("deletes the container together with a bound todo label", async () => {
    const rectangle = API.createElement({ type: "rectangle" });
    const label = API.createElement({
      type: "text",
      text: "[ ] Bound task",
      containerId: rectangle.id,
    });
    const container = newElementWith(rectangle, {
      boundElements: [{ type: "text", id: label.id }],
    });
    API.setElements([container, label]);

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete task Bound task" }),
    );

    await waitFor(() => {
      expect(API.getElement(container).isDeleted).toBe(true);
      expect(API.getElement(label).isDeleted).toBe(true);
    });
  });
});
