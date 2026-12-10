import React from "react";

import { actionSetToolbarPosition } from "../actions";
import { restoreAppState } from "../data/restore";
import { Excalidraw, Footer } from "../index";

import { act, render } from "./test-utils";

import type { ToolbarPosition } from "../types";

const { h } = window;

const queryToolbar = () =>
  document.querySelector<HTMLElement>(".excalidraw .App-toolbar");

const setPosition = (position: ToolbarPosition) =>
  act(() => {
    h.app.actionManager.executeAction(
      actionSetToolbarPosition,
      "commandPalette",
      position,
    );
  });

describe("toolbar position", () => {
  it("is docked to the top by default", async () => {
    await render(<Excalidraw />);
    expect(h.state.toolbarPosition).toBe("top");
    const toolbar = queryToolbar()!;
    expect(toolbar.closest(".exc-region-top-center")).not.toBe(null);
    expect(toolbar.dataset.viewportUi).toBe("top");
    expect(toolbar.classList.contains("App-toolbar--vertical")).toBe(false);
  });

  it("docks the toolbar to each edge's region", async () => {
    await render(<Excalidraw />);
    const topLeft = document.querySelector(".exc-region-top-left")!;
    const topRight = document.querySelector(".exc-region-top-right")!;

    setPosition("left");
    expect(h.state.toolbarPosition).toBe("left");
    let toolbar = queryToolbar()!;
    // in the left column's center region, at its outer edge (first) — the
    // column's top region (main menu) is untouched
    const centerLeft = document.querySelector(".exc-region-center-left")!;
    expect(toolbar.closest(".exc-region-toolbar-rail")!.parentElement).toBe(
      centerLeft,
    );
    expect(centerLeft.firstElementChild).toBe(
      toolbar.closest(".exc-region-toolbar-rail"),
    );
    expect(centerLeft.classList.contains("exc-region-center--toolbar")).toBe(
      true,
    );
    expect(centerLeft.previousElementSibling).toBe(topLeft);
    expect(toolbar.dataset.viewportUi).toBe("side");
    expect(toolbar.classList.contains("App-toolbar--vertical")).toBe(true);

    setPosition("right");
    toolbar = queryToolbar()!;
    const centerRight = document.querySelector(".exc-region-center-right")!;
    expect(centerRight.lastElementChild).toBe(
      toolbar.closest(".exc-region-toolbar-rail"),
    );
    expect(centerRight.previousElementSibling).toBe(topRight);
    expect(toolbar.dataset.viewportUi).toBe("side");
    expect(centerLeft.classList.contains("exc-region-center--toolbar")).toBe(
      false,
    );
    expect(centerLeft.querySelector(".exc-region-toolbar-rail")).toBe(null);

    setPosition("bottom");
    toolbar = queryToolbar()!;
    const band = document.querySelector(".exc-region-bottom")!;
    expect(band.classList.contains("exc-region-bottom--toolbar")).toBe(true);
    // a band column of its own, between the left controls and the end column
    const slot = toolbar.closest(".exc-region-bottom-toolbar")!;
    expect(slot.parentElement).toBe(band);
    expect(slot.previousElementSibling).toBe(
      band.querySelector(".exc-region-bottom-left"),
    );
    expect(slot.nextElementSibling).toBe(
      band.querySelector(".exc-region-bottom-end"),
    );
    expect(toolbar.dataset.viewportUi).toBe("bottom");
    expect(toolbar.classList.contains("App-toolbar--vertical")).toBe(false);
    expect(
      document.querySelector(".exc-region-top-center")!.children,
    ).toHaveLength(0);

    setPosition("top");
    expect(queryToolbar()!.closest(".exc-region-top-center")).not.toBe(null);
    expect(band.classList.contains("exc-region-bottom--toolbar")).toBe(false);
    // only ever one toolbar
    expect(document.querySelectorAll(".excalidraw .App-toolbar")).toHaveLength(
      1,
    );
  });

  it("docks to the physical side in RTL (the columns are mirrored)", async () => {
    await render(
      <Excalidraw
        langCode="ar-SA"
        initialData={{ appState: { toolbarPosition: "left" } }}
      />,
    );
    // in RTL, the left column is physically on the right
    expect(queryToolbar()!.closest(".exc-region-center-right")).not.toBe(null);
  });

  it("keeps the host's footer content in its own slot beside a bottom-docked toolbar", async () => {
    await render(
      <Excalidraw initialData={{ appState: { toolbarPosition: "bottom" } }}>
        <Footer>
          <div data-testid="host-footer">footer</div>
        </Footer>
      </Excalidraw>,
    );
    const footer = document.querySelector('[data-testid="host-footer"]')!;
    const end = document.querySelector(".exc-region-bottom-end")!;
    expect(footer.closest(".exc-region-bottom-center")!.parentElement).toBe(
      end,
    );
    expect(queryToolbar()!.closest(".exc-region-bottom-center")).toBe(null);
    // the footer slot and the bottom-right controls share the end column
    expect(end.querySelector(".exc-region-bottom-right")).not.toBe(null);
  });

  it("stays at the top when the host doesn't let users move it", async () => {
    await render(
      <Excalidraw
        UIOptions={{ toolbar: { movable: false } }}
        initialData={{ appState: { toolbarPosition: "left" } }}
      />,
    );
    expect(queryToolbar()!.closest(".exc-region-top-center")).not.toBe(null);
    expect(document.querySelector(".exc-region-toolbar-rail")).toBe(null);
    // nor can it be moved through the action
    expect(
      actionSetToolbarPosition.predicate!(
        h.elements,
        h.state,
        h.app.props,
        h.app,
      ),
    ).toBe(false);
  });

  it("falls back to the default layout while the toolbar isn't rendered", async () => {
    await render(
      <Excalidraw
        viewModeEnabled
        initialData={{ appState: { toolbarPosition: "right" } }}
      />,
    );
    expect(queryToolbar()).toBe(null);
    expect(document.querySelector(".exc-region-toolbar-rail")).toBe(null);
    expect(document.querySelector(".exc-region-center--toolbar")).toBe(null);
  });

  it("is not an undoable change", async () => {
    await render(<Excalidraw />);
    setPosition("bottom");
    expect(h.history.isUndoStackEmpty).toBe(true);
  });

  describe("restore", () => {
    it("keeps a valid persisted position", () => {
      expect(
        restoreAppState({ toolbarPosition: "right" }, null).toolbarPosition,
      ).toBe("right");
      expect(
        restoreAppState(null, { toolbarPosition: "bottom" }).toolbarPosition,
      ).toBe("bottom");
    });

    it("drops an invalid persisted position", () => {
      expect(
        restoreAppState({ toolbarPosition: "middle" as any }, null)
          .toolbarPosition,
      ).toBe("top");
      expect(
        restoreAppState({ toolbarPosition: 42 as any }, null).toolbarPosition,
      ).toBe("top");
    });
  });
});
