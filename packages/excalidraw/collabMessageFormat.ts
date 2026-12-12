import { Inflate, deflateRaw } from "pako";

import type {
  ExcalidrawElement,
  OrderedExcalidrawElement,
} from "@excalidraw/element/types";

import { shouldDiscardRemoteElement } from "./data/reconcile";

import type { RemoteExcalidrawElement } from "./data/reconcile";
import type { AppState } from "./types";

/**
 * The second format collaborators exchange messages in. It carries the same
 * messages as the first one, in fewer bytes:
 *
 * - several messages share one frame, compressed unless it's a short one
 * - a scene update carries what changed in an element since the revision the
 *   room has (`ElementPatch`), not the element
 * - a pointer update carries the selection only when it changed
 *
 * What a message is and how it travels is the host's: this is what the hosts
 * share, so that they send and read the format by the same rules. A host
 * sends it only between the members of a room that read it, through a server
 * that relays it. Members that don't get every message again in the first
 * format, which every client reads (see `LegacyPeers`).
 */
export const COLLAB_PROTOCOL = 2;

// -----------------------------------------------------------------------------
// frames
// -----------------------------------------------------------------------------

/**
 * The frame's first byte says how the messages after it are written. A new
 * way of writing them takes a new value: clients that don't know it ask to be
 * reloaded (`UnknownFrameFormatError`), the server needs no change.
 */
const FRAME_JSON = 0;
const FRAME_DEFLATED_JSON = 1;

/**
 * Below this many bytes compressing saves next to nothing. Past it, text that
 * doesn't compress comes out a few bytes longer at worst.
 */
const COMPRESS_FROM_BYTES = 256;

/**
 * From this many bytes on, compress faster rather than smaller: it takes half
 * the time for about a tenth more bytes, and the time is the sender's frame.
 */
const COMPRESS_FAST_FROM_BYTES = 32 * 1024;

/** Messages to send together, as one frame. */
export const encodeMessages = (
  messages: readonly unknown[],
): Uint8Array<ArrayBuffer> => {
  const json = new TextEncoder().encode(JSON.stringify(messages));
  const compress = json.length >= COMPRESS_FROM_BYTES;
  const body = compress
    ? deflateRaw(json, {
        level: json.length >= COMPRESS_FAST_FROM_BYTES ? 1 : 6,
      })
    : json;

  const frame = new Uint8Array(1 + body.length);
  frame[0] = compress ? FRAME_DEFLATED_JSON : FRAME_JSON;
  frame.set(body, 1);
  return frame;
};

/**
 * How long the text of a frame may be: a few kB of compressed zeros would
 * otherwise take all the memory a tab has. Many times the scene a server lets
 * through as one message of the first format.
 */
const MAX_FRAME_LENGTH = 64 * 1024 * 1024;

/** The text `deflated` holds, unless it's longer than `maxLength`. */
const inflateText = (deflated: Uint8Array, maxLength: number) => {
  const inflator = new Inflate({ raw: true, to: "string" });
  let text = "";
  // given a part at a time
  inflator.onData = (part) => {
    text += part;
    if (text.length > maxLength) {
      throw new Error("A collab frame is too long");
    }
  };
  inflator.push(deflated, true);
  if (inflator.err) {
    throw new Error(`A collab frame can't be read: ${inflator.msg}`);
  }
  return text;
};

/**
 * A frame written in a way this version doesn't know. It decrypted, so a
 * member of the room sent it: one on a newer version. Reloading updates this
 * one.
 */
export class UnknownFrameFormatError extends Error {
  constructor(public readonly format: number) {
    super(`Unknown collab frame format: ${format}`);
    this.name = "UnknownFrameFormatError";
  }
}

