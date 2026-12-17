import {
  getVisibleSceneBounds,
  mutateElement,
  newElementWith,
  syncInvalidIndices,
} from "@excalidraw/element";
import {
  decryptData,
  encryptData,
} from "@excalidraw/excalidraw/data/encryption";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import { actionZoomIn } from "@excalidraw/excalidraw/actions/actionCanvas";
import { act, render, waitFor } from "@excalidraw/excalidraw/tests/test-utils";
import { vi } from "vitest";

import { UserIdleState } from "@excalidraw/common";
import { t } from "@excalidraw/excalidraw/i18n";
import {
  SentElements,
  decodeMessages,
  encodeMessages,
} from "@excalidraw/excalidraw";

import type { ExcalidrawElement } from "@excalidraw/element/types";
import type { SocketId } from "@excalidraw/excalidraw/types";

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
const ME = mocks.socket.id as SocketId;
const OTHER = "other" as SocketId;
const IV_LENGTH = 12;

const FIRST_FORMAT_EVENTS: string[] = [
  WS_EVENTS.SERVER,
  WS_EVENTS.SERVER_VOLATILE,
];
const SECOND_FORMAT_EVENTS: string[] = [
  WS_EVENTS.SERVER_V2,
  WS_EVENTS.SERVER_VOLATILE_V2,
];

const rectangle = (id: string) =>
  syncInvalidIndices([
    API.createElement({ type: "rectangle", id, width: 100, height: 100 }),
  ])[0];

/**
 * Joins a room through a server that relays the formats up to `protocol`,
 * and lists `legacy` as the members that only read the first one.
 */
const joinRoom = async ({
  protocol = 2,
  legacy = [],
  members = [ME, OTHER],
}: {
  protocol?: number | null;
  /** null for a server that doesn't say, false for no list at all */
  legacy?: SocketId[] | null | false;
  /** the room as the server lists it */
  members?: SocketId[];
} = {}) => {
  await render(<ExcalidrawApp />);

  act(() => {
    window.collab.startCollaboration(ROOM);
  });
  await waitFor(() => {
    expect(mocks.handlers.has("first-in-room")).toBe(true);
  });
  await act(async () => {
    mocks.trigger("init-room", ...(protocol ? [{ protocol }] : []));
    mocks.trigger("first-in-room");
  });
  await waitFor(() => {
    expect(window.collab.portal.socketInitialized).toBe(true);
  });
  if (legacy !== false) {
    await act(async () => {
      mocks.trigger(
        "room-user-change",
        members,
        ...(legacy ? [{ legacy }] : []),
      );
    });
  }
};

/**
 * The connection comes back: the server greets it, with what `server` says it
 * relays, and this client joins the room again.
 */
const comeBack = async (...server: unknown[]) => {
  mocks.emitted.length = 0;
  await act(async () => {
    mocks.trigger("init-room", ...server);
  });
  await waitFor(() => {
    expect(joinEvents()).toHaveLength(1);
  });
};

type Sent = { event: string; to: string; messages: any[] };

/** what was sent since the last call, decrypted, in the order it left */
const takeSent = async (): Promise<Sent[]> => {
  const emitted = mocks.emitted.splice(0);
  const sent = await Promise.all(
    emitted.map(async ([event, to, ...data]): Promise<Sent | null> => {
      if (SECOND_FORMAT_EVENTS.includes(event)) {
        const bytes = new Uint8Array(data[0]);
        const decrypted = await decryptData(
          bytes.slice(0, IV_LENGTH),
          bytes.slice(IV_LENGTH),
          ROOM.roomKey,
        );
        return {
          event,
          to,
          messages: decodeMessages(new Uint8Array(decrypted)),
        };
      }
      if (FIRST_FORMAT_EVENTS.includes(event)) {
        const [encrypted, iv] = data;
        const decrypted = await decryptData(iv, encrypted, ROOM.roomKey);
        return {
          event,
          to,
          messages: [JSON.parse(new TextDecoder().decode(decrypted))],
        };
      }
      return null;
    }),
  );
  return sent.filter((message): message is Sent => !!message);
};

/** resolves once something was sent in either format */
const untilSent = () =>
  waitFor(() => {
    expect(
      mocks.emitted.some(
        ([event]) =>
          FIRST_FORMAT_EVENTS.includes(event) ||
          SECOND_FORMAT_EVENTS.includes(event),
      ),
    ).toBe(true);
  });

/** lets what is being encrypted or decrypted get through */
const settle = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
};

/** a scene change made here, and what it sent */
const change = async (elements: readonly ExcalidrawElement[]) => {
  API.updateScene({ elements });
  await untilSent();
  await settle();
  return takeSent();
};

/** messages from a collaborator in the second format, as on the wire */
const frame = async (...messages: unknown[]) => {
  const { encryptedBuffer, iv } = await encryptData(
    ROOM.roomKey,
    encodeMessages(messages),
  );
  const message = new Uint8Array(iv.length + encryptedBuffer.byteLength);
  message.set(iv);
  message.set(new Uint8Array(encryptedBuffer), iv.length);
  return message.buffer;
};

const receive = async (...messages: unknown[]) => {
  const message = await frame(...messages);
  await act(async () => {
    mocks.trigger(WS_EVENTS.CLIENT_V2, message);
  });
};

/** a message from a collaborator in the first format, as on the wire */
const receiveInFirstFormat = async (message: unknown) => {
  const { encryptedBuffer, iv } = await encryptData(
    ROOM.roomKey,
    JSON.stringify(message),
  );
  await act(async () => {
    mocks.trigger(WS_EVENTS.CLIENT, encryptedBuffer, iv);
  });
};

const sceneUpdate = (
  elements: readonly ExcalidrawElement[],
  patches?: unknown[],
) => ({
  type: WS_SUBTYPES.UPDATE,
  payload: { elements, ...(patches && { patches }), socketId: OTHER },
});

const sentSceneUpdate = (elements: readonly ExcalidrawElement[]) => ({
  type: WS_SUBTYPES.UPDATE,
  payload: { elements: JSON.parse(JSON.stringify(elements)), socketId: ME },
});

const pointerUpdate = (
  x: number,
  selectedElementIds?: Record<string, true>,
) => ({
  type: WS_SUBTYPES.MOUSE_LOCATION,
  payload: {
    socketId: OTHER,
    pointer: { x, y: 0, tool: "pointer" },
    button: "up",
    username: "Other",
    samples: [[1000 + x, x, 0]],
    ...(selectedElementIds ? { selectedElementIds } : null),
  },
});

const sendPointer = (x: number, volatile?: boolean) =>
  window.collab.portal.broadcastMouseLocation(
    {
      pointer: { x, y: 0, tool: "pointer" },
      button: "up",
      samples: [[1000 + x, x, 0]],
    },
    volatile,
  );

