# Optional Aibo desktop host

The native package is outside the npm workspaces. The standard host loads the production desktop at `/` from an already running Aibo Core. Closing the last window leaves that separate server running. The [local review edition](#self-contained-windows-local-review-edition) starts its own loopback Core and shuts it down with the last window. Each edition uses its own Windows profile.

## Launch

Build the desktop with the repository toolchain and serve it through Core. For a source launch, use Node 22.17+ and run these commands from the repository root.

```sh
npm ci
npm run build -w @aibo/desktop
cd apps/desktop/native
npm ci
npm run runtime
npm start
```

The default origin is `http://127.0.0.1:4310`. For a private Tailscale deployment set `AIBO_CORE_ORIGIN` explicitly to the Core HTTPS origin, for example `https://core.example.ts.net`. An explicit port is accepted. Configure Core to serve that same origin with a valid certificate. The host rejects paths, credentials, other hostnames and arbitrary loopback ports. Only use a machine and Core service you trust.

- The persistent profile is `Aibo` under Electron's per-user application data directory, including `%APPDATA%\Aibo` on Windows. Windows share authentication. The last normally closed window saves its geometry.
- Cmd/Ctrl+N opens an independent sandboxed window at the same desktop root. There is no preload, IPC bridge or Node integration. Only the trusted main document can request microphone audio.
- Files remain in the renderer’s viewer. Web and VM previews use its sandboxed HTTP(S) frames and may be blocked by the destination’s framing policy. Arbitrary external popups and top-level links are blocked, including the browser tab’s external link.
- External website addresses in conversations, issue text, related links, Calendar, Drive and the browser tab have a copy control in the native client. If clipboard access is denied, the address can be selected manually. Regular browsers open these links in a new tab.
- Only the focused Aibo main frame may request a sanitized clipboard write. The host denies clipboard reads, background windows, previews and arbitrary frames. The startup check grants no permissions.
- **Open** on a created issue starts another sandboxed Aibo window. Only the same Core home and validated workspace links for an issue, thread or document are eligible. The host rejects POST data, fragments, extra parameters and API responses. It discards opener access and renderer window options.
- Google consent opens the fixed Core `/api/google/start` route in the system browser. Sign in to that Core account in the browser first. Start and callback must share the same device session. The host never copies credentials between profiles. Refresh the desktop after consent.

## Unsigned Windows x64 archive

Run `npm run make:win` in this directory with Python 3.10+ and zlib. The maker downloads the official Electron release or reuses `out/electron-v45.8.2-win32-x64.zip`. It checks SHA-256 against the pinned digest from Electron's npm package before reading the archive. When upgrading Electron, update the exact dependency, lock, digest and cached filename together.

The maker replaces the default application with the host files, renames the runtime to `Aibo.exe`, preserves Electron and Chromium notices, and includes the Aibo and Orca licenses. It uses fixed metadata and order for repeat builds with the same Python/zlib toolchain, verifies archive CRCs and writes a SHA-256 sidecar. Extract the entire zip and run `Aibo.exe`. Core runs separately. Keep the ignored `out/` directory out of release source trees and Docker build contexts.

```sh
cd out
sha256sum -c Aibo-1.0.0-win32-x64.zip.sha256
unzip -tq Aibo-1.0.0-win32-x64.zip
```

## Self-contained Windows local review edition

Run the following from the repository root on a Linux build host after indexing all release files in Git. Use the same locked Node/npm and Python toolchains as above. Build-time npm packages and the pinned Electron archive must be available to the maker or in their caches.

```sh
npm ci
npm run verify
npm run build
cd apps/desktop/native
npm test
python3 make-win.py --local
(cd out && sha256sum -c Aibo-Local-1.0.0-win32-x64.zip.sha256)
check=$(mktemp -d)
unzip -q out/Aibo-Local-1.0.0-win32-x64.zip -d "$check"
node test/local.mjs "$check"
```

To exercise the same extracted application with a real Electron utility process, install the native dependencies in this directory and run the following on Linux with network namespaces and Xvfb. The test uses only its own loopback device, temporary home and display. It verifies a two-window session, an attachment download, release of port 4317, and a full restart with the same conversation, restored issue and document. This uses the Linux executable of the pinned Electron version. The Windows startup check appears below.

```sh
npm ci
npm run runtime
test ! -e out/unpacked
unzip -q out/Aibo-Local-1.0.0-win32-x64.zip -d out/unpacked
npm run test:packaged
```

The tests below open the real app from the present build, one part each. They use a temporary home, a loopback-only network and a private X display.

| `node test/…`        | What it goes through                                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `local-tabs.mjs`     | The plus menu, web tabs, a real shell with composed Korean, a cold restart                                                               |
| `local-sessions.mjs` | Sessions that go on without a tab, resumed conversations, work Aibo gave away                                                            |
| `local-canvas.mjs`   | Pages, views and a research map on the canvas                                                                                            |
| `local-windows.mjs`  | A page, a terminal and a file as live windows on the canvas                                                                              |
| `local-pages.mjs`    | A web page of the project folder: with its files, anew without losing what was entered, tried out in a copy, there again after a restart |
| `local-phone.mjs`    | Pairing a phone, a terminal taken over and given back, going on without a window                                                         |
| `local-hand.mjs`     | Aibo uses web pages in tabs, asks before a heavy press, lets go when the person takes over                                               |
| `local-outside.mjs`  | Aibo stands in a corner of the screen while the window is folded or covered                                                              |

`npm run test:hand` tries Aibo's hand by itself: on a set of small pages with every kind of control, and against pages that try to have it press something else than it was shown.

What needs Windows is tried from WSL with the same package in `out/unpacked`. `bash test/windows.sh` runs her hand in three programs, the hand drawn above them and the window she stands in. It uses a desktop of its own that nobody sees and neither the keyboard nor the mouse. See [Aibo's hands](../../../docs/ux/hands.md).

The maker stages the Core, adapters and protocol from the desktop source ZIP. It installs the locked production dependencies for those workspaces in a temporary directory with scripts and optional binaries disabled. TypeScript emits ESM and rewrites relative extensions. The Arcadia reader imports the same compiled validator directly. SQL migrations, the snapshot worker, the built desktop and the source offer ship inside `resources/app`. See `apps/desktop/dist/source.html` there for the source ZIP, license and notices. The Orca adaptations below remain unchanged.

Extract the entire unsigned local ZIP into a fresh, short path and launch `Aibo.exe`. There is no sign-in: a fresh profile gets its own workspace, and an existing one opens with its first account. A local workspace is bound to the current OS profile. This edition needs no additional runtime, downloads, GPU acceleration or services. Its single instance keeps the Chromium profile in `%APPDATA%\AiboLocalReview` and the private SQLite database in `core\aibo.sqlite` there. Local files stay in that profile when the extracted application is replaced. Closing the last window stops its own Core, unless a phone may come in (`background.cjs`). Scheduled tasks run only while Core does.

The account panel displays the local data location and explains when the service exits. [Windows guide](../../../docs/ux/desktop-pc.md) covers host detection, character settings, project folders and import. The directory remains `AiboLocalReview` for compatibility.

Only the local package manifest selects this mode. The utility process starts Core with a filtered environment and returns a private IPC response after the loopback bind and SQLite health check. The stable origin is 127.0.0.1 port 4317. A competing bind fails with exit 7. The UI session supplies a fresh key to Core for each launch. This assumes a trusted installation and Windows account. Browser tabs run in separate sandboxed WebContentsViews without that key or the shell preload. Remote VM and Google handoff controls remain in the server edition.

Local desktop capabilities require the first account with owner rights. The native picker signs the selected folder. Terminal IPC resolves the persisted tab's agent and working folder via Core. Model queries and draft generation use the owner's installed agent and sign-in. The optional voice manager can install Piper into a private directory from pinned wheels when the owner asks. Character assets, SDKs, agent CLIs, model weights, user settings and credentials are excluded from the archive. The shell can request microphone input from the focused window for an explicitly configured loopback voice worker.

### Local checks

The source link opens the packaged source and license page with the system HTML viewer. It reveals the file only if opening it failed. A launch failure such as an occupied port is reported before exit. The hidden self-check uses an in-memory Chromium session and never opens a dialog or an external handler.

The Node test above uses the extracted Core with temporary SQLite, Node IPC standing in for Electron IPC, and a headless Chromium session. It checks denied requests, a competing bind, opening the owner’s session over the private channel, WebSocket connectivity, a single project at 600 × 400, pointer navigation to issues, Escape back to the board, shutdown, reopening and rejection of the previous launch key.

On Windows, run the following in a fresh extraction of the **local** edition. The hidden check uses an ephemeral port, creates its own temporary profile, waits for the sign-in form, then closes Core without signing in. Exit 0 indicates success. Codes 2–6 follow the host check below, 7 means Core failed to start or exited unexpectedly and 8 means shutdown failed.

```powershell
$p = Start-Process .\Aibo.exe -ArgumentList '--aibo-check' -WindowStyle Hidden -Wait -PassThru
$p.ExitCode
```

## Section 9 verification

Run `Aibo.exe --aibo-check` to load the real Core sign-in form in a hidden, temporary profile. It exits without entering credentials or requesting device access. Exit 0 means the form rendered, 2 indicates a connection failure, 3 a timeout, 4 a renderer failure, 5 an unexpected origin and 6 a missing sign-in form.

After the build and runtime installation, run `npm test` and `npm run test:desktop` here. The latter requires Linux with unprivileged user and network namespaces, util-linux, iproute2, Xvfb and xauth. It starts the real Core entry point with disposable SQLite and a fresh home under `/tmp`. Playwright launches sandboxed Electron on a private X display inside a loopback-only network namespace.

- T3.1 covers retry, login and WebSocket, two isolated project drafts, 50 px rail, six global destinations with the same assistant, Escape, independent windows, last-window exit and restoration across process restart.
- T3.3 covers file upload and inline comparison, anchor accent, equal panes during takeover, return and closing owned tabs while preserving free tabs.
- A second loopback server supplies the framed page. Media devices are synthetic and the OS consent handoff is intercepted. Windows and macOS execution, physical microphone, live Google consent, Tailscale connectivity and remote VM access require separate field checks.

## MIT provenance

[orca.cjs](orca.cjs) adapts two files from Orca commit `4bc25c26e6925c18d440acee96522eb1917e4468`, copyright (c) 2026 Lovecast Inc. See [ORCA-LICENSE.txt](ORCA-LICENSE.txt).

- `src/main/window/presentation/window-bounds-validation.ts` supplies the display work-area overlap check, extended here to keep the title bar reachable.
- `src/main/window/main-window/main-window-state-lifecycle.ts` supplies one-time reveal, fallback timer, maximize restoration and the minimum-bounds guard. The host stores normal bounds on close in the local Aibo profile.
