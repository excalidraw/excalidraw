import { atom, editorJotaiStore } from "../../editor-jotai";

import type React from "react";

type OverwriteConfirmOptions = {
  title: string;
  description: React.ReactNode;
  actionLabel: string;
  color: "danger" | "warning";
  onSaveToDisk?: () => void;
};

export type OverwriteConfirmState =
  | (OverwriteConfirmOptions & {
      active: true;
      onClose: () => void;
      onConfirm: () => void;
      onReject: () => void;
    })
  | { active: false };

export const overwriteConfirmStateAtom = atom<OverwriteConfirmState>({
  active: false,
});

export async function openConfirmModal(options: OverwriteConfirmOptions) {
  return new Promise<boolean>((resolve) => {
    editorJotaiStore.set(overwriteConfirmStateAtom, {
      active: true,
      onConfirm: () => resolve(true),
      onClose: () => resolve(false),
      onReject: () => resolve(false),
      ...options,
    });
  });
}
