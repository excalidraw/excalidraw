// eslint-disable-next-line no-restricted-imports
import {
  atom,
  createStore,
  type PrimitiveAtom,
  type WritableAtom,
} from "jotai";
import { createIsolation } from "jotai-scope";

import type { TextEditorStyleState } from "./wysiwyg/richTextSession";

const jotai = createIsolation();

export { atom, PrimitiveAtom, WritableAtom };
export const { useAtom, useSetAtom, useAtomValue, useStore } = jotai;
export const EditorJotaiProvider: ReturnType<
  typeof createIsolation
>["Provider"] = jotai.Provider;

export const editorJotaiStore: ReturnType<typeof createStore> = createStore();

/**
 * The style state of the text being edited (see `RichTextSession`), for the
 * text style controls: LayerUI's memo doesn't re-render on caret moves.
 * Check `elementId` against `appState.editingTextElement`.
 */
export const textEditorStyleStateAtom = atom<TextEditorStyleState | null>(null);
