// Snapshot scheduling is independent of the live stroke relay. The drawing tab
// saves promptly; an observer remains a fallback if the drawer disappears.
export function createCheckpointQueue(save, jitter = () => Math.random() * 400) {
  let due = Infinity, localSince = null, timer, armedFor = Infinity, running = false, closed = false;
  let retryAt = 0, retrying = false;
  function arm() {
    const target = Math.max(due,retryAt);
    if (closed || running || armedFor === target) return;
    clearTimeout(timer); armedFor = target;
    if (Number.isFinite(target)) timer = setTimeout(flush, Math.max(0,target-Date.now()));
  }
  async function flush() {
    if (closed || running) return;
    running = true; armedFor = Infinity; due = Infinity; localSince = null;
    try {
      const result = await save(retrying);
      if (result === 'busy') {
        // One delayed recovery pass even if the pen has stopped. Fresh edits
        // cannot bypass this cooldown. After that pass the UI reports failure.
        retryAt = Date.now() + 2000 + jitter();
        if (!retrying) due = Math.min(due, retryAt);
        retrying = true;
      } else { retrying = false; retryAt = 0; }
    } finally { running = false; arm(); }
  }
  return {
    request(remoteOnly = false) {
      if (closed) return;
      const now = Date.now();
      if (remoteOnly) {
        if (!Number.isFinite(due)) due = now + 4500 + jitter();
      } else {
        localSince ??= now;
        due = Math.min(localSince + 2500, now + 450);
      }
      arm();
    },
    close() { closed = true; clearTimeout(timer); },
  };
}
