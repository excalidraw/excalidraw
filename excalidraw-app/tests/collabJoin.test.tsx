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
import { JOIN_ANSWER_STEP } from "../collab/joinAnswers";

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
      // without what a server may drop (the idle state, the pointer): when
      // that is sent has nothing to do with a join
      if (args[0] !== "server-volatile-broadcast") {
        emitted.push(args);
      }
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

const joinRoom = async ({
  members = ["me"],
}: {
  /** the room as the server lists it once this client joined */
  members?: string[];
} = {}) => {
  await render(<ExcalidrawApp />);

  act(() => {
    window.collab.startCollaboration(ROOM);
  });
  await waitFor(() => {
    expect(mocks.handlers.has("first-in-room")).toBe(true);
  });
  await act(async () => {
    mocks.trigger("first-in-room");
    mocks.trigger("room-user-change", members);
  });
  await waitFor(() => {
    expect(window.collab.portal.socketInitialized).toBe(true);
  });
};

/** the messages sent since the last call, decrypted, in the order sent */
const sentMessages = async () => {
  const messages = await Promise.all(
    mocks.emitted
      .filter(([event]) => event === WS_EVENTS.SERVER)
      .map(async ([, to, encrypted, iv]) => {
        const { type, payload } = JSON.parse(
          new TextDecoder().decode(
            await decryptData(iv, encrypted, ROOM.roomKey),
          ),
        );
        return type === WS_SUBTYPES.JOIN_ANSWERED
          ? { to, type, socketId: payload.socketId }
          : {
              to,
              type,
              ids: payload.elements.map(
                (element: { id: string }) => element.id,
              ),
            };
      }),
  );
  mocks.emitted.length = 0;
  return messages;
};

/** the scene messages sent since the last call */
const sentScenes = async () =>
  (await sentMessages()).filter(
    (message) => message.type !== WS_SUBTYPES.JOIN_ANSWERED,
  );

/** a message from another member of the room */
const receive = async (message: object) => {
  const { encryptedBuffer, iv } = await encryptData(
    ROOM.roomKey,
    JSON.stringify(message),
  );
  await act(async () => {
    mocks.trigger("client-broadcast", encryptedBuffer, iv);
  });
};

