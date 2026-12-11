import React from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";

import { KEYS } from "@excalidraw/common";

import { CommandPalette, Excalidraw, MainMenu } from "../index";
import {
  actionToggleGridMode,
  actionToggleGridSnapMode,
  actionToggleObjectsSnapMode,
} from "../actions";
import * as StaticScene from "../renderer/staticScene";
import { isSnappingEnabled } from "../snapping";
import { t } from "../i18n";

import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { GlobalTestState, render } from "./test-utils";

const { h } = window;
const mouse = new Pointer("mouse");

const execute = (
  action: Parameters<typeof h.app.actionManager.executeAction>[0],
) =>
  act(() => {
    h.app.actionManager.executeAction(action);
  });

/** draws a rectangle from (13, 17) to (68, 52) */
const drawRectangle = () => {
  UI.clickTool("rectangle");
  mouse.reset();
  mouse.downAt(13, 17);
  mouse.moveTo(68, 52);
  mouse.upAt(68, 52);
  return h.elements[h.elements.length - 1];
};

describe("grid snapping, separate from showing the grid", () => {
  beforeEach(async () => {
    localStorage.clear();
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("snaps to a shown grid by default", () => {
    expect(h.state.gridSnapEnabled).toBe(true);
    API.setAppState({ gridModeEnabled: true, gridSize: 20 });
    expect(h.app.getEffectiveSnapGrid()).toEqual({ size: 20, type: "square" });
    expect(drawRectangle()).toMatchObject({
      x: 20,
      y: 20,
      width: 40,
      height: 40,
    });
  });

  it("shows the grid without snapping to it", async () => {
    const renderStaticScene = vi.spyOn(StaticScene, "renderStaticScene");
    API.setAppState({
      gridModeEnabled: true,
      gridSnapEnabled: false,
      gridSize: 20,
    });
    expect(h.app.getEffectiveSnapGrid()).toBe(null);
    expect(drawRectangle()).toMatchObject({
      x: 13,
      y: 17,
      width: 55,
      height: 35,
    });
    // still drawn
    expect(renderStaticScene.mock.lastCall?.[0].renderConfig.renderGrid).toBe(
      true,
    );
    renderStaticScene.mockRestore();
  });

  it("doesn't snap to a hidden grid", () => {
    API.setAppState({ gridModeEnabled: false, gridSnapEnabled: true });
    expect(h.app.getEffectiveSnapGrid()).toBe(null);
  });

  it("bypasses the grid with Ctrl/Cmd", () => {
    API.setAppState({ gridModeEnabled: true, gridSize: 20 });
    let rectangle;
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      rectangle = drawRectangle();
    });
    expect(rectangle).toMatchObject({ x: 13, y: 17 });
  });

  it("lets Ctrl/Cmd snap to objects over a grid that doesn't snap", () => {
    API.setAppState({ objectsSnapModeEnabled: false, gridModeEnabled: true });
    const snaps = () =>
      isSnappingEnabled({
        app: h.app,
        event: { [KEYS.CTRL_OR_CMD]: true } as any,
        selectedElements: [],
      });
    // a snapping grid: Ctrl/Cmd only turns grid snapping off
    expect(snaps()).toBe(false);
    API.setAppState({ gridSnapEnabled: false });
    // a shown grid that doesn't snap counts like no grid
    expect(snaps()).toBe(true);
  });

  describe("grid snapping and object snapping exclude each other", () => {
    it("turns object snapping off when grid snapping is turned on", () => {
      API.setAppState({
        gridModeEnabled: true,
        gridSnapEnabled: false,
        objectsSnapModeEnabled: true,
      });
      execute(actionToggleGridSnapMode);
      expect(h.state).toMatchObject({
        gridSnapEnabled: true,
        gridModeEnabled: true,
        objectsSnapModeEnabled: false,
      });
      // turning it off leaves the rest alone
      execute(actionToggleGridSnapMode);
      expect(h.state).toMatchObject({
        gridSnapEnabled: false,
        gridModeEnabled: true,
        objectsSnapModeEnabled: false,
      });
    });

    it("keeps the grid shown when object snapping is turned on", () => {
      API.setAppState({
        gridModeEnabled: true,
        gridSnapEnabled: true,
        objectsSnapModeEnabled: false,
      });
      execute(actionToggleObjectsSnapMode);
      expect(h.state).toMatchObject({
        objectsSnapModeEnabled: true,
        gridModeEnabled: true,
        gridSnapEnabled: false,
      });
      expect(h.app.getEffectiveSnapGrid()).toBe(null);
    });

    it("leaves a hidden grid's snapping alone when object snapping is turned on", () => {
      API.setAppState({ gridModeEnabled: false, gridSnapEnabled: true });
      execute(actionToggleObjectsSnapMode);
      expect(h.state).toMatchObject({
        objectsSnapModeEnabled: true,
        gridSnapEnabled: true,
      });
      // showing that grid makes it snap, which wins over object snapping
      execute(actionToggleGridMode);
      expect(h.state).toMatchObject({
        gridModeEnabled: true,
        objectsSnapModeEnabled: false,
      });
    });

    it("keeps object snapping when showing a grid that doesn't snap", () => {
      API.setAppState({
        gridModeEnabled: false,
        gridSnapEnabled: false,
        objectsSnapModeEnabled: true,
      });
      execute(actionToggleGridMode);
      expect(h.state).toMatchObject({
        gridModeEnabled: true,
        objectsSnapModeEnabled: true,
      });
      // and hiding a grid never changes the snapping settings
      execute(actionToggleGridMode);
      expect(h.state).toMatchObject({
        gridModeEnabled: false,
        gridSnapEnabled: false,
        objectsSnapModeEnabled: true,
      });
    });
  });
});

