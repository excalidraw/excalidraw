import { createStore, del, get, update } from "idb-keyval";

import { appJotaiStore, atom } from "../app-jotai";

const commentsStore = createStore("excalidraw-comments-db", "comments-store");

export interface BoardComment {
  id: string;
  /** scene coordinates */
  x: number;
  y: number;
  text: string;
  createdAt: number;
  resolved: boolean;
}

/** comments of the board opened in this tab */
export const boardCommentsAtom = atom<{
  boardId: string | null;
  comments: readonly BoardComment[];
}>({ boardId: null, comments: [] });

export const getBoardComments = async (boardId: string) =>
  (await get<BoardComment[]>(boardId, commentsStore)) || [];

/** Atomic, so that changes made in other tabs aren't overwritten. */
export const updateBoardComments = async (
  boardId: string,
  updater: (comments: readonly BoardComment[]) => readonly BoardComment[],
) => {
  let comments: readonly BoardComment[] = [];
  await update<readonly BoardComment[]>(
    boardId,
    (current) => (comments = updater(current || [])),
    commentsStore,
  );
  if (appJotaiStore.get(boardCommentsAtom).boardId === boardId) {
    appJotaiStore.set(boardCommentsAtom, { boardId, comments });
  }
};

export const deleteBoardComments = (boardId: string) =>
  del(boardId, commentsStore);
