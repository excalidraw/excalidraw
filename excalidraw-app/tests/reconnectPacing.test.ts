import { vi } from "vitest";

import {
  paceReconnects,
  PROMPT_RECONNECT_JITTER,
  RECONNECT_PACING,
} from "../collab/reconnectPacing";

import type { Socket } from "socket.io-client";

let hidden: boolean;
let online: boolean;

const setHidden = (value: boolean) => {
  hidden = value;
  document.dispatchEvent(new Event("visibilitychange"));
};

const setOnline = (value: boolean) => {
  online = value;
  window.dispatchEvent(new Event(value ? "online" : "offline"));
};

const createSocket = (state: { active: boolean; connected: boolean }) => ({
  ...state,
  io: {
    reconnectionDelay: vi.fn(),
    randomizationFactor: vi.fn(),
    reconnectionDelayMax: vi.fn(),
  },
  disconnect: vi.fn(),
  connect: vi.fn(),
});

const pace = (socket: ReturnType<typeof createSocket>) =>
  paceReconnects(socket as unknown as Socket);

const expectPacing = (
  socket: ReturnType<typeof createSocket>,
  pacing: { delay: number; randomizationFactor: number; max: number },
) => {
  expect(socket.io.reconnectionDelay).toHaveBeenLastCalledWith(pacing.delay);
  expect(socket.io.randomizationFactor).toHaveBeenLastCalledWith(
    pacing.randomizationFactor,
  );
  expect(socket.io.reconnectionDelayMax).toHaveBeenLastCalledWith(pacing.max);
};

describe("collab reconnect pacing", () => {
  let stop: (() => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    hidden = false;
    online = true;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("paces the reconnects by the tab's visibility", () => {
    const socket = createSocket({ active: true, connected: true });
    stop = pace(socket);
    expectPacing(socket, RECONNECT_PACING.visible);

    setHidden(true);
    expectPacing(socket, RECONNECT_PACING.hidden);

    setHidden(false);
    expectPacing(socket, RECONNECT_PACING.visible);
  });

  it("reconnects a tab shown while it waits for its next attempt", () => {
    hidden = true;
    const socket = createSocket({ active: true, connected: false });
    stop = pace(socket);

    setHidden(false);
    expect(socket.connect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(PROMPT_RECONNECT_JITTER);

    expect(socket.disconnect).toHaveBeenCalledTimes(1);
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["is hidden again", () => setHidden(true)],
    ["goes offline", () => setOnline(false)],
  ])("lets a tab wait that %s before its prompt attempt", (_, change) => {
    hidden = true;
    const socket = createSocket({ active: true, connected: false });
    stop = pace(socket);

    // shown for a moment
    setHidden(false);
    change();
    vi.advanceTimersByTime(PROMPT_RECONNECT_JITTER);

    expect(socket.connect).not.toHaveBeenCalled();
  });

  it("reconnects a shown tab when its network comes back", () => {
    online = false;
    const socket = createSocket({ active: true, connected: false });
    stop = pace(socket);

    // shown, but there is no network to connect over
    setHidden(false);
    vi.advanceTimersByTime(PROMPT_RECONNECT_JITTER);
    expect(socket.connect).not.toHaveBeenCalled();

    setOnline(true);
    vi.advanceTimersByTime(PROMPT_RECONNECT_JITTER);

    expect(socket.disconnect).toHaveBeenCalledTimes(1);
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it("lets a hidden tab wait when its network comes back", () => {
    hidden = true;
    online = false;
    const socket = createSocket({ active: true, connected: false });
    stop = pace(socket);

    setOnline(true);
    vi.advanceTimersByTime(PROMPT_RECONNECT_JITTER);

    expect(socket.connect).not.toHaveBeenCalled();
  });

  it("reconnects once when shown and back online together", () => {
    hidden = true;
    online = false;
    const socket = createSocket({ active: true, connected: false });
    stop = pace(socket);

    online = true;
    setHidden(false);
    setOnline(true);
    vi.advanceTimersByTime(PROMPT_RECONNECT_JITTER);

    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it("leaves a tab alone that reconnected meanwhile", () => {
    hidden = true;
    const socket = createSocket({ active: true, connected: false });
    stop = pace(socket);

    setHidden(false);
    socket.connected = true;
    vi.advanceTimersByTime(PROMPT_RECONNECT_JITTER);

    expect(socket.connect).not.toHaveBeenCalled();
  });

  it("leaves a connected tab alone when shown", () => {
    hidden = true;
    const socket = createSocket({ active: true, connected: true });
    stop = pace(socket);

    setHidden(false);
    vi.advanceTimersByTime(PROMPT_RECONNECT_JITTER);

    expect(socket.connect).not.toHaveBeenCalled();
  });

  it("leaves a socket alone that won't reconnect on its own", () => {
    hidden = true;
    const socket = createSocket({ active: false, connected: false });
    stop = pace(socket);

    setHidden(false);
    vi.advanceTimersByTime(PROMPT_RECONNECT_JITTER);

    expect(socket.connect).not.toHaveBeenCalled();
  });

  it("does nothing more once stopped", () => {
    hidden = true;
    const socket = createSocket({ active: true, connected: false });
    const stopPacing = pace(socket);

    // a reconnect is on its way
    setHidden(false);
    stopPacing();
    vi.advanceTimersByTime(PROMPT_RECONNECT_JITTER);
    expect(socket.connect).not.toHaveBeenCalled();

    socket.io.reconnectionDelay.mockClear();
    setHidden(true);
    setOnline(true);
    vi.advanceTimersByTime(PROMPT_RECONNECT_JITTER);

    expect(socket.io.reconnectionDelay).not.toHaveBeenCalled();
    expect(socket.connect).not.toHaveBeenCalled();
  });
});
