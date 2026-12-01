// Fetch per room entry: a prior tab, account or bfcache entry is not proof of
// the current identity. Only a positively identified guest may persist an alias.
export async function roomNameSuggestion(guestName: string | null, signal: AbortSignal) {
  let identity: "guest" | "member" | "unknown" = "unknown";
  let name = "";
  try {
    const response = await fetch("/api/session", {
      cache: "no-store", credentials: "same-origin", redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
    });
    if (response.ok) {
      const session = await response.json();
      if (session.member === true) {
        identity = "member";
        name = typeof session.displayName === "string" ? session.displayName.trim().slice(0, 80) : "";
      } else if (session.member === false) {
        identity = "guest";
      }
    }
  } catch {
    // An unavailable session may use a pseudonym, never a cached profile.
  }
  signal.throwIfAborted();
  if (identity !== "member" && typeof guestName === "string") name = guestName;
  if (!name.trim()) name = (await import("@excalidraw/random-username")).getRandomUsername();
  return { name, confirm: identity === "member", persist: identity === "guest" };
}
