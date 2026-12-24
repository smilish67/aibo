# Skills: how Aibo knows its way around

A new colleague with a key to every room still doesn't know how work is done in the house. In Aibo the keys and the know-how are two different things.

| Layer                  | What it says                                                                  | Where it is                                                     |
| ---------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------- |
| A **tool**             | What can be done: make an issue, read a file, press a button                  | `apps/core/src/assistant/tools/`                                |
| A **skill**            | How it is done well: in what order, by which measure, what usually goes wrong | `apps/core/skills/`, Markdown that anyone can read              |
| **What the app holds** | What may be done: permission, secrets, taking back, stopping                  | The code, and [the rules](policy.md) that are tested against it |

The third layer never moves into the second. A model may forget a page it has read, so nothing that has to hold may depend on one.

## One scene

You drop the notes of a meeting on Aibo and say: “Make something of this we can work with.” Nothing in the app knows that sentence, and no word in it opens anything. Aibo sees the list of its skills, one line each, and takes up the one for carrying work through the app. There it says that a decision changes what is already there, that the parts of a thing belong under the whole, and that a date nobody mentioned stays empty. So the old issue about text messages is closed with a reason, two issues get a new date, three new ones stand under the release, and Aibo asks you for the one thing the notes leave open.

Then you say “thanks”. That needs no skill, and none is opened.

**It counts as done when**

1. a small request, a greeting or a question about one thing is answered without opening a skill;
2. with a skill the result is better than without, measured on requests that don't stand in it, with a real model;
3. a skill names no tool that doesn't exist, and is never offered where its tools are missing;
4. taking one out, or putting a better one in its place, means changing a folder and no code.

A skill that doesn't pass the second point is taken out again.

## How it works

**The list is always there, the skill when it is needed.** Every conversation begins with the name of each skill and a line that says when to read it and when not to. The text itself is read with one tool, `read_skill`, when the model decides that the work calls for it, and only once in a conversation. Longer parts stand in `references/` and are read one at a time. The definitions of the tools a skill works with come along with it, so they don't take up room before.

**There are two kinds.** A _base skill_ is about working with this app and fits nothing else. A _purpose skill_ is about a kind of work that exists without Aibo, such as research. It names no tool, so that it can be exchanged for a better one. What it has to do with this app stands beside it in a page of its own, `aibo.md`.

| Skill      | Kind    | What it is for                                                                                       |
| ---------- | ------- | ---------------------------------------------------------------------------------------------------- |
| `aibo`     | base    | Carrying a piece of work through the app, from an idea to what is remembered, and explaining the app |
| `delegate` | base    | Giving development work to one or several agents, checking what comes back and putting it together   |
| `operate`  | base    | Working inside a Windows program                                                                     |
| `research` | purpose | Finding out something on which a decision hangs                                                      |
| `views`    | base    | Building a screen on the canvas that is looked at or touched                                         |

**Only what fits is offered.** On a server there are no sessions and no hands, so the skills for them aren't in the list there, and `aibo` explains the app as it is on a server. A researcher gets the part about looking into one direction, and nothing about the canvas.

**What was learned comes with it.** A lesson from working with you, such as how you like issues to be written, is kept in [Arcadia](arcadia.md) under the skill it belongs to and is handed over together with it. The skill itself isn't rewritten. No lesson widens a permission.

**Every agent gets the same ones.** They are plain Markdown in the form of [agentskills.io](https://agentskills.io/specification). Whether the agent is AGY, Codex or the model of a server makes no difference: [Which agent is Aibo](agents.md).

## Writing one

1. **Begin with what goes wrong without it.** Let the model do three real tasks and look. What it does well by itself doesn't belong into a skill. The question for every line is whether the agent would get this wrong without it.
2. **The description decides whether it is read.** What it is for, when to read it, when not. Other words than the ones people will use are no use.
3. **Say by what one judges, not what the answer is.** No fixed screens, sentences or results. “Begin with what needs them” and not “write a section called Overview”.
4. **Two screens at most.** The rest goes into `references/`.
5. **Compare.** The same three tasks with it and without it, in words that don't stand in it, and three bits of small talk that must not open it. Look at whether the sources say what they are quoted for, whether the result answers the question, how long it took and how much was read.

`apps/core/test/skills.test.ts` checks the form, that every tool named exists, and that every part is mentioned where somebody would look for it.

## What comparing brought

On 24 and 25 December 2026 the same requests went to Aibo with its skills and without them, with Gemini Helium (High) in AGY, in a made-up project that is in the middle of its life: ten issues, three documents, two channels, four people. The websites were made for it. None of the sentences stands in a skill.

| Asked for                                                                                                                             | With the skills                                                                                     | Without                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| “The meeting is over”, with four decisions in one breath                                                                              | All four carried through, and an issue for what follows from them, 5 times of 5. 42 to 52 s         | The issue for what follows was missing 3 times of 3. 22 to 29 s                  |
| “I want to see at a glance where we stand”                                                                                            | A view that looks like the app and draws itself from the issues. 54 to 70 s                         | Told aloud, a document, or a white page beside the dark app. 38 to 50 s          |
| Four screens to touch: sorting, scoring, a look back, a week                                                                          | Built from the ready parts. 47 to 67 s                                                              | Built from nothing, each with a look of its own. 71 to 88 s                      |
| “What is the first step for the new login?”                                                                                           | Issues with a date and a person, in the order of the work. 53 to 72 s                               | About the same twice, one issue with nothing but a deadline once. 48 to 57 s     |
| A handover for a colleague, a question in a channel                                                                                   | No skill opened, no difference                                                                      | No difference                                                                    |
| Nine small requests such as opening an issue, three bits of small talk                                                                | No skill opened. 6 to 22 s                                                                          | No difference                                                                    |
| Three questions to look into before deciding                                                                                          | Each split into directions that were followed side by side, and a document with sources. 4 to 6 min | One of them like that. One was answered from memory, without looking anything up |
| Three awkward websites (25 December): seats that are only a picture, a form that fails without a word, a library that wants a sign-in | All right at the first try. 39 to 85 s, with Helium (Low) 31 to 69 s                                | The same. 37 to 100 s, with Helium (Low) 40 to 66 s                              |

So the skills earn their place where work has several parts, and they cost time there: about twenty seconds in the first line. Where they changed nothing, nothing was read, except for the websites. There the skill was read every time and changed nothing, so that part of `operate` was taken out. The one line that had made a difference, to say exactly what a last step does before the user is asked about it, stands in the tool now. What is left of `operate`, on Windows programs, and `delegate` have not been compared yet. Two things that went wrong were no matter for a skill. Aibo asked back although the wish was clear, and once it only announced what it would do. The first is now a rule every conversation starts with, the second is caught by the app.

The results were compared by the model that wrote the skills, without knowing which was which. With so few runs a difference of a few seconds means nothing.

## Why it is built like this

- Skills written by people raised the share of tasks passed from 33.9 % to 50.5 % on average, over 87 tasks and 18 combinations of model and tool ([SkillsBench, 2602.12670](https://arxiv.org/abs/2602.12670)). That is why there are skills at all, and why each one has to prove itself here: an average says nothing about a single one.
- Reading them only when needed keeps the beginning of a conversation small. Greetings and small changes are most of a day, and they shouldn't pay for research.
- The model chooses. Rules that open a skill when a word appears in a sentence are wrong as soon as somebody talks like a person ([the principles](direction.md), 5).
