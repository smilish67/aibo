# Aibo desktop

Run from the repository root with the built @aibo/canvas-bridge package available.

```sh
npm run build -w @aibo/desktop
npm test -w @aibo/desktop
```

The production shell lives at `/`. Serve `dist` alongside the same-origin Core HTTP and WebSocket routes. For local development, `npm run dev -w @aibo/desktop` binds Vite to loopback and proxies `/api` to Core on port 4310. The acceptance test starts its own loopback server and in-memory SQLite database. It never requires a running development server. Set `CHROMIUM_PATH` for a custom headless executable or `DESKTOP_SHOTS` for an isolated screenshot directory.

## Orca hard fork

The two adaptations in [src/orca.ts](src/orca.ts) come from Orca commit `4bc25c26e6925c18d440acee96522eb1917e4468`. Copyright (c) 2026 Lovecast Inc. The [MIT license](public/ORCA-LICENSE.txt) ships in the build.

- `src/renderer/src/store/slices/tabs/tab-selection-history.ts` supplies selection history, deduplication, previous-tab activation and neighbor fallback. Each mounted project owns its history. The board remains pinned.
- `src/renderer/src/components/right-sidebar/layout/right-sidebar-width.ts` supplies the panel sizing and resize bounds. The minimum widths allow for the assistant composer and central workspace. The extra width comes from the expanded or collapsed project rail.

## Track E acceptance

The desktop suite runs the production React application in a disposable Chromium profile. It blocks off-server traffic. Its temporary account uses real login, session cookies, security, Work, board, tab, anchor and WebSocket routes.

| Handover | Browser evidence |
| --- | --- |
| T3.1 | Three project spaces, retained note edit and web draft, restored tabs after reload, 50 px rail, search, all six global destinations, Escape and a continuously mounted assistant. Also checks 960 and 560 px layouts. Below 701 px the visible assistant moves under the stage. |
| T3.2 host | Two native BlockSuite cards selected by pointer drag, context chips, assistant request, one reply across both transports, focus and measured 2.5 second spotlight. Real issue and message deep links, live reference writes, file preview, VM link pinning, page mode and a validated §7 artifact. |
| T3.3 | Owned tab accent, server takeover event, equal split, return to active status, completion and bulk close preserving free tabs. Inline line comparison keeps the tab count unchanged. |
| Approvals | A real device-bound challenge calls an in-memory test injector. The terminal fixture uses Core's Tier 2 guard and checks the action count before and after approval. |

The test supplies an assistant response and spotlight through the real event hub. It captures the promotion event with a test hook. File transport, Drive metadata, app controls, Arcadia decisions and the terminal adapter use fixtures. The VM URL is blocked outside loopback. The deployed assistant, promotion daemon, real attachments, paired relay and managed browser, Google consent, remote VM, microphone, speech and mounted character runtime require combined acceptance. External pages can forbid framing. The address bar offers an external link for those pages.
