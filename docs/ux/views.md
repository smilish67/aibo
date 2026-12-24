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

| Part                                                             | What it does                                                                                                                                                             |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/core/skills/views/`                                        | Tells Aibo how to go about it: what to decide first, what a page can call, what makes it easy to read                                                                    |
| `apps/core/src/desk/views.ts`                                    | Keeps every version of the page and serves it into a frame that is closed off. One line leads out, and the questions about the project go through it                     |
| `apps/core/src/desk/alone.ts`                                    | Closes the ways out that no policy covers: another page inside the page, and addresses that are looked up before anything is loaded                                      |
| `apps/core/src/desk/kit.ts`                                      | The ready parts: lists, labels, bars, dates in your language, a plan of who does what on which day, things that are carried, and what you enter kept and drawn by itself |
| `apps/core/src/desk/unread.ts`                                   | Looks at the finished page from within: words on words, something drawn across them, letters cut off or beyond the edge                                                  |
| `packages/client/src/view-line.ts`, `apps/desktop/src/views.tsx` | Answer the page on the PC and on the phone. To open, change or say something needs a press inside that very page, and a change to an issue comes with Undo               |

**Aibo writes what is special about a view, not what is ordinary.** Without the ready parts it wrote the same lists, bars, date functions and dragging anew each time, half of the page or more, and you waited for them. It may leave them aside and draw whatever it wants.

**What you put into a view is there, wherever you open it.** Nothing has to be saved. If you write a note on the PC while somebody holds the phone with the same view, both notes stand there a moment later. Without a connection the view goes on working, says that it couldn't save yet, and catches up. Nobody is asked “Are you sure?”: what was removed can be brought back where you pressed, and Ctrl+Z takes back any step without touching what somebody else wrote in the meantime.

**Everything that can be carried can be carried without a mouse.** A finger rests on it for a moment, so that a quick movement still scrolls. With the keyboard the space bar picks a thing up, the arrow keys choose the place, and Escape puts it back.

How long somebody waits, measured with Gemini Helium (High) on 24 December 2026. The same five requests, once without the parts and twice with them:

| Asked for                                    | Without        | With the parts |
| -------------------------------------------- | -------------- | -------------- |
| “I want to see at a glance where we stand”   | 103 s, 25.9 kB | 62 s, 10.0 kB  |
| Sort the open issues by urgent and important | 73 s, 22.8 kB  | 51 s, 6.3 kB   |
| Compare three providers with points          | 103 s, 26.4 kB | 77 s, 13.3 kB  |
| A board for Friday's look back               | 79 s, 28.9 kB  | 56 s, 9.5 kB   |
| Who does what next week                      | 81 s, 18.7 kB  | 56 s, 7.8 kB   |

A part of that comes from something else: AGY's first call was often refused before, and it wrote the whole page again (see [agents](../agents.md)). One of the ten pages was wider than the canvas. Aibo was told so by the page and repaired it, which made that one take 92 seconds.

**Aibo can't see the page it wrote.** So the page looks for itself. When it has drawn, it says whether something went wrong and which words nobody can read, and Aibo repairs that before it tells you about the view. The check would rather miss something than complain about what is meant, such as a label inside a bar. What is drawn on a `canvas` element it can't judge.

**A view stays yours.** What you enter or arrange in it is kept with it and survives a change of the page. Every version is kept, so a change can be taken back.

## What was checked

The boards that came out of the measuring were used by a script as a person would: things carried into another area and taken back, notes written with the keyboard, points given, a criterion removed and brought back, and all of it opened again. All six behaved.

- `tests/acceptance/desktop/kit.test.mjs`: lists follow the project, the focus and the place in the text stay, letters that are being composed (한글) aren't torn apart, and the labels of a timeline keep their distance at three widths. Things are carried with the mouse, a finger and the keyboard. What two devices enter at the same time is put together, nothing is lost while there is no connection, and what was removed comes back to its place.
- `tests/acceptance/desktop/unread.test.mjs`: eleven pages with a flaw that has to be found, twenty without one where nothing may be said.
- `tests/acceptance/desktop/alone.test.mjs`: a page tries thirty ways to reach somebody outside, and a server that listens there hears nothing. Without the lock it hears most of them, so the test can hear. It also fails when a browser learns a new way to turn a text into elements. On 24 December 2026 it ran in the engine of Safari 27.2 as well, where twenty ways had been open before.
- `tests/acceptance/desktop/views.test.mjs` and `apps/core/test/views.test.ts`: the closed frame, the line to the app, pressing, saving, versions, and news from the other device.