const wait = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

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
    // what tells the room, then the scene
    await waitFor(() => {
      expect(mocks.emitted.length).toBe(2);
    });

    expect(await sentScenes()).toEqual([
      { to: "joiner", type: WS_SUBTYPES.INIT, ids: ["mine"] },
    ]);
  });

  it("doesn't take what they got for what the room has", async () => {
    await joinRoom();

    // a collaborator's element, which the room has
    const [theirs] = syncInvalidIndices([rectangle("theirs")]);
    await receive({
      type: WS_SUBTYPES.UPDATE,
      payload: { elements: [theirs] },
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
    // the two changes, what tells the room, and the scene
    await waitFor(() => {
      expect(mocks.emitted.length).toBe(4);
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

    // and doesn't tell who it's for: it can't
    expect(await sentMessages()).toEqual([
      { to: ROOM.roomId, type: WS_SUBTYPES.INIT, ids: ["mine"] },
    ]);
  });
});

describe("collaboration when someone joins a room of several members", () => {
  beforeEach(() => {
    mocks.handlers.clear();
    mocks.emitted.length = 0;
  });

  it("tells the room that it sends the scene, before it does", async () => {
    await joinRoom();

    await act(async () => {
      mocks.trigger("new-user", "joiner");
    });
    await waitFor(() => {
      expect(mocks.emitted.length).toBe(2);
    });

    expect(await sentMessages()).toEqual([
      { to: ROOM.roomId, type: WS_SUBTYPES.JOIN_ANSWERED, socketId: "joiner" },
      { to: "joiner", type: WS_SUBTYPES.INIT, ids: [] },
    ]);
  });

  it("sends the scene at once when the others joined after it", async () => {
    await joinRoom();
    await act(async () => {
      mocks.trigger("new-user", "second");
      mocks.trigger("room-user-change", ["second", "me"]);
    });
    await waitFor(() => {
      expect(mocks.emitted.length).toBe(2);
    });
    mocks.emitted.length = 0;

    await act(async () => {
      mocks.trigger("new-user", "joiner");
    });
    await waitFor(() => {
      expect(mocks.emitted.length).toBe(2);
    });

    expect(await sentScenes()).toEqual([
      { to: "joiner", type: WS_SUBTYPES.INIT, ids: [] },
    ]);
  });

  it("waits for a member that was there before it, and sends the scene when that one doesn't", async () => {
    await joinRoom({ members: ["older", "me"] });

    await act(async () => {
      mocks.trigger("new-user", "joiner");
    });
    await wait(JOIN_ANSWER_STEP / 2);
    expect(mocks.emitted).toEqual([]);

    await waitFor(() => {
      expect(mocks.emitted.length).toBe(2);
    });
    expect(await sentMessages()).toEqual([
      { to: ROOM.roomId, type: WS_SUBTYPES.JOIN_ANSWERED, socketId: "joiner" },
      { to: "joiner", type: WS_SUBTYPES.INIT, ids: [] },
    ]);
  });

  it("doesn't send the scene when a member before it says it did", async () => {
    await joinRoom({ members: ["older", "me"] });

    await act(async () => {
      mocks.trigger("new-user", "joiner");
    });
    await receive({
      type: WS_SUBTYPES.JOIN_ANSWERED,
      payload: { socketId: "joiner" },
    });
    await wait(JOIN_ANSWER_STEP * 1.5);

    expect(mocks.emitted).toEqual([]);
  });

  it("doesn't send the scene to a user that said it has it", async () => {
    await joinRoom();

    // a member whose connection came back says so before it joins
    await receive({
      type: WS_SUBTYPES.JOIN_ANSWERED,
      payload: { socketId: "back again" },
    });
    await act(async () => {
      mocks.trigger("new-user", "back again");
    });
    await wait(JOIN_ANSWER_STEP / 2);

    expect(mocks.emitted).toEqual([]);
  });

  it("ignores an answer that names no user", async () => {
    await joinRoom({ members: ["older", "me"] });

    await act(async () => {
      mocks.trigger("new-user", "joiner");
    });
    await receive({ type: WS_SUBTYPES.JOIN_ANSWERED });
    await receive({ type: WS_SUBTYPES.JOIN_ANSWERED, payload: {} });

    await waitFor(() => {
      expect(mocks.emitted.length).toBe(2);
    });
  });
});

describe("collaboration when this client joins", () => {
  beforeEach(() => {
    mocks.handlers.clear();
    mocks.emitted.length = 0;
  });

  it("joins at once the first time, and tells the room nothing", async () => {
    await render(<ExcalidrawApp />);
    act(() => {
      window.collab.startCollaboration(ROOM);
    });
    await waitFor(() => {
      expect(mocks.handlers.has("init-room")).toBe(true);
    });

    act(() => {
      mocks.trigger("init-room");
    });

    expect(mocks.emitted).toEqual([["join-room", ROOM.roomId]]);
  });

  it("tells the room it has the scene when its connection comes back, before it joins", async () => {
    await joinRoom();

    await act(async () => {
      mocks.trigger("init-room");
    });
    await waitFor(() => {
      expect(mocks.emitted.length).toBe(2);
    });

    expect(mocks.emitted.map(([event]) => event)).toEqual([
      WS_EVENTS.SERVER,
      "join-room",
    ]);
    expect(mocks.emitted[1]).toEqual(["join-room", ROOM.roomId]);
    expect(await sentMessages()).toEqual([
      { to: ROOM.roomId, type: WS_SUBTYPES.JOIN_ANSWERED, socketId: "me" },
    ]);
  });

  it("is the newest member of the room once its connection came back", async () => {
    await joinRoom();
    // someone joined after this client, and was sent the scene by it
    await act(async () => {
      mocks.trigger("new-user", "other");
      mocks.trigger("room-user-change", ["me", "other"]);
    });
    await waitFor(() => {
      expect(mocks.emitted.length).toBe(2);
    });
    mocks.emitted.length = 0;

    await act(async () => {
      mocks.trigger("init-room");
    });
    await waitFor(() => {
      expect(mocks.emitted.length).toBe(2);
    });
    mocks.emitted.length = 0;
    // that one was in the room before this connection
    await act(async () => {
      mocks.trigger("room-user-change", ["other", "me"]);
      mocks.trigger("new-user", "joiner");
    });
    await wait(JOIN_ANSWER_STEP / 2);

    expect(mocks.emitted).toEqual([]);
  });
});
