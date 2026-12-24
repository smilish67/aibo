# Arcadia

What Aibo remembers about somebody, and how that gets better by itself. How it looks and what a person
does with it is in [docs/arcadia.md](../../../../docs/arcadia.md).

`installArcadia` is all Core registers. It works the same on a PC and on a server. On a PC there is one
memory, that of its owner. On a server everybody who works in a workspace has one of their own there.
Guests have none.

## Where it is

`<DATA_ROOT>/arcadia/<workspaceId>/<userId>/`. Only the account that runs Core may write there.

- `vault/` holds Markdown and opens in Obsidian as it is: the memories, the ones of the past, the
  journal of every day and a report of every night. The folders have names in the language of the day
  they were made in, and keep them.
- `made/` is how Aibo left what it made, so that it can tell later what the person changed.
- `along/` says for each thing that was made or handed on what it went by. It is kept for 90 days.
- `read.json` is what the nights have read, `moved` says that the rules of an earlier version came in.

## Which file does what

| File         | What it does                                                                                   |
| ------------ | ---------------------------------------------------------------------------------------------- |
| `journal.ts` | What happened, entry by entry. Which words are the person's own, and what counts as evidence.  |
| `deeds.ts`   | What the person changed, threw away or left of the things Aibo made, written into the journal. |
| `note.ts`    | One memory as a page of Markdown, and what stands in front of Aibo when a conversation begins. |
| `along.ts`   | What goes along when something is made or handed on, and what each thing went by.              |
| `search.ts`  | Finds pages and entries by their words, in any language.                                       |
| `vault.ts`   | Everything that reads or writes those files, one thing after the other.                        |
| `dream.ts`   | A night: one model proposes, the app checks, a second look decides, and a report is left.      |
| `report.ts`  | That report, also in the shape earlier versions wrote.                                         |
| `nights.ts`  | When a night happens, and the routes of the screens.                                           |
| `older.ts`   | Brings over the rules an earlier version kept in the database.                                 |

## What holds

- A page carries a print of the words the app wrote. One that was changed by hand, or has no front
  matter at all, counts as confirmed by the person.
- A title is one page, whatever its capitals. A page keeps the name of its file, so one named by hand
  is read, changed and forgotten like any other. Where another project has the title, the new page
  carries the name of its own project, and both stay.
- A memory points at the entries it rests on. A decision or a taste that was said needs words the person
  really said: a whole phrase or sentence, or the answer they gave. Without them it is a guess, and a guess is followed only once it showed in three
  different things.
- What the person confirmed only the person changes. A night can ask about it, once.
- Nothing is lost: the version before, what was put away and what was forgotten are kept as files. What
  the person had forgotten is not written again and not found again.
- One night is done once. `worker_leases` holds a claim for each person while it goes on, so several
  Cores may share a database and its files.
- If no model answers, or the model has nothing left to give, nothing has changed and nothing counts as
  read.
- On a server what changed is learned from only where nobody else could have changed it.

## Routes

All begin with `/api/workspaces/:workspaceId/arcadia/vault`.

| Path                           | What it does                                                            |
| ------------------------------ | ----------------------------------------------------------------------- |
| `GET`                          | The memories, the last nights and days, and whether a night is going on |
| `PUT /note`                    | The person's own words for a memory. It is confirmed then               |
| `POST /archive`, `/restore`    | Forget it, and take that back                                           |
| `POST /guess`                  | Whether a guess is right                                                |
| `GET /along?project=`          | For each thing that was made or handed on, how much it went by          |
| `GET /along/:id`               | What one thing went by, as it is now                                    |
| `POST /along/corrected`        | What was changed in this thing by hand was not meant as a taste         |
| `GET /question`, `POST …`      | The question of the morning. It is answered once                        |
| `POST /dream`, `POST /undo`    | Tidy up now, and take one night back                                    |
| `GET /day/:date`, `GET /where` | The journal of a day, and the folder on a PC                            |

`arcadia:question` tells the screens of that person to look again: a night has ended, or something was changed by hand on one of them.