/** The messages of a frame, in the order they were sent. */
export const decodeMessages = (
  frame: Uint8Array,
  maxLength = MAX_FRAME_LENGTH,
): unknown[] => {
  const body = frame.subarray(1);
  let json: string;
  switch (frame[0]) {
    case FRAME_JSON:
      json = new TextDecoder("utf-8").decode(body);
      break;
    case FRAME_DEFLATED_JSON:
      json = inflateText(body, maxLength);
      break;
    default:
      throw new UnknownFrameFormatError(frame[0]);
  }
  const messages = JSON.parse(json);
  if (!Array.isArray(messages)) {
    throw new Error("A collab frame holds a list of messages");
  }
  return messages;
};

/**
 * The messages a host sends to its room from one task, to send them as one
 * frame: a pointer and the scene change it made arrive together, in one
 * message instead of two.
 */
export class MessageOutbox<T> {
  private messages: { message: T; volatile: boolean }[] = [];
  /** the frame the messages leave in, once the task ends */
  private sent: Promise<unknown> | null = null;

  /**
   * `send` gets the messages of a frame, and whether the frame may be
   * dropped on its way: it matters as much as the message in it that matters
   * most.
   */
  constructor(
    private readonly send: (messages: T[], volatile: boolean) => unknown,
  ) {}

  /** Resolves with what `send` returned for the frame the message left in. */
  push(message: T, volatile: boolean = false) {
    this.messages.push({ message, volatile });
    if (!this.sent) {
      const sent = Promise.resolve().then(() => {
        // Sent at once meanwhile, or the room was left and the outbox
        // emptied with it: what is in it now leaves in its own turn.
        if (this.sent !== sent) {
          return;
        }
        this.sent = null;
        return this.sendWaiting();
      });
      this.sent = sent;
    }
    return this.sent;
  }

  /**
   * Sends what waits now, not once the task ends: it has to leave before
   * something the task still does, as leaving the room. Returns what `send`
   * returned: the promises `push` gave for these messages resolve with
   * nothing.
   */
  flush() {
    this.sent = null;
    return this.sendWaiting();
  }

  /** Drops what didn't leave yet: the room it was for is left. */
  clear() {
    this.messages = [];
    this.sent = null;
  }

  private sendWaiting() {
    const messages = this.messages;
    this.messages = [];
    if (!messages.length) {
      return;
    }
    return this.send(
      messages.map(({ message }) => message),
      messages.every((queued) => queued.volatile),
    );
  }
}

// -----------------------------------------------------------------------------
// element patches
// -----------------------------------------------------------------------------

/**
 * What changed in an element since the revision `fromVersion` and
 * `fromVersionNonce` name: the properties with another value, and the items
 * added to the end of the ones that only grew (a line being drawn).
 *
 * It only makes sense to someone who has that revision. Who doesn't asks the
 * sender for the element (see `resolveElementPatches`).
 */
export type ElementPatch = [
  id: ExcalidrawElement["id"],
  fromVersion: number,
  fromVersionNonce: number,
  changes: Record<string, unknown>,
  appended?: Record<string, unknown[]>,
];

/** The properties that grow at their end while an element is drawn. */
const APPENDED_PROPERTIES = new Set(["points", "pressures"]);

/**
 * How long a revision that was sent is kept: an element is sent many times
 * in a row while it's dragged or drawn, then not for a long while.
 */
const SENT_REVISION_LIFETIME = 10_000;

/** A revision of an element, as it was sent. */
type SentRevision = {
  version: number;
  versionNonce: number;
  /** when it was sent */
  at: number;
  /** its numbers, strings and booleans */
  plain: Record<string, unknown>;
  /**
   * Its arrays and objects, as JSON: the element is changed in place, so
   * what they held when it was sent can't be read from it later. And what is
   * null, which stands where one of them could.
   */
  json: Record<string, string>;
};

const revisionOf = (element: ExcalidrawElement, at: number): SentRevision => {
  const plain: Record<string, unknown> = {};
  const json: Record<string, string> = {};
  for (const [key, value] of Object.entries(element)) {
    if (typeof value === "object") {
      json[key] = JSON.stringify(value);
    } else if (value !== undefined) {
      plain[key] = value;
    }
  }
  return {
    version: element.version,
    versionNonce: element.versionNonce,
    at,
    plain,
    json,
  };
};

