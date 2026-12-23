# The home of a project

20 December 2026 · the fixed tab **Board** on the PC

A project opens with its board of material. Write something with **New document**, or open a text from the **Library**, and choose **Document menu → Make it the project home**. Do the same in another document and the home changes. Take it back in the same menu of that document. A window that is already open stays where you were editing.

- **← Material** goes back to the board with files, notes, sessions and references. The button with the house opens the home from the board or from any other text. When Aibo shows you a card it opens the board, and a link to a document opens that document.
- A document and its card have the same id. Opening the home makes no new document and no new card. Page and canvas are two sides of the same BlockSuite editor. A home that was open goes on the way you looked at it; opened anew, it follows the default of the document. To begin with the canvas choose **Open as a canvas by default** in the document menu.
- When the home goes to the trash, the board takes its place. When it is restored, the old choice counts again, unless you have chosen another home by then. If saving fails, the editor stays. If the same document can't be opened in another work area, it first checks whether everything was saved in the first one.

## How the shell uses it

`getProjectHome(userId, projectId)` in `apps/desktop/src/documents/preferences.ts` returns the id of the document this person chose, in this browser profile and origin on this device. Folder and work area are left out of the key on purpose. Neither title nor text is stored. The events for the same window and the `storage` event for others only refresh what is shown. To open it, the present list of the project and the rights in Core are used.

Pressing the name of a project opens its home. Choosing a work area goes back to the tab that was last active there. If there is a home, the first board of a new work area opens the same document. Pressing the board once more opens the home, and Esc from a global screen returns to where you were editing. When another work area in the same window opens the same text, the first editor saves before it hands over. Windows are kept in step by the versions in Core and by Yjs.

## Where it comes from and how it was checked

[The menu for making documents](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/modules/app-sidebar/views/add-page-button/index.tsx) and [changing the view](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/blocksuite/block-suite-mode-switch/index.tsx) in the MIT part of AFFiNE were compared. The notices in `documents/workspace.tsx` and `documents/page.tsx` and the connection to BlockSuite 0.22.4 were kept. Choosing a home and going between home and board were made for Aibo. No further source or package was taken over. See [what the editor covers](editor-implementation.md) and [the licences](upstream.md).

Run `npm run build -w @aibo/desktop` and then `node --import tsx --import @aibo/words/test/ko --test tests/acceptance/desktop/project-home.test.mjs`, with an SQLite of its own and headless Chromium in Korean. Server and editor are the real ones, and no outside model is connected.

| Flow                                                                                                                                 | What was seen                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Empty project → one text → the menu by keyboard at 600×800 → double click on a note of the canvas and writing Korean → loading again | The changes are in the page and the canvas of the same text, and there is one card. The board tab and the material button lead back.   |
| Web tab → board → asking Amadeus to look at the text → another project and back                                                      | The card is marked. No home appears in the other project. Coming back opens the text.                                                  |
| Different texts in two windows, changing and removing the home, blocking and restoring the save request, trash and restoring         | The title that was typed stays and is saved once the connection is back. The restored text can be edited in the old window too.        |
| Pretending that the browser has no space left for the setting                                                                        | It says that this failed. The text being edited stays, and the old home opens again.                                                   |
| Two real boards of the same project mounted at once, going between work areas                                                        | The mark of the home is the same at once, and there is one editor after the change. With saving blocked, the first work area recovers. |

The 600 px were reached by making the desktop window narrower.
