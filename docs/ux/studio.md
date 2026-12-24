# The character studio

20 December 2026 · editing and installing characters · in the centre of the PC app

## Beginning and coming back

When the owner of a workspace opens the studio, it shows the active character or the one chosen last. On the PC you can begin with **Import a Live2D folder**, a folder with a `.model3.json`. The list of mounted characters and a ZIP package made for Aibo work as well. Looking through folders stays limited to the operator of the installation, as before, and the computer is never searched by itself. A ZIP needs an Aibo manifest.json at its top level; one with only a model isn't supported. The first character that is there becomes active at once; every further one by **Make active**.

The three files that move a character (`pixi.min.js`, `live2dcubismcore.min.js` and `pixi-live2d-display-cubism4.min.js`) belong to Pixi and Live2D. Because of Live2D's terms Aibo neither ships nor downloads them. While one is missing, the desktop app lists them in the studio: **Get** opens each page in the browser, and **Add the saved files** takes them in. Which of the three a file is, is read from the file, so its name doesn't matter.

- **New character** keeps the model and empties the name and personality. The cursor goes to the field for the agent. You can also write everything yourself.
- **Write a draft** sends your words and the names of the expressions and motions that can be chosen. The name, personality, way of speaking, greeting and what belongs to each feeling come back into the same editor for you to look at. **Back to before** returns to the draft you had. If the agent fails, what you typed stays.
- **Save changes** changes this character. **Save as new character** adds another one. A new one counts in the work areas only after **Make active**, unless it is the first. Changing and activating the active one use the paths and events Core already had. Right before saving, the original is read again to notice a change from another device. The old PUT has no version check in one step, so a small gap between reading and writing remains.
- **Save moods to a file** downloads JSON with nothing but the expression and motion of five feelings. When it is loaded, at most 16 KiB are taken, the strict form of the protocol is checked, and the names have to exist in this package. It never makes code, new motions or curves for the parameters of a model.
- What you haven't saved stays in memory for each client, workspace and character, also when you leave the screen or change the character in the same window. After loading the page or signing in again only what the server has is there. The way of speaking is kept in the last paragraph of the instructions, under its own heading. The greeting is only for the preview.
- The speaker is chosen from the installed ones that the voice reports. A name of a speaker in a package proves neither that there is a voice nor that it may be used. Without a voice only listening is turned off. After installing one, press **Refresh speakers**. `CharacterStudio.voiceSetup?: React.ReactNode` is the place for another way to set one up.

### Model folders on Windows

The first owner of this PC can also register an ordinary model with **Import a Live2D folder**. The app looks at the `.model3.json` right inside the folder it signed. Only the files it refers to and the settings that were made are copied into the folder for characters. If there are several candidates, you choose. Missing files, symbolic links, paths that lead upwards, references to programs and the like are left out. The original and the existing characters stay. Only the first character is activated by itself. What to prepare is in [the guide for the PC](desktop-pc.md).

## The server side

Next to the character module of Core, `await installStudio(ctx, generate)` is registered. `generate(actor, prompt)` returns the answer as text, or null. It only works on characters registered in the workspace and checks the owner on every path. Drafts and new characters go through the checks of tier 1.

| Path                                                         | What goes in and comes out                                                                                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/workspaces/:workspaceId/characters/:handle/studio` | Checks the files referred to and returns expressions, motions, bindings, textures and missingRuntime.                                        |
| `POST …/studio/draft`                                        | Takes brief and returns displayName, personaPrompt, speechStyle, sample and emotionMap, checked. It writes and activates nothing.            |
| `POST …/studio/create`                                       | Takes displayName, personaPrompt, voice and emotionMap and returns a new character that isn't active. The server decides on handle and path. |
| `GET …/characters/local/runtime`                             | Returns missing, the names of the files that move a character and are not there. On the PC only, for the operator.                           |
| `POST …/characters/local/runtime`                            | Takes up to 12 files of at most 8 MiB as multipart, keeps those it recognises and returns missing and strange, the number of others.         |

Expressions with a name in the model and motion groups that aren't empty come first. If there are none of a kind, the names declared in the manifest are offered. The list keeps apart what was checked in the files and what the package merely declares. Whether the runtime supports a parameter, or something really plays, can't be known from the files. An older server can still be used for editing and activating.

A new character has a manifest of its own in the folder for characters. The instructions for talking are only in the database of the workspace. The model and its files are shared with hard links, so the mount has to be writable and on one file system. If you change an original file in place, everything that shares it changes; if you replace the file, the old links keep the old one. When linking fails it isn't replaced by copying. When saving to the database fails, the new folder is cleared away.

## Where it comes from and what was checked

CharacterStudio.tsx, StudioCharacter.tsx, MotionEditor.tsx, VoiceSettings.tsx and exchange/CharacterReview.tsx under `src/renderer/src/components/aibo/characters/`, commit `2f5fbb386e049c78a6d344535b952dc29abdfdcb` of `smilish67/aibo`, which is based on Orca, were looked at for how they behave. MIT License, Copyright (c) 2026 Lovecast Inc. Choosing with a draft of its own, playing expressions, checking the speaker again and looking before saving come from there. No code or asset was copied. Aibo uses a Live2D renderer and reviews in place. On the PC the model for each character is chosen in **Aibo settings**. VRM can't be edited.

- `apps/core/test/studio.test.ts` checks permissions, the output, which files may be referred to, the same inode, clearing up after a failure and activating as a separate step, with a temporary SQLite and a stand-in for signing in.
- `node --import tsx --import @aibo/words/test/ko --test tests/acceptance/desktop/studio.test.mjs` uses Chromium on its own, the real studio, Core and temporary files. It looks for sideways overflow at 1100×720 and 390×620, registers a ZIP on an empty screen, chooses a new character with a single one there, fails to make one with Tab and Enter and tries again, previews and moves JSON in and out with the pointer, activates by keyboard, loads again, keeps drafts apart, and handles two people editing at once and a folder checked again.
- The model files in both tests are temporary bytes with the right form, and the answers of the agent are made up. Real Live2D, voice and lip sync, answers of AGY, real phones and coming back into the shell are outside of them.

### Checking it with an installed AGY

[The connection check](../../tests/stage/brain.mjs) uses a temporary account and database, apart from the workspace you use. Signed in to AGY on this computer, `node --import tsx tests/stage/brain.mjs` chooses a model that doesn't work and then connects the default one again. It checks that the default of the terminals stays, and sends no question.

`--generate` adds two tries that use up some of the allowance of that account: a short answer in Korean, and a draft for a character. It checks the way of speaking, the greeting and the expressions and motions of five feelings against a temporary list of a model, and that the present character didn't change before saving. The text of the answers isn't printed.
