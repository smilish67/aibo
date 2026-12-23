# The model for talking and the defaults for new tabs, checked

20 December 2026 · based on commit `7bd64323` · with a desktop build marked as the local edition and a temporary SQLite.

## What went wrong and was repaired

- On a first screen without any agent, the settings were open while AGY was installed, and **Find again** was pressed. Core returned Neon, but the open form saved the plain terminal it had before. Now only what you changed yourself stays above the new result.
- A model id that had been typed was lost after going to another agent or place to run and back. While the settings are open, the choices for talking and for working are remembered for each place and agent. A model changed in a new tab counts only for that tab.
- When the list of agents looked at the same environment again, or the settings were closed and opened, the old list of models stayed. Now it is requested anew, and a late answer for an earlier screen is ignored. A choice that is gone from a good list stays visible but can't be saved, and saving on another page of the settings leads back to it. A failure and an empty list are told apart, and an id is never changed on its own.
- Ids of AGY with spaces around them were missing, and rows with an empty name or more columns were shown. Two columns are trimmed, and only entries with the right form are used. A way to start that points at a deleted local program is refused too. Looking for another program happens when you ask to find again.
- If you closed the settings with Esc while saving and opened them again, the late end of saving could close the new window. Now it closes only if the form that saved is still there.

## Evidence

| What                         | What was done and seen                                                                                                                                                                                                                                                                                      |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First screen, a single entry | Pressed the button of the first screen in Chromium at 600 × 400. With nothing installed, talking wasn't connected and work was a plain terminal. With one AGY and one model added and searched again, both chose Gemini Neon (High). The same in another account that starts with it installed.             |
| How far a choice goes        | Opened with Ctrl+, and changed the model for talking with End. After going to a made-up place with a long name and back, the local choice and the separate default for work were still there. No sideways overflow. Left with Esc while saving and came back with Ctrl+,: it was applied once.              |
| Failing and trying again     | Only the first PUT of saving with Enter returned 503. What was entered stayed, and a double click made one successful PUT. After loading again both defaults were right. After a deleted model, a failure and an empty result, the list came back, and Enter on the refresh button restored the same id.    |
| New project and tab          | Made a project and with Ctrl+T chose Codex and another model for this tab only. The saved tab had them, and the next Ctrl+T the earlier default of AGY. With both programs removed and "not connected" and the plain terminal saved, only the plain terminal could be started.                              |
| Character and permission     | In the test of Core an old request was a 409 after the active character had changed. Changing the model for a character left its name and personality as they were. Tools that aren't installed, a model id in the form of an argument, and a list of models for somebody who isn't the owner were refused. |

- `npm ci` and `npm run verify` passed. The 24 contracts and 127 tests include `apps/core/test/brain-setup.test.ts`.
- After `vite build` in the desktop, two journeys in `tests/acceptance/desktop/brain-setup.test.mjs` and 8 tests of `npm test -w @aibo/desktop` passed. The check of §9 E3 includes a real sign-in, the WebSocket, changing projects, choosing in BlockSuite, the spotlight, taking over and giving back. Answers and running a terminal are stand-ins there.
- Checked by the author against §6 of the UX rules: nothing to make by hand, no sample presets, no additional question and nothing abolished was added. `npm run test:ux` passed with the frozen rules and runner as they are. An independent check before merging is separate.

## What it was compared with

[The source based on Orca](https://github.com/smilish67/aibo/tree/2f5fbb386e049c78a6d344535b952dc29abdfdcb) · MIT · Copyright (c) 2026 Lovecast Inc. · [its notice](../../apps/desktop/public/ORCA-LICENSE.txt)

- `AgentLaunchDefaultsFields.tsx`, `agent-launch-picker-drafts.ts`, `AgentPickerCatalogStatus.tsx` and `AgentPickerRefreshModelsButton.tsx` in `src/renderer/src/components/agent/` were compared for how far a choice goes and for trying again. Aibo uses its own form, fixed arguments and settings for each character. Editing arguments or permissions freely wasn't taken over.
- `src/main/antigravity/antigravity-model-listing.ts` and `src/shared/agent-session/options/catalog-providers/agent-session-option-catalog-antigravity.ts` were compared for the output with tabs and the rules for model ids. Aibo keeps the check of its protocol and uses the whole id with its level. No code or asset was copied.

The new tests use only a temporary POSIX home and stand-in programs in its PATH. A real AGY account, inference, the Windows edition, looking into WSL and running a PTY weren't checked. WSL was one made-up row in the list. If a list of models could never be read, it isn't known whether a typed id works. The PUT of the settings checks what is installed and the form of the input and doesn't read the models again. After a program was removed and searched again, the first screen and the panel may still show the name of the saved agent; that is to be checked separately.
