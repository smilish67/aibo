# Arcadia

Core registers `installSecurity` and `installArcadia`. When a session starts,
`await ctx.hooks.context(actor)` returns the confirmed personal rules. Keep the project that stands
in front of a rule. Even inside one workspace every person has their own.

Await the call below for every turn of a conversation. `role` is `user`, `assistant` or `tool`. Never
pass codes, raw requests or the arguments of a tool. Other fields aren't stored, and a sentence that
looks like it holds a code or a credential is covered as a whole.

```ts
await ctx.hooks.transcript(actor, sessionId, { role, text, projectId })
```

## Storage

Every Core has to use the same database and the same lasting volume. The personal folder is
`<DATA_ROOT>/arcadia/<workspaceId>/<userId>/`. Only the account that runs Core may write there.

- `transcripts/YYYY-MM-DD/<sessionId>.jsonl` holds the conversation. Lines are added, never changed.
- `notes/<projectId>/<timestamp>_<id>.md` are only ever new files. `sourceTranscriptId` in the
  database never changes: it is the SHA-256 of the original line, with its line break. A comment in
  the file names the day, the session and the position in bytes. Back up the files and the database
  together. A file that was cut off before it reached the database is never evidence for a rule.
- `wiki/<roomId>/` is mounted read-only by the operator and switched on by the person. It is never
  added to a conversation by itself, and no rule comes out of it.
- `_index.md` holds rules that were confirmed and whose original was checked, newest first, whole
  lines only, up to 200 lines and 25,000 bytes of UTF-8. A temporary file replaces it in one step. It
  is checked again whenever it is used, so editing this file alone adds no rule.

What the person sees as **Memory** is a second place with its own files: `vault.ts` keeps memories as
Markdown with `[[links]]`, which also open in Obsidian, and `deeds.ts` writes down what somebody
changed or threw away of the things Aibo made.

## The night and the confirmation

The model recommends one topic with `remember` when what somebody says is a lasting preference, a
decision or a correction. “It's easier to read when the sources come first” can be one. No particular
word decides it. Without a model, or when it only talks, there is only the record of the talk. How
long answers should be can be changed right away, with a confirmation of its own.

A recommendation is possible only inside the request that recorded the original, one for each thing
said. The tool takes only a topic. The sentence is what the person said themself, tidied up. Output of
tools, attachments, links, sensitive sentences and the model's own answers never become one. A
corrected sentence keeps the old evidence and starts counting anew for the same topic. Different ways
of saying it aren't merged, so they stay apart if the model files them under different topics.

The id of a candidate is `a1-<hash of the topic>-<UUID>`. The original is checked every time, whatever
the topic. Older records without a topic stay as they are and count as one history inside a project.
If topics got mixed and the last two pieces of evidence differ, the earlier rule isn't applied.

It runs every day at 03:00 in `AIBO_TIMEZONE`, or in the time zone of the PC. Core has to be running
in that minute. One lease in `worker_leases`, valid until the next run, is taken in the same
transaction. PostgreSQL locks the membership row, SQLite uses `BEGIN IMMEDIATE`, so that adding files,
checking and confirming happen one after the other. Of the patterns whose originals and notes agree,
each person is asked about one a day. `arcadia:question` goes to that person only. A rule that waits or
was refused is never used.

Every path begins with `/api/workspaces/:workspaceId/arcadia`.

| Path                      | What it does                                                                                                                                 |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /notes`              | The candidates, newest first. `?projectId=...` narrows them down.                                                                            |
| `GET /questions`          | The questions, newest first, with their state and the ids of the evidence.                                                                   |
| `POST /questions/:id`     | `{"decision":"accept"}` saves it, `{"decision":"dismiss"}` closes it. A second decision, or evidence that changed in the meantime, is a 409. |
| `GET /index`              | The checked `{contentMd}`.                                                                                                                   |
| `PUT /wiki/:roomId`       | `{"enabled":true}` allows a personal document room to be read. It is off at first.                                                           |
| `GET /wiki/:roomId/:name` | One file `<name>.md` of a room that is switched on, up to 1 MiB.                                                                             |

## Checking it (§9)

Run `npm ci` and `npm run verify` at the root of the repository. For these two parts alone:

```sh
node --import tsx --import @aibo/words/test/ko --test apps/core/test/apps*.test.ts apps/core/test/arcadia*.test.ts
```

`apps-arcadia.test.ts` lets two Core processes with the real sign-in share a temporary folder and an
SQLite file. For PostgreSQL, set the URL of a new database made for testing in `AIBO_TRACK_G_TEST_DB`
and run only that test. It creates accounts, questions and leases, so never point it at a database in
use. Times and costs are made up. The sheet on the phone and the conversation are checked with the
whole app.
