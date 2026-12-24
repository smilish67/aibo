# Several agents at once

One conversation, several pairs of hands. Aibo splits a piece of work, gives the parts to agents that work at the same time, answers them, looks at what they made and puts it together. You talk with Aibo and not with five terminals.

## One scene

You say: “Fix the login, build the page for the alerts, and when both are done, update the manual.”

Aibo makes one issue for the whole and three below it. Two sessions start, each in a copy of the project that is its own. On the issues you see who is at it. The third part waits. You go on writing in `notes.md` in the same project, and nobody touches that file.

After a while one of them asks which of two libraries it should take. That was decided last week, so Aibo answers. The other one asks whether the old table may go. That is yours to say, so Aibo asks you.

The login is done. Aibo looks at the change, lets a second agent look at it with fresh eyes because it is about signing in, and brings it into the project. The same with the alerts. Both had changed the same menu, so the second one put that in order in its own copy first. Aibo runs the tests on both together, starts the manual, and tells you in two sentences what is different now.

**It counts as done when**

1. two agents change the same files and neither disturbs the other or you, and what you haven't committed is never touched;
2. news reach the conversation the work was given from, wherever you are in the app by then, also after a restart;
3. from the issue one press leads to who is at it, and from there one press leads back;
4. an agent or a model you name is the one that works, and one that doesn't exist is refused before anything is made;
5. what was made comes in whole or not at all, can be taken out again, and nothing is lost when a copy is cleared away;
6. what a researcher wrote is kept as it was written and can be taken out word for word;
7. Aibo answers what follows from the task. What can't be taken back, and what an agent asks in a dialog of its own, is answered by you.

## Everybody writes in a place of their own

Many may think, one puts it together. That holds for research and for code.

| What                                 | Who writes it                        | Where                                                               |
| ------------------------------------ | ------------------------------------ | ------------------------------------------------------------------- |
| What was found out in one direction  | The researcher who looked            | Its branch of the map on the canvas                                 |
| The page with the conclusion         | Aibo                                 | The canvas. A table of a researcher is laid in as it is, not retold |
| A part of the code                   | The session that was given that part | A copy of the project on a branch of its own                        |
| The project’s folder                 | You, and Aibo when it brings work in | Your folder                                                         |
| What is planned, waiting or finished | Aibo                                 | The issues                                                          |

There is no screen for managing agents. The list on the left shows who works, the issue shows on what, and the rest is a conversation. Work that was asked for in a channel is reported in its thread as well.

## A copy

`apps/core/src/desktop/copies.ts` makes it, brings the work in and clears it away. It is a Git worktree in `Aibo/copies` in your home folder, on a branch that begins with `aibo/`.

- **It starts from your last commit.** The agent is told which files you are changing at the moment and what Git ignores, because neither is in the copy. A file `.worktreeinclude` in the project says which ignored files should come along, such as `.env`. Claude Code and Codex read the same file for theirs.
- **It comes in as one merge.** First everything is put together inside the copy. If the project has changed in the same places meanwhile, the agent that comes later settles it there, and your folder never sees a conflict. If a file you haven't committed is in the way, also one that Git ignores, or another program holds a file that would change, nothing happens and Aibo tells you.
- **It can go out again.** Undo takes back the merge it belongs to. Once others may have it, because it was pushed or something was built on it, a commit of its own takes it back. That is put together in a place of its own first, so the folder of the person changes whole or not at all, and a button that could not do it can be pressed again. What was made stays with its session and can be brought in again.
- **It goes when nobody needs it.** Then the folder is removed. What had not come in yet stays in the repository under `refs/aibo/`, also what was never committed, and is there again when the session goes on. Twelve copies of resting sessions stay at hand. A copy with work that Git cannot keep stays on the disk: a repository of its own inside it, or a submodule with changes or with commits that none of its remotes has.
- **Without Git there are no copies.** Then one agent after the other works in the project’s folder.

A copy of a project you trust counts as trusted. Claude Code and Codex see that by themselves. For AGY the app says it for that one session and leaves your settings as they are.

## How many

Aibo does small things itself, takes one agent for what hangs together, and about two to four when the parts can be finished and judged without each other. More than eight at work at once are refused.

- On tasks that fall into clear parts, the score rose from 53.1 % for one agent to 59.1 % with up to four and fell again with eight. On tasks without clear parts, more than two brought hardly anything. With a worktree each, several agents did better than one on both kinds of tasks. In one shared folder they did worse than with a worktree on both, and on one of them worse than a single agent. On that one the worktrees cost almost three times as much as the single agent ([CAID, 2603.21489](https://arxiv.org/abs/2603.21489), with Claude Sonnet 4.5).
- What works today are “setups where multiple agents contribute intelligence to a task while writes stay single-threaded” ([Cognition](https://cognition.com/blog/multi-agents-working)). The same text describes why a reviewer should start with a clean context, and that agents wrongly assume the others know what they know.
- Those who look something up should put down their result themselves instead of having it retold, “to minimize the ‘game of telephone’” ([Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)).

How Aibo splits, briefs, checks and puts together isn't written into the app. It stands in a skill, `apps/core/skills/delegate/`, and can be exchanged like the others.

## Which agent and which model

“Let Codex do that.” “Research this with Neon.” Aibo passes on what you name. For work in a session it can be any agent you have installed, for research AGY and Codex. A name nobody has is refused with the list of those there are, and nothing is started. When you say nothing, Aibo chooses the agent for sessions that stands in the settings, and research runs on the model Aibo itself runs on. What you want for every time you say once: it is remembered.

## How it is checked

- `apps/core/test/coordinating.test.ts` plays the scene with a real repository: two agents, the same file, an issue, a conflict, taking back, a session that goes on, a copy somebody deleted by hand.
- `apps/core/test/copies.test.ts` is about the copies alone, also when the app stops in the middle.
- `apps/core/test/session-tools.test.ts` and `work-sessions.test.ts` are about news, names of models and two that begin at the same moment.
