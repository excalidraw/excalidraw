import {
  decryptData,
  encryptData,
} from "@excalidraw/excalidraw/data/encryption";
import {
  act,
  fireEvent,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  screen,
  waitFor,
} from "@excalidraw/excalidraw/tests/test-utils";
import { vi } from "vitest";

import ExcalidrawApp from "../App";
import { STORAGE_KEYS, WS_EVENTS, WS_SUBTYPES } from "../app_constants";
import { KIDS_EXIT_HOLD_MS } from "../kids-mode/kidsModeConfig";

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

const ROOM = { roomId: "room", roomKey: "sTdLvMC_M3V8_vGa3UVRDg" };
const PAGE = [100, 50, 2100, 1550];

const ROOM_HASH = `#room=${ROOM.roomId},${ROOM.roomKey}`;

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
    mocks.trigger("room-user-change", ["me"]);
  });
  await waitFor(() => {
    expect(window.collab.portal.socketInitialized).toBe(true);
  });
  mocks.emitted.length = 0;
};

const receiveKidsMode = async (payload: object) => {
  const { encryptedBuffer, iv } = await encryptData(
    ROOM.roomKey,
    JSON.stringify({ type: WS_SUBTYPES.KIDS_MODE, payload }),
  );
  await act(async () => {
    mocks.trigger("client-broadcast", encryptedBuffer, iv);
    // lets the message be decrypted
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
};

const sentKidsModes = async () => {
  const messages = await Promise.all(
    mocks.emitted
      .filter(([event]) => event === WS_EVENTS.SERVER)
      .map(async ([, to, encrypted, iv]) => ({
        to,
        ...JSON.parse(
          new TextDecoder().decode(
            await decryptData(iv, encrypted, ROOM.roomKey),
          ),
        ),
      })),
  );
  return messages.filter(({ type }) => type === WS_SUBTYPES.KIDS_MODE);
};

const enterKidsMode = async () => {
  fireEvent.click(screen.getByTestId("main-menu-trigger"));
  fireEvent.click(screen.getByTestId("kids-mode-menu"));
  fireEvent.click(await screen.findByTestId("kids-mode-enter-right"));
  await screen.findByTestId("kids-ui");
};

const exitKidsMode = () => {
  vi.useFakeTimers();
  fireEvent.pointerDown(screen.getByTestId("kids-exit"), { button: 0 });
  act(() => {
    vi.advanceTimersByTime(KIDS_EXIT_HOLD_MS);
  });
  vi.useRealTimers();
  expect(screen.queryByTestId("kids-ui")).toBeNull();
};

describe("kids mode in a shared session", () => {
  beforeAll(() => {
    mockBoundingClientRect({ width: 1180, height: 820 });
  });

  afterAll(() => {
    restoreOriginalGetBoundingClientRect();
  });

  beforeEach(() => {
    localStorage.clear();
    mocks.handlers.clear();
    mocks.emitted.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    window.history.replaceState({}, "", "/");
  });

  it("is turned on for the room, and for those who join later", async () => {
    await joinRoom();
    await enterKidsMode();
    await waitFor(async () => {
      expect(await sentKidsModes()).toEqual([
        expect.objectContaining({
          to: ROOM.roomId,
          payload: { page: expect.any(Array), onJoin: false },
        }),
      ]);
    });

    mocks.emitted.length = 0;
    await act(async () => {
      mocks.trigger("new-user", "joiner");
    });
    await waitFor(async () => {
      expect(await sentKidsModes()).toEqual([
        expect.objectContaining({
          to: "joiner",
          payload: { page: expect.any(Array), onJoin: true },
        }),
      ]);
    });
  });

  it("isn't told to those who join a normal board", async () => {
    await joinRoom();
    await act(async () => {
      mocks.trigger("new-user", "joiner");
    });
    await waitFor(() => expect(mocks.emitted.length).toBeGreaterThan(0));
    expect(await sentKidsModes()).toEqual([]);
  });

  it("turns on when someone shares it, showing the whole page", async () => {
    await joinRoom();
    await receiveKidsMode({ page: PAGE, onJoin: true });

    expect(screen.queryByTestId("kids-ui")).not.toBeNull();
    // it was told by the room, which doesn't have to be told
    expect(await sentKidsModes()).toEqual([]);
    await waitFor(() => {
      const { scrollX, scrollY, width, height, zoom } = h.state;
      expect(-scrollX).toBeLessThanOrEqual(PAGE[0] + 0.01);
      expect(-scrollY).toBeLessThanOrEqual(PAGE[1] + 0.01);
      expect(-scrollX + width / zoom.value).toBeGreaterThan(PAGE[2] - 0.01);
      expect(-scrollY + height / zoom.value).toBeGreaterThan(PAGE[3] - 0.01);
    });
  });

  it("uses the hand saved on this device when someone shares it", async () => {
    localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_KIDS_MODE_HAND, "left");
    await joinRoom();
    await receiveKidsMode({ page: PAGE, onJoin: true });

    expect(screen.getByTestId("kids-ui")).toHaveClass("kids-ui--left-handed");
  });

  it("ignores an invalid page", async () => {
    await joinRoom();
    await receiveKidsMode({ page: [0, 0, 0, "1"], onJoin: false });
    expect(screen.queryByTestId("kids-ui")).toBeNull();
  });

  it("ends with the shared board when someone else turned it on", async () => {
    await joinRoom();
    window.history.replaceState({}, "", ROOM_HASH);
    await receiveKidsMode({ page: PAGE, onJoin: true });
    expect(screen.queryByTestId("kids-ui")).not.toBeNull();

    act(() => window.collab.stopCollaboration(false));

    expect(screen.queryByTestId("kids-ui")).toBeNull();
    expect(
      localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_KIDS_MODE),
    ).toBeNull();
  });

  it("stays on after the session when the user turned it on", async () => {
    await joinRoom();
    window.history.replaceState({}, "", ROOM_HASH);
    await enterKidsMode();

    act(() => window.collab.stopCollaboration(false));

    expect(screen.queryByTestId("kids-ui")).not.toBeNull();
  });

  it("doesn't follow the user from a shared board to another one", async () => {
    const store = (room: string | null) =>
      localStorage.setItem(
        STORAGE_KEYS.LOCAL_STORAGE_KIDS_MODE,
        JSON.stringify({ previousStyle: {}, page: PAGE, room }),
      );
    store(ROOM_HASH);
    const { unmount } = await render(<ExcalidrawApp />);
    expect(screen.queryByTestId("kids-ui")).toBeNull();
    unmount();

    // reloading the shared board itself
    store(ROOM_HASH);
    window.history.replaceState({}, "", ROOM_HASH);
    await render(<ExcalidrawApp />);
    expect(screen.queryByTestId("kids-ui")).not.toBeNull();
  });

  it("doesn't bring back who left, unless it's turned on again", async () => {
    await joinRoom();
    await receiveKidsMode({ page: PAGE, onJoin: true });
    exitKidsMode();

    // as after a lost connection
    await receiveKidsMode({ page: PAGE, onJoin: true });
    expect(screen.queryByTestId("kids-ui")).toBeNull();

    await receiveKidsMode({ page: PAGE, onJoin: false });
    expect(screen.queryByTestId("kids-ui")).not.toBeNull();
  });
});
