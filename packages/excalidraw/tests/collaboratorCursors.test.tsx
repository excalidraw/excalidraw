import React from "react";
import { vi } from "vitest";

import { CaptureUpdateAction } from "@excalidraw/element";

import { actionToggleShowCollaboratorCursors } from "../actions";
import * as Clients from "../clients";
import { CommandPalette } from "../components/CommandPalette/CommandPalette";
import { Excalidraw, MainMenu } from "../index";
import * as InteractiveScene from "../renderer/interactiveScene";

import { API } from "./helpers/api";
import { UI } from "./helpers/ui";
import {
  act,
  fireEvent,
  GlobalTestState,
  queryByText,
  render,
  toggleMenu,
  waitFor,
} from "./test-utils";

import type { Collaborator, SocketId } from "../types";

const renderInteractiveScene = vi.spyOn(
  InteractiveScene,
  "renderInteractiveScene",
);
const renderRemoteCursors = vi.spyOn(Clients, "renderRemoteCursors");

const { h } = window;

describe("showCollaboratorCursors", () => {
  beforeEach(() => {
    localStorage.clear();
    renderInteractiveScene.mockClear();
    renderRemoteCursors.mockClear();
  });

  it("is only enabled during collaboration", async () => {
    await render(<Excalidraw />);

    expect(h.state.showCollaboratorCursors).toBe(true);
    expect(
      h.app.actionManager.isActionEnabled(actionToggleShowCollaboratorCursors),
    ).toBe(false);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 1,
      clientY: 1,
    });
    const contextMenu = UI.queryContextMenu();
    expect(contextMenu).not.toBeNull();
    expect(queryByText(contextMenu!, "Collaborator cursors")).toBeNull();
  });

  it("toggles via context menu and view mode without mutating collaborators or history", async () => {
    const rect = API.createElement({
      type: "rectangle",
      id: "rect-1",
      x: 200,
      y: 200,
    });
    await render(
      <Excalidraw
        isCollaborating
        initialData={{
          elements: [rect],
        }}
      />,
    );

    const socketId = "remote-user" as SocketId;
    const collaborators = new Map<SocketId, Collaborator>([
      [
        socketId,
        {
          username: "Ada",
          pointer: { x: 100, y: 120, tool: "pointer" },
          selectedElementIds: { [rect.id]: true },
        },
      ],
    ]);

    act(() => {
      h.app.updateScene({ collaborators });
    });

    expect(
      h.app.actionManager.isActionEnabled(actionToggleShowCollaboratorCursors),
    ).toBe(true);
    expect(API.getUndoStack()).toHaveLength(0);

    // Toggle off via canvas context menu (right-click empty canvas at 1, 1)
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 1,
      clientY: 1,
    });
    const contextMenu = UI.queryContextMenu()!;
    const item = queryByText(contextMenu, "Collaborator cursors")!;
    expect(item).not.toBeNull();
    expect(item.closest("button")).toHaveClass("checkmark");

    fireEvent.click(item);

    expect(h.state.showCollaboratorCursors).toBe(false);
    expect(h.state.collaborators).toEqual(collaborators);
    expect(API.getUndoStack()).toHaveLength(0);

    // Works in viewMode as well
    act(() => {
      h.setState({ viewModeEnabled: true });
    });

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 1,
      clientY: 1,
    });
    const viewModeContextMenu = UI.queryContextMenu()!;
    const viewModeItem = queryByText(
      viewModeContextMenu,
      "Collaborator cursors",
    )!;
    expect(viewModeItem).not.toBeNull();
    expect(viewModeItem.closest("button")).not.toHaveClass("checkmark");

    fireEvent.click(viewModeItem);

    expect(h.state.showCollaboratorCursors).toBe(true);
    expect(h.state.collaborators).toEqual(collaborators);
    expect(API.getUndoStack()).toHaveLength(0);
  });

  it("toggles via main menu preferences and command palette", async () => {
    const { container } = await render(
      <Excalidraw isCollaborating>
        <MainMenu>
          <MainMenu.DefaultItems.CommandPalette />
          <MainMenu.DefaultItems.Preferences />
        </MainMenu>
        <CommandPalette />
      </Excalidraw>,
    );

    // Open main menu and open Preferences submenu
    toggleMenu(container);
    const prefsTrigger = await waitFor(() => {
      const el = queryByText(container, "Preferences");
      expect(el).not.toBeNull();
      return el!;
    });
    fireEvent.pointerMove(prefsTrigger);
    fireEvent.mouseEnter(prefsTrigger);
    fireEvent.click(prefsTrigger);

    const prefItem = await waitFor(() => {
      const el = queryByText(document.body, "Collaborator cursors");
      expect(el).not.toBeNull();
      return el!;
    });

    fireEvent.click(prefItem);
    expect(h.state.showCollaboratorCursors).toBe(false);

    // Open command palette from main menu and toggle back on
    fireEvent.click(queryByText(container, "Command palette")!);

    const input = await waitFor(() => {
      const el = document.querySelector<HTMLInputElement>(
        ".command-palette-dialog input",
      );
      expect(el).not.toBeNull();
      return el!;
    });

    fireEvent.change(input, { target: { value: "Collaborator cursors" } });

    const commandItem = await waitFor(() => {
      const item = queryByText(
        document.querySelector(".command-palette-dialog .commands") ||
          document.body,
        "Collaborator cursors",
      );
      expect(item).not.toBeNull();
      return item!;
    });

    fireEvent.click(commandItem);
    expect(h.state.showCollaboratorCursors).toBe(true);
  });

  it("hides remote cursors and selections when disabled and restores them when re-enabled", async () => {
    const rect = API.createElement({
      type: "rectangle",
      id: "rect-remote",
      x: 50,
      y: 50,
      width: 100,
      height: 100,
    });

    await render(
      <Excalidraw
        isCollaborating
        initialData={{
          elements: [rect],
        }}
      />,
    );

    const socketId = "remote-user" as SocketId;
    const collaborators = new Map<SocketId, Collaborator>([
      [
        socketId,
        {
          username: "Ada",
          pointer: { x: 100, y: 120, tool: "pointer" },
          selectedElementIds: { [rect.id]: true },
        },
      ],
    ]);

    renderInteractiveScene.mockClear();
    renderRemoteCursors.mockClear();

    act(() => {
      h.app.updateScene({ collaborators });
    });

    await waitFor(() => {
      expect(renderInteractiveScene).toHaveBeenCalled();
      expect(renderRemoteCursors).toHaveBeenCalled();
    });

    const shownCall = renderInteractiveScene.mock.calls.at(-1)![0];
    expect(shownCall.renderConfig.remotePointerViewportCoords.size).toBe(1);
    expect(
      shownCall.renderConfig.remoteSelectedElementIds.get(rect.id),
    ).toEqual([socketId]);

    // Now hide collaborator cursors
    renderInteractiveScene.mockClear();
    renderRemoteCursors.mockClear();

    act(() => {
      h.app.actionManager.executeAction(actionToggleShowCollaboratorCursors);
    });

    await waitFor(() => {
      expect(renderInteractiveScene).toHaveBeenCalled();
    });

    const hiddenCall = renderInteractiveScene.mock.calls.at(-1)![0];
    expect(hiddenCall.renderConfig.remotePointerViewportCoords.size).toBe(0);
    expect(hiddenCall.renderConfig.remoteSelectedElementIds.size).toBe(0);
    expect(renderRemoteCursors).not.toHaveBeenCalled();

    // Direct renderInteractiveScene call also suppresses remote cursors and dashed selection border
    renderRemoteCursors.mockClear();
    const ctx = GlobalTestState.interactiveCanvas.getContext("2d")!;
    const setLineDashSpy = vi.spyOn(ctx, "setLineDash");
    setLineDashSpy.mockClear();
    InteractiveScene.renderInteractiveScene({
      ...shownCall,
      renderConfig: {
        ...shownCall.renderConfig,
        renderScrollbars: false,
      },
      appState: {
        ...shownCall.appState,
        showCollaboratorCursors: false,
      },
    });
    expect(renderRemoteCursors).not.toHaveBeenCalled();
    expect(setLineDashSpy).not.toHaveBeenCalled();
    setLineDashSpy.mockRestore();

    // Re-enable and verify cursors & selections render again
    renderInteractiveScene.mockClear();
    renderRemoteCursors.mockClear();

    act(() => {
      h.app.actionManager.executeAction(actionToggleShowCollaboratorCursors);
    });

    await waitFor(() => {
      expect(renderInteractiveScene).toHaveBeenCalled();
      expect(renderRemoteCursors).toHaveBeenCalled();
    });

    const restoredCall = renderInteractiveScene.mock.calls.at(-1)![0];
    expect(restoredCall.renderConfig.remotePointerViewportCoords.size).toBe(1);
    expect(
      restoredCall.renderConfig.remoteSelectedElementIds.get(rect.id),
    ).toEqual([socketId]);
    expect(API.getUndoStack()).toHaveLength(0);
    expect(h.state.collaborators).toEqual(collaborators);
  });

  it("keeps remote laser trails updating while collaborator cursors are hidden", async () => {
    await render(<Excalidraw isCollaborating />);

    const socketId = "remote-laser" as SocketId;

    act(() => {
      h.app.updateScene({
        appState: { showCollaboratorCursors: false },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      h.app.updateScene({
        collaborators: new Map<SocketId, Collaborator>([
          [
            socketId,
            {
              username: "Ada",
              pointer: { x: 40, y: 50, tool: "laser" },
              button: "down",
            },
          ],
        ]),
      });
    });

    expect(h.state.showCollaboratorCursors).toBe(false);
    // LaserTrails creates a collabTrail for remote laser pointer even when cursors are hidden
    expect(
      (h.app.laserTrails as any).collabTrails.get(socketId)?.hasCurrentTrail,
    ).toBe(true);
  });
});
