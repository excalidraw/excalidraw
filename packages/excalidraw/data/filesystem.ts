import {
  fileOpen as _fileOpen,
  fileSave as _fileSave,
  supported as nativeFileSystemSupported,
} from "browser-fs-access";

import { MIME_TYPES } from "@excalidraw/common";

import { AbortError } from "../errors";

import { normalizeFile } from "./blob";

type FILE_EXTENSION = Exclude<keyof typeof MIME_TYPES, "binary">;

export const fileOpen = async <M extends boolean | undefined = false>(opts: {
  extensions?: FILE_EXTENSION[];
  description: string;
  multiple?: M;
}): Promise<M extends false | undefined ? File : File[]> => {
  // an unsafe TS hack, alas not much we can do AFAIK
  type RetType = M extends false | undefined ? File : File[];

  const mimeTypes = opts.extensions?.reduce((mimeTypes, type) => {
    mimeTypes.push(MIME_TYPES[type]);

    return mimeTypes;
  }, [] as string[]);

  const extensions = opts.extensions?.reduce((acc, ext) => {
    if (ext === "jpg") {
      return acc.concat(".jpg", ".jpeg");
    }
    return acc.concat(`.${ext}`);
  }, [] as string[]);

  const files = await _fileOpen({
    description: opts.description,
    extensions,
    mimeTypes,
    multiple: opts.multiple ?? false,
  });

  if (Array.isArray(files)) {
    return (await Promise.all(
      files.map((file) => normalizeFile(file)),
    )) as RetType;
  }
  return (await normalizeFile(files)) as RetType;
};

type FileSaveOptions = {
  /** supply without the extension */
  name: string;
  /** file extension */
  extension: FILE_EXTENSION;
  mimeTypes?: string[];
  description: string;
  /** existing FileSystemFileHandle */
  fileHandle?: FileSystemFileHandle | null;
};

export const fileSave = (blob: Blob | Promise<Blob>, opts: FileSaveOptions) => {
  return _fileSave(
    blob,
    {
      fileName: `${opts.name}.${opts.extension}`,
      description: opts.description,
      extensions: [`.${opts.extension}`],
      mimeTypes: opts.mimeTypes,
    },
    opts.fileHandle,
    false,
  );
};

export type StoppableSave = {
  ownerWindow: Window;
  signal: AbortSignal;
  /** Null when the browser downloads the file instead of asking where. */
  onFileSelected: (fileName: string | null) => void;
  /** Encoding is done. Await the user's decision if they've pressed stop. */
  onCommit: () => Promise<void>;
};

type SaveFilePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle & { remove?: () => Promise<void> }>;

/**
 * Asks for the destination first, so that a dismissed picker never starts
 * encoding. Chromium empties an existing file before returning its handle.
 */
export const stoppableFileSave = async (
  encode: () => Promise<Blob>,
  opts: FileSaveOptions & {
    /**
     * Error for when the file was written to in the meantime. Passed in, as
     * importing i18n here would add every locale to `@excalidraw/utils`.
     */
    fileChangedMessage: string;
  },
  { ownerWindow, signal, onFileSelected, onCommit }: StoppableSave,
) => {
  const encodeAndConfirm = async () => {
    const blob = await encode();
    await onCommit();
    if (signal.aborted) {
      throw new AbortError();
    }
    return blob;
  };
  // Ctrl+S already has a destination. Don't touch it until encoding succeeds,
  // and never run picker cleanup on an existing handle.
  if (opts.fileHandle) {
    onFileSelected(opts.fileHandle.name);
    return fileSave(await encodeAndConfirm(), opts);
  }
  const win = ownerWindow as Window & { showSaveFilePicker?: SaveFilePicker };
  if (!nativeFileSystemSupported || !win.showSaveFilePicker) {
    onFileSelected(null);
    return fileSave(await encodeAndConfirm(), opts);
  }
  const handle = await win.showSaveFilePicker({
    suggestedName: `${opts.name}.${opts.extension}`,
    types: [
      {
        description: opts.description,
        accept: Object.fromEntries(
          (opts.mimeTypes || []).map((type) => [type, [`.${opts.extension}`]]),
        ),
      },
    ],
  });
  onFileSelected(handle.name);
  const picked = await handle.getFile().catch(() => null);
  try {
    const blob = await encodeAndConfirm();
    const stream = await handle.createWritable();
    try {
      await stream.write(blob);
      // The picker emptied the file, so any contents are newer than ours
      // (e.g. Ctrl+S during a background export). Closing replaces them.
      const file = await handle.getFile().catch(() => null);
      if (file?.size) {
        throw new Error(opts.fileChangedMessage);
      }
      await stream.close();
    } catch (error) {
      await stream.abort().catch(() => {});
      throw error;
    }
    return handle;
  } catch (error) {
    // Don't leave the emptied file behind, unless something else touched it.
    const file = await handle.getFile().catch(() => null);
    if (file?.size === 0 && file.lastModified === picked?.lastModified) {
      await handle.remove?.().catch(() => {});
    }
    throw error;
  }
};

export { nativeFileSystemSupported };
