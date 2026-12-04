import { HistoryChangedEvent } from "@excalidraw/history";

import { useApp } from "../components/App.context";
import { useEmitter } from "../hooks/useEmitter";

/**
 * Whether there's anything to undo / redo. Re-renders on history changes.
 */
export const useHistory = () => {
  const { history } = useApp();
  const { isUndoStackEmpty, isRedoStackEmpty } = useEmitter(
    history.onHistoryChangedEmitter,
    new HistoryChangedEvent(history.isUndoStackEmpty, history.isRedoStackEmpty),
  );

  return { canUndo: !isUndoStackEmpty, canRedo: !isRedoStackEmpty };
};
