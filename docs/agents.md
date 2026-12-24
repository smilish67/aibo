# Which agent is Aibo

Aibo is an agent that keeps a session and uses the app like a body. Which agent that is can be exchanged. Its character, its memory, its skills, its tools and what it may do stay the same.

## One scene

You have worked with one agent for weeks. In the afternoon Aibo says that its allowance is used up and will be free again at nine. You open the settings of Aibo and choose the other agent on your PC. It greets you as the same character, knows what was decided on Tuesday, opens the same issue when you say “that thing with the login”, and asks before it pushes, just as before.

**It counts as done when**

1. the same request, sent to each kind of agent, uses the same tools and leaves the same things behind;
2. what can't be taken back is asked about in the same words, whichever agent wants to do it, and is not done after a no;
3. the settings, sessions and conversations of the agent you use yourself are not changed;
4. no other part of the app knows which agent it is.

## What there is today

|                                            | AGY on a PC              | Codex on a PC                          | A model on a server          |
| ------------------------------------------ | ------------------------ | -------------------------------------- | ---------------------------- |
| How it is connected                        | ACP, one lasting session | `codex app-server`, one lasting thread | chat completions, over HTTPS |
| Which model                                | Gemini Helium, or yours  | The one Codex takes, or yours          | The one the operator names   |
| Works in the folder, searches the web      | yes                      | yes                                    | no                           |
| Tools ready from the first word            | the 15 used most         | all                                    | all                          |
| Looks at pictures                          | yes                      | yes                                    | no                           |
| Looks at PDF pages                         | yes                      | reads the text                         | reads the text               |
| Sessions, research and hands on the screen | yes                      | yes                                    | no                           |
| Makes things while you go on talking       | splits off from the talk | is told the talk, and begins there     | splits off from the talk     |

A new PC takes AGY when it is there and Codex when only that is. The choice stands in the settings of Aibo, on the PC and on the phone. With AGY the model is Gemini Helium (High) unless you choose another, and a chosen one stays. The agents that work in sessions of their own are chosen separately, and there it can be any of those you have installed.

## Which model, and how much effort

That is your choice, and it can change any day. Nothing in the app counts on one of them. Each did all three of these requests. What differs is how long the thing itself takes, much more than how soon Aibo answers. Seconds after the words, one try each on 25 December 2026 with AGY 1.6.4 and Codex 0.180.0:

| Model and effort         | First word | Two fields of an issue | A page, changed while it was written | A score sheet | How it came out                                         |
| ------------------------ | ---------- | ---------------------- | ------------------------------------ | ------------- | ------------------------------------------------------- |
| Gemini Helium (Low)      | 2.7        | 5.1                    | 9.8                                  | 17.6          | Right, but it filled in scores that were to stay empty  |
| Gemini Helium (Medium)   | 3.3        | 5.8                    | 13.9                                 | 30.8          | Right                                                   |
| Gemini Helium (High)     | 3.4        | 6.2                    | 24.4                                 | 52.4          | Right. It is what a new PC takes                        |
| Gemini Hydrogen (Medium) | 3.2        | 5.8                    | 16.3                                 | 24.2          | Right                                                   |
| Gemini Neon (Medium)     | 4.8        | 9.9                    | 32.0                                 | 57.1          | Right                                                   |
| Gemini Carbon (Medium)   | 5.6        | 10.9                   | 115.3                                | 188.2         | Right, but it takes minutes for what the others do soon |
| Codex, as it comes       | 2.4        | 8.1                    | 26.2                                 | 36.3          | Right                                                   |

For talk, issues and short pages a small model with little effort is enough. It is quicker to add something nobody asked for. One try each says which way it goes, not how long it will take on your PC.

## How they are found

| Where        | Where the app looks                                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Windows      | The folders the installers of AGY and Codex use, WinGet and npm, `.local\bin` and `.opencode\bin` of your home, and PATH |
| WSL          | Every distribution: the usual folders of Linux, your own, and Codex under nvm, fnm, Volta, npm or Bun                    |
| Linux, macOS | `.local/bin` and `.opencode/bin` of your home, and PATH                                                                  |

One that is installed while the app is open is found with **Look again**, or when you come back to the window while none is connected or the settings show the agents. The first one that was found stays Aibo: one installed later doesn't take its place unasked. One that updated itself is still found. When the chosen one is gone, the choice stays, the app says that it can't find it, and you choose another.

## When it can't answer

What the app has to say then, it says in Aibo's place: beside Aibo, written and spoken in the language of its voice.

| What happened                           | What is said, and where it leads on a PC               |
| --------------------------------------- | ------------------------------------------------------ |
| No agent is connected                   | That it can't answer yet. **Connect an agent**         |
| The allowance is used up                | Until when, if that is known. **Choose a model**       |
| The login is lost                       | That you have to log in. **See how to log in**         |
| The agent is gone                       | That it isn't on this PC any more. **Choose an agent** |
| The model isn't available               | That it has to be another. **Choose a model**          |
| The connection broke, or no answer came | That it stopped. Say it again                          |

