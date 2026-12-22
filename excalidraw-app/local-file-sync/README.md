# Optional local-file sync development mode

This mode serves a separate Excalidraw SDK entry and a same-origin file API. The normal Excalidraw app and its builds are unchanged. Local-file mode does not provide collaboration, cloud export, an offline service worker, or a production API.

Using the Node and pnpm versions specified in the root manifest, run `pnpm install --frozen-lockfile` once. Set `EXCALIDRAW_CANVAS_DIR` to the absolute path of an existing real local directory dedicated to editable canvases. Keep the directory outside the source checkout to avoid committing personal data. Optionally set `VITE_APP_PORT` (defaults to 4327); use another free port if a local deployment is already running. Run:

```sh
pnpm --dir excalidraw-app exec vite --mode local-files
```

Open `http://127.0.0.1:<port>/` exactly. Select an existing `.excalidraw` file and click **Link selected**, or use **Save as new file** to create and link a file. Names use up to 80 ASCII letters, digits, spaces, underscores, or hyphens, starting with a letter or digit. Files are limited to 25 MiB. Only the top level of the configured folder is used. Images need embedded local data. The editor autosaves document changes after a short pause; viewport, selection, and undo history aren't synced. On browser reload, explicitly link a file again. An unlinked sketch is only held in the current tab until you save it.

A clean, idle editor reloads external edits automatically. If disk changes while browser edits are unsaved, or the file was deleted, autosave stops and preserves the browser version. Use **Save as new file** to keep a separate copy, or **Reload disk** to discard the browser edits after confirmation. **Retry save** is for transient errors, not conflicts. Use atomic writes for external edits and coordinate writers: the API compares revisions just before atomically replacing a file, but cannot exclude a separate process writing in the narrow interval between the check and replacement. There is no automatic merge. Each applied disk version resets undo history. This mode is for a trusted local machine and directory, not an access-control boundary between local programs.
