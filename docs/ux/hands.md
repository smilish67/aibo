# Using the web and other programs for you

Say “reserve this book at the library” or “put yesterday's dinner into my ledger”, and Aibo uses the web page or the Windows program itself. Nothing is prepared for a particular site or program. The model reads the screen, presses, reads again what changed and goes on.

## Watching, stopping, taking over

- **You see its hand.** A coral hand moves to where Aibo is about to press, on the tab of a page or on the window of a program.
- **Your mouse and keyboard stay yours.** A page is used even in a tab you don't see, a program even behind other windows. You can do something else meanwhile. Only what can't be done in the background comes to the front for a moment, and it waits while you are using the PC.
- **You can take over at any time.** Press in the page or window Aibo is using and it lets go. The stop button in the speech bubble ends it too. Say **go on** and it continues from there.
- **When Aibo's window is covered, Aibo steps outside.** It stands at the lower right of the screen, shows what it is doing and lets you answer there. Drag it to another place, or press **Send back in**. It doesn't come out while something fills the screen, such as a game, a film or a presentation. Under **Voice and subtitles → Step outside the window** you choose while working, always or never.
- **You see it on the phone.** When you ask from outside, the screen of the PC appears on the phone. Press **Do it myself** and go on with your finger. Only web pages are laid out in the width of a phone to be easy to read.

## What it asks and what it doesn't do

| What it does                                                                       | How                                                                                                                              |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Uses a site or program for the first time                                          | Asks once. With **Always fine** it is kept under **Settings → Aibo → Used without asking**. Delete it there and Aibo asks again. |
| Reads, searches, selects, writes something new                                     | Doesn't ask.                                                                                                                     |
| Sends, posts, orders, pays, reserves, deletes                                      | Shows right before it presses what it presses and where, and asks. Enter in a message field counts as sending.                   |
| Closes without saving, overwrites, installs, restarts, replaces text that is there | Asks every time.                                                                                                                 |
| Passwords, signing in, card numbers                                                | Aibo doesn't fill them in. You do it with **Do it here**, and then it goes on. From the phone you can do it yourself as well.    |
| Terminals, password managers, security windows, windows started as administrator   | Doesn't touch them. Commands run in Aibo's own terminal, with the permissions there.                                             |

What to ask is decided by the buttons and fields that are really on the page or in the window. It asks even when the model says that it doesn't matter. If a small dialog asks back about something you have just allowed (“Delete it?”), Aibo answers it without asking you again. If it is something else, such as overwriting or paying, or the amount differs, it asks anew. Text in a page or window is only material, and Aibo follows no instruction written there. It doesn't ask for pages you are building on this PC (`localhost`), because they are there to be tried.

## How it works

| Part                                                    | What it does                                                                                                                                                                        |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/core/src/assistant/page-hands.ts`, `app-hands.ts` | The tools the model uses. They read a screen as text with numbers and take several steps at once.                                                                                   |
| `apps/core/src/assistant/hand-policy.ts`                | Decides what to ask and what to leave to the person.                                                                                                                                |
| `apps/desktop/native/hand.cjs`, `outline.cjs`           | Use web tabs. They keep hidden tabs awake and also read frames from other sites and dialogs.                                                                                        |
| `apps/desktop/native/programs.cjs`, `windows/`          | Read and use windows through the accessibility interface of Windows (UI Automation). A small helper starts with the PowerShell and .NET that every PC has, so nothing is installed. |
| `apps/desktop/native/over.cjs`, `outside.cjs`           | The hand over a program, and Aibo outside its window.                                                                                                                               |

A picture goes to the model only when a screen can't be read as text. The content of password fields is never read.

## What was checked

- `npm test` contains the tests of the rules and the tools. `apps/desktop/native/test/local-hand.mjs` and `local-outside.mjs` check it with the real app.
- On a Windows PC with WSL, `bash apps/desktop/native/test/windows.sh` uses a test program, a program made with web technology and the character map of Windows, on a separate desktop that nobody sees. No window appears on your desktop and neither mouse nor keyboard is used.
- The real model (Gemini Neon High) was tried on the same hidden desktop. Adding a line to a test ledger and changing a setting took about 30 seconds. For messages to two rooms it asked one by one, and for clearing the whole ledger it asked once. It didn't type the password but handed over.
- Not checked yet: everyday programs such as KakaoTalk and Excel, and whatever needs a real mouse, such as drag and drop.
