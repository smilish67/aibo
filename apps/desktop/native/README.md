# Optional Aibo desktop host

The native package is outside the npm workspaces. It loads the production desktop at `/` from an already running Aibo Core. Core owns the renderer, API, session and WebSocket. Closing the last window exits Electron and leaves Core running.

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
- Cmd/Ctrl+N and the renderer’s new-window button open independent sandboxed windows at the same desktop root. There is no preload, IPC bridge or Node integration. Only the trusted main document can request microphone audio.
- Files remain in the renderer’s viewer. Web and VM previews use its sandboxed HTTP(S) frames and may be blocked by the destination’s framing policy. Arbitrary external popups and top-level links are blocked, including the browser tab’s external link.
- Google consent opens the fixed Core `/api/google/start` route in the system browser. Sign in to that Core account in the browser first. Start and callback must share the same device session. The host never copies credentials between profiles. Refresh the desktop after consent.

## Unsigned Windows x64 archive

Run `npm run make:win` in this directory with Python 3.10+ and zlib. The maker downloads the official Electron release or reuses `out/electron-v45.8.2-win32-x64.zip`. It checks SHA-256 against the pinned digest from Electron's npm package before reading the archive. When upgrading Electron, update the exact dependency, lock, digest and cached filename together.

The maker replaces the default application with the host files, renames the runtime to `Aibo.exe`, preserves Electron and Chromium notices, and includes the Aibo and Orca licenses. It uses fixed metadata and order for repeat builds with the same Python/zlib toolchain, verifies archive CRCs and writes a SHA-256 sidecar. Extract the entire zip and run `Aibo.exe`. Core runs separately. Keep the ignored `out/` directory out of release source trees and Docker build contexts.

```sh
cd out
sha256sum -c Aibo-1.0.0-win32-x64.zip.sha256
unzip -tq Aibo-1.0.0-win32-x64.zip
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
