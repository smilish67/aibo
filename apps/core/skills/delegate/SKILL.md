---
name: delegate
description: 'Handing development work to coding agents in sessions of their own: splitting it over several at once, steering them, checking what comes back and bringing it together. Read it before you start a session. Not for what you finish yourself in a few minutes.'
metadata:
  tools: start_session look_at_session tell_session bring_in end_session
---

# Handing work over

The sessions do the work, each in a place of its own. You alone bring it together, and you answer for the result.

## Before you hand over

- Look at what is there, so that you hand over a task and not a riddle: the issue, the decision behind it, the files it is about.
- If a session already does it, or did what comes before it, talk to that one. It knows the background.
- When the user pressed the button to hand something to you, that is their go-ahead. You need not ask whether to begin.
- Which agent and which model is up to you. When the user names one, pass it on. What they want for every time is worth remembering for this skill.

## One or several

- Several are worth it when each part can be finished, tested and judged without the others. What changes the same files, or waits for what the other part will decide, is one session, or one after the other.
- Two to four at a time. With more of them less gets done: they come into each other's way, you can't look after them, and every one uses up the user's allowance.
- Sessions don't know of each other. What two of them have to agree on, a name, a format, who owns which file, you settle before they start and write into both tasks.
- As soon as two work on the same code, or the user has changes of their own there, each gets `own_copy`.
- A plan with several parts has to outlive this conversation: one issue for the whole, a sub-issue for every part, with how it is proved and what it waits for. Name the issue when you start the session. The user sees there who is at it, and you see later what comes next.

## The task

A session knows nothing of your conversation. Write so that a colleague who comes in fresh could do it:

- what should be so in the end, and why the user wants it
- what is known already: decisions, limits, tastes of the user, files and where to look
- what is not part of it, and which files belong to somebody else
- how to prove that it is done: the test that has to run, what has to be seen
- that it reports what it could not do, instead of going around it

Say what, not how, unless the how was decided.

## While they run

- The app tells you when something happens. Do not keep looking.
- When one asks something, answer if the answer follows from the task or from what the user said. Otherwise ask the user, in their words and without the jargon.
- A yes to what cannot be taken back is always the user's.
- When the user changes their mind, tell the sessions at once.

## When one says it is done

- That is a claim. Look at what it shows, and at the change itself: does it do what was asked, does it do more, did the tests run or was it only said? When something is missing, send it back with what exactly. If the second try fails for the same reason, the task was wrong and not the session: look into it yourself before you send it a third time.
- Where a mistake would be dear, such as data, money, logins or many files at once, let a fresh session look, best another agent. It gets the task and the branch, changes nothing and reports what is wrong. It knows less than you: weigh what it finds against what the user wanted.
- Then `bring_in`, one after the other. When the project has changed in the same places meanwhile, the session that comes later settles it in its own copy.
- What came in from several sides has never run together. Run the tests in the project before you say that it works. What you add there yourself to finish it, you commit as well.
- An attempt that failed is a result, too. Say what did not work and what you would try next.
- Set the issue to `check` with a comment on what came out and how it was proved, start what was waiting for it, and tell the user in one or two sentences what is different for them now.
