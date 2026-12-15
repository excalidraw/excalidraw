import { act, render, waitFor } from "@excalidraw/excalidraw/tests/test-utils";
import { vi } from "vitest";

import ExcalidrawApp from "../App";
import { STORAGE_KEYS } from "../app_constants";

const { h } = window;

const mocks = vi.hoisted(() => {
  const handlers = new Map<string, Set<(...args: any[]) => void>>();
  const socket = {
    id: "me",
    close: () => {},
    on: (event: string, handler: (...args: any[]) => void) => {
      if (!handlers.has(event)) {
        handlers.set(event, new Set());
      }
      handlers.get(event)!.add(handler);
    },
    once: () => {},
    off: (event: string) => {
      handlers.delete(event);
    },
    emit: () => {},
    // the reconnect pacing sets these
    io: {
      reconnectionDelay: () => {},
      randomizationFactor: () => {},
      reconnectionDelayMax: () => {},
    },
  };
  return {
    handlers,
    socket,
    trigger: (event: string, ...args: unknown[]) =>
      handlers.get(event)?.forEach((handler) => handler(...args)),
  };
});

vi.mock("../../excalidraw-app/data/firebase.ts", () => ({
  loadFromFirebase: async () => null,
  saveToFirebase: async () => null,
  isSavedToFirebase: () => true,
  loadFilesFromFirebase: async () => ({ loadedFiles: [], erroredFiles: [] }),
  saveFilesToFirebase: async () => ({
    savedFiles: new Map(),
    erroredFiles: new Map(),
  }),
}));

vi.mock("socket.io-client", () => ({ default: () => mocks.socket }));

// a valid AES-GCM key
const ROOM_LINK = "/#room=room,sTdLvMC_M3V8_vGa3UVRDg";

describe("joining a room from a link", () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    localStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("keeps where this browser docked the toolbar", async () => {
    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_APP_STATE,
      JSON.stringify({ toolbarPosition: "left" }),
    );
    window.history.replaceState(null, "", ROOM_LINK);

    // `render` waits for the editor to finish loading, which from a room
    // link is once the room has loaded: answer for the server meanwhile
    const rendered = render(<ExcalidrawApp />);
    await waitFor(() => {
      expect(mocks.handlers.has("first-in-room")).toBe(true);
    });
    await act(async () => {
      mocks.trigger("first-in-room");
      mocks.trigger("room-user-change", ["me"]);
    });
    await rendered;
    await waitFor(() => {
      expect(window.collab.portal.socketInitialized).toBe(true);
    });

    expect(h.state.toolbarPosition).toBe("left");
  });
});