On a server there is nothing for you to choose, so it names whoever runs the server.

## How it is divided

`apps/core/src/agents/` knows agents and nothing about the app. `way.ts` says what the rest of the app gets to see: what the agent says, what it is doing, whether it may, what a turn cost. Each kind has a file that translates into that.

| File          | What is in it                                                                                                   |
| ------------- | --------------------------------------------------------------------------------------------------------------- |
| `session.ts`  | A conversation with any of them: one thing after the other, interrupting, silence, starting again after a break |
| `agy.ts`      | The connection to AGY                                                                                           |
| `codex.ts`    | The connection to Codex                                                                                         |
| `endpoint.ts` | The connection to the model of a server, with the rounds of tools an agent would do by itself                   |
| `gate.ts`     | Has AGY ask the app before every command                                                                        |
| `commands.ts` | Whether a command may run, for agents that work in a folder                                                     |
| `shell.ts`    | Reads a line of commands the way each shell would take it                                                       |
| `choice.ts`   | Which one was chosen, whether it would work, and single questions such as those of a night                      |

**Tools reach them all in the same way.** The app has one address for its tools, and every session gets a key of its own for it. AGY and Codex connect to it as an MCP server. The connection to a server's model calls the same functions directly.

**The app asks, and not the agent.** Before any command the agent has to ask the app. The app lets it run or, when it is one of those that can't be taken back, such as a push, asks you first. What an agent's own settings allow doesn't count here, since you gave that permission for your own work with it and not to Aibo. The app reads the line the way a shell would, with the names set in it and the folder it stands in by then. A push counts behind a wrapper or in the middle of a loop as well, and one that a commit message only mentions doesn't. Deleting a folder of the project by its name is everyday work. Deleting anything outside of it asks, and so does a line that nobody can read. AGY gets a hook for this that exists only in the session of Aibo, Codex a home of its own with nothing in it but a link to your sign-in.

**What only one of them does stays in its file.** AGY can have a tool ready without looking it up first, so its connection puts a mark on the ones used most. It also writes two remarks of its own into the arguments of every other tool. The connection names them, and the app takes them out before the tool runs. Until it did, a page of 20,000 letters was refused for one word too many, and AGY wrote all of it again. The others don't need it and never see it. Nothing in a skill or a tool speaks of it.

**Whoever makes something comes out of the talk.** The [agentic space](agentic-space.md) says why there are two. An agent whose conversation can split says so (`split`), and the second one knows all that was said, with tools and rules of its own. AGY does it with `session/fork`, a server's model with a copy of the messages. Codex keeps the talk with Aibo in memory only and can't split that. There a new conversation begins, and is handed the talk as text.

**Nobody has to be quick for the sake of an agent.** When Aibo asks you something, you may think it over for an hour. AGY gives up on a tool after three minutes, whatever it is told in the meantime. Its connection says so (`waits`), and shortly before that the app tells it that the step goes on and that it may end its turn. As soon as you have answered, it hears what you said and what was done, and goes on from there.

## Adding one

1. Write down what it does when it speaks, uses a tool, wants to run something, is interrupted, ends its turn too early, has no allowance left and has lost its sign-in. Try it, don't guess.
2. Write its file. It has to fill in `Way` in `way.ts`, and that is all the app will ask of it.
3. Add it to the list in `session.ts` and to the choices in `choice.ts`.
4. Give it a stand-in in `apps/core/test/` that speaks its language, and add it to `both-agents.test.ts`. The same requests have to come out the same.
5. Try the scene above with the real one, in a folder made for it, and the steps that can't be taken back with a repository that belongs to nobody.

## What it doesn't do

- It never uses the sign-in of an agent you use yourself for a server that serves others. For Codex, OpenAI says that a local or open-source application may go on using it, recommends Sign in with ChatGPT for the time to come, and that it “has never been permitted for commercial or hosted services” ([app server](https://learn.chatgpt.com/docs/app-server), read on 24 December 2026).
- It changes no settings of yours. In the home that Aibo keeps for Codex there is a link to the sign-in and never a copy, because a copy would sign the other one out.
- When you exchange the agent, the new one doesn't know the words of the running conversation, only the last exchanges the app hands it, the memory and the journal.

## How it is checked

- `apps/core/test/both-agents.test.ts` sends the same requests to stand-ins that speak the language of each agent. `agent-codex.test.ts`, `agent-session.test.ts` and `endpoint.test.ts` are about what is special to each.
- Real ones were tried in December 2026. AGY 1.6.3 is what Aibo was built with. Codex 0.180.0 worked as Aibo at the first try: a greeting after 4 seconds, an issue opened after 8, and a bug sorted out with two calls after 16. Each was done once. A push it was refused did not happen, and it said so.
- Codex in WSL was Aibo in the app on Windows, too: ready after 3 seconds, a greeting after 8, an issue made and opened after 15.
- Not tried yet: a picture handed to Codex, an allowance of Codex that runs out in the middle of work, and a server with a large model from outside.
