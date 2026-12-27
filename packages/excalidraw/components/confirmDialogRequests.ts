import { atom } from "../editor-jotai";

import type { editorJotaiStore } from "../editor-jotai";

/**
 * Confirmation dialogs an editor can ask for. To add one, extend this union
 * and add its entry to `CONFIRM_DIALOGS` (ActiveConfirmDialog.tsx), which is
 * checked against it.
 */
export type ConfirmDialogName = "clearCanvas";

export type ConfirmDialogRequest<Name extends string = ConfirmDialogName> =
  Readonly<{
    name: Name;
    /** unique per request, so a stale callback can't resolve a newer one */
    requestId: number;
  }>;

/** pending confirmation requests, at most one per editor (keyed by its id) */
export type ConfirmDialogRequests<Name extends string = ConfirmDialogName> =
  Readonly<Record<string, ConfirmDialogRequest<Name>>>;

type EditorStore = Pick<typeof editorJotaiStore, "get" | "set">;

const hasRequest = (
  requests: ConfirmDialogRequests<string>,
  editorId: string,
) => Object.prototype.hasOwnProperty.call(requests, editorId);

const withoutRequest = <Name extends string>(
  requests: ConfirmDialogRequests<Name>,
  editorId: string,
): ConfirmDialogRequests<Name> => {
  const { [editorId]: _, ...rest } = requests;
  return rest;
};

/** shared by every set of request atoms, so request ids are never reused */
let lastRequestId = 0;

/**
 * The editor-wide jotai store is shared by every editor on the page (#7798),
 * so a confirmation request is recorded in a slot owned by the requesting
 * editor: each editor renders and resolves only its own slot, and requests
 * from different editors coexist.
 */
export const createConfirmDialogRequestAtoms = <Name extends string>() => {
  const requestsAtom = atom<ConfirmDialogRequests<Name>>({});

  /** opens (or replaces) the editor's own request; returns its requestId */
  const requestAtom = atom(
    null,
    (get, set, editorId: string, name: Name): number => {
      const requestId = ++lastRequestId;
      set(requestsAtom, {
        ...get(requestsAtom),
        [editorId]: { name, requestId },
      });
      return requestId;
    },
  );

  /**
   * Closes the editor's request if it is still the one with `requestId`.
   * Returns whether it did: callers act on the confirmation only then.
   */
  const resolveAtom = atom(
    null,
    (get, set, editorId: string, requestId: number): boolean => {
      const requests = get(requestsAtom);
      if (
        !hasRequest(requests, editorId) ||
        requests[editorId].requestId !== requestId
      ) {
        return false;
      }
      set(requestsAtom, withoutRequest(requests, editorId));
      return true;
    },
  );

  /** drops whatever the editor has pending (on unmount); idempotent */
  const releaseAtom = atom(null, (get, set, editorId: string) => {
    const requests = get(requestsAtom);
    if (hasRequest(requests, editorId)) {
      set(requestsAtom, withoutRequest(requests, editorId));
    }
  });

  return { requestsAtom, requestAtom, resolveAtom, releaseAtom };
};

const {
  requestsAtom: confirmDialogRequestsAtom,
  requestAtom: requestConfirmDialogAtom,
  resolveAtom: resolveConfirmDialogRequestAtom,
  releaseAtom: releaseConfirmDialogRequestAtom,
} = createConfirmDialogRequestAtoms<ConfirmDialogName>();

export {
  confirmDialogRequestsAtom,
  requestConfirmDialogAtom,
  resolveConfirmDialogRequestAtom,
};

export const requestConfirmDialog = (
  store: EditorStore,
  editorId: string,
  name: ConfirmDialogName,
): number => store.set(requestConfirmDialogAtom, editorId, name);

export const resolveConfirmDialogRequest = (
  store: EditorStore,
  editorId: string,
  requestId: number,
): boolean => store.set(resolveConfirmDialogRequestAtom, editorId, requestId);

export const releaseConfirmDialogRequest = (
  store: EditorStore,
  editorId: string,
): void => store.set(releaseConfirmDialogRequestAtom, editorId);
