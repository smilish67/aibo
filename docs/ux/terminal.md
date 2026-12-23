# Terminals and sessions

## How you use them

Choose a shell or an agent from the `+` in the row of tabs, and it opens in the folder of that work area. The list on the left shows its name and state. Whether it is working, has a question or is done is shown only when the program itself said so.

- **Closing the tab doesn't end the session.** Press it on the left and its screen comes back as it was. End it from the menu of the session. Old ones fold into **Earlier sessions**.
- **When you start the app again**, shells begin anew, and agents open the conversation they were in. The files in the folder are as they were.
- **When you close the app while a session is working**, it asks once. With a phone connected only the window closes and the work goes on.
- **A session is watched in one place.** You type where you opened it last: the tab, a window on the canvas, or the phone. The other places say where it is being watched.
- When Aibo opens a session, the cursor stays in the bar where you talk to it. What you say to Aibo must never end up in a shell.

| Key                     | What it does                                                    |
| ----------------------- | --------------------------------------------------------------- |
| Ctrl+C                  | Copies the selected text, or interrupts if nothing is selected. |
| Ctrl+V, right click     | Pastes.                                                         |
| Ctrl+F                  | Searches the output.                                            |
| Ctrl with `+`, `-`, `0` | Changes the size of the letters.                                |
| Shift+PageUp, PageDown  | Reads earlier output. The last 20,000 lines are kept.           |
| Ctrl+click              | Opens an address in the output in a web tab.                    |

Output is saved neither to the disk nor to the board. What a shell or an agent records itself is another matter. Links and clipboard commands in the output never run by themselves.

## How it is built

- A session belongs to the app, not to a window. `native/sessions.cjs` holds the process and a copy of its screen, and a window looks in through `terminal.cjs`. The phone sees the same session through `bridge.cjs` and `desktop/work-sessions.ts` in Core.
- Before a process starts, Core checks the account, the folder and the program chosen in the tab, and decides on `{file, args, cwd, env}`. A window can choose neither the program nor its environment.
- The state arrives as [OSC 7501](https://www.superlogical.com/rex/docs/build/program-status). A report with a wrong form or beyond its limits is thrown away as a whole.
- Only as much is read from the PTY as was confirmed. The output of a hidden session doesn't pile up without end.

## Where it comes from

Compared on 20 December 2026 with [Orca 2f5fbb386e049c78a6d344535b952dc29abdfdcb](https://github.com/smilish67/aibo/tree/2f5fbb386e049c78a6d344535b952dc29abdfdcb). Copyright (c) 2026 Lovecast Inc. [The MIT licence](../../apps/desktop/native/ORCA-LICENSE.txt) is kept.

- The Windows build 21376 as the boundary and the ConPTY settings, also for WSL, follow [xterm-conpty-options.ts](https://github.com/smilish67/aibo/blob/2f5fbb386e049c78a6d344535b952dc29abdfdcb/src/shared/terminal/pty/native-process/xterm-conpty-options.ts).
- `src/main/providers/local-pty/{local-pty-spawn,local-pty-executable-spawn}.ts` and what lies under `src/renderer/src/components/terminal-pane/` were compared for the screen, the word at the end, writing the output and composing Korean. The recovery of a daemon, remote connections, split panes and chats made for agents are not included.

`@xterm/*` and `node-pty` are under MIT, and their notices are part of the download.

## Checking it

Run these in the folder of the native app. They use a temporary home, a network with nothing but loopback, and a screen nobody sees.

```sh
npm test
node test/local-tabs.mjs
node test/local-sessions.mjs
node test/local-windows.mjs
node test/local-phone.mjs
```

They type Korean into a real shell letter by letter, go to another screen and come back, end it and start it again. The agent is a test program that reports its state. ConPTY and the Korean input method of Windows and a real WSL distribution have to be checked separately.