/**
 * The items `after` has past the end of `before`, both arrays as JSON, or
 * null when `after` isn't `before` with more items.
 */
const appendedItems = (before: string, after: string): unknown[] | null => {
  // `[a,b]` grew into `[a,b,c]`: the same up to the closing bracket, then a
  // comma. That is never so for an array that was empty, or that got shorter.
  const kept = before.length - 1;
  if (after[kept] === "," && after.startsWith(before.slice(0, kept))) {
    return JSON.parse(`[${after.slice(kept + 1)}`);
  }
  return null;
};

/** What makes `before` into `after`, or null when a patch can't say it. */
const patchBetween = (
  before: SentRevision,
  after: SentRevision,
  element: ExcalidrawElement,
): ElementPatch | null => {
  if (
    before.plain.type !== after.plain.type ||
    // nothing changed: someone asked for the element again
    (before.version === after.version &&
      before.versionNonce === after.versionNonce)
  ) {
    return null;
  }
  // a property that's gone has no value to send
  for (const key of [
    ...Object.keys(before.plain),
    ...Object.keys(before.json),
  ]) {
    if (!(key in after.plain) && !(key in after.json)) {
      return null;
    }
  }

  const changes: Record<string, unknown> = {};
  let appended: Record<string, unknown[]> | undefined;

  for (const [key, value] of Object.entries(after.plain)) {
    if (!(key in before.plain) || before.plain[key] !== value) {
      changes[key] = value;
    }
  }
  for (const [key, value] of Object.entries(after.json)) {
    const previous = before.json[key];
    if (previous === value) {
      continue;
    }
    const items =
      previous !== undefined && APPENDED_PROPERTIES.has(key)
        ? appendedItems(previous, value)
        : null;
    if (items) {
      appended ??= {};
      appended[key] = items;
    } else {
      changes[key] = (element as Record<string, unknown>)[key];
    }
  }

  const patch: ElementPatch = [
    element.id,
    before.version,
    before.versionNonce,
    changes,
  ];
  if (appended) {
    patch.push(appended);
  }
  return patch;
};

/**
 * The revisions of the elements this client last sent to its room, to send
 * what changed since instead of the elements.
 *
 * Only a revision every member has can be patched: forget an element when
 * someone else changed it (`forget`), and all of them when a member joins
 * (`clear`).
 */
export class SentElements {
  private revisions = new Map<ExcalidrawElement["id"], SentRevision>();

  /**
   * Splits the elements of a scene update into the ones to send whole and the
   * patches for the others, and takes all of them as sent.
   *
   * Without `patch` every element goes whole, as in the full scene the room
   * gets now and then.
   */
  prepare<T extends ExcalidrawElement>(
    elements: readonly T[],
    { patch, now = Date.now() }: { patch: boolean; now?: number },
  ) {
    const whole: T[] = [];
    const patches: ElementPatch[] = [];

    // an element left alone goes whole the next time it changes: what was
    // sent of it isn't kept for the whole scene
    for (const [id, { at }] of this.revisions) {
      if (now - at > SENT_REVISION_LIFETIME) {
        this.revisions.delete(id);
      }
    }

    for (const element of elements) {
      const sent = this.revisions.get(element.id);
      if (!patch) {
        whole.push(element);
        // only for elements changing right now: a patch for one of them is
        // coming next, and this is the revision it has to start from
        if (sent) {
          this.revisions.set(element.id, revisionOf(element, now));
        }
        continue;
      }
      const revision = revisionOf(element, now);
      const elementPatch = sent && patchBetween(sent, revision, element);
      if (elementPatch) {
        patches.push(elementPatch);
      } else {
        whole.push(element);
      }
      this.revisions.set(element.id, revision);
    }

    return { elements: whole, patches };
  }

