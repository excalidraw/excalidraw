import React from "react";

import { CLASSES, THEME } from "@excalidraw/common";

import type { NonDeletedExcalidrawElement } from "@excalidraw/element/types";

import { Excalidraw, StylesPanel } from "../index";

import { API } from "./helpers/api";
import { act, fireEvent, render, waitFor } from "./test-utils";

import type { ExcalidrawProps } from "../types";

const { h } = window;

const PANEL = `.${CLASSES.SHAPE_ACTIONS_MENU}`;
const REMOVED: ExcalidrawProps["ui"] = { disabled: { stylesPanel: true } };

const createRectangle = () =>
  API.createElement({ type: "rectangle", width: 100, height: 100 });

const select = () =>
  act(() =>
    API.setSelectedElements([h.elements[0]] as NonDeletedExcalidrawElement[]),
  );

const setFormFactor = async (formFactor: "tablet" | "phone") => {
  fireEvent.resize(window);
  await waitFor(() =>
    expect(h.app.editorInterface.formFactor).toBe(formFactor),
  );
};

describe("ui.disabled.stylesPanel", () => {
  it("removes the built-in styles panel and keeps the rest of the UI", async () => {
    const { container } = await render(
      <Excalidraw
        ui={REMOVED}
        initialData={{ elements: [createRectangle()] }}
      />,
    );
    select();

    expect(container.querySelector(PANEL)).toBe(null);
    expect(container.querySelector(".main-menu-trigger")).not.toBe(null);
  });

  it("renders the built-in styles panel otherwise", async () => {
    const { container } = await render(
      <Excalidraw initialData={{ elements: [createRectangle()] }} />,
    );
    select();

    expect(container.querySelector(PANEL)).not.toBe(null);
  });

  it("keeps undo and redo in the bottom bar on phones", async () => {
    const { container } = await render(
      <Excalidraw
        ui={REMOVED}
        UIOptions={{ getFormFactor: () => "phone" }}
        initialData={{ elements: [createRectangle()] }}
      />,
    );
    await setFormFactor("phone");
    select();

    const bar = container.querySelector(".mobile-shape-actions")!;
    expect(bar.querySelector("[data-testid='button-undo']")).not.toBe(null);
    expect(bar.querySelector("[data-testid='button-redo']")).not.toBe(null);
    expect(bar.querySelectorAll(".compact-action-item").length).toBe(2);
  });

  it("stops keeping room for the panel", async () => {
    await render(<Excalidraw ui={REMOVED} />);

    expect(h.app.text.getTextSidePanels()).toEqual(["stats"]);
    expect(
      h.app.viewport.getOffsets({ padding: 0, reserve: { stylesPanel: true } })
        .left,
    ).toBe(0);
  });

  it("keeps room for the built-in panel", async () => {
    await render(<Excalidraw />);

    expect(h.app.text.getTextSidePanels()).toEqual(["stats", "stylesPanel"]);
    expect(
      h.app.viewport.getOffsets({ padding: 0, reserve: { stylesPanel: true } })
        .left,
    ).toBeGreaterThan(0);
  });
});

describe("<StylesPanel />", () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
  });

  const renderDocked = (props?: Partial<ExcalidrawProps>) =>
    render(
      <Excalidraw
        ui={REMOVED}
        initialData={{ elements: [createRectangle()] }}
        {...props}
      >
        <StylesPanel container={host} />
      </Excalidraw>,
    );

  it("renders into the host's element, and nothing when there's nothing to style", async () => {
    const { container } = await renderDocked();

    expect(host.childElementCount).toBe(0);

    select();
    expect(host.querySelector(PANEL)).not.toBe(null);
    expect(host.querySelector("[data-testid='strokeWidth-bold']")).not.toBe(
      null,
    );
    expect(container.querySelector(PANEL)).toBe(null);

    act(() => API.setSelectedElements([]));
    expect(host.childElementCount).toBe(0);
  });

  it("shows for a drawing tool, as the built-in panel does", async () => {
    await renderDocked();

    act(() => h.app.setActiveTool({ type: "rectangle" }));
    expect(host.querySelector(PANEL)).not.toBe(null);
  });

  it("changes the selected elements", async () => {
    await renderDocked();
    select();

    fireEvent.click(host.querySelector("[data-testid='strokeWidth-bold']")!);
    expect(h.elements[0].strokeWidth).toBe(4);
    // and shows the change
    expect(
      host.querySelector<HTMLInputElement>("[data-testid='strokeWidth-bold']")!
        .checked,
    ).toBe(true);
  });

  it("carries the editor's styles and theme", async () => {
    await renderDocked({ theme: THEME.DARK });
    select();

    expect(host.firstElementChild!.classList.contains("excalidraw")).toBe(true);
    expect(host.firstElementChild!.classList.contains("theme--dark")).toBe(
      true,
    );
  });

  it.each(["tablet", "phone"] as const)(
    "is the full panel on a %s",
    async (formFactor) => {
      await renderDocked({ UIOptions: { getFormFactor: () => formFactor } });
      await setFormFactor(formFactor);
      select();

      // section headings and all of a property's options, which the compact
      // and mobile panels leave out or fold into popups
      expect(
        [...host.querySelectorAll("h3")].map((heading) => heading.textContent),
      ).toEqual(["Stroke", "Background"]);
      expect(host.querySelector("[data-testid='strokeWidth-bold']")).not.toBe(
        null,
      );
      expect(host.querySelector(".compact-action-item")).toBe(null);
    },
  );

  it("renders nothing while its container isn't there yet", async () => {
    const { container } = await render(
      <Excalidraw ui={REMOVED} initialData={{ elements: [createRectangle()] }}>
        <StylesPanel container={null} />
      </Excalidraw>,
    );
    select();

    expect(container.querySelector(PANEL)).toBe(null);
    expect(document.querySelector(PANEL)).toBe(null);
  });

  it("renders in place without a container", async () => {
    const { container } = await render(
      <Excalidraw ui={REMOVED} initialData={{ elements: [createRectangle()] }}>
        <StylesPanel />
      </Excalidraw>,
    );
    select();

    expect(container.querySelectorAll(PANEL).length).toBe(1);
    expect(container.querySelector(".excalidraw-styles-panel")).not.toBe(null);
  });
});