/**
 * Lets time pass at once. The clock keeps running: stopped, the timers that
 * read it never fire.
 */
const movableClock = () => {
  const now = Date.now.bind(Date);
  let ahead = 0;
  vi.spyOn(Date, "now").mockImplementation(() => now() + ahead);
  return (ms: number) => {
    ahead += ms;
  };
};

const joinEvents = () =>
  mocks.emitted
    .filter(([event]) => event.startsWith("join-room"))
    .map(([event, roomId]) => [event, roomId]);

describe("collaboration message formats", () => {
  beforeEach(() => {
    mocks.handlers.clear();
    mocks.emitted.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("joining a room", () => {
    it("asks for the second format from a server that relays it", async () => {
      await joinRoom({ protocol: 2 });

      expect(joinEvents()).toEqual([[WS_EVENTS.JOIN_ROOM_V2, ROOM.roomId]]);
    });

    it("asks for the second format from a server that relays newer ones too", async () => {
      await joinRoom({ protocol: 3 });

      expect(joinEvents()).toEqual([[WS_EVENTS.JOIN_ROOM_V2, ROOM.roomId]]);
    });

    it.each([null, 1])(
      "joins as ever when the server says it relays: %s",
      async (protocol) => {
        await joinRoom({ protocol, legacy: null });

        expect(joinEvents()).toEqual([[WS_EVENTS.JOIN_ROOM, ROOM.roomId]]);

        const element = rectangle("mine");
        expect(await change([element])).toEqual([
          {
            event: WS_EVENTS.SERVER,
            to: ROOM.roomId,
            messages: [sentSceneUpdate([element])],
          },
        ]);

        // every time, never as what changed
        const moved = newElementWith(element, { x: 50 });
        expect(await change([moved])).toEqual([
          {
            event: WS_EVENTS.SERVER,
            to: ROOM.roomId,
            messages: [sentSceneUpdate([moved])],
          },
        ]);

        await sendPointer(1);
        await sendPointer(2);
        const pointers = await takeSent();
        expect(pointers.map(({ event }) => event)).toEqual([
          WS_EVENTS.SERVER_VOLATILE,
          WS_EVENTS.SERVER_VOLATILE,
        ]);
        expect(
          pointers.map(
            ({ messages }) => "selectedElementIds" in messages[0].payload,
          ),
        ).toEqual([true, true]);
      },
    );

    it("goes back to the first format on a server that only relays that", async () => {
      await joinRoom({ protocol: 2 });
      const element = rectangle("mine");
      await change([element]);
      mocks.emitted.length = 0;

      // the connection came back, to a server that says nothing
      await comeBack();
      expect(joinEvents()).toEqual([[WS_EVENTS.JOIN_ROOM, ROOM.roomId]]);
      mocks.emitted.length = 0;

      const moved = newElementWith(element, { x: 50 });
      expect(await change([moved])).toEqual([
        {
          event: WS_EVENTS.SERVER,
          to: ROOM.roomId,
          messages: [sentSceneUpdate([moved])],
        },
      ]);
    });
  });

  describe("sending to a room where everyone reads the second format", () => {
    it("sends an element, then what changes in it", async () => {
      await joinRoom();
      mocks.emitted.length = 0;

      const element = rectangle("mine");
      expect(await change([element])).toEqual([
        {
          event: WS_EVENTS.SERVER_V2,
          to: ROOM.roomId,
          messages: [sentSceneUpdate([element])],
        },
      ]);

      const moved = newElementWith(element, { x: 50 });
      expect(await change([moved])).toEqual([
        {
          event: WS_EVENTS.SERVER_V2,
          to: ROOM.roomId,
          messages: [
            {
              type: WS_SUBTYPES.UPDATE,
              payload: {
                elements: [],
                patches: [
                  [
                    "mine",
                    element.version,
                    element.versionNonce,
                    {
                      x: 50,
                      version: moved.version,
                      versionNonce: moved.versionNonce,
                    },
                  ],
                ],
                // who to ask for the element
                socketId: ME,
              },
            },
          ],
        },
      ]);
    });

    it("sends a pointer and the change it made as one message", async () => {
      await joinRoom();
      mocks.emitted.length = 0;

      sendPointer(5);
      const sent = await change([rectangle("mine")]);

      expect(sent).toHaveLength(1);
      expect(sent[0].event).toBe(WS_EVENTS.SERVER_V2);
      expect(sent[0].to).toBe(ROOM.roomId);
      expect(sent[0].messages.map(({ type }) => type)).toEqual([
        WS_SUBTYPES.MOUSE_LOCATION,
        WS_SUBTYPES.UPDATE,
      ]);
    });

    it("sends a pointer alone as a message that may be dropped", async () => {
      await joinRoom();
      // the first one tells the selection: that has to arrive
      await sendPointer(1);
      mocks.emitted.length = 0;

      await sendPointer(5);

      const sent = await takeSent();
      expect(sent.map(({ event, to }) => [event, to])).toEqual([
        [WS_EVENTS.SERVER_VOLATILE_V2, ROOM.roomId],
      ]);
      expect(sent[0].messages).toEqual([
        {
          type: WS_SUBTYPES.MOUSE_LOCATION,
          payload: {
            socketId: ME,
            pointer: { x: 5, y: 0, tool: "pointer" },
            button: "up",
            username: window.collab.state.username,
            samples: [[1005, 5, 0]],
          },
        },
      ]);
    });

    it("sends a pointer that has to arrive as a message that isn't dropped", async () => {
      await joinRoom();
      mocks.emitted.length = 0;

      await sendPointer(5, false);

      const sent = await takeSent();
      expect(sent.map(({ event, to }) => [event, to])).toEqual([
        [WS_EVENTS.SERVER_V2, ROOM.roomId],
      ]);
      expect(sent[0].messages[0].payload.pointer.x).toBe(5);
    });

    it("sends messages made one after another in that order", async () => {
      await joinRoom();
      mocks.emitted.length = 0;

      // the first one takes longer to encrypt
      const encrypt = window.crypto.subtle.encrypt.bind(window.crypto.subtle);
      vi.spyOn(window.crypto.subtle, "encrypt").mockImplementationOnce(
        async (...args) => {
          await new Promise((resolve) => setTimeout(resolve, 30));
          return encrypt(...args);
        },
      );
      const first = sendPointer(1);
      await Promise.resolve();
      await Promise.all([first, sendPointer(2)]);

      const sent = await takeSent();
      expect(sent.map(({ messages }) => messages[0].payload.pointer.x)).toEqual(
        [1, 2],
      );
    });

    it("tells the selection when it changed, as an update that has to arrive, and once a second", async () => {
      await joinRoom();
      const element = rectangle("mine");
      await change([element]);
      const wait = movableClock();
      const { SERVER_V2: arrives, SERVER_VOLATILE_V2: mayDrop } = WS_EVENTS;

      const sentSelection = async () => {
        const [{ event, messages }] = await takeSent();
        return [event, messages[0].payload.selectedElementIds];
      };

      await sendPointer(1);
      expect(await sentSelection()).toEqual([arrives, {}]);

      // the same one isn't said again
      await sendPointer(2);
      expect(await sentSelection()).toEqual([mayDrop, undefined]);

      // another one has to arrive: no update after it says it again
      API.setSelectedElements([element]);
      await sendPointer(3);
      expect(await sentSelection()).toEqual([arrives, { mine: true }]);
      await sendPointer(4);
      expect(await sentSelection()).toEqual([mayDrop, undefined]);

      // until a second passed, in case the update that said it was dropped
      wait(500);
      await sendPointer(5);
      expect(await sentSelection()).toEqual([mayDrop, undefined]);
      wait(500);
      await sendPointer(6);
      expect(await sentSelection()).toEqual([mayDrop, { mine: true }]);
      wait(500);
      await sendPointer(7);
      expect(await sentSelection()).toEqual([mayDrop, undefined]);
    });

    it("sends nothing in the first format", async () => {
      await joinRoom();
      mocks.emitted.length = 0;

      const element = rectangle("mine");
      await sendPointer(1);
      const sent = [
        ...(await takeSent()),
        ...(await change([element])),
        ...(await change([newElementWith(element, { x: 50 })])),
      ];
      await window.collab.portal.broadcastIdleChange(UserIdleState.IDLE);
      sent.push(...(await takeSent()));

      expect(sent.map(({ event }) => event)).toEqual([
        // the pointer, telling the selection for the first time
        WS_EVENTS.SERVER_V2,
        WS_EVENTS.SERVER_V2,
        WS_EVENTS.SERVER_V2,
        WS_EVENTS.SERVER_VOLATILE_V2,
      ]);
    });
  });

  describe("sending to a room where someone only reads the first format", () => {
    it("marks the pointer that made a change in the first format only", async () => {
      // someone reads only the first format: every message goes in both
      await joinRoom({ legacy: [OTHER] });
      const move = (x: number) =>
        window.collab.onPointerUpdate({
          pointer: { x, y: 0, tool: "pointer" },
          button: "down",
          pointersMap: new Map(),
        });
      move(10);
      // until it counts as resting there, and that was sent
      await new Promise((resolve) => setTimeout(resolve, 150));
      await settle();
      mocks.emitted.length = 0;

      // movement on its own, then movement that changes the scene
      move(20);
      move(30);
      const sent = await change([rectangle("mine")]);

      const pointersIn = (events: string[]) =>
        sent
          .filter(({ event }) => events.includes(event))
          .flatMap(({ messages }) => messages)
          .filter(({ type }) => type === WS_SUBTYPES.MOUSE_LOCATION)
          .map(({ payload }) => [payload.pointer.x, payload.withScene]);
      expect(
        pointersIn([WS_EVENTS.SERVER, WS_EVENTS.SERVER_VOLATILE]),
      ).toContainEqual([30, true]);
      // the frame it leaves in with the scene update says so
      const frame = sent.find(
        ({ event, messages }) =>
          event === WS_EVENTS.SERVER_V2 &&
          messages.some(({ type }) => type === WS_SUBTYPES.UPDATE),
      );
      expect(
        frame?.messages
          .filter(({ type }) => type === WS_SUBTYPES.MOUSE_LOCATION)
          .map(({ payload }) => [payload.pointer.x, "withScene" in payload]),
      ).toContainEqual([30, false]);
    });

    it("sends every change in both", async () => {
      await joinRoom({ legacy: [OTHER] });
      mocks.emitted.length = 0;

      const element = rectangle("mine");
      await change([element]);
      const moved = newElementWith(element, { x: 50 });
      const sent = await change([moved]);

      expect(sent.map(({ event, to }) => [event, to]).sort()).toEqual([
        [WS_EVENTS.SERVER, ROOM.roomId],
        [WS_EVENTS.SERVER_V2, ROOM.roomId],
      ]);
      const first = sent.find(({ event }) => event === WS_EVENTS.SERVER)!;
      const second = sent.find(({ event }) => event === WS_EVENTS.SERVER_V2)!;
      // the element for who can't apply what changed in it
      expect(first.messages).toEqual([sentSceneUpdate([moved])]);
      expect(second.messages[0].payload.elements).toEqual([]);
      expect(second.messages[0].payload.patches).toHaveLength(1);
    });

    it("sends every pointer in both, with the selection in the first", async () => {
      await joinRoom({ legacy: [OTHER] });
      mocks.emitted.length = 0;

      await sendPointer(1);
      await takeSent();
      await sendPointer(2);
      const sent = await takeSent();

      expect(sent.map(({ event }) => event).sort()).toEqual([
        WS_EVENTS.SERVER_VOLATILE,
        WS_EVENTS.SERVER_VOLATILE_V2,
      ]);
      const first = sent.find(
        ({ event }) => event === WS_EVENTS.SERVER_VOLATILE,
      )!;
      const second = sent.find(
        ({ event }) => event === WS_EVENTS.SERVER_VOLATILE_V2,
      )!;
      // older clients take the selection from every update
      expect(first.messages[0].payload.selectedElementIds).toEqual({});
      expect("selectedElementIds" in second.messages[0].payload).toBe(false);
    });

    it("sends a pointer that has to arrive in both as one that isn't dropped", async () => {
      await joinRoom({ legacy: [OTHER] });
      mocks.emitted.length = 0;

      await sendPointer(1, false);

      const sent = await takeSent();
      expect(sent.map(({ event, to }) => [event, to]).sort()).toEqual([
        [WS_EVENTS.SERVER, ROOM.roomId],
        [WS_EVENTS.SERVER_V2, ROOM.roomId],
      ]);
    });

    it.each([
      ["hasn't listed the members yet", false as const],
      ["lists them without saying what they read", null],
    ])("sends in both while the server %s", async (_, legacy) => {
      await joinRoom({ legacy });
      mocks.emitted.length = 0;

      const sent = await change([rectangle("mine")]);

      expect(sent.map(({ event }) => event).sort()).toEqual([
        WS_EVENTS.SERVER,
        WS_EVENTS.SERVER_V2,
      ]);
    });

    it("stops once a list made after they were there misses them", async () => {
      await joinRoom({ legacy: [OTHER] });
      const wait = movableClock();
      wait(10_000);
      await act(async () => {
        mocks.trigger("room-user-change", [ME], { legacy: [] });
      });
      mocks.emitted.length = 0;

      const sent = await change([rectangle("mine")]);

      expect(sent.map(({ event }) => event)).toEqual([WS_EVENTS.SERVER_V2]);
    });

    it("keeps sending to them when a list made before they joined comes last", async () => {
      await joinRoom({ legacy: [OTHER] });
      const wait = movableClock();
      await act(async () => {
        mocks.trigger("room-user-change", [ME], { legacy: [] });
      });
      mocks.emitted.length = 0;

      // however long it takes until a list says more
      wait(60_000);
      const sent = await change([rectangle("mine")]);

      // the change (with the full scene, due by now) in both formats
      expect(new Set(sent.map(({ event }) => event))).toEqual(
        new Set([WS_EVENTS.SERVER, WS_EVENTS.SERVER_V2]),
      );
    });

    it("says in both whether the user is there", async () => {
      await joinRoom({ legacy: [OTHER] });
      mocks.emitted.length = 0;

      await window.collab.portal.broadcastIdleChange(UserIdleState.IDLE);

      const sent = await takeSent();
      expect(sent.map(({ event, to }) => [event, to]).sort()).toEqual([
        [WS_EVENTS.SERVER_VOLATILE, ROOM.roomId],
        [WS_EVENTS.SERVER_VOLATILE_V2, ROOM.roomId],
      ]);
      for (const { messages } of sent) {
        expect(messages).toEqual([
          {
            type: WS_SUBTYPES.IDLE_STATUS,
            payload: {
              socketId: ME,
              userState: UserIdleState.IDLE,
              username: window.collab.state.username,
            },
          },
        ]);
      }
    });
  });

  describe("sending the whole scene, as every now and then", () => {
    it("sends every element whole, and what changes in them after that", async () => {
      await joinRoom();
      const dragged = rectangle("dragged");
      const still = newElementWith(rectangle("still"), { y: 200 });
      await change([dragged, still]);
      const moved = newElementWith(dragged, { x: 50 });
      const patched = await change([moved, still]);
      expect(patched[0].messages[0].payload.patches).toHaveLength(1);

      // changed, and not sent yet
      mutateElement(h.elements[0], h.app.scene.getNonDeletedElementsMap(), {
        x: 55,
      });
      const inFullScene = JSON.parse(JSON.stringify(h.elements[0]));
      await act(async () => {
        await window.collab.portal.broadcastScene(
          WS_SUBTYPES.UPDATE,
          window.collab.getSceneElementsIncludingDeleted(),
          true,
        );
      });

      // for who missed something: they have nothing to apply a change to
      expect(await takeSent()).toEqual([
        {
          event: WS_EVENTS.SERVER_V2,
          to: ROOM.roomId,
          messages: [
            {
              type: WS_SUBTYPES.UPDATE,
              payload: {
                elements: [inFullScene, JSON.parse(JSON.stringify(still))],
                socketId: ME,
              },
            },
          ],
        },
      ]);
      expect(inFullScene.x).toBe(55);

      const movedAgain = newElementWith(h.elements[0], { x: 60 });
      const next = await change([movedAgain, still]);
      expect(next[0].messages[0].payload.patches).toEqual([
        [
          "dragged",
          inFullScene.version,
          inFullScene.versionNonce,
          expect.objectContaining({ x: 60 }),
        ],
      ]);
    });
  });

  it("sends a single zoom destination and follows it without unfollowing", async () => {
    await joinRoom();
    API.setAppState({ width: 800, height: 600 });
    mocks.trigger(WS_EVENTS.USER_FOLLOW_ROOM_CHANGE, [OTHER]);
    await settle();
    mocks.emitted.length = 0;
    const allowMotion = { ...window.matchMedia(""), matches: true };
    vi.mocked(window.matchMedia).mockReturnValueOnce(allowMotion);
    act(() => {
      h.app.actionManager.executeAction(actionZoomIn, "ui");
    });
    expect(h.state.shouldCacheIgnoreZoom).toBe(true);
    await waitFor(() => expect(h.state.zoom.value).toBe(1.1));
    await settle();
    const sent = (await takeSent()).filter(({ to }) => to === `follow@${ME}`);
    expect(sent).toHaveLength(1);
    expect(sent[0].event).toBe(WS_EVENTS.SERVER);
    const [message] = sent[0].messages;
    expect(message).toMatchObject({
      type: WS_SUBTYPES.USER_VISIBLE_SCENE_BOUNDS,
      payload: {
        sceneBounds: getVisibleSceneBounds(h.state),
        animateZoom: true,
      },
    });

    mocks.trigger(WS_EVENTS.USER_FOLLOW_ROOM_CHANGE, []);
    act(() => {
      window.collab.setUserToFollow({ socketId: OTHER, username: "Other" });
    });
    const zooms: number[] = [];
    const unsubscribe = h.app.api.onScrollChange((_x, _y, zoom) =>
      zooms.push(zoom.value),
    );
    vi.mocked(window.matchMedia).mockReturnValueOnce(allowMotion);
    await receiveInFirstFormat({
      ...message,
      payload: {
        ...message.payload,
        socketId: OTHER,
        sceneBounds: [0, 0, 400, 300],
      },
    });
    await waitFor(() => expect(h.state.zoom.value).toBe(2));
    unsubscribe();
    expect(zooms.some((zoom) => zoom > 1.1 && zoom < 2)).toBe(true);
    expect(h.app.props.userToFollow?.socketId).toBe(OTHER);
    expect(h.state.shouldCacheIgnoreZoom).toBe(false);
  });

  describe("when the connection comes back", () => {
    it("sends elements whole and in both formats again, until the server lists the members", async () => {
      await joinRoom();
      const element = rectangle("mine");
      await change([element]);
      const moved = newElementWith(element, { x: 50 });
      const patched = await change([moved]);
      expect(patched.map(({ event }) => event)).toEqual([WS_EVENTS.SERVER_V2]);
      expect(patched[0].messages[0].payload.patches).toHaveLength(1);

      // what was sent meanwhile is lost, and who is in the room isn't known
      await comeBack({ protocol: 2 });
      expect(joinEvents()).toEqual([[WS_EVENTS.JOIN_ROOM_V2, ROOM.roomId]]);
      mocks.emitted.length = 0;

      const movedAgain = newElementWith(moved, { x: 60 });
      const sent = await change([movedAgain]);
      expect(sent.map(({ event }) => event).sort()).toEqual([
        WS_EVENTS.SERVER,
        WS_EVENTS.SERVER_V2,
      ]);
      for (const { messages } of sent) {
        expect(messages).toEqual([sentSceneUpdate([movedAgain])]);
      }

      await act(async () => {
        mocks.trigger("room-user-change", [ME, OTHER], { legacy: [] });
      });
      const after = await change([newElementWith(movedAgain, { x: 70 })]);
      expect(after.map(({ event }) => event)).toEqual([WS_EVENTS.SERVER_V2]);
      expect(after[0].messages[0].payload.patches).toHaveLength(1);
    });

    it("tells the selection again", async () => {
      await joinRoom();
      mocks.emitted.length = 0;

      await sendPointer(1);
      await sendPointer(2);
      const before = await takeSent();
      expect("selectedElementIds" in before[1].messages[0].payload).toBe(false);

      await comeBack({ protocol: 2 });
      await act(async () => {
        mocks.trigger("room-user-change", [ME, OTHER], { legacy: [] });
      });
      mocks.emitted.length = 0;

      await sendPointer(3);
      const [{ messages }] = await takeSent();
      expect(messages[0].payload.selectedElementIds).toEqual({});
    });

    it("says that it has the scene in the first format, before it joins: every member reads that", async () => {
      await joinRoom();

      await comeBack({ protocol: 2 });

      expect(
        mocks.emitted
          .map(([event]) => event)
          .filter(
            (event) =>
              event.startsWith("join-room") ||
              event === WS_EVENTS.SERVER ||
              event === WS_EVENTS.SERVER_V2,
          ),
      ).toEqual([WS_EVENTS.SERVER, WS_EVENTS.JOIN_ROOM_V2]);
      expect(
        (await takeSent()).filter(({ event }) => event === WS_EVENTS.SERVER),
      ).toEqual([
        {
          event: WS_EVENTS.SERVER,
          to: ROOM.roomId,
          messages: [
            { type: WS_SUBTYPES.JOIN_ANSWERED, payload: { socketId: ME } },
          ],
        },
      ]);
    });
  });

  describe("when someone joins", () => {
    it("sends the scene in the second format to who reads it", async () => {
      await joinRoom({ members: [ME] });
      const element = rectangle("mine");
      await change([element]);

      await act(async () => {
        mocks.trigger("new-user", "joiner", 2);
      });
      await untilSent();
      await settle();

      expect(await takeSent()).toEqual([
        // the room is told first, in the format its members read
        {
          event: WS_EVENTS.SERVER_V2,
          to: ROOM.roomId,
          messages: [
            {
              type: WS_SUBTYPES.JOIN_ANSWERED,
              payload: { socketId: "joiner" },
            },
          ],
        },
        {
          event: WS_EVENTS.SERVER_V2,
          to: "joiner",
          messages: [
            {
              type: WS_SUBTYPES.INIT,
              payload: { elements: [JSON.parse(JSON.stringify(element))] },
            },
          ],
        },
      ]);

      // and keeps the first format out of the room
      const sent = await change([newElementWith(element, { x: 50 })]);
      expect(sent.map(({ event }) => event)).toEqual([WS_EVENTS.SERVER_V2]);
    });

    it("sends the scene in the first format to who doesn't", async () => {
      await joinRoom({ members: [ME] });
      const element = rectangle("mine");
      await change([element]);

      await act(async () => {
        mocks.trigger("new-user", "joiner");
      });
      await untilSent();
      await settle();

      const answer = await takeSent();
      // the room is told first, in both formats: someone in it reads only
      // the first one now
      expect(
        answer
          .slice(0, 2)
          .map(({ event, to, messages }) => [event, to, messages])
          .sort(),
      ).toEqual(
        [WS_EVENTS.SERVER, WS_EVENTS.SERVER_V2].map((event) => [
          event,
          ROOM.roomId,
          [
            {
              type: WS_SUBTYPES.JOIN_ANSWERED,
              payload: { socketId: "joiner" },
            },
          ],
        ]),
      );
      expect(answer.slice(2)).toEqual([
        {
          event: WS_EVENTS.SERVER,
          to: "joiner",
          messages: [
            {
              type: WS_SUBTYPES.INIT,
              payload: { elements: [JSON.parse(JSON.stringify(element))] },
            },
          ],
        },
      ]);

      // from then on every change goes in both formats, before the server
      // lists the room's members again
      const sent = await change([newElementWith(element, { x: 50 })]);
      expect(sent.map(({ event }) => event).sort()).toEqual([
        WS_EVENTS.SERVER,
        WS_EVENTS.SERVER_V2,
      ]);
    });

    it("sends elements whole again: they don't have them yet", async () => {
      await joinRoom({ members: [ME] });
      const element = rectangle("mine");
      await change([element]);
      const moved = newElementWith(element, { x: 50 });
      const patched = await change([moved]);
      expect(patched[0].messages[0].payload.patches).toHaveLength(1);

      await act(async () => {
        mocks.trigger("new-user", "joiner", 2);
      });
      await untilSent();
      await settle();
      await takeSent();

      const movedAgain = newElementWith(moved, { x: 60 });
      expect(await change([movedAgain])).toEqual([
        {
          event: WS_EVENTS.SERVER_V2,
          to: ROOM.roomId,
          messages: [sentSceneUpdate([movedAgain])],
        },
      ]);
    });

    it("tells the selection again: they weren't told it", async () => {
      await joinRoom({ members: [ME] });
      mocks.emitted.length = 0;

      await sendPointer(1);
      await sendPointer(2);
      const before = await takeSent();
      expect("selectedElementIds" in before[1].messages[0].payload).toBe(false);

      await act(async () => {
        mocks.trigger("new-user", "joiner", 2);
      });
      await settle();
      await takeSent();

      await sendPointer(3);
      const [{ messages }] = await takeSent();
      expect(messages[0].payload.selectedElementIds).toEqual({});
    });

    it("doesn't send the scene when a member before it says, in the second format, that it did", async () => {
      // the other member was in the room before this client
      await joinRoom();
      mocks.emitted.length = 0;

      await act(async () => {
        mocks.trigger("new-user", "joiner", 2);
      });
      await receive({
        type: WS_SUBTYPES.JOIN_ANSWERED,
        payload: { socketId: "joiner" },
      });
      await act(async () => {
        await new Promise((resolve) =>
          setTimeout(resolve, JOIN_ANSWER_STEP + 150),
        );
      });

      expect((await takeSent()).filter(({ to }) => to === "joiner")).toEqual(
        [],
      );
    });

    it("sends the scene after a member before it that doesn't", async () => {
      await joinRoom();
      const element = rectangle("mine");
      await change([element]);

      await act(async () => {
        mocks.trigger("new-user", "joiner", 2);
      });
      await settle();
      expect((await takeSent()).filter(({ to }) => to === "joiner")).toEqual(
        [],
      );

      await act(async () => {
        await new Promise((resolve) =>
          setTimeout(resolve, JOIN_ANSWER_STEP + 150),
        );
      });
      expect(
        (await takeSent())
          .filter(({ to }) => to === "joiner")
          .map(({ event, messages }) => [event, messages[0].type]),
      ).toEqual([[WS_EVENTS.SERVER_V2, WS_SUBTYPES.INIT]]);
    });
  });

  describe("receiving the second format", () => {
    it("keeps the first drag step after rest aligned with the element in its frame", async () => {
      await joinRoom();
      const element = { ...rectangle("theirs"), x: 0, y: 0 };
      const clock = vi
        .spyOn(h.app.ownerWindow.performance, "now")
        .mockReturnValue(1000);
      const cursorAt = (time: number) =>
        h.app.remoteCursors.frame(time).cursors.get(OTHER)!.x;
      await receive(pointerUpdate(0, { theirs: true }), sceneUpdate([element]));
      await act(() => window.collab.whenReceivedIsRead());
      clock.mockReturnValue(1100);
      await settle();
      expect(cursorAt(1100)).toBe(0);

      clock.mockReturnValue(1200);
      const moved = newElementWith(element, { x: 200 });
      const pointer = pointerUpdate(200);
      pointer.payload.button = "down";
      await receive(pointer, sceneUpdate([moved]));
      await act(() => window.collab.whenReceivedIsRead());
      const map = h.app.scene.getNonDeletedElementsMap();
      expect(map.get(element.id)?.x).toBe(200);
      for (const time of [1200, 1216, 1300]) {
        const offset = h.app.remoteTransforms
          .show(time, map)
          .offsets.get(element.id);
        expect(cursorAt(time)).toBeCloseTo(200 + (offset?.x ?? 0));
      }
    });

    it("keeps transforms independent for older updates without a sender", async () => {
      await joinRoom();
      const update = vi.spyOn(window.collab.excalidrawAPI, "updateScene");
      await receive({
        type: WS_SUBTYPES.UPDATE,
        payload: { elements: [rectangle("theirs")] },
      });
      await act(() => window.collab.whenReceivedIsRead());
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ animateTransforms: true }),
      );
    });

    it("tells the editor a pointer update went with the scene update of its frame", async () => {
      await joinRoom();
      const update = vi.spyOn(
        window.collab.excalidrawAPI,
        "updateCollaboratorPointer",
      );

      await receive(pointerUpdate(5), sceneUpdate([rectangle("theirs")]));
      await receive(pointerUpdate(10));

      await waitFor(() => {
        expect(update).toHaveBeenCalledTimes(2);
      });
      expect(
        update.mock.calls.map(([, { pointer, withScene }]) => [
          pointer.x,
          withScene,
        ]),
      ).toEqual([
        [5, true],
        [10, undefined],
      ]);
    });

    it("applies what changed in an element to the one here", async () => {
      await joinRoom();
      const sender = new SentElements();
      const element = rectangle("theirs");
      sender.prepare([element], { patch: true });
      await receive(sceneUpdate([element]));
      await waitFor(() => {
        expect(h.elements.map(({ id }) => id)).toEqual(["theirs"]);
      });
      mocks.emitted.length = 0;

      const moved = newElementWith(element, { x: 77, strokeColor: "#ff0000" });
      const { elements, patches } = sender.prepare([moved], { patch: true });
      expect(elements).toEqual([]);
      await receive(sceneUpdate([], patches));

      await waitFor(() => {
        expect(h.elements[0].x).toBe(77);
      });
      expect(h.elements[0]).toEqual(
        expect.objectContaining({
          strokeColor: "#ff0000",
          width: element.width,
          version: moved.version,
          versionNonce: moved.versionNonce,
        }),
      );
      await settle();
      expect(await takeSent()).toEqual([]);
    });

    it("applies the messages of a frame in their order", async () => {
      await joinRoom();
      const sender = new SentElements();
      const element = rectangle("theirs");
      sender.prepare([element], { patch: true });
      const moved = newElementWith(element, { x: 77 });
      const { patches } = sender.prepare([moved], { patch: true });

      await receive(
        pointerUpdate(1),
        sceneUpdate([element]),
        sceneUpdate([], patches),
      );

      await waitFor(() => {
        expect(h.elements[0]?.x).toBe(77);
      });
      expect(h.state.collaborators.get(OTHER)?.username).toBe("Other");
    });

    it("takes elements that came whole and changed ones in the order the sender has them in", async () => {
      await joinRoom();
      const sender = new SentElements();
      const scene = syncInvalidIndices(
        ["a", "b", "c"].map((id) =>
          API.createElement({ type: "rectangle", id, width: 100, height: 100 }),
        ),
      );
      sender.prepare(scene, { patch: true });
      await receive(sceneUpdate(scene));
      await waitFor(() => {
        expect(h.elements.map(({ id }) => id)).toEqual(["a", "b", "c"]);
      });
      mocks.emitted.length = 0;

      // the one in the middle goes whole, the ones around it as what changed
      sender.forget("b");
      const moved = scene.map((element) => newElementWith(element, { x: 50 }));
      const { elements, patches } = sender.prepare(moved, { patch: true });
      expect(elements.map(({ id }) => id)).toEqual(["b"]);
      expect(patches.map(([id]) => id)).toEqual(["a", "c"]);
      await receive(sceneUpdate(elements, patches));

      await waitFor(() => {
        expect(h.elements.map(({ x }) => x)).toEqual([50, 50, 50]);
      });
      // none of them was taken for one that moved among the others, and
      // given another place and revision here
      expect(
        h.elements.map(({ id, index, version, versionNonce }) => ({
          id,
          index,
          version,
          versionNonce,
        })),
      ).toEqual(
        moved.map(({ id, index, version, versionNonce }) => ({
          id,
          index,
          version,
          versionNonce,
        })),
      );
      await settle();
      expect(await takeSent()).toEqual([]);
    });

    it("asks the sender for an element it can't apply a change to", async () => {
      await joinRoom();
      mocks.emitted.length = 0;
      const wait = movableClock();
      const patch = (version: number) => [
        "missing",
        version,
        version * 10,
        { x: version, version: version + 1, versionNonce: (version + 1) * 10 },
      ];

      await receive(sceneUpdate([], [patch(1)]));
      await untilSent();
      expect(await takeSent()).toEqual([
        {
          // must arrive, and only at the one who sent the change
          event: WS_EVENTS.SERVER_V2,
          to: OTHER,
          messages: [
            {
              type: WS_SUBTYPES.ELEMENTS_REQUEST,
              payload: { ids: ["missing"] },
            },
          ],
        },
      ]);
      expect(h.elements).toEqual([]);

      // the changes that follow before the element arrives don't ask again
      wait(500);
      await receive(sceneUpdate([], [patch(2)]));
      await settle();
      expect(await takeSent()).toEqual([]);

      // unless it's taking too long
      wait(600);
      await receive(sceneUpdate([], [patch(3)]));
      await untilSent();
      const again = await takeSent();
      expect(
        again.map(({ to, messages }) => [to, messages[0].payload]),
      ).toEqual([[OTHER, { ids: ["missing"] }]]);
    });

    it("asks for the elements of one update together", async () => {
      await joinRoom();
      mocks.emitted.length = 0;
      const patch = (id: string) => [
        id,
        1,
        10,
        { x: 5, version: 2, versionNonce: 20 },
      ];

      await receive(sceneUpdate([], [patch("a"), patch("b")]));
      await untilSent();

      const sent = await takeSent();
      expect(sent.map(({ messages }) => messages[0].payload)).toEqual([
        { ids: ["a", "b"] },
      ]);
    });

    it("asks for an element it has in another revision", async () => {
      await joinRoom();
      const element = rectangle("theirs");
      await receive(sceneUpdate([element]));
      await waitFor(() => {
        expect(h.elements).toHaveLength(1);
      });
      mocks.emitted.length = 0;

      // made from a revision that never got here
      await receive(
        sceneUpdate(
          [],
          [
            [
              "theirs",
              element.version + 1,
              1,
              { x: 5, version: element.version + 2, versionNonce: 2 },
            ],
          ],
        ),
      );
      await untilSent();

      const sent = await takeSent();
      expect(sent.map(({ to, messages }) => [to, messages[0]])).toEqual([
        [
          OTHER,
          { type: WS_SUBTYPES.ELEMENTS_REQUEST, payload: { ids: ["theirs"] } },
        ],
      ]);
      expect(h.elements[0].x).toBe(element.x);
    });

    it("doesn't ask for an element that is newer here", async () => {
      await joinRoom();
      const element = rectangle("mine");
      await change([element]);
      await change([newElementWith(element, { x: 50 })]);
      await change([newElementWith(element, { x: 60, version: 10 })]);

      // someone changed the revision they had, a while ago
      await receive(
        sceneUpdate(
          [],
          [
            [
              "mine",
              element.version,
              element.versionNonce,
              { x: 5, version: element.version + 1, versionNonce: 2 },
            ],
          ],
        ),
      );
      await settle();

      expect(await takeSent()).toEqual([]);
      expect(h.elements[0].x).toBe(60);
    });

    it("leaves out what doesn't have the shape of a change", async () => {
      await joinRoom();
      mocks.emitted.length = 0;

      await receive(
        sceneUpdate([rectangle("theirs")], [null, "theirs", { id: "theirs" }]),
      );

      await waitFor(() => {
        expect(h.elements.map(({ id }) => id)).toEqual(["theirs"]);
      });
      await settle();
      expect(await takeSent()).toEqual([]);
    });

    it("sends an element whole to the room when someone asks for it", async () => {
      await joinRoom();
      const mine = rectangle("mine");
      const other = newElementWith(rectangle("other"), { y: 200 });
      await change([mine, other]);
      const moved = newElementWith(mine, { x: 50 });
      const patched = await change([moved, other]);
      expect(patched[0].messages[0].payload.patches).toHaveLength(1);

      await receive({
        type: WS_SUBTYPES.ELEMENTS_REQUEST,
        payload: { ids: ["mine", "gone"] },
      });
      await untilSent();

      // only what was asked for, and to everyone: they all go on from it
      expect(await takeSent()).toEqual([
        {
          event: WS_EVENTS.SERVER_V2,
          to: ROOM.roomId,
          messages: [sentSceneUpdate([moved])],
        },
      ]);

      const movedAgain = newElementWith(moved, { x: 60 });
      const next = await change([movedAgain, other]);
      expect(next[0].messages[0].payload.patches).toEqual([
        [
          "mine",
          moved.version,
          moved.versionNonce,
          expect.objectContaining({ x: 60 }),
        ],
      ]);
    });

    it("ignores a request that doesn't list elements", async () => {
      await joinRoom();
      await change([rectangle("mine")]);

      await receive({
        type: WS_SUBTYPES.ELEMENTS_REQUEST,
        payload: { ids: "mine" },
      });
      await receive({
        type: WS_SUBTYPES.ELEMENTS_REQUEST,
        payload: { ids: 5 },
      });
      // what comes after it is still taken
      await receive(sceneUpdate([rectangle("theirs")]));
      await waitFor(() => {
        expect(h.elements.map(({ id }) => id)).toContain("theirs");
      });
      await settle();

      expect(await takeSent()).toEqual([]);
    });

    it.each([
      ["and wasn't sent yet", false],
      // the editor drew in between, which sends the change on its own
      ["and that is being sent", true],
    ])(
      "sends an element that was asked for whole, even when it changed since %s",
      async (_, redrawn) => {
        await joinRoom();
        const element = rectangle("mine");
        await change([element]);
        const patched = await change([newElementWith(element, { x: 50 })]);
        expect(patched[0].messages[0].payload.patches).toHaveLength(1);

        mutateElement(h.elements[0], h.app.scene.getNonDeletedElementsMap(), {
          x: 70,
        });
        if (redrawn) {
          await act(async () => {
            h.app.setState({});
          });
        }
        await receive({
          type: WS_SUBTYPES.ELEMENTS_REQUEST,
          payload: { ids: ["mine"] },
        });

        // As what changed, it would be asked for again: whatever left before
        // it, the element follows whole.
        const sent: Sent[] = [];
        await waitFor(async () => {
          sent.push(...(await takeSent()));
          expect(sent[sent.length - 1]).toEqual({
            event: WS_EVENTS.SERVER_V2,
            to: ROOM.roomId,
            messages: [sentSceneUpdate(h.elements)],
          });
        });
        expect(h.elements[0].x).toBe(70);
        // and nothing after it
        await settle();
        expect(await takeSent()).toEqual([]);
      },
    );

    it("keeps a collaborator's selection until they tell another", async () => {
      await joinRoom();

      await receive(pointerUpdate(1, { a: true }));
      await waitFor(() => {
        expect(h.state.collaborators.get(OTHER)?.selectedElementIds).toEqual({
          a: true,
        });
      });

      const update = vi.spyOn(
        window.collab.excalidrawAPI,
        "updateCollaboratorPointer",
      );
      await receive(pointerUpdate(2));
      await waitFor(() => {
        expect(update).toHaveBeenCalledTimes(1);
      });
      expect(h.state.collaborators.get(OTHER)?.selectedElementIds).toEqual({
        a: true,
      });

      await receive(pointerUpdate(3, {}));
      await waitFor(() => {
        expect(h.state.collaborators.get(OTHER)?.selectedElementIds).toEqual(
          {},
        );
      });
    });

    it("takes it in the order it arrived among messages in the first format", async () => {
      await joinRoom();
      const update = vi.spyOn(
        window.collab.excalidrawAPI,
        "updateCollaboratorPointer",
      );
      const first = await encryptData(
        ROOM.roomKey,
        JSON.stringify(pointerUpdate(1, {})),
      );
      const second = await frame(pointerUpdate(2));
      const third = await encryptData(
        ROOM.roomKey,
        JSON.stringify(pointerUpdate(3, {})),
      );

      // the first one takes longer to decrypt
      const decrypt = window.crypto.subtle.decrypt.bind(window.crypto.subtle);
      vi.spyOn(window.crypto.subtle, "decrypt").mockImplementationOnce(
        async (...args) => {
          await new Promise((resolve) => setTimeout(resolve, 30));
          return decrypt(...args);
        },
      );
      await act(async () => {
        mocks.trigger(WS_EVENTS.CLIENT, first.encryptedBuffer, first.iv);
        mocks.trigger(WS_EVENTS.CLIENT_V2, second);
        mocks.trigger(WS_EVENTS.CLIENT, third.encryptedBuffer, third.iv);
      });

      await waitFor(() => {
        expect(update).toHaveBeenCalledTimes(3);
      });
      expect(update.mock.calls.map(([, { pointer }]) => pointer.x)).toEqual([
        1, 2, 3,
      ]);
    });

    it("asks to reload once, without alerting, when frames come in a newer format", async () => {
      await joinRoom();
      const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
      const setToast = vi.spyOn(window.collab.excalidrawAPI, "setToast");
      // written in a way this version doesn't know
      const newerFrame = async () => {
        const frame = encodeMessages([pointerUpdate(5)]);
        frame[0] = 9;
        const { encryptedBuffer, iv } = await encryptData(ROOM.roomKey, frame);
        const message = new Uint8Array(iv.length + encryptedBuffer.byteLength);
        message.set(iv);
        message.set(new Uint8Array(encryptedBuffer), iv.length);
        return message.buffer;
      };

      for (let i = 0; i < 3; i++) {
        const message = await newerFrame();
        await act(async () => {
          mocks.trigger(WS_EVENTS.CLIENT_V2, message);
        });
      }

      await waitFor(() => {
        expect(h.state.toast?.message).toBe(t("alerts.collabNewerVersion"));
      });
      await settle();
      expect(setToast).toHaveBeenCalledTimes(1);
      expect(alert).not.toHaveBeenCalled();
    });

    it("says so when a frame can't be read", async () => {
      await joinRoom();
      const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});

      await act(async () => {
        mocks.trigger(WS_EVENTS.CLIENT_V2, new Uint8Array(40).buffer);
      });

      await waitFor(() => {
        expect(alert).toHaveBeenCalledTimes(1);
      });
      expect(h.elements).toEqual([]);
    });

    it("drops what arrives after the room was left", async () => {
      await joinRoom();
      const message = await frame(sceneUpdate([rectangle("theirs")]));

      await act(async () => {
        mocks.trigger(WS_EVENTS.CLIENT_V2, message);
        window.collab.stopCollaboration(false);
      });
      await settle();

      expect(h.elements.map(({ id }) => id)).not.toContain("theirs");
    });
  });

  describe("what the room sent", () => {
    it.each(["whole element", "patch"])(
      "animates a move received as a %s while applying it immediately",
      async (format) => {
        const compact = format === "patch";
        await joinRoom({ protocol: compact ? 2 : 1 });
        const element = rectangle("theirs");
        const receiveUpdate = compact ? receive : receiveInFirstFormat;
        await receiveUpdate(sceneUpdate([element]));
        await waitFor(() => expect(h.elements[0]?.id).toBe(element.id));

        const moved = newElementWith(element, { x: element.x + 40 });
        const before = h.app.ownerWindow.performance.now();
        if (compact) {
          const sender = new SentElements();
          sender.prepare([element], { patch: true });
          const { patches } = sender.prepare([moved], { patch: true });
          await receive(sceneUpdate([], patches));
        } else {
          await receiveInFirstFormat(sceneUpdate([moved]));
        }
        await act(() => window.collab.whenReceivedIsRead());

        expect(h.elements[0].x).toBe(moved.x);
        const shown = h.app.remoteTransforms.show(
          before,
          h.app.scene.getNonDeletedElementsMap(),
        );
        expect(shown.offsets.get(element.id)).toEqual({ x: -40, y: 0 });
      },
    );

    it.each([
      ["second", 2, WS_EVENTS.SERVER_V2, receive],
      ["first", null, WS_EVENTS.SERVER, receiveInFirstFormat],
    ] as const)(
      "isn't sent back to it, in the %s format",
      async (_, protocol, event, receiveUpdate) => {
        await joinRoom({ protocol, legacy: protocol ? [] : null });
        const theirs = rectangle("theirs");
        await receiveUpdate(sceneUpdate([theirs]));
        await waitFor(() => {
          expect(h.elements.map(({ id }) => id)).toEqual(["theirs"]);
        });
        mocks.emitted.length = 0;

        const mine = newElementWith(rectangle("mine"), { y: 200 });
        const sent = await change([...h.elements, mine]);

        expect(
          sent.map(({ event, messages }) => [
            event,
            messages[0].payload.elements.map(({ id }: { id: string }) => id),
          ]),
        ).toEqual([[event, ["mine"]]]);
      },
    );

    it("is sent whole when it changes here: it isn't what this client sent", async () => {
      await joinRoom();
      const element = rectangle("shared");
      await change([element]);
      const moved = newElementWith(element, { x: 50 });
      await change([moved]);

      // the other one moves it too
      const theirs = newElementWith(moved, { x: 70 });
      await receive(sceneUpdate([theirs]));
      await waitFor(() => {
        expect(h.elements[0].x).toBe(70);
      });

      // their revision isn't known here in the detail a change is made from
      const mine = newElementWith(theirs, { x: 90 });
      expect(await change([mine])).toEqual([
        {
          event: WS_EVENTS.SERVER_V2,
          to: ROOM.roomId,
          messages: [sentSceneUpdate([mine])],
        },
      ]);
    });

    it("that loses to what is here isn't taken for what the room has", async () => {
      await joinRoom();
      const element = rectangle("shared");
      await change([element]);
      const moved = newElementWith(element, { x: 50, version: 10 });
      await change([moved]);

      // an older revision of it, from someone who didn't get this one yet
      await receive(sceneUpdate([newElementWith(element, { x: 70 })]));
      await settle();
      expect(h.elements[0].x).toBe(50);
      expect(await takeSent()).toEqual([]);

      // what changes next is said from the revision this client sent
      const movedAgain = newElementWith(moved, { x: 60 });
      const sent = await change([movedAgain]);
      expect(sent[0].messages[0].payload.patches).toEqual([
        [
          "shared",
          moved.version,
          moved.versionNonce,
          expect.objectContaining({ x: 60 }),
        ],
      ]);
    });
  });
});
