import { actionClearCanvas } from "@excalidraw/excalidraw/actions/actionCanvas";
import {
  decryptData,
  encryptData,
} from "@excalidraw/excalidraw/data/encryption";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import { act, render, waitFor } from "@excalidraw/excalidraw/tests/test-utils";
import { vi } from "vitest";

import type { SocketId } from "@excalidraw/excalidraw/types";

import ExcalidrawApp from "../App";
import { WS_EVENTS, WS_SUBTYPES } from "../app_constants";

const { h } = window;

const mocks = vi.hoisted(() => {
  const handlers = new Map<string, Set<(...args: any[]) => void>>();
  const emitted: any[][] = [];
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
    emit: (...args: any[]) => {
      emitted.push(args);
    },
    // the reconnect pacing sets these
    io: {
      reconnectionDelay: () => {},
      randomizationFactor: () => {},
      reconnectionDelayMax: () => {},
    },
  };
  return {
    socket,
    handlers,
    emitted,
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

// a valid AES-GCM key, messages are encrypted with it
const ROOM = { roomId: "room", roomKey: "sTdLvMC_M3V8_vGa3UVRDg" };
const OTHER = "other" as SocketId;

const joinRoom = async () => {
  await render(<ExcalidrawApp />);

  act(() => {
    window.collab.startCollaboration(ROOM);
  });
  await waitFor(() => {
    expect(mocks.handlers.has("first-in-room")).toBe(true);
  });
  await act(async () => {
    mocks.trigger("first-in-room");
  });
  await waitFor(() => {
    expect(window.collab.portal.socketInitialized).toBe(true);
  });
  await act(async () => {
    mocks.trigger("room-user-change", [mocks.socket.id, OTHER]);
  });
};

/** a pointer update from the other collaborator, encrypted as on the wire */
const pointerMessage = async (x: number, t: number, withScene?: boolean) => {
  const { encryptedBuffer, iv } = await encryptData(
    ROOM.roomKey,
    JSON.stringify({
      type: WS_SUBTYPES.MOUSE_LOCATION,
      payload: {
        socketId: OTHER,
        pointer: { x, y: 0, tool: "pointer" },
        button: "up",
        selectedElementIds: {},
        username: "Other",
        samples: [[t, x, 0]],
        withScene,
      },
    }),
  );
  return [encryptedBuffer, iv] as const;
};

/** makes the next call take longer than the ones after it */
const slowDownNext = (method: "encrypt" | "decrypt") => {
  const original: (...args: any[]) => Promise<ArrayBuffer> =
    window.crypto.subtle[method].bind(window.crypto.subtle);
  vi.spyOn(window.crypto.subtle, method).mockImplementationOnce(
    async (...args: any[]) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return original(...args);
    },
  );
};

describe("collaboration pointers", () => {
  beforeEach(() => {
    mocks.handlers.clear();
    mocks.emitted.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("gives the editor its collaborators back after the canvas is cleared", async () => {
    await joinRoom();

    await act(async () => {
      mocks.trigger("client-broadcast", ...(await pointerMessage(10, 1000)));
    });
    await waitFor(() => {
      expect(h.state.collaborators.get(OTHER)?.username).toBe("Other");
    });

    API.executeAction(actionClearCanvas);
    expect(h.state.collaborators.size).toBe(0);

    // nothing about the collaborator changed but the pointer
    await act(async () => {
      mocks.trigger("client-broadcast", ...(await pointerMessage(20, 1050)));
    });
    await waitFor(() => {
      expect(h.state.collaborators.get(OTHER)?.username).toBe("Other");
    });
  });

  it("sends pointer updates in the order they were made", async () => {
    await joinRoom();
    mocks.emitted.length = 0;

    slowDownNext("encrypt");
    const { portal } = window.collab;
    portal.broadcastMouseLocation({
      pointer: { x: 1, y: 0, tool: "pointer" },
      button: "up",
      samples: [[1000, 1, 0]],
    });
    await portal.broadcastMouseLocation({
      pointer: { x: 2, y: 0, tool: "pointer" },
      button: "down",
      samples: [[1001, 2, 0]],
    });

    const sent = await Promise.all(
      mocks.emitted
        .filter(([event]) => event === WS_EVENTS.SERVER_VOLATILE)
        .map(async ([, , encrypted, iv]) =>
          JSON.parse(
            new TextDecoder().decode(
              await decryptData(iv, encrypted, ROOM.roomKey),
            ),
          ),
        ),
    );
    expect(
      sent
        .filter(({ type }) => type === WS_SUBTYPES.MOUSE_LOCATION)
        .map(({ payload }) => payload.pointer.x),
    ).toEqual([1, 2]);
  });

  it("sends a pointer that goes with a scene change as a message that must arrive", async () => {
    await joinRoom();
    const { collab } = window;
    const move = (x: number) =>
      collab.onPointerUpdate({
        pointer: { x, y: 0, tool: "pointer" },
        button: "down",
        pointersMap: new Map(),
      });

    move(10);
    // until it counts as resting there, and that was sent
    await new Promise((resolve) => setTimeout(resolve, 150));
    mocks.emitted.length = 0;

    // movement on its own: the server may drop it when it's busy
    move(20);
    // and movement that changes the scene: the server drops a message that
    // comes right behind another one, and this one comes with a scene update
    move(30);
    API.updateScene({
      elements: [
        API.createElement({ type: "rectangle", id: "dragged", x: 30 }),
      ],
    });

    // the pointer, the scene update, and the pointer coming to rest
    await waitFor(() => {
      expect(
        mocks.emitted.filter(([event]) => event === WS_EVENTS.SERVER),
      ).toHaveLength(3);
    });
    const sent = await Promise.all(
      mocks.emitted
        .filter(([event]) =>
          [WS_EVENTS.SERVER, WS_EVENTS.SERVER_VOLATILE].includes(event),
        )
        .map(async ([event, , encrypted, iv]) => ({
          event,
          ...JSON.parse(
            new TextDecoder().decode(
              await decryptData(iv, encrypted, ROOM.roomKey),
            ),
          ),
        })),
    );

    const pointers = sent.filter(
      ({ type }) => type === WS_SUBTYPES.MOUSE_LOCATION,
    );
    expect(
      pointers.map(({ event, payload }) => [
        payload.pointer.x,
        event,
        payload.withScene,
      ]),
    ).toEqual([
      [20, WS_EVENTS.SERVER_VOLATILE, false],
      // marked: receivers keep the cursor on what it drags
      [30, WS_EVENTS.SERVER, true],
      // where it stopped: nothing follows to make up for that
      [30, WS_EVENTS.SERVER, false],
    ]);
    expect(
      sent
        .filter(({ type }) => type === WS_SUBTYPES.UPDATE)
        .map(({ event }) => event),
    ).toEqual([WS_EVENTS.SERVER]);
  });

  it("applies pointer updates in the order they arrived", async () => {
    await joinRoom();
    const update = vi.spyOn(
      window.collab.excalidrawAPI,
      "updateCollaboratorPointer",
    );

    const first = await pointerMessage(1, 1000);
    const second = await pointerMessage(2, 1001, true);
    slowDownNext("decrypt");
    await act(async () => {
      mocks.trigger("client-broadcast", ...first);
      mocks.trigger("client-broadcast", ...second);
    });

    await waitFor(() => {
      expect(update).toHaveBeenCalledTimes(2);
    });
    expect(
      update.mock.calls.map(([, { pointer, withScene }]) => [
        pointer.x,
        withScene,
      ]),
    ).toEqual([
      [1, undefined],
      // what tells it the pointer went with a scene update goes along
      [2, true],
    ]);
  });
});
