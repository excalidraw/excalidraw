# Excalidraw on Holm (test adapter)

An optional build of the **[Excalidraw open-source app](https://github.com/excalidraw/excalidraw/tree/4a12effe9a774816dcdaf2cd9d40adf3c246c9b5/excalidraw-app)** for Holm App Spec v1. Credit to Excalidraw and its contributors ([MIT license](../LICENSE)). This is a community adapter, not Excalidraw+, an official distribution, or an upstream support commitment. The normal Excalidraw build and Docker entry remain separate.

## What is shared?

- **Just drawing:** the existing editor uses browser-local storage. Opening the app or signing in does not upload your existing drawing. Use **Save to disk** for a backup.
- **Live collaboration → Start session:** deliberately shares the current board. Guests with the full invite can read **and edit** it. Leaving a session does not revoke existing copies of its invite. An invited guest can recover the board and its images after all prior browsers close.
- **Share → Export to Link:** takes an encrypted snapshot with a separate read capability. The recipient can open or edit a local copy; the read link cannot overwrite the shared snapshot or upload files to it.
- **Room names:** when signed in, preview your Holm profile name (or a suggested nickname if no display name is available). Confirm it or choose a nickname before starting or joining. This choice and subsequent room-name edits stay out of the browser’s saved guest nickname. Signing out does not retract a name other participants already saw. Guests keep Excalidraw’s saved-or-random nickname behavior. Room labels aren't proof of identity.
- **Sign out:** a successful sign-out takes this tab out of the room. It returns to your existing local draft (or an empty canvas), not a guest copy of the shared drawing. Other participants can keep working; the invite still works if you deliberately open it again. If changes are still syncing, you can cancel sign-out and wait or save a copy. A failed sign-out does not disconnect the room.
- The Holm account button uses the app origin's hosted sign-in/account/sign-out. Personal profiles are not copied to app storage. A signed-in identity is neither necessary nor sufficient for room access. This build does not add member workspaces or automatically sync private drawings/libraries across devices.

**Treat the entire invite as a secret.** The URL fragment contains a public board ID, an access capability and Excalidraw's client-generated AES key. Only the ID appears in API paths; the browser sends the access capability in a header and never needs to send the drawing key to the backend. The node retains capability digests, ciphertext, IVs, revisions, file IDs/sizes and limited presence/routing metadata. E2EE does not hide timing, sizes or all identifiers, and does not protect a compromised browser or prevent a recipient from copying a drawing. Avoid sharing room links in screenshots, logs or issue reports.

## Build and test

Run from the repository root. Use the pinned Yarn Classic version in `package.json`, a current Node with Web Crypto/Fetch (tested on Node 26), and the Holm CLI (tested on 0.325.0).

```sh
yarn install --frozen-lockfile
yarn build:holm
yarn test:holm
yarn test:typecheck
holm app validate ./dist/holm --spec-v1
```

`dist/holm/` is the **prebuilt package**, not `holm/` or the repository root. Its `web/` is public; its `api/` is private. The build uses the upstream React editor and app, local fonts, a separate Vite entry, server code, license notices and generated Holm identity assets. Browser tabs use the same two PNG favicons as the pinned upstream editor, bundled locally rather than fetched from excalidraw.com. It does not need a Firebase project, Socket.IO service, application secret or node-side npm process. For the browser journey use an actual Holm test deployment (serving the `web/` files alone does not provide the API).

```sh
# Operator only: first check the peer, available quota, grant and unused exact test host.
holm @<peer> app deploy ./dist/holm --spec-v1 --host <unused-authorized-host>
holm @<peer> app request <unused-authorized-host> GET /api/session
# Python with Playwright + Chromium. Each run writes synthetic boards on the given test host.
python holm/tests/journey.py https://<test-host> /private/new-evidence-dir
python holm/tests/journey.py https://<test-host> /private/another-evidence-dir --links
python holm/tests/journey.py https://<test-host> /private/signout-evidence-dir --signout
```

No force/replace, node settings changes, publishing or provider setup is implied. To test the room-name choice and favicons without a node or Google account, serve `dist/holm/web/` at `http://127.0.0.1:8421/` and run `python holm/tests/room_names.py`. This drives the built UI with synthetic session and room responses and checks the name in the encrypted presence message.

`--signout` uses two independent editors with the member session/logout fixture in one tab. It checks cancellation while edits are syncing, failed logout, removal from the room, recovery of the original local draft, and continued editing by the other participant. `--links` exercises real read-only sharing, then checks account UI using a **session fixture**, not a real identity provider. The main journey uses two isolated browsers, the built editor, native `.excalidraw` exports and decoded image pixels, including interruption and recovery in an empty room. Run `yarn test:app --run` for the upstream Vitest suite; `test:holm` uses the Node test runner for the adapter handler.

## Backend and operational limits

`holm/client/storage.js` adapts the narrow persistence interface so the upstream merge, encryption, and file formats stay in the browser. Scene updates compare revisions and retry bounded conflicts after re-reading/reconciling. `holm/client/socket.js` maps the room events to authorized, short-poll HTTPS exchanges; it does **not** put room ciphertext on a public `/_ws` channel. Peers normally poll every 350–800 ms with backoff on network loss. This favors signed-out invite privacy over lowest possible pointer latency. See `api/main.js`, `api/relay.js` and `api/contract.json` for the enforced limits.

- At most 32 durable rooms **and snapshots combined** per installation. Creation is rate-limited (six per hour per platform caller) and uses an idempotency key. This test target has no automatic board expiry, deletion UI or invite rotation. When full it refuses new boards; it does not evict existing ones.
- Eight active participants per room; leases expire after 15 s. A bounded ring retains at most 48 encrypted messages / 384 KiB (including the size allowance). The durable encrypted snapshot is separate. Losing access to an invite is not the same as server-side revocation.
- Snapshot request limit: 700,000 bytes, including JSON/base64. Up to 32 encrypted files per board; each upload is bounded at 4 MiB + 2 KiB and the upstream editor enforces its own file cap. 16 MiB aggregate attachment reservations. Space and node quotas also apply. A failed reserved upload may require retry with identical ciphertext; no automatic reclamation job.
- Guest room data uses shared app DS/S3 **behind server access checks**, not member storage or a publicly served uploads directory. No Holm outbound hosts requested. Backups/restore belong to the node operator; download a local `.excalidraw` copy for independent recovery.

The Holm target excludes Excalidraw+ export/migration, hosted AI and publishing libraries to upstream. It is not an upstream cloud proxy. Third-party iframe embeds and arbitrary external resource imports are restricted by same-origin CSP; local file/library workflows are distinct from externally hosted catalogs. No offline service worker, long-term availability, high-fanout performance, formal security review or hosted OAuth provider verification is claimed. Do not use a test instance as the only copy of important work.