describe("snap to grid while the grid is hidden", () => {
  beforeAll(() => {
    // radix menus need a ResizeObserver; jsdom has none
    (global as any).ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  beforeEach(async () => {
    localStorage.clear();
  });

  it("is a no-op, keeping the setting for when the grid is shown", async () => {
    await render(<Excalidraw />);
    API.setAppState({
      gridModeEnabled: false,
      gridSnapEnabled: false,
      objectsSnapModeEnabled: true,
    });
    expect(actionToggleGridSnapMode.disabled!(h.app)).toBe(true);
    execute(actionToggleGridSnapMode);
    expect(h.state).toMatchObject({
      gridSnapEnabled: false,
      objectsSnapModeEnabled: true,
    });

    execute(actionToggleGridMode);
    expect(actionToggleGridSnapMode.disabled!(h.app)).toBe(false);
    expect(h.app.getEffectiveSnapGrid()).toBe(null);
    execute(actionToggleGridSnapMode);
    expect(h.state.gridSnapEnabled).toBe(true);

    // hidden again, and shown: it snaps as it did
    execute(actionToggleGridMode);
    expect(h.state.gridSnapEnabled).toBe(true);
    execute(actionToggleGridMode);
    expect(h.app.getEffectiveSnapGrid()).toEqual({ size: 20, type: "square" });
  });

  it("is not in the canvas context menu", async () => {
    await render(<Excalidraw />);
    API.setAppState({ gridModeEnabled: true });
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 1,
      clientY: 1,
    });
    const menu = UI.queryContextMenu()!;
    expect(menu.querySelector("[data-testid='gridSnapMode']")).toBe(null);
    expect(menu.querySelector("[data-testid='gridMode']")).toBe(null);
  });

  it("is disabled in the main menu preferences", async () => {
    await render(
      <Excalidraw>
        <MainMenu>
          <MainMenu.DefaultItems.Preferences.ToggleGridSnapMode />
        </MainMenu>
      </Excalidraw>,
    );
    API.setAppState({ gridModeEnabled: false });
    fireEvent.click(document.querySelector(".main-menu-trigger")!);
    const item = screen.getByText(t("labels.gridSnapMode")).closest("button")!;
    expect(item.disabled).toBe(true);
    API.setAppState({ gridModeEnabled: true });
    expect(item.disabled).toBe(false);
  });

  const getCommandNames = async (gridModeEnabled: boolean) => {
    await render(
      <Excalidraw>
        <CommandPalette />
      </Excalidraw>,
    );
    API.setAppState({ gridModeEnabled });
    act(() => {
      API.setAppState({ openDialog: { name: "commandPalette" } });
    });
    await waitFor(() =>
      expect(document.querySelector(".command-palette-dialog")).not.toBe(null),
    );
    return Array.from(
      document.querySelectorAll(".command-item .name"),
      (name) => name.textContent,
    );
  };

  it("is in the command palette while the grid is shown", async () => {
    expect(await getCommandNames(true)).toContain(t("labels.gridSnapMode"));
  });

  it("is left out of the command palette while the grid is hidden", async () => {
    expect(await getCommandNames(false)).not.toContain(
      t("labels.gridSnapMode"),
    );
  });
});

describe("grid snapping with a host-controlled grid", () => {
  it("can't be toggled while the host hides the grid", async () => {
    await render(<Excalidraw gridModeEnabled={false} />);
    API.setAppState({ gridSnapEnabled: false });
    execute(actionToggleGridSnapMode);
    expect(h.state.gridSnapEnabled).toBe(false);
    expect(h.app.getEffectiveSnapGrid()).toBe(null);
  });

  it("snaps to a grid the host shows", async () => {
    await render(<Excalidraw gridModeEnabled={true} />);
    expect(h.app.getEffectiveSnapGrid()).toEqual({ size: 20, type: "square" });
    API.setAppState({ gridSnapEnabled: false });
    expect(h.app.getEffectiveSnapGrid()).toBe(null);
  });
});
