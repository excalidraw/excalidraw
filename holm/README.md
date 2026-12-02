# Excalidraw on Holm

Draw on your own or invite someone to sketch with you in [Excalidraw](https://github.com/excalidraw/excalidraw). A personal draft stays in your browser. A shared room is encrypted and can be reopened from its invite, even after everyone leaves. Guests don’t need an account.

[Open the whiteboard](https://pea-excalidraw.fazt.sh/) · [View on Port Shelf](https://pea-portshelf.fazt.sh/apps/shared-whiteboard/)

## Self-hosting on Holm

From the repository root, use Yarn Classic 1.22.22, Node.js with Fetch and Web Crypto (tested with Node 26), and the Holm CLI:

```sh
yarn install --frozen-lockfile
yarn build:holm
holm app validate dist/holm --spec-v1
```

If you know the public hostname, set `HOLM_PUBLIC_ORIGIN` when building (for example, `https://board.example.org`, without a trailing slash). This gives social previews an absolute URL for the bundled Excalidraw image.

Deploy **`dist/holm/`** as one package. `web/` contains the built editor and `api/` handles sessions, room access, live updates and storage. There’s no separate Socket.IO server, Firebase project or node-side JavaScript build to run.

```sh
holm @<peer> app deploy dist/holm --spec-v1 --host <your-app-host>
```

Replace the placeholders with your peer and authorized host. For a redeploy, confirm the peer, hostname and app ID before adding `--force`. Validation checks the package, not the running app. To check the deployment, draw in a new room, open its invite in a second browser profile, and draw there too. Close both, then reopen the invite and check that both edits are present.

## Drawing and sharing

- **Personal draft:** Opening the editor or signing in does not upload your drawing. Use **Save to disk** to keep an independent `.excalidraw` backup before clearing browser data or switching devices.
- **Editable room:** Choose **Live collaboration → Start session** and share the invite as copied. Anyone with the full link can read and edit the room. Both collaborators use the normal editor; no special test URL is needed.
- **Read-only snapshot:** Choose **Share → Export to Link** to share the drawing as it is now. A recipient can open it and edit a copy, but cannot write back to that snapshot.
- **Accounts:** The main menu offers **Sign in** or **Sign out**. A signed-in participant can confirm a display name or choose a nickname for the room. Signing out leaves the room in that tab and returns to the local draft; it doesn’t end the session for others or revoke the invite. If edits are still syncing, wait or save a file before leaving.

**Keep the full invite private.** Its URL fragment contains the room capability and drawing key. The browser sends the capability to the room API to prove access; the drawing key stays in the browser. Don’t include invites in screenshots, logs or support requests. Encryption doesn’t stop an invited participant from saving a copy.

## Live updates and saves

In a two-person room, Holm can push small encrypted updates directly to the other browser over its built-in WebSocket. When you move the mouse without drawing, the adapter can replay sampled positions to follow a bend instead of moving straight to the latest point. Network timing still matters: a fast turn can look different on the other screen.

The authorized HTTP room API remains available for larger updates, larger groups and WebSocket disconnects. **Seeing a stroke on another screen is not confirmation that it’s saved.** The browser retries temporary save failures against the latest stored revision. If the warning persists, use **Save to disk** before closing the tab.

An installation holds **32 rooms and read-only snapshots combined**, with up to **8 active participants** per room. Snapshot requests are limited to 700,000 bytes including encoding. Attachments have separate limits: 32 files per board and a 16 MiB reservation budget across the installation. There’s no automatic board expiry, delete UI or invite rotation. Node backups are the operator’s responsibility.

## Development and verification

The [build script](build.mjs) and [Vite config](vite.config.mts) package the upstream editor with the Holm [client](client/) and [API](api/). From the repository root, run `yarn test:holm` for the adapter’s Node tests. To preview the built editor without a node:

```sh
python3 -m http.server 4173 --bind 127.0.0.1 --directory dist/holm/web
```

Open <http://127.0.0.1:4173/>. Static hosting does **not** provide sign-in, rooms or durable saves. For those, run the browser checks against a **disposable loopback Holm deployment**. They create real test rooms. Replace this example URL with your test app; the JavaScript tests use Playwright with Chromium, and the Python test needs Python Playwright.

```sh
node holm/tests/wake-curve.mjs http://board.holm.localhost:4868/ direct
node holm/tests/hover-arc.mjs http://board.holm.localhost:4868/
python3 holm/tests/follow_save.py http://board.holm.localhost:4868
```

These check direct delivery and HTTP fallback, button-up cursor motion, and recovery when a save fails during Follow. The save checks compare the original stroke points with a fresh browser’s reopened drawing. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to use an installed Chromium.

**Release status:** The hosted baseline is Holm **generation 20**. `holm-generation-20-frozen` marks a local adapter-source checkpoint, not a published Git installer. The exact deployed package was archived separately; a clean checkout of the public fork has not been verified to reproduce it byte for byte.

Excalidraw is [MIT-licensed](../LICENSE). This is a community adapter, not an official Excalidraw distribution or an Excalidraw+ service.
