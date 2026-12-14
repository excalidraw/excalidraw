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

/** The open text link editor (Tier 6), see `TextLinkEditor`. */
export type TextLinkEditorState = {
  /**
   * While editing a text: its id and the range of it the link is for.
   * Otherwise null: the link is for all of every selected text and label.
   */
  editing: {
    elementId: string;
    start: number;
    end: number;
  } | null;
  /** the link there is now, when all of it has the same one */
  link: string | null;
  /**
   * whether any of it has a link (all of it, or some: then `link` is
   * null), which the editor can remove
   */
  hasLink: boolean;
};

export const textLinkEditorAtom = atom<TextLinkEditorState | null>(null);

/**
 * The text link editor's root: a focus that goes there doesn't submit the
 * text editor.
 */
export const TEXT_LINK_EDITOR_CLASS = "excalidraw-textLinkEditor";
