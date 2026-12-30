import { syncInvalidIndices } from "@excalidraw/element";
import { encryptData } from "@excalidraw/excalidraw/data/encryption";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import { act, render, waitFor } from "@excalidraw/excalidraw/tests/test-utils";
import { vi } from "vitest";

import type { SocketId } from "@excalidraw/excalidraw/types";

import ExcalidrawApp from "../App";
import {
  INITIAL_SCENE_UPDATE_TIMEOUT,
  WS_EVENTS,
  WS_SUBTYPES,
} from "../app_constants";

const { h } = window;

const mocks = vi.hoisted(() => {
  type Handler = (...args: any[]) => unknown;

  const createSocket = (id: string) => {
    const handlers = new Map<string, Set<Handler>>();
    const emitted: any[][] = [];
    return {
      id,
      emitted,
      close: () => {},
      on: (event: string, handler: Handler) => {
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
      io: {
        reconnectionDelay: () => {},
        randomizationFactor: () => {},
        reconnectionDelayMax: () => {},
      },
      listensTo: (event: string) => handlers.has(event),
      /** resolves once every handler is done with the event */
      trigger: (event: string, ...args: unknown[]) =>
        Promise.all(
          [...(handlers.get(event) ?? [])].map((handler) => handler(...args)),
        ),
    };
  };

  const sockets: ReturnType<typeof createSocket>[] = [];
  // every connection gets its own socket, as from the real client
  const connect = () => {
    const socket = createSocket(`socket-${sockets.length}`);
    sockets.push(socket);
    return socket;
  };

  const loadFromFirebase = vi.fn(
    async (roomId: string): Promise<unknown[] | null> => null,
  );
  const saveToFirebase = vi.fn(async (): Promise<unknown[] | null> => null);

  return { sockets, connect, loadFromFirebase, saveToFirebase };
});

vi.mock("../../excalidraw-app/data/firebase.ts", () => ({
  loadFromFirebase: mocks.loadFromFirebase,
  saveToFirebase: mocks.saveToFirebase,
  isSavedToFirebase: () => true,
  loadFilesFromFirebase: async () => ({ loadedFiles: [], erroredFiles: [] }),
  saveFilesToFirebase: async () => ({
    savedFiles: new Map(),
    erroredFiles: new Map(),
  }),
}));

vi.mock("socket.io-client", () => ({ default: mocks.connect }));

// a valid AES-GCM key, messages are encrypted with it
const ROOM = { roomId: "room", roomKey: "sTdLvMC_M3V8_vGa3UVRDg" };
const NEXT_ROOM = { roomId: "next-room", roomKey: ROOM.roomKey };
const OTHER = "other" as SocketId;

/** joins `room` as the first one in it, and returns its connection */
const join = async (room: typeof ROOM) => {
  const index = mocks.sockets.length;
  act(() => {
    window.collab.startCollaboration(room);
  });
  await waitFor(() => {
    expect(mocks.sockets[index]?.listensTo("first-in-room")).toBe(true);
  });
  const socket = mocks.sockets[index];
  await act(async () => {
    await socket.trigger("first-in-room");
  });
  await waitFor(() => {
    expect(window.collab.portal.socketInitialized).toBe(true);
  });
  return socket;
};

/** a message from a collaborator, encrypted as on the wire */
const message = async (data: unknown) => {
  const { encryptedBuffer, iv } = await encryptData(
    ROOM.roomKey,
    JSON.stringify(data),
  );
  return [encryptedBuffer, iv] as const;
};

/**
 * Holds the next call up until released, as when the room is left while a
 * message is being encrypted or decrypted.
 */
const holdNext = (method: "encrypt" | "decrypt") => {
  const original: (...args: any[]) => Promise<ArrayBuffer> =
    window.crypto.subtle[method].bind(window.crypto.subtle);
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reach!: () => void;
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  vi.spyOn(window.crypto.subtle, method).mockImplementationOnce(
    async (...args: any[]) => {
      reach();
      await released;
      return original(...args);
    },
  );
  return { release, reached };
};

const sentPointers = (socket: { emitted: any[][] }) =>
  socket.emitted.filter(([event]) => event === WS_EVENTS.SERVER_VOLATILE);

describe("collaboration after leaving a room", () => {
  beforeEach(() => {
    mocks.sockets.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("ignores a scene update it was still decrypting", async () => {
    await render(<ExcalidrawApp />);
    const socket = await join(ROOM);

    const [late] = syncInvalidIndices([
      API.createElement({ type: "rectangle", id: "late", width: 9, height: 9 }),
    ]);
    const update = await message({
      type: WS_SUBTYPES.UPDATE,
      payload: { elements: [late] },
    });

    const decrypting = holdNext("decrypt");
    const handled = socket.trigger("client-broadcast", ...update);
    await decrypting.reached;

    await act(async () => {
      window.collab.stopCollaboration(false);
    });
    await act(async () => {
      decrypting.release();
      await handled;
    });

    expect(h.elements).toEqual([]);
  });

  it("ignores a pointer update it was still decrypting", async () => {
    await render(<ExcalidrawApp />);
    const socket = await join(ROOM);
    const updatePointer = vi.spyOn(
      window.collab.excalidrawAPI,
      "updateCollaboratorPointer",
    );

    const pointer = await message({
      type: WS_SUBTYPES.MOUSE_LOCATION,
      payload: {
        socketId: OTHER,
        pointer: { x: 10, y: 0, tool: "pointer" },
        button: "up",
        selectedElementIds: {},
        username: "Other",
        samples: [[1000, 10, 0]],
      },
    });

    const decrypting = holdNext("decrypt");
    const handled = socket.trigger("client-broadcast", ...pointer);
    await decrypting.reached;

    await act(async () => {
      window.collab.stopCollaboration(false);
    });
    await act(async () => {
      decrypting.release();
      await handled;
    });

    // nobody comes back as a collaborator of a room that was left
    expect(h.state.collaborators.size).toBe(0);
    expect(updatePointer).not.toHaveBeenCalled();
  });

  it("sends nothing of it to the next room", async () => {
    await render(<ExcalidrawApp />);
    const socket = await join(ROOM);
    const { portal } = window.collab;

    // one pointer update being encrypted, one waiting behind it
    const encrypting = holdNext("encrypt");
    const first = portal.broadcastMouseLocation({
      pointer: { x: 1, y: 0, tool: "pointer" },
      button: "up",
      samples: [[1000, 1, 0]],
    });
    const second = portal.broadcastMouseLocation({
      pointer: { x: 2, y: 0, tool: "pointer" },
      button: "up",
      samples: [[1001, 2, 0]],
    });
    await encrypting.reached;

    await act(async () => {
      window.collab.stopCollaboration(false);
    });
    const next = await join(NEXT_ROOM);
    expect(next).not.toBe(socket);

    encrypting.release();
    await Promise.all([first, second]);

    expect(sentPointers(next)).toEqual([]);
    expect(sentPointers(socket)).toEqual([]);
  });

  it("still sends pointer updates to the room it is in", async () => {
    await render(<ExcalidrawApp />);
    const socket = await join(ROOM);
    const { portal } = window.collab;

    await portal.broadcastMouseLocation({
      pointer: { x: 1, y: 0, tool: "pointer" },
      button: "up",
      samples: [[1000, 1, 0]],
    });

    expect(sentPointers(socket).map(([, roomId]) => roomId)).toEqual([
      ROOM.roomId,
    ]);
  });
});

describe("opening the link of another room while in a room", () => {
  const openLink = async ({ roomId, roomKey }: typeof ROOM) => {
    const index = mocks.sockets.length;
    await act(async () => {
      window.location.hash = `#room=${roomId},${roomKey}`;
    });
    await waitFor(() => {
      expect(window.collab.portal.roomId).toBe(roomId);
      expect(mocks.sockets[index]?.listensTo("first-in-room")).toBe(true);
    });
    return mocks.sockets[index];
  };

  const enter = (socket: { trigger: (event: string) => Promise<unknown> }) =>
    act(async () => {
      await socket.trigger("first-in-room");
    });

  /** lets go of a held up request, and waits for all that comes of it */
  const finish = (request: () => void) =>
    act(async () => {
      request();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

  const [drawing] = syncInvalidIndices([
    API.createElement({ type: "rectangle", id: "A", width: 9, height: 9 }),
  ]);

  beforeEach(() => {
    mocks.sockets.length = 0;
    window.history.replaceState({}, "", "/");
  });

  afterEach(async () => {
    await act(async () => {
      window.collab.stopCollaboration(false);
    });
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.history.replaceState({}, "", "/");
  });

  it("switches to that room", async () => {
    await render(<ExcalidrawApp />);
    const socket = await openLink(ROOM);
    await enter(socket);
    API.setElements([drawing]);
    const close = vi.spyOn(socket, "close");

    await enter(await openLink(NEXT_ROOM));

    expect(close).toHaveBeenCalled();
    expect(window.collab.portal.roomId).toBe(NEXT_ROOM.roomId);
    expect(window.collab.getActiveRoomLink()).toContain(NEXT_ROOM.roomId);
    expect(h.elements).toEqual([]);
  });

  it("doesn't bring along what it was still saving", async () => {
    await render(<ExcalidrawApp />);
    await enter(await openLink(ROOM));
    API.setElements([drawing]);

    let saved!: (elements: unknown[]) => void;
    mocks.saveToFirebase.mockImplementationOnce(
      () => new Promise((resolve) => (saved = resolve)),
    );
    await enter(await openLink(NEXT_ROOM));
    await finish(() => saved([drawing]));

    expect(h.elements).toEqual([]);
  });

  it("shows what it was still saving when coming back", async () => {
    await render(<ExcalidrawApp />);
    await enter(await openLink(ROOM));
    API.setElements([drawing]);

    let saved!: (elements: unknown[]) => void;
    mocks.saveToFirebase.mockImplementationOnce(
      () => new Promise((resolve) => (saved = resolve)),
    );
    await enter(await openLink(NEXT_ROOM));
    await enter(await openLink(ROOM));
    await finish(() => saved([drawing]));

    expect(h.elements).toEqual([expect.objectContaining({ id: drawing.id })]);
  });

  it("doesn't bring along what it was still loading", async () => {
    await render(<ExcalidrawApp />);
    let loaded!: (elements: unknown[]) => void;
    mocks.loadFromFirebase.mockImplementationOnce(
      () => new Promise((resolve) => (loaded = resolve)),
    );
    const entering = enter(await openLink(ROOM));
    await openLink(NEXT_ROOM);
    await finish(() => loaded([drawing]));
    await entering;

    expect(h.elements).toEqual([]);
    expect(window.collab.portal.socketInitialized).toBe(false);
  });

  it("doesn't load the scene of the room it left", async () => {
    await render(<ExcalidrawApp />);
    mocks.loadFromFirebase.mockClear();
    vi.useFakeTimers();

    // neither room says anything, so its scene is loaded after a while
    await openLink(ROOM);
    await openLink(NEXT_ROOM);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * INITIAL_SCENE_UPDATE_TIMEOUT);
    });

    expect(mocks.loadFromFirebase.mock.calls.map(([roomId]) => roomId)).toEqual(
      [NEXT_ROOM.roomId],
    );
  });
});
