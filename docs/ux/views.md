# Views: a screen made for you

Issues have a list and a board, documents have pages. But nobody can build beforehand every screen that somebody will want to see. So you say it, and Aibo makes it: a page on the canvas, made for this one wish and drawn from what the project holds right now.

## One scene

You say: “Show me at a glance where the release stands.” Aibo reads the issues and what was said about them, tells you in a sentence what it is doing, and puts a view on the canvas. On top stands what holds the release up, each with the reason and the day it was said. Below lie the dates on an axis with the holiday marked. You press the second one and its issue opens. The next morning somebody finishes it, and it is gone from the view without anybody touching it.

Then you say: “I'd like to drag them around by how urgent they are.” The view changes, and what you drag stays where you put it.

**It counts as done when**

1. you describe it in your own words, and no list of templates stands in the way;
2. it shows the project as it is now, also tomorrow, and invents no figure;
3. everything on it can be read, on the PC and on the phone, also with three times as many entries;
4. nothing in it reaches the internet, the app around it or another view, and it changes something only when you press.

## How it works

| Part                                                             | What it does                                                                                                                                                              |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/core/skills/views/`                                        | Tells Aibo how to go about it: what to decide first, what a page can call, what makes it easy to read                                                                     |
| `apps/core/src/desk/views.ts`                                    | Keeps every version of the page and serves it into a frame that is closed off. One line leads out, and the questions about the project go through it                      |
| `apps/core/src/desk/kit.ts`                                      | The ready parts: lists, labels, bars, a timeline, dates in your language, and a function that draws again when the project changes without disturbing what you are typing |
| `apps/core/src/desk/unread.ts`                                   | Looks at the finished page from within: words on words, something drawn across them, letters cut off or beyond the edge                                                   |
| `packages/client/src/view-line.ts`, `apps/desktop/src/views.tsx` | Answer the page on the PC and on the phone. To open, change or say something needs a press inside that very page, and a change to an issue comes with Undo                |

**Aibo writes what is special about a view, not what is ordinary.** Without the ready parts it wrote the same lists, bars and date functions anew each time, a third of the page, and you waited for them. It may leave them aside and draw whatever it wants.

**Aibo can't see the page it wrote.** So the page looks for itself. When it has drawn, it says whether something went wrong and which words nobody can read, and Aibo repairs that before it tells you about the view. The check would rather miss something than complain about what is meant, such as a label inside a bar. What is drawn on a `canvas` element it can't judge.

**A view stays yours.** What you enter or arrange in it is kept with it and survives a change of the page. Every version is kept, so a change can be taken back.

## What was checked

- `tests/acceptance/desktop/kit.test.mjs`: lists follow the project, the focus and the place in the text stay, letters that are being composed (한글) aren't torn apart, and the labels of a timeline keep their distance at three widths.
- `tests/acceptance/desktop/unread.test.mjs`: eleven pages with a flaw that has to be found, nineteen without one where nothing may be said.
- `tests/acceptance/desktop/views.test.mjs` and `apps/core/test/views.test.ts`: the closed frame, the line to the app, pressing, saving, versions.
