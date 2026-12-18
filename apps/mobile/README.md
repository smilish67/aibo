# 아이보 모바일

Run `npm run dev -w @aibo/mobile` from the repository root. Open the loopback Vite URL at `/mobile/`. The development proxy uses Core at `http://127.0.0.1:4310` by default. Set `AIBO_MOBILE_CORE` to select another local test server. Serve the output of `npm run build -w @aibo/mobile` at `/mobile/` on Core's own origin. Microphone access and the service worker require a secure context.

The production worker caches a fixed list of public build files. Core controls private caching of external character files. On a cold offline launch the shell asks to reconnect before authentication. In an authenticated session the shared client queues explicit assistant instructions and flushes them on WebSocket recovery. Attachments, board writes, approvals, terminal input and authentication codes bypass that queue. Terminal approval retries live in memory only and remain bound to the original session URL.

Send a file, a plain HTTP(S) link or a message beginning with `메모:` in the text overlay to add material. Speech recognition uses the same message handling. Tap the briefing handle, drag up or press Arrow Up to open. Drag the header down, press Escape or use the close button to dismiss.

## Orca Mobile fork

The host uses MIT-licensed Orca code at `4bc25c26e`, copyright 2026 Lovecast Inc. The [license](public/ORCA-LICENSE.txt) ships in the public build.

| Original path under mobile/src                                     | Local implementation                                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| terminal/key-input/terminal-accessory-repeat.ts                    | src/orca/terminal-accessory-repeat.ts handles held arrows, generation cancellation and delivery checks |
| terminal/session/creation/terminal-create-lock.ts                  | src/orca/terminal-create-lock.ts protects concurrent session creation                                  |
| mobile-web-shell/bridge/native-capabilities/bridge-terminal-key.ts | src/orca/bridge-terminal-key.ts narrows the bridge vocabulary to Core's four keys                      |

The React host in `src/terminal.tsx` binds these controls to authenticated Core inventory, cursor reads and command input. It presents bounded text output and strips terminal control sequences. Full screen VT applications and arbitrary key chords are outside this relay interface.

## T4.3 acceptance

Run `npm run verify` and `npm test -w @aibo/mobile` after installing dependencies and building the canvas bridge. Use an installed Playwright Chromium headless shell or set `CHROMIUM_PATH`. The development test writes 390 × 844 screenshots under ignored `apps/mobile/test-results/`. The production test builds in a temporary directory, uses a session response fixture and verifies service worker installation, cache scope, offline reload and recovery.

The development test starts real Core security, work, desk and character modules with in-memory SQLite, a temporary data root and loopback Vite. It covers login, project creation, actual WebSocket events, one-use challenge approval and submission, issues, threads, search, board storage, BlockSuite page mode and spotlight, plus offline instruction replay. The injector is a callback. Time advances in the browser for the 120-second expiry check. Fixtures supply Calendar, Drive, the file staging endpoint, assistant replies, app widgets, Arcadia, terminal sessions and the relay. The terminal fixture runs Core's Tier 2 guard and does not execute commands. The speech check uses Chromium fake microphone input, a transcription fixture, synthetic character metadata, silent WAV and a caption frame through the shared playback clock.

Field acceptance still needs the assembled Core routes, a paired Orca host, real DOM injection, Google authorization, mounted character and runtime, an actual speech worker and a phone over private 5G Tailscale. The live stage reports renderer measurements via `.model[data-fps][data-mouth]` when a model is active.

For field testing only, append `?field=1` to `/mobile/` for current rendered FPS and the mean of up to 30 recent speaking samples. The meter appears only on this URL. It transmits and persists nothing. Measure on an actual phone after disabling Wi-Fi and establishing private Tailscale access. The browser cannot certify the carrier network.
