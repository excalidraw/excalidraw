import React from "react";

import { Excalidraw } from "../index";

import { act, render } from "./test-utils";

import type { Collaborator, SocketId } from "../types";

describe("collaborator pointers", () => {
  const h = window.h;
  const alice = "alice" as SocketId;

  const withAlice = () =>
    new Map<SocketId, Collaborator>([
      [
        alice,
        {
          username: "Alice",
          pointer: { x: 42, y: 7, tool: "pointer" },
          button: "up",
        },
      ],
    ]);

  /** the cursor the renderer draws for Alice once playback has caught up */
  const cursor = () =>
    h.app.remoteCursors.frame(performance.now() + 1000).cursors.get(alice);

  it("plays back the pointers of collaborators", async () => {
    await render(<Excalidraw />);

    act(() => {
      h.app.updateScene({ collaborators: withAlice() });
    });

    expect(cursor()).toMatchObject({ x: 42, y: 7 });
  });

  it("plays them back when collaborators come with the app state too", async () => {
    await render(<Excalidraw />);

    act(() => {
      h.app.updateScene({ appState: { collaborators: withAlice() } });
    });

    expect(h.state.collaborators.get(alice)?.username).toBe("Alice");
    expect(cursor()).toMatchObject({ x: 42, y: 7 });

    // and drops the cursor of who left
    act(() => {
      h.app.updateScene({ appState: { collaborators: new Map() } });
    });

    expect(cursor()).toBeUndefined();
  });
});
