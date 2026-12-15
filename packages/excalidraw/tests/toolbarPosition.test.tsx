import React from "react";

import { actionSetToolbarPosition } from "../actions";
import { restoreAppState } from "../data/restore";
import { Excalidraw, Footer, WelcomeScreen } from "../index";

import { API } from "./helpers/api";
import { act, fireEvent, render, waitFor } from "./test-utils";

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
    // only the hint text stays in the top-center region
    expect(
      document.querySelector(".exc-region-top-center .App-toolbar-container"),
    ).toBe(null);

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

  describe("toolbar pieces follow the edge", () => {
    // physical sides: the canvas side of the toolbar
    const TOWARD_CANVAS = [
      ["top", "bottom"],
      ["bottom", "top"],
      ["left", "right"],
      ["right", "left"],
    ] as const;

    it.each(TOWARD_CANVAS)(
      "opens the extra-tools menu toward the canvas (%s dock)",
      async (position, side) => {
        await render(
          <Excalidraw
            initialData={{ appState: { toolbarPosition: position } }}
          />,
        );
        fireEvent.click(
          document.querySelector(".App-toolbar__extra-tools-trigger")!,
        );
        const menu = await waitFor(() => {
          const menu = document.querySelector<HTMLElement>(
            ".App-toolbar__extra-tools-dropdown",
          );
          expect(menu).not.toBe(null);
          return menu!;
        });
        expect(menu.dataset.side).toBe(side);
      },
    );

    it.each(TOWARD_CANVAS)(
      "opens tool popovers toward the canvas (%s dock, tablet)",
      async (position, side) => {
        await render(
          <Excalidraw
            UIOptions={{ getFormFactor: () => "tablet" }}
            initialData={{ appState: { toolbarPosition: position } }}
          />,
        );
        fireEvent.resize(window);
        await waitFor(() =>
          expect(h.app.editorInterface.formFactor).toBe("tablet"),
        );
        fireEvent.click(
          queryToolbar()!.querySelector('[data-testid="toolbar-freedraw"]')!,
        );
        const popover = await waitFor(() => {
          const popover = document.querySelector<HTMLElement>(
            ".tool-popover-content",
          );
          expect(popover).not.toBe(null);
          return popover!;
        });
        expect(popover.dataset.side).toBe(side);
      },
    );

    it("shows the hint text beside a top/bottom toolbar, else at the top center", async () => {
      await render(<Excalidraw />);
      act(() => h.app.setActiveTool({ type: "arrow" }));

      const EXPECTED = [
        ["top", ".exc-region-top-center", "exc-toolbar-hint--below-toolbar"],
        [
          "bottom",
          ".exc-region-bottom-toolbar",
          "exc-toolbar-hint--above-toolbar",
        ],
        ["left", ".exc-region-top-center", null],
        ["right", ".exc-region-top-center", null],
      ] as const;
      for (const [position, region, modifier] of EXPECTED) {
        setPosition(position);
        const hints = document.querySelectorAll(".HintViewer");
        expect(hints).toHaveLength(1);
        expect(hints[0].closest(region)).not.toBe(null);
        expect(hints[0].closest(".App-toolbar")).toBe(null);
        const classes = hints[0].closest(".exc-toolbar-hint")!.classList;
        expect(classes.contains("exc-toolbar-hint--below-toolbar")).toBe(
          modifier === "exc-toolbar-hint--below-toolbar",
        );
        expect(classes.contains("exc-toolbar-hint--above-toolbar")).toBe(
          modifier === "exc-toolbar-hint--above-toolbar",
        );
      }
    });

    it("hides the hint text in zen mode", async () => {
      await render(
        <Excalidraw
          initialData={{
            appState: { toolbarPosition: "left", zenModeEnabled: true },
          }}
        />,
      );
      act(() => h.app.setActiveTool({ type: "arrow" }));
      expect(document.querySelector(".HintViewer")).toBe(null);
    });

    it("points the welcome-screen hint at the toolbar on every edge", async () => {
      await render(
        <Excalidraw>
          <WelcomeScreen />
        </Excalidraw>,
      );
      for (const position of ["top", "bottom", "left", "right"] as const) {
        setPosition(position);
        const hint = document.querySelector(
          ".welcome-screen-decor-hint--toolbar",
        )!;
        expect(hint).not.toBe(null);
        expect(
          (hint.parentElement as HTMLElement).dataset.toolbarPosition,
        ).toBe(position);
        expect(hint.parentElement!.contains(queryToolbar())).toBe(true);
      }
    });

    it.each([
      ["en", "left"],
      ["ar-SA", "right"],
    ] as const)(
      "points the menu hint at the menu from beside it with the toolbar below the menu (%s: %s)",
      async (langCode, menuSide) => {
        await render(
          <Excalidraw langCode={langCode}>
            <WelcomeScreen />
          </Excalidraw>,
        );
        for (const position of ["top", "bottom", "left", "right"] as const) {
          setPosition(position);
          const hint = document.querySelector(
            ".welcome-screen-decor-hint--menu",
          )!;
          expect(hint).not.toBe(null);
          // only a toolbar in the menu's column would be under its arrow
          expect(
            hint.parentElement!.classList.contains(
              "exc-menu-hint-anchor--toolbar-below",
            ),
          ).toBe(position === menuSide);
        }
      },
    );
  });

  describe("grip", () => {
    const queryGrip = () =>
      document.querySelector<HTMLElement>('[data-testid="toolbar-grip"]');
    /** the edge the toolbar would dock to if released now */
    const queryPreview = () =>
      document.querySelector<HTMLElement>(".exc-toolbar-dock-preview--active");
    /** the edges it can dock to, while the grip is held */
    const queryPreviewEdges = () =>
      Array.from(
        document.querySelectorAll<HTMLElement>(".exc-toolbar-dock-preview"),
        (preview) =>
          preview.dataset.testid!.replace("toolbar-dock-preview-", ""),
      );

    const mockRect = (element: HTMLElement, width: number) =>
      vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: width,
        bottom: 900,
        width,
        height: 900,
        toJSON: () => ({}),
      });

    /**
     * a 1440×900 editor (jsdom has no layout); `uiWidth`: the width of its
     * UI layer, which a docked sidebar narrows
     */
    const mockEditorRect = (uiWidth = 1440) => {
      mockRect(document.querySelector<HTMLElement>(".excalidraw")!, 1440);
      mockRect(
        document.querySelector<HTMLElement>(".layer-ui__wrapper")!,
        uiWidth,
      );
    };

    const pointer = (
      type: "pointerDown" | "pointerMove" | "pointerUp",
      clientX: number,
      clientY: number,
    ) =>
      act(() => {
        fireEvent[type](queryGrip()!, {
          clientX,
          clientY,
          pointerId: 1,
          button: 0,
        });
      });

    it("is at the toolbar's start", async () => {
      await render(<Excalidraw />);
      const grip = queryGrip()!;
      expect(grip).not.toBe(null);
      expect(grip.closest(".App-toolbar__tools")!.firstElementChild).toBe(grip);
      expect(grip.getAttribute("aria-label")).toBe("Move toolbar");
    });

    it("isn't rendered when the host doesn't let users move the toolbar", async () => {
      await render(<Excalidraw UIOptions={{ toolbar: { movable: false } }} />);
      expect(queryToolbar()).not.toBe(null);
      expect(queryGrip()).toBe(null);
    });

    it("docks the toolbar to the edge it's dropped on", async () => {
      await render(<Excalidraw />);
      mockEditorRect();

      pointer("pointerDown", 300, 30);
      // within the drag threshold: still a press
      pointer("pointerMove", 302, 31);
      expect(queryPreview()).toBe(null);
      expect(
        queryToolbar()!
          .closest(".App-toolbar-container")!
          .classList.contains("App-toolbar-container--dragging"),
      ).toBe(false);

      // the middle of the editor: no edge
      pointer("pointerMove", 720, 450);
      expect(queryPreview()).toBe(null);
      expect(
        queryToolbar()!.closest<HTMLElement>(".App-toolbar-container")!.style
          .transform,
      ).toBe("translate(420px, 420px)");

      pointer("pointerMove", 100, 450);
      expect(
        queryPreview()!.classList.contains("exc-toolbar-dock-preview--left"),
      ).toBe(true);

      pointer("pointerUp", 100, 450);
      expect(h.state.toolbarPosition).toBe("left");
      expect(queryPreview()).toBe(null);
      expect(
        queryToolbar()!.closest<HTMLElement>(".App-toolbar-container")!.style
          .transform,
      ).toBe("");
    });

    it("slides back when dropped outside every edge's zone", async () => {
      await render(<Excalidraw />);
      mockEditorRect();

      pointer("pointerDown", 300, 30);
      pointer("pointerMove", 100, 450);
      pointer("pointerMove", 720, 450);
      expect(queryPreview()).toBe(null);
      pointer("pointerUp", 720, 450);
      expect(h.state.toolbarPosition).toBe("top");
      expect(
        queryToolbar()!.closest<HTMLElement>(".App-toolbar-container")!.style
          .transform,
      ).toBe("");
    });

    it("docks to the edge beside a docked sidebar, not the one under it", async () => {
      await render(<Excalidraw />);
      // a docked sidebar covers x 1146–1440: the UI layer stops at 1146
      mockEditorRect(1146);

      // next to the sidebar: within the right zone of what's visible
      pointer("pointerDown", 300, 30);
      pointer("pointerMove", 1126, 450);
      expect(
        queryPreview()!.classList.contains("exc-toolbar-dock-preview--right"),
      ).toBe(true);
      pointer("pointerUp", 1126, 450);
      expect(h.state.toolbarPosition).toBe("right");
    });

    it("cancels the drag on Escape", async () => {
      await render(<Excalidraw />);
      mockEditorRect();
      const rectangle = API.createElement({ type: "rectangle" });
      API.setElements([rectangle]);
      API.setSelectedElements([rectangle]);

      pointer("pointerDown", 300, 30);
      pointer("pointerMove", 1400, 450);
      expect(queryPreview()).not.toBe(null);
      act(() => {
        fireEvent.keyDown(document, { key: "Escape" });
      });
      expect(queryPreview()).toBe(null);
      // only the drag was cancelled: the selection stays
      expect(h.state.selectedElementIds).toEqual({ [rectangle.id]: true });

      // the release that follows does nothing
      pointer("pointerUp", 1400, 450);
      expect(h.state.toolbarPosition).toBe("top");
    });

    it("shows where the toolbar can dock while the grip is held", async () => {
      await render(<Excalidraw />);
      mockEditorRect();
      expect(queryPreviewEdges()).toEqual([]);

      // pressed: every other edge, none of them the target yet
      pointer("pointerDown", 300, 30);
      expect(queryPreviewEdges()).toEqual(["bottom", "left", "right"]);
      expect(queryPreview()).toBe(null);

      // dragged away: its own edge too, and the target stands out
      pointer("pointerMove", 100, 450);
      expect(queryPreviewEdges()).toEqual(["top", "bottom", "left", "right"]);
      expect(queryPreview()!.dataset.testid).toBe("toolbar-dock-preview-left");

      pointer("pointerUp", 100, 450);
      expect(queryPreviewEdges()).toEqual([]);
    });

    it("doesn't move the toolbar on a click", async () => {
      await render(<Excalidraw />);
      mockEditorRect();
      pointer("pointerDown", 300, 30);
      pointer("pointerUp", 300, 30);
      expect(h.state.toolbarPosition).toBe("top");
      expect(queryPreviewEdges()).toEqual([]);
    });

    it("docks with the arrow keys, keeping the grip focused", async () => {
      await render(<Excalidraw />);
      const rectangle = API.createElement({ type: "rectangle", x: 0 });
      API.setElements([rectangle]);
      API.setSelectedElements([rectangle]);

      for (const [key, position] of [
        ["ArrowRight", "right"],
        ["ArrowDown", "bottom"],
        ["ArrowLeft", "left"],
        ["ArrowUp", "top"],
      ] as const) {
        act(() => {
          fireEvent.keyDown(queryGrip()!, { key });
        });
        expect(h.state.toolbarPosition).toBe(position);
        expect(document.activeElement).toBe(queryGrip());
      }
      // the arrow keys didn't nudge the selected element
      expect(h.elements[0].x).toBe(0);
    });

    it("docks to the physical edge with the arrow keys in RTL", async () => {
      await render(<Excalidraw langCode="ar-SA" />);
      act(() => {
        fireEvent.keyDown(queryGrip()!, { key: "ArrowLeft" });
      });
      expect(h.state.toolbarPosition).toBe("left");
    });

    it("moves the toolbar back to the top on double-click", async () => {
      await render(
        <Excalidraw initialData={{ appState: { toolbarPosition: "right" } }} />,
      );
      act(() => {
        fireEvent.doubleClick(queryGrip()!);
      });
      expect(h.state.toolbarPosition).toBe("top");
    });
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
