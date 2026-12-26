import type { SceneBounds } from "@excalidraw/element";

import { atom } from "../app-jotai";

export type KidsModeMessage = {
  /** the area everyone draws in, whatever the size of their screen */
  page: SceneBounds;
  /** sent to someone who joins, rather than because kids mode was turned on */
  onJoin: boolean;
};

/** the page of this client while it's in kids mode */
export const kidsPageAtom = atom<SceneBounds | null>(null);

/** the last message a member of the room sent */
export const receivedKidsModeAtom = atom<KidsModeMessage | null>(null);

export const isValidKidsPage = (page: unknown): page is SceneBounds =>
  Array.isArray(page) &&
  page.length === 4 &&
  page.every(Number.isFinite) &&
  page[2] > page[0] &&
  page[3] > page[1];
