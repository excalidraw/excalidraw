import type { GroupMove } from "@excalidraw/element";

import type { AppClassProperties, UIAppState } from "../types";

const answers = new WeakMap<
  GroupMove,
  Map<string, { selection: readonly unknown[]; answer: boolean }>
>();

/**
 * Asks something about the selection, but only once while the selected elements
 * just move. Not for what depends on where they are.
 */
export const onceDuringMove = (
  question: string,
  appState: UIAppState,
  app: AppClassProperties,
  ask: () => boolean,
): boolean => {
  const move = app.scene.getGroupMove();
  if (!move) {
    return ask();
  }
  let known = answers.get(move);
  if (!known) {
    answers.set(move, (known = new Map()));
  }
  const selection = [
    appState.selectedElementIds,
    appState.selectedGroupIds,
    appState.editingGroupId,
  ];
  const last = known.get(question);
  if (last?.selection.every((value, index) => value === selection[index])) {
    return last.answer;
  }
  const answer = ask();
  known.set(question, { selection, answer });
  return answer;
};
