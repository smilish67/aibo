# The tasks of the handover and how they were checked

> This is the record of the first handover. For what came later see [the screens and what was tested](ux/verification.md) and [starting on Windows](../README.md). The phone app was [made anew](ux/mobile.md) afterwards and is part of this repository. The candidate and figures under T4.3 belong to the old app.

18 December 2026 · [chapter 9 of the specification](AIBO-HANDOVER-SPEC.md) · [operations](operations.md) · [testing on a phone](field.md)

**12 of 13 tasks met their own definition of done in a test.** T4.3 got as far as building and rehearsing. Without a result from a real phone on 5G, the source of the phone app wasn't merged. What happens on the phone in T5.1 and T6.1 was checked with that same candidate. The whole product still has to be approved on real devices.

## Task by task

| Task | Verdict                     | What was checked, and how far                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1.1 | Passed                      | Core, PostgreSQL 17 and the voice worker start with Compose. `/health` reported PostgreSQL, 4 migrations and protocol 1. The hashes of 16 files (specification, Zod, database and others) were compared.                                                                                                                                                                                                                                                                                                  |
| T1.2 | Passed                      | Signing in with an account and a device, making, changing and deleting workspaces and projects, real WebSocket connections and reconnecting, signing out, sending while offline and not sending twice from several tabs. [Authentication](../apps/core/test/security.test.ts) · [offline](../apps/core/test/offline.test.ts)                                                                                                                                                                              |
| T1.3 | Passed                      | With test data in place of Google's answers: PKCE, keeping and renewing tokens, today's and this week's calendar, Drive, and connecting again. Tier 2 can't run before approval, after a refusal or a second time. The consent of a real account is separate.                                                                                                                                                                                                                                             |
| T2.1 | Passed                      | Numbers of issues, the five states, moving between them, filters and comments, on SQLite and PostgreSQL. List, kanban, detail and the keyboard were checked in [the browser](../tests/acceptance/work/work.test.mjs).                                                                                                                                                                                                                                                                                     |
| T2.2 | Passed                      | A message is shown the moment it is sent, without waiting for the answer, and compared with the ACK of the server. Threads, mentions, reactions, scrolling back, read marks, search, removed access, references on the board and turning a message into an issue. The 0 ms are the wait before sending, not the way through the network.                                                                                                                                                                  |
| T3.1 | Passed                      | Tabs for each project and bringing them back, a narrow rail, the right panel staying on global screens, Esc to go back. [Desktop](../tests/acceptance/desktop/desktop.test.mjs) · [Electron](../apps/desktop/native/test/desktop.mjs)                                                                                                                                                                                                                                                                     |
| T3.2 | Passed                      | In BlockSuite, dragging two cards → asking → marking them for 2.5 seconds over a real WebSocket. Links to issues and messages with their states, previews of saved documents and subtitles, promoting a permitted tool. [Artifacts](../tests/acceptance/desktop/artifact.test.mjs)                                                                                                                                                                                                                        |
| T3.3 | Passed                      | Switching to the changes inside the file viewer, the colour of an anchor, closing only the tabs that belong to it, taking over a sign-in with a 50/50 split and giving it back. Ordinary web frames and the worker never pass cookies to each other.                                                                                                                                                                                                                                                      |
| T4.1 | Passed                      | Korean was spoken, recognised and answered on a real local GPU between two Tailscale nodes of their own; the sound, `voice:frame`, subtitles and mouth were checked. The recorded input was a synthetic test voice. [Network test](../tests/stage/tailnet.sh)                                                                                                                                                                                                                                             |
| T4.2 | Passed                      | A real model from an outside mount was read, mapped and activated in the studio, and drawn on the PC and the phone. The pixels and WebGL errors of each screen show whether the studio and the portrait at the right have a picture at the same time, also after loading again and coming back to the studio. The model and Cubism are in neither Git nor the download. [Mount](../tests/stage/probe.mjs) · [studio](../apps/core/test/characters.test.ts) · [shown together](../tests/stage/onboard.mjs) |
| T4.3 | **Waits for a real device** | Rehearsed: four tabs, HUD, briefing, a board to read, recovering from a break, going to an issue after the spoken answer, approving on the chosen device, typing and deleting in the DOM, a real wait of 120 seconds, `pwd` and `git status --short` through Orca. The same has to be done again on a phone at 60 fps over Tailscale on real 5G. [Candidate](https://github.com/smilish67/aibo/tree/820157a20219106429a7c50ea2d13dccc79724fe/apps/mobile)                                                 |
| T5.1 | Passed                      | Promoting the watchdog for costs, running on schedule, not running twice, calling it over MCP, changing the limit from 50 to 45 in the sheet on the phone and checking at once. Times and costs were test input. [Apps](../tests/acceptance/memory/watchdog.test.mjs)                                                                                                                                                                                                                                     |
| T6.1 | Passed                      | Comparing originals with candidates, a lock against running twice, one question a day, cancelling and approving kept apart, using only approved rules. 17 long rules with 24,250 bytes, and the latest 200 lines of 220 short rules. Only the date was moved; the files were real. [Approval](../tests/acceptance/memory/arcadia.test.mjs) · [limits](https://github.com/smilish67/aibo/blob/v1.0.0-beta.2/tests/acceptance/memory/limits.test.mjs)                                                       |

Old documents in Drive, people without permission, members removed while an answer is on its way, and reconnecting are tested too. [The check of permissions and answers](../apps/core/test/drive-live.test.ts) uses SQLite and a temporary PostgreSQL. [The check of the desktop](../tests/acceptance/desktop/drive.test.mjs) makes sure that titles somebody approved for themselves aren't shared with others when a card moves.

## How to read the figures

In a fresh installation of its own (`92d49e88`), HTTP requests over loopback, with authentication, were each measured once. No test data goes into a database somebody uses. Each request was checked to stay within 100 ms. This says nothing about long loads or the internet.

| Database      |   Making | Changing state |  Filter | Comment |
| ------------- | -------: | -------------: | ------: | ------: |
| SQLite        | 10.14 ms |        8.42 ms | 4.93 ms | 6.37 ms |
| PostgreSQL 17 | 19.72 ms |        9.51 ms | 5.00 ms | 5.16 ms |

The same outside model was drawn in Chromium at 390×844 with and without multisampling. In 5.6 seconds that imitated a dense screen it went from 52.47 to 57.12 fps, and frames more than 25 ms apart went from 14 to 4. At ordinary density the same comparison, done twice, gave 58.32 and 59.54 fps against 59.64 and 60.00.

A rehearsal in the private network after the change went from registering → the first project → activating in the studio → loading again. With software graphics and a test microphone, only samples that the renderer reported anew while the answer from the GPU was playing were counted. There is no result from a real device yet.

| Question                                                  | One-second samples while speaking |  Average | Widest opening of the mouth |
| --------------------------------------------------------- | --------------------------------: | -------: | --------------------------: |
| Looking for open issues, then going to the detail         |                                 4 | 60.0 fps |                       0.857 |
| Asking for the calendar, told that Google isn't connected |                                 7 | 60.0 fps |                       0.745 |

## Running it again

On Linux, have Node.js 22.17 or later, npm, Git, Docker Compose v2, OpenSSL and the headless shell of Playwright's Chromium. For the package for Windows and tests of the host see [the native guide](../apps/desktop/native/README.md).

```sh
npm ci
npx playwright install --only-shell chromium
npm run verify:release
```

[The script](../scripts/verify-release.sh) clones the **committed HEAD** into a temporary folder and runs, one after the other, signing in and contracts, a real wait of 120 seconds, the builds, the screens, converting audio, the server once more on a temporary PostgreSQL, the phone app with its cross checks, and Python tests without a network. To include the native host, use `AIBO_VERIFY_NATIVE=1 npm run verify:release` where Xvfb and user network namespaces are available. `npm run verify` is the quick check of contracts, types and the server.

### Separate tests with real resources

Run these in a test environment made for it, with [the character and GPU set up](operations.md). Replace the Orca selector with the path of a worktree for testing. Linux needs `/dev/net/tun` and a virtual network inside containers.

```sh
npm run build -w @aibo/mobile
npm run test:stage
AIBO_PREVIEW=1 AIBO_LAB_FULL=1 AIBO_SPEECH_SPOTLIGHT=1 \
  AIBO_ORCA_TEST_WORKTREE=path:/absolute/test-tree npm run test:tailnet
```

A temporary Headscale server and two Tailscale nodes appear in a network inside Docker. The test account and database exist only in a temporary Core. Your own network isn't changed. Without `AIBO_ORCA_TEST_WORKTREE` the Orca test is skipped. T4.3 isn't recorded as passed before [the separate test on a phone](field.md) is done.
