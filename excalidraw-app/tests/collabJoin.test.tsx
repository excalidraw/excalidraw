import { newElementWith, syncInvalidIndices } from "@excalidraw/element";
import {
  decryptData,
  encryptData,
} from "@excalidraw/excalidraw/data/encryption";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import { act, render, waitFor } from "@excalidraw/excalidraw/tests/test-utils";
import { vi } from "vitest";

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

const rectangle = (id: string) =>
  API.createElement({ type: "rectangle", id, width: 100, height: 100 });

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
};

/** the scene messages sent since the last call, decrypted */
const sentScenes = async () => {
  const scenes = await Promise.all(
    mocks.emitted
      .filter(([event]) => event === WS_EVENTS.SERVER)
      .map(async ([, to, encrypted, iv]) => {
        const { type, payload } = JSON.parse(
          new TextDecoder().decode(
            await decryptData(iv, encrypted, ROOM.roomKey),
          ),
        );
        return {
          to,
          type,
          ids: payload.elements.map((element: { id: string }) => element.id),
        };
      }),
  );
  mocks.emitted.length = 0;
  return scenes;
};

describe("collaboration when someone joins", () => {
  beforeEach(() => {
    mocks.handlers.clear();
    mocks.emitted.length = 0;
  });

  it("sends the scene to them, not to the room", async () => {
    await joinRoom();
    API.updateScene({ elements: syncInvalidIndices([rectangle("mine")]) });
    await waitFor(() => {
      expect(mocks.emitted.length).toBeGreaterThan(0);
    });
    // the change itself goes to the room
    expect(await sentScenes()).toEqual([
      { to: ROOM.roomId, type: WS_SUBTYPES.UPDATE, ids: ["mine"] },
    ]);

    await act(async () => {
      mocks.trigger("new-user", "joiner");
    });
    await waitFor(() => {
      expect(mocks.emitted.length).toBeGreaterThan(0);
    });

    expect(await sentScenes()).toEqual([
      { to: "joiner", type: WS_SUBTYPES.INIT, ids: ["mine"] },
    ]);
  });

  it("doesn't take what they got for what the room has", async () => {
    await joinRoom();

    // a collaborator's element, which the room has
    const [theirs] = syncInvalidIndices([rectangle("theirs")]);
    const { encryptedBuffer, iv } = await encryptData(
      ROOM.roomKey,
      JSON.stringify({
        type: WS_SUBTYPES.UPDATE,
        payload: { elements: [theirs] },
      }),
    );
    await act(async () => {
      mocks.trigger("client-broadcast", encryptedBuffer, iv);
    });
    await waitFor(() => {
      expect(h.elements.map((element) => element.id)).toEqual(["theirs"]);
    });
    mocks.emitted.length = 0;

    // Two changes to it in a row: the first one is sent at once, the second
    // one waits for its turn. Someone joins before it comes.
    const moved = newElementWith(theirs, { x: 10 });
    API.updateScene({ elements: [moved] });
    API.updateScene({ elements: [newElementWith(moved, { x: 20 })] });
    await act(async () => {
      mocks.trigger("new-user", "joiner");
    });
    await waitFor(() => {
      expect(mocks.emitted.length).toBe(3);
    });

    // they got the second change with the scene, the room still gets it
    const sent = await sentScenes();
    expect(sent.filter(({ to }) => to === "joiner")).toEqual([
      { to: "joiner", type: WS_SUBTYPES.INIT, ids: ["theirs"] },
    ]);
    expect(sent.filter(({ to }) => to === ROOM.roomId)).toEqual([
      { to: ROOM.roomId, type: WS_SUBTYPES.UPDATE, ids: ["theirs"] },
      { to: ROOM.roomId, type: WS_SUBTYPES.UPDATE, ids: ["theirs"] },
    ]);
  });

  it("sends the scene to the room when the server doesn't say who joined", async () => {
    await joinRoom();
    API.updateScene({ elements: syncInvalidIndices([rectangle("mine")]) });
    await waitFor(() => {
      expect(mocks.emitted.length).toBeGreaterThan(0);
    });
    mocks.emitted.length = 0;

    await act(async () => {
      mocks.trigger("new-user");
    });
    await waitFor(() => {
      expect(mocks.emitted.length).toBeGreaterThan(0);
    });

    expect(await sentScenes()).toEqual([
      { to: ROOM.roomId, type: WS_SUBTYPES.INIT, ids: ["mine"] },
    ]);
  });
});
