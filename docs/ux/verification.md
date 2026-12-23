# What was tested

[Using it from the start](workflow.md) · [Where the parts come from](upstream.md) · [The 13 tasks of the handover](../verification.md) · [Tests on a phone](../field.md)

## 23 December 2026: working together, and the phone

The real app was opened with a temporary home, a network that is only loopback, and a screen nobody sees. The agent is a stand-in; where a real model was used, it says so.

| Flow                                                                        | What was confirmed                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Tabs and terminals](../../apps/desktop/native/test/local-tabs.mjs)         | The menu for new tabs, staying signed in on the web, keeping addresses and commands that were being typed, Korean composed letter by letter, the same tabs after a restart. A bug that swallowed the first composed letter was found and fixed here. |
| [Sessions](../../apps/desktop/native/test/local-sessions.mjs)               | They go on when a tab is closed and return to their conversation after a restart. Aibo tells when work it gave away has ended.                                                                                                                       |
| [The canvas](../../apps/desktop/native/test/local-canvas.mjs)               | Documents Aibo wrote, views that draw themselves, a growing map of research and the document it folds into. A view can't reach the outside.                                                                                                          |
| [Live windows](../../apps/desktop/native/test/local-windows.mjs)            | The web, a terminal and a file taken out onto the canvas are at the same place after a restart.                                                                                                                                                      |
| [Phone and PC](../../apps/desktop/native/test/local-phone.mjs)              | Connecting with a QR code, going on in a terminal from the phone and giving it back. It keeps running when the window is closed, and the address disappears when it is turned off.                                                                   |
| [Using web pages](../../apps/desktop/native/test/local-hand.mjs)            | Reads and writes a page while another tab is open, asks right before sending, lets go when the person presses.                                                                                                                                       |
| [Using Windows programs](../../apps/desktop/native/test/windows.sh)         | On a hidden desktop of a real Windows, a test ledger, a chat program made with web technology and the character map were read and used. Neither mouse nor keyboard was used.                                                                         |
| [Aibo outside its window](../../apps/desktop/native/test/local-outside.mjs) | Steps out when the window is minimised, answers, stops, and goes back in. Doesn't come out over a program that fills the screen.                                                                                                                     |
| [The phone app](../../tests/acceptance/mobile/phone.test.mjs)               | Talking, issues, work, documents and views, notifications and sending while offline, in Chromium at the size of an iPhone.                                                                                                                           |
| [Four languages](../../packages/words/test/words.test.ts)                   | Every sentence of the app exists in English, Korean, Japanese and Chinese. The app starts in English, and [a change](../../apps/core/test/language.test.ts) reaches every open page, also when Aibo is told to make it.                              |

With Gemini Neon (High), research maps, making views, reading pictures and PDF files and using web pages and Windows programs were tried separately. [A real iPhone](../field.md), notifications of Windows and its Korean input method have not been checked yet.

## 21 December 2026: from a conversation to something saved

`gemini-4-neon-high` through a signed-in AGY, with an account and a database made for testing. Each time was measured once, from sending the request. No personal files and no real channel were touched. What was saved was read again on the screen and in Core.

| Request                                                                                 | What was confirmed                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Compare an issue with a file and open a draft](../../tests/stage/agent-comparison.mjs) | The issue was marked first, and after the user allowed it the text of the file went to the model in the same request. When another tester used other words and numbers, it first said that 131 and 46 differ by 85. After about 34 seconds a personal draft with two places and two sources opened. Text changed with the keyboard was saved, and there was no shared document. |
| [Change a document and answer in a thread](../../tests/stage/document-channel.mjs)      | One phrase of a document was changed and its version went up by one. This took 50.4 seconds, the message in the channel 21.9 and the answer 11.8. Another member could see one message and one answer.                                                                                                                                                                          |
| [Orca and a new terminal](../../tests/stage/agent-terminal.mjs)                         | Checked with a worktree connected to a real Orca and with a folder that isn't. It read the state, spoke, and opened a shell once in Electron on Linux. Nothing was typed, and loading again didn't start a second shell.                                                                                                                                                        |
| [Subtitles and stopping](../../tests/stage/spoken-turn.mjs)                             | Speech from the model, Korean synthesis on Windows, the audio signal in the browser, subtitles, stopping, the position reaching the server, and the next question. In one run it was cut off at 1.41 of 5.08 seconds. The output was muted, and the subtitles at 600×400 were checked with a fixed tool call.                                                                   |

