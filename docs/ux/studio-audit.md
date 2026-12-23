# The character studio and local voices, checked

20 December 2026 · based on commit `7bd64323` · [how the studio works](studio.md) · [the guide for the PC](desktop-pc.md)

## What went wrong and what was changed

- When the path of a registered model had changed, the check in the studio was a 422 while activating returned 200. Saving and activating now compare the path in the outside mount with the one in the database too. Put the original path back and press **Refresh**, and it can be chosen again. Files aren't fixed in the browser for an hour but checked again by ETag.
- With speech recognition turned off, even speakers that could be used were disabled. Core now keeps apart whether the whole worker is ready and whether it can speak. It applies the worker's form of speaker names and keeps the lists of installed Windows and Piper voices independent. When a local port is saved, an open studio reads the list again. Coming back from the settings to an open editor puts the cursor on the choice of speaker.
- Without the Piper engine you couldn't even see whether a file you have would fit. Now the files and settings of a signed folder can be looked at first. Installing needs the engine, and the server checks the files again when it installs. Listening tells apart getting ready, receiving, finished and failed.
- While the WebSocket was cut off, activating over HTTP worked, but saving the settings still meant the earlier character and failed with 409. When the active character changes in the same client and workspace, the shell reads the server again. The server still checks which character the settings are for.
- Changing the model of a **new character** keeps the name, personality, sample and speaker, and keeps feelings apart for each model. Saving a new character doesn't change the active one. The sample can be heard again in the same session after saving; after loading the page only what was saved is there.
- When the agent proposed a motion that doesn't exist, good sentences were lost as well. The studio now asks with `allowTextOnly: true`. If the five feelings and all texts have the right form, connections that don't match come back as `emotionMap: null`, and the editor says why the old ones were kept. Other callers still get 422. Output with a wrong form isn't used. **Back to before** restores what was there. Choosing another model ends the way back from a proposal for the old one.

## How it was tried and seen

At the root of the repository, with Node 22.17 and Playwright's headless Chromium. It connects to nothing outside. The new test uses the shell as it is built now.

```sh
npm ci --no-audit --no-fund
npm run verify
(cd apps/desktop && ../../node_modules/.bin/vite build --logLevel error)
npm test -w @aibo/desktop
node --import tsx --import @aibo/words/test/ko --test --test-concurrency=1 tests/acceptance/desktop/studio*.test.mjs
npm run test:ux
```

| Test                                                   | What was seen                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/core/test/studio-recovery.test.ts`               | An empty folder or an incomplete default package from outside isn't registered by itself. A valid one is activated the first time only for the owner of that PC, and stays after editing and reading again. When the path of the model differs, the earlier active character and the number of events are checked, and it is tried again after the original is back. A worker that can only speak, and blocked redirects of the status, are checked.                                                                                                          |
| `tests/acceptance/desktop/studio-local.test.mjs`       | Two real temporary accounts, SQLite, Core and the shell. A member gets 403 for looking into the folder of voices, asking for a draft and activating, and so does a folder with a wrong signature. A single model is imported with Enter and activated with the pointer. With Tab and Enter a wrong draft is asked for and tried again with the text still there. A wrong motion is shown and can't be saved; Esc leads to the board and back; choosing a second model and returning restores the first connections.                                           |
| The part about voices and saving in the same test      | From 1200×740 down to the smallest size of 600×400. A pair with settings is added to a folder without fitting files and checked again by keyboard. Without the engine it can't be installed. Saving the port, a service that only speaks, the cursor on the speaker, speed with the arrow keys, choosing joy, playing with Enter after a blocked 307, saving a separate character and activating it with the socket cut off; then the name, motion and speaker after loading again are compared. Sideways overflow of the studio and the settings is checked. |
| The earlier `tests/acceptance/desktop/studio.test.mjs` | On its own, at 1100×720 and 390×620: ZIP, stopping the agent and coming back, giving up a proposal, exporting and importing feelings as JSON, two people editing at once and recovering.                                                                                                                                                                                                                                                                                                                                                                      |

## Evidence and limits

`CharacterStudio.tsx`, `StudioCharacter.tsx`, `MotionEditor.tsx`, `VoiceSettings.tsx` and `exchange/CharacterReview.tsx` of [the original studio](https://github.com/smilish67/aibo/tree/2f5fbb386e049c78a6d344535b952dc29abdfdcb/src/renderer/src/components/aibo/characters) were compared. MIT License, Copyright (c) 2026 Lovecast Inc. Choosing a model, reviewing a draft, listening and coming back after a failure were looked at. No code or asset was taken over. Aibo uses the feelings of a Live2D package and local voice services. It doesn't edit VRM, make motions, train voices or download anything by itself.

Registering a package, checking references, choosing, setting the voice and activating, as in T4.2 of chapter 9 of the handover, were checked. The model, textures, motions and ONNX in the test folder are small temporary data with the right form. Choosing a native folder, the mark of the local edition and the output of the agent were stand-ins. A voice service on loopback returned a WAV of silence and frames, and the browser decoded and played them to the end. No licensed model or SDK was used, so only the notice about missing runtime files was seen. Real drawing and lip sync, Windows voices, installing and using Piper, a real agent, a phone, and T4.1 and T4.3 on devices are left. No pictures or recordings were made.

## Results

`npm run verify` passed with 24 contracts, the types and 129 tests, together with 8 tests of the desktop package, 2 browser tests of the studio and the frozen UX check.

This is what the author found when checking against section 6 of the UX rules. Somebody else checks again before it is merged.

| Point | Verdict | Why                                                                                                                                                  |
| ----- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | PASS    | No way was added to make by hand what only an agent may make.                                                                                        |
| 2     | PASS    | What can be chosen comes from registered models and speakers the server has checked. Names and files of the test exist only in its temporary folder. |
| 3     | PASS    | You edit right in the studio and the settings. No further question or step to install is forced on you.                                              |
| 4     | PASS    | Kinds of tabs, where things run, cards on the canvas and the phone are unchanged.                                                                    |
| 5     | PASS    | `npm run test:ux` passed, with the frozen rules and their runner unchanged.                                                                          |
