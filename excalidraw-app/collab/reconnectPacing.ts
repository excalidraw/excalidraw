import type { Socket } from "socket.io-client";

/**
 * Reconnect delays of the collab socket. socket.io lands an attempt randomly
 * within `delay` ± `randomizationFactor`, so the open tabs don't all come
 * back to a restarted collab server at once.
 */
export const RECONNECT_PACING = {
  // first attempt within 0.5–10s, then backing off up to 30s
  visible: { delay: 5_000, randomizationFactor: 1, max: 30_000 },
  // nobody looks at a hidden tab, so it waits for the visible tabs: first
  // attempt within 28s–3min, up to 5min, and right away once shown
  hidden: { delay: 100_000, randomizationFactor: 0.8, max: 300_000 },
};

/** spreads the reconnects of tabs that are shown, or back online, together */
export const PROMPT_RECONNECT_JITTER = 2_000;

/**
 * Paces the socket's reconnects by the tab's visibility: hidden tabs wait
 * long. A tab that is shown, or whose network comes back, while it waits for
 * its next attempt reconnects right away.
 *
 * @returns stops the pacing
 */
export const paceReconnects = (socket: Socket) => {
  let reconnectTimeoutId: number | null = null;

  // `active` without `connected`: socket.io will reconnect it on its own
  const isWaitingForReconnect = () => socket.active && !socket.connected;

  // socket.io picks the delay when it schedules an attempt, so the pacing
  // has to be in place before the connection drops
  const pace = () => {
    const { delay, randomizationFactor, max } =
      RECONNECT_PACING[document.hidden ? "hidden" : "visible"];
    socket.io.reconnectionDelay(delay);
    socket.io.randomizationFactor(randomizationFactor);
    socket.io.reconnectionDelayMax(max);
  };

  // shown, online, and waiting: also when the attempt comes, as the tab may
  // have been hidden again or gone offline meanwhile
  const canReconnectNow = () =>
    !document.hidden && navigator.onLine && isWaitingForReconnect();

  const reconnectPromptly = () => {
    if (!canReconnectNow() || reconnectTimeoutId) {
      return;
    }

    reconnectTimeoutId = window.setTimeout(() => {
      reconnectTimeoutId = null;
      if (canReconnectNow()) {
        // drops the scheduled attempt and connects now
        socket.disconnect();
        socket.connect();
      }
    }, Math.random() * PROMPT_RECONNECT_JITTER);
  };

  const onVisibilityChange = () => {
    pace();
    reconnectPromptly();
  };

  pace();
  document.addEventListener("visibilitychange", onVisibilityChange);
  // a network that comes back is this device's own event, not the server's:
  // nothing to spread out, and the backoff may have grown long meanwhile
  window.addEventListener("online", reconnectPromptly);

  return () => {
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("online", reconnectPromptly);
    if (reconnectTimeoutId) {
      window.clearTimeout(reconnectTimeoutId);
      reconnectTimeoutId = null;
    }
  };
};
