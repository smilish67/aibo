# Arcadia: a memory that gets better while you work together

Somebody who has worked with you for a month knows how you like things, what was settled and why, and what went wrong last time. Arcadia is how Aibo gets there. It keeps a journal of what really happened, draws short memories from it at night, and shows for each one what it rests on.

It is the same on the PC and on a server. On a server everybody has a memory of their own, and nobody else sees it.

## One scene

On Monday Aibo writes a page about a new screen. You delete the introduction and say: “Put the decision first, always.” On Tuesday there is a memory _Decision first_, with your words and the minute you said them. There is also a guess, _Short pages_. You never said that, it only showed once, so Aibo doesn't go by it yet.

By Thursday you have cut down two more pages. From now on Aibo writes short ones without being told, and the next morning it asks once whether it should always be like that. You press “Why?”, see the three moments, and say yes.

Two weeks later you say: “For the investors I want the reasons in full.” Nothing is overturned. That becomes a memory of its own, which counts for pages to investors. A month later you ask why text messages were dropped. Aibo looks it up in the journal of that day and tells you, with the reason you gave then.

**It counts as done when**

1. every memory Aibo wrote can be followed down to the entries it rests on;
2. what you said once is not asked again, and what you refused or had forgotten doesn't come back;
3. a guess is followed only after it showed in three different things, and what you say now always comes first;
4. a night can be seen, understood and taken back as a whole;
5. after some weeks Aibo's answers fit you better than without a memory, better than with nothing but the journal, and better than with the memory it had before. This is measured on lives nothing was tuned on.

## How it works

**The journal** holds every request, what you chose, what came out, which step failed, and what you did with it afterwards: changed, shortened, renamed, thrown away or left alone. Nothing in it is rewritten later. A secret never gets in. What you type yourself to Claude, Codex or AGY in one of Aibo's tabs stands there too, once, with the agent it was for. What Aibo gave them to do never counts as yours, and what you do with them outside Aibo leaves nothing.

**A memory** is a small page of Markdown: a decision, a taste, a lesson or a fact, in one to three sentences, with the situation it counts for if there is one, and with the entries it rests on. A decision or a taste that was _said_ needs words you really said. The app compares them with the journal, so a wish that stands on a web page can't become yours. What nobody said but what shows in what you do is a _guess_ and is marked as one.

**At night**, once a day after three or as soon as the PC is on, one model goes through what nobody has read yet and proposes a few changes. The app checks what can be checked: whether the entries exist, whether the words were yours, whether you had refused that before. Then somebody with fresh eyes, a new conversation that sees nothing but the note and its entries, says whether the note claims more than they do. It is kept, narrowed or dropped. Only then is anything written, and the version before is kept. What you confirmed only you change; the night may ask about it, once.

**In use** Aibo has the list in front of itself: the most useful memories in a line each, the rest by title. One of those comes to mind as soon as your words touch it. It looks up what it needs while it works, in the memories and in the journal itself, by its own words and as often as it takes. When something is made, now or at a set time, or handed to another agent, the tastes that are likely to bear on it go along by themselves, a few short lines, together with what you changed by hand in things of that kind. Which of them shaped the result is kept beside it. A small remark in the talk gets nothing extra.

**It learns how to work, too.** A lesson about a kind of work, such as writing issues or research, belongs to the skill for that work and is read together with it. The skill that came with the app is never rewritten, and no lesson can widen a permission.

## Why it is built like this

| Decision                                                                | Reason                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The journal stays the source and can be searched directly               | “Even complete access to transformed memory stores leaves an accuracy gap relative to raw evidence” ([2610.30755](https://arxiv.org/abs/2610.30755)). An agent that searches the raw log with ordinary words had the highest mean accuracy of the systems compared, 58.2 against 53.2 for the best structured memory ([2608.12888](https://arxiv.org/abs/2608.12888)) |
| Few memories, small changes, and a second look before anything is kept  | When models keep rewriting a memory, its use “first rises, then degrades, and can fall below the no-memory baseline” ([2605.12978](https://arxiv.org/abs/2605.12978))                                                                                                                                                                                                 |
| What was learned about a kind of work comes with the skill for it       | Written skills raised the pass rate from 33.9 % to 50.5 % on average ([2602.12670](https://arxiv.org/abs/2602.12670)). An agent that improved them itself, with candidates reviewed independently, reached 60.7 % against 56.4 % for those written by people ([2610.35434](https://arxiv.org/abs/2610.35434))                                                         |
| Tastes go along when something is made or handed on                     | What has to be looked up is missing just when it matters. In our own tests a taste that belonged to a skill was missing whenever that skill had not been opened                                                                                                                                                                                                       |
| No index of meanings, no database beside the files                      | The journal of a year is searched in about a quarter of a second. Without an index nothing can get out of step with the files, and the folder can be read and changed with any editor                                                                                                                                                                                 |
| A guess waits until it showed three times, and is asked about only once | One deletion has many reasons. Asking every time would be a chore, never asking would be a surprise                                                                                                                                                                                                                                                                   |

These papers measured other systems on other tasks. They say which way is likely to be right, not that Aibo is good. That has to be measured here.

## What you do with it

- Open a memory from the map or the list and press on the text to change it. There is no form for a new one: say it, and Aibo writes it down.
- **Forget** works at once and can be undone.
- **Overnight** shows what changed and why, and takes a whole night back.
- **That's right** turns a guess into a memory. After **That's wrong** it isn't guessed again.
- Where a result went by memories, a small brain with their number stands at the end of its title; press it to see them and put them right there.
- On a PC the folder opens in Obsidian as it is. A page you change or write there yourself counts as confirmed by you.

## What it keeps to

The rules are M1 to M8 in [policy.md](policy.md). The most important ones: without a model nothing is tidied up and nothing made up. A memory is material and never a permission. Personal details that have no bearing on the work are left out.

On a server Aibo learns from what somebody _did_ only where nobody else could have done it. When a private room, a file or a calendar was read for an answer there, the journal keeps the request and not the answer.

## Where it differs from the specification

[Section 8](AIBO-HANDOVER-SPEC.md) of the handover asked for four layers. The journal takes the place of the transcripts, and the memories the place of the notes that were only added to and of `_index.md`: a list of at most 200 lines kept the newest rules and lost the older ones, whatever they were worth. The read-only wiki rooms are gone: one was added by typing the id of a room, and Aibo can search rooms and documents directly. One night at three and one question in the morning stayed. Rules that had been confirmed before came along, and the old files were left where they are.

## How it is checked

- `apps/core/test/{arcadia-night,taste,taste-turns,server-memory,boundary-memory}.test.ts` play the model and check everything the app itself guarantees.
- `tests/acceptance/{memory,desktop/global-flow}` go through the scene on the screens.
- Whether the memory _helps_ can't be seen that way. For that, weeks of made-up lives are lived through with a real model, one with each kind of memory, and then the same questions are asked of all of them. What came out is written down here with the date, the model and the number of questions, also when it is no better.

The code is in `apps/core/src/arcadia`, with [its own notes](../apps/core/src/arcadia/README.md), and in `apps/desktop/src/memory.tsx`.