These are records of particular scenes. Real speakers, microphones and a GPU, a real Google account and a phone on 5G are followed in [#17](https://github.com/smilish67/aibo/issues/17), [#20](https://github.com/smilish67/aibo/issues/20) and [#21](https://github.com/smilish67/aibo/issues/21).

Run these one by one in a WSL where the desktop has been built. Each uses up some of the chosen model's allowance. The terminal test needs the parts of the native app and a worktree for testing registered in Orca. The speech test uses the Korean voice of Windows.

```sh
node --import tsx tests/stage/agent-comparison.mjs --generate
node --import tsx tests/stage/document-channel.mjs --generate
xvfb-run -a node --import tsx tests/stage/agent-terminal.mjs --generate-linked
node --import tsx tests/stage/spoken-turn.mjs --generate
```

## 20 December 2026: connecting and recovering

- **The model and the studio.** With Gemini Neon (High) chosen in a signed-in AGY in WSL, [two requests](../../tests/stage/brain.mjs) were sent. A short answer in Korean came back. The studio received a draft with a name, a way of speaking, a first greeting and five feelings, and the saved character stayed as it was. After choosing a wrong model and connecting again, the settings of the terminals were still there.
- **Speaking to it.** With [a test microphone and a temporary server](../../tests/acceptance/desktop/voice-recovery.test.mjs), speech was written down even without a voice for answering. A late result was thrown away when somebody had moved to another work area or changed the text. Recording ended when permission arrived after the window was hidden, and when the microphone was unplugged.
- **A voice on Windows.** In a temporary profile a short sentence was spoken with the Korean voice of Windows. Audio at 22,050 Hz was decoded, and the subtitle, the values for the face and the order of 65 frames were checked. With an installed character the answer was played, stopped and played again, and the mouth moved and came to rest. The output was muted. The quality of a personal voice and a real microphone were not part of it.
- **Google.** With [test accounts](../../apps/core/test/security.test.ts), a calendar requested earlier didn't stay in the new inbox or in the assistant's answer after the connection was changed. When the Aibo account changes, the calendar, documents and Google notice of the old one disappear. The real consent page and the permissions of Drive need a Google account made for testing.

## Where to look first

[The code of the first local edition for Windows](https://github.com/smilish67/aibo/tree/7b1f9482f9db09e40a2a1abaea74e54347f92b09) of 18 December 2026 uses one Core and one workspace. The app is released under AGPL-3.0-only and keeps the notices of the files it took over. **Source code** in the app gives you the source of that very build.

| Screen                   | What was tried                                                                                                                                                                                                                                                        | The source, and what still differs                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Documents and the canvas | From the title into the text, editing blocks and tables, going between page and canvas, shapes, connectors and frames, quotes and backlinks between documents, editing an embedded original, versions and attachments, PNG and pages for printing                     | [The BlockSuite editor](editor-implementation.md), [references](reference-implementation.md) and [editing in place](embed-implementation.md). A page loads at most two originals on the screen at once. Read-only, on a canvas or nested, they are cards. An exported card keeps the title of its document. Real printing and lossless conversion of every outside document are untested. |
| Channels                 | Public, private, personal, group and solo conversations, search and activity, sending files and trying again, replies, mentions, reactions, forwarding, read marks, making an issue from a message and going back to it                                               | [What was taken from Buzz](buzz-implementation.md). Folders of conversations and some settings for reading and drafts belong to the device. Bots that members add themselves, notifications of the system and following downloaded files are out of scope.                                                                                                                                |
| Issues                   | Moving between list, kanban, table, calendar and Gantt, dragging along two axes, requests, cycles, modules and saved views, comments and history, undo right after deleting and restoring after signing in again                                                      | [What was taken from Plane's community edition](plane-implementation.md). There are no issue types of your own, no live editing of a description together and no outside notifications for subscribers.                                                                                                                                                                                   |
| Aibo and sessions        | Ask Aibo to open a channel, make an issue from a conversation or change the state of the open issue. Work given away in a project opens a session, and the tab in charge has the same colour. Long results are kept as a personal report with links to the originals. | [Working with Aibo](companion.md) and [the PC guide](desktop-pc.md). The local edition uses the agents, character folder and voices that are installed. What a model answers and how a voice sounds depends on what you connect. Google and remote VMs are set up on a server.                                                                                                            |

The 45 entries each in the notes on [Plane](research/plane.md), [Buzz](research/buzz.md) and [AFFiNE](research/affine.md) were collected to find behaviours and sources. They can't be turned into a number of features or a score of equality.

## Following one thing to the end

- **From a document back to the original.** [The packaged test](../../apps/desktop/native/test/workspace.mjs) starts with an empty account, makes a project and a document and goes through the canvas. A line of a conversation becomes an issue, gets a comment, is deleted and restored. The same issue id, the comment, the conversation and the unfinished document open again. This was done with the unpacked Windows ZIP, its SQLite Core and Chromium, and again after signing in with a new browser.
- **Restarting the server.** The same source ran in a separate Docker Compose with PostgreSQL 17. Core reported the database, 10 migrations and protocol 1. After a restart the document, the restored issue, its comment and the thread were read again. The source page and its ZIP opened with HTTP 200. The temporary account and volumes were removed.
- **Editing while a file is on its way.** [The document test](../../tests/acceptance/desktop/documents.test.mjs) saves the text even when attaching to an embedded original fails, also after folding and unfolding it. If the paragraph is deleted elsewhere, the file is in the document only once. The bytes that were downloaded again are the same.
- **Leaving a private channel and coming back.** In [a test with two accounts](../../tests/acceptance/work/buzz-recovery.test.mjs), reading while removed was a 404. After a new invitation, edits, pins, reactions, deletions and undos from the earlier membership were still a 403. Done again with the present rights, they worked.
- **Not asking twice about a deletion.** In [a test on the real screen](../../tests/acceptance/desktop/deep-links.test.mjs), deleting changes the board, the search and the link in the conversation together. The menu didn't overlap the panel on the right at seven widths from 390 to 1366 px. A double click on “more” at 641×650 px deletes nothing.

## Independent checks

As section 6 of [the UX rules](../UX-RULES.md) demands, each author and a separate tester looked at the work. The columns stand for: things only an agent makes can't be made by hand, no example is built in, no needless steps, nothing that was abolished, and the frozen end-to-end test passes. The tree is the Git tree of the copy that was tested before merging, not the commit in this repository.

| Candidate                                                            | 1   | 2   | 3   | 4   | 5   | Tree and result |
| -------------------------------------------------------------------- | --- | --- | --- | --- | --- | --------------- |
| Local edition and closing the last window                            | yes | yes | yes | yes | yes | `66cb5c20` PASS |
| Editor, backlinks, editing in place, document host                   | yes | yes | yes | yes | yes | `486fd5ca` PASS |
| Issues, channels, permissions, moving between screens                | yes | yes | yes | yes | yes | `559e528d` PASS |
| Electron, phone tests and recovery of the ZIP                        | yes | yes | yes | yes | yes | `9bc3ed52` PASS |
| Making channels, personal reports, deleting on the home and recovery | yes | yes | yes | yes | yes | `edec4761` PASS |

The SHA-256 of the frozen [UX test](../../tests/e2e/ux-rules.spec.ts) is `ed7cfe3a60eb617677bb866791e39d132102cdebb81a875da8708c6219065669`. It doesn't prove that the whole product is easy to use.

- For documents 51 tests of the bridge, 8 unit tests of the desktop and 36 browser tests passed. A status text that covered some tools while attaching again was found.
- Of 63 tests for work, one ran out of time while looking for the copy menu with the keyboard right after closing a thread. It passed alone and in a full second run, and didn't come back in 54 further runs.
- On Windows the app was started with a temporary profile up to the sign-in screen, and its exit code was checked. Two windows were tested in Electron on Linux with a virtual screen, the whole flow with the Core of the ZIP and a browser. Signing, a real input method on Windows, a phone on 5G, real Google consent, and the combination of GPU, microphone and Live2D are not part of this.

## Running it again

You need the whole Git checkout, Node.js 22.17 or later, Docker Compose and Chromium. The command tests the committed source in a folder of its own and shares no data with an Aibo that is running.

```sh
npm ci
npx playwright install --only-shell chromium
npm run verify:release
```

On Linux, `AIBO_VERIFY_NATIVE=1 npm run verify:release` includes Electron. See [what the native app needs](../../apps/desktop/native/README.md).