  /** The room may have another revision of the element by now. */
  forget(id: ExcalidrawElement["id"]) {
    this.revisions.delete(id);
  }

  clear() {
    this.revisions.clear();
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isElementPatch = (value: unknown): value is ElementPatch =>
  Array.isArray(value) &&
  typeof value[0] === "string" &&
  typeof value[1] === "number" &&
  typeof value[2] === "number" &&
  isRecord(value[3]) &&
  (value[4] === undefined ||
    (isRecord(value[4]) && Object.values(value[4]).every(Array.isArray)));

/**
 * The element a patch makes of `local`, or null when `local` isn't the
 * revision the patch was made from.
 */
export const applyElementPatch = <T extends ExcalidrawElement>(
  local: T | undefined,
  [, fromVersion, fromVersionNonce, changes, appended]: ElementPatch,
): T | null => {
  if (
    !local ||
    local.version !== fromVersion ||
    local.versionNonce !== fromVersionNonce
  ) {
    return null;
  }
  const element: Record<string, unknown> = {
    ...local,
    ...changes,
    id: local.id,
  };
  for (const [key, items] of Object.entries(appended ?? {})) {
    const existing = (local as Record<string, unknown>)[key];
    element[key] = [...(Array.isArray(existing) ? existing : []), ...items];
  }
  return element as T;
};

/**
 * The elements `patches` make of the ones here (`localElements`), and the
 * ids of the elements to ask the sender of the patches for: the ones a patch
 * couldn't be applied to, because the element isn't here in the revision it
 * was made from. Not asked for is an element that would lose to the one here
 * anyway.
 */
export const resolveElementPatches = <T extends OrderedExcalidrawElement>(
  patches: readonly unknown[],
  localElements: { get(id: ExcalidrawElement["id"]): T | undefined },
  appState: AppState,
) => {
  const elements: T[] = [];
  const missing: ExcalidrawElement["id"][] = [];

  for (const patch of patches) {
    if (!isElementPatch(patch)) {
      continue;
    }
    const [id, , , changes] = patch;
    const local = localElements.get(id);
    const element = applyElementPatch(local, patch);
    if (element) {
      elements.push(element);
    } else if (
      !local ||
      !shouldDiscardRemoteElement(
        appState,
        local,
        changes as RemoteExcalidrawElement,
      )
    ) {
      missing.push(id);
    }
  }

  return { elements, missing };
};

/** How long to wait for an element that was asked for before asking again. */
const ELEMENTS_REQUEST_INTERVAL = 1000;

/**
 * The elements asked for a moment ago. The patches of an element keep
 * arriving while the element that was asked for is on its way: it's asked
 * for once.
 */
export class ElementRequests {
  /** when each element was last asked for */
  private askedAt = new Map<ExcalidrawElement["id"], number>();

  /** The ones of `ids` to ask for now, taken as asked for. */
  take(ids: readonly ExcalidrawElement["id"][], now = Date.now()) {
    for (const [id, at] of this.askedAt) {
      if (now - at > ELEMENTS_REQUEST_INTERVAL) {
        this.askedAt.delete(id);
      }
    }
    const missing = ids.filter((id) => !this.askedAt.has(id));
    for (const id of missing) {
      this.askedAt.set(id, now);
    }
    return missing;
  }

  clear() {
    this.askedAt.clear();
  }
}

/**
 * The elements of an update that came whole and the ones its patches made,
 * as one list in the order the sender has them in. Each of the two is in
 * that order, and `index` says where an element is among the others. In a
 * list out of that order, elements read as moved among the others: they'd be
 * given another index here, and with it a revision the room doesn't have.
 */
export const mergeByIndex = <T extends Pick<ExcalidrawElement, "index">>(
  whole: readonly T[],
  patched: readonly T[],
): T[] => {
  const merged: T[] = [];
  let nextWhole = 0;
  let nextPatched = 0;
  while (nextWhole < whole.length && nextPatched < patched.length) {
    const wholeIndex = whole[nextWhole]?.index;
    const patchedIndex = patched[nextPatched]?.index;
    // without an index to go by, the ones that came whole are first
    if (!wholeIndex || !patchedIndex || wholeIndex <= patchedIndex) {
      merged.push(whole[nextWhole++]);
    } else {
      merged.push(patched[nextPatched++]);
    }
  }
  return merged.concat(whole.slice(nextWhole), patched.slice(nextPatched));
};

// -----------------------------------------------------------------------------
// the selection
// -----------------------------------------------------------------------------

/**
 * How often a pointer update repeats the selection when it didn't change:
 * pointer updates may be dropped on their way, the one with a new selection
 * among them.
 */
const SELECTION_REPEAT_INTERVAL = 1000;

/**
 * The selection the room was last told with a pointer update. In the second
 * format an update carries it only when it changed, and now and then in case
 * that update was lost: the others keep the one they were told.
 */
export class ToldSelection {
  private told: {
    selection: AppState["selectedElementIds"];
    at: number;
  } | null = null;

  /**
   * Whether to tell the room `selection` now, taken as told when so:
   * - `"change"`: it's another one. The update telling it has to arrive: the
   *   next ones don't tell it, and once the pointer rests none comes.
   * - `"repeat"`: the same one again, in case that update was lost.
   */
  shouldTell(
    selection: AppState["selectedElementIds"],
    now = Date.now(),
  ): "change" | "repeat" | null {
    const { told } = this;
    const tell =
      !told || told.selection !== selection
        ? "change"
        : now - told.at >= SELECTION_REPEAT_INTERVAL
        ? "repeat"
        : null;
    if (tell) {
      this.told = { selection, at: now };
    }
    return tell;
  }

  /** The room has to be told again: someone in it wasn't. */
  reset() {
    this.told = null;
  }
}

// -----------------------------------------------------------------------------
// who reads what
// -----------------------------------------------------------------------------

/**
 * How long a list of the room's members can be on its way: the server asks
 * its other processes for it, and a member that joined meanwhile is missing.
 */
const MEMBER_LIST_DELAY = 10_000;

/**
 * The members of the room that only read the first format. While there are
 * any, or while that isn't known, every message is also sent in that format.
 */
export class LegacyPeers {
  /** not before the server listed them: until then there may be some */
  private listed = false;
  /**
   * By socket id: when they were last known to be there, as they joined or
   * on a list.
   */
  private peers = new Map<string, number>();

  get present() {
    return !this.listed || this.peers.size > 0;
  }

  has(socketId: string) {
    return this.peers.has(socketId);
  }

  /** A member that only reads the first format joined. */
  joined(socketId: string, now = Date.now()) {
    this.peers.set(socketId, now);
  }

  /**
   * The server listed the room's members, and with `legacy` which of them
   * only read the first format. A list without it comes from a server
   * process that doesn't relay the second format, and tells nothing: the
   * members on it only read the first one, and were told of as they joined.
   *
   * A list that misses a member may have been made before they were last
   * known to be there: lists come from different server processes, in no
   * set order. Such a list arrives within `MEMBER_LIST_DELAY` of that, and
   * the member stays, however long it takes until a list says more. One that
   * comes later was made after: they left.
   */
  update(
    members: readonly string[],
    legacy: readonly string[] | undefined,
    now = Date.now(),
  ) {
    if (!Array.isArray(legacy)) {
      return;
    }
    const peers = new Map<string, number>();
    for (const socketId of legacy) {
      peers.set(socketId, now);
    }
    for (const [socketId, seenAt] of this.peers) {
      if (
        !peers.has(socketId) &&
        // a list says they read the second format
        !members.includes(socketId) &&
        now - seenAt < MEMBER_LIST_DELAY
      ) {
        peers.set(socketId, seenAt);
      }
    }
    this.peers = peers;
    this.listed = true;
  }

  reset() {
    this.listed = false;
    this.peers.clear();
  }
}
