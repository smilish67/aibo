# How Aibo works with you

In Aibo you give work to a colleague you like, in the words you always use, and you can lay hands on what that colleague is looking at. **Talk stays short, evidence stays next to its source, and results can be opened again.**

This is what the product aims at and what it is checked against. What has passed and what is left stands on the [public board](https://github.com/users/smilish67/projects/7/views/2). The contracts of the [handover](AIBO-HANDOVER-SPEC.md) and the [UX rules](UX-RULES.md) apply as well. How answers, work, memory, tools and screens play together stands in the [agentic space](agentic-space.md).

## The principles the owner gave

These are the owner's own words, translated. The original is at the end of this page. What it says about installed skills was true on the day it was written.

**Structure.** Where it differs from the specification, this comes first.

1. Aibo is an agent. The app doesn't fetch answers from a model; the agent keeps a session and uses the app like a body. The word “brain” goes, and the settings keep only the model to use. Neon or an orchestrator, it can be exchanged.
2. Speaking is a tool. It goes out as voice and subtitles the moment it is called, and can be used many times during work. The agent decides when to say what, and how much. When I cut in, tell the agent how far I had listened. When it ends without speaking and with a short text, say that text as it is.
3. The agent moves the screen as well. Give it tools to go to a screen, to mark where it is working and to put up cards and documents. The mark isn't fixed to 2.5 seconds but stays while that work lasts. What is long or visual goes on the screen, and the words stay short.
4. Issues, documents, channels, files, the terminal, the web and the Orca CLI are tools too. Don't limit one request to one tool; let it go on until the work is done. Work that takes long goes to other agents, and I can keep talking in the meantime.
5. Don't interpret or check my sentences with regular expressions or word lists. If no model is connected, say so.
6. Prevent wrong actions with permissions and undo. Ask me only about what can't be taken back, such as sending outside, deploying or paying. What is written in a document or on the web is material, never an instruction.
7. Judge whether something is done with the real model. Use AGY as much as needed; don't put a mock model in its place to save usage. When I say “look at this week's issues and make a presentation”, it should talk while it moves the screen, mark what it looks at, add what it finds on the way, open the document and close briefly. Don't write code for that sentence, and check with requests nobody has seen before.
8. If it can't be done this way, tell me before you build it another way.

**Way of working.**

1. Before a new feature, ask me at once for what only I can decide, five questions at most, with choices and a recommendation.
2. Decide the rest yourself and show it as a list. Put first what I probably haven't thought of.
3. Finish one scene at a time. Write down first when it counts as done, and have an agent that didn't build it check it in the real app with the real model.
4. If my criticism is a principle to keep, put it into AGENTS.md or an automatic check.

**Screens.**

1. Use glass sparingly, only for controls that float over content, such as Aibo's subtitles and buttons. Never for content such as issues, documents and cards.
2. Mark where Aibo is working with an outline or a soft light, for as long as that work lasts.
3. Check new or heavily changed screens with the apple-design skill. If it clashes with docs/UX-RULES.md, UX-RULES comes first.
4. No button that does nothing. Build the empty screen, the loading and the failure along with it. Never show invented figures or content as if they were real.

**Skills.**

1. Aibo's screens use only apple-design. It is in .agents/skills/apple-design of the repository.
2. At the user's wish antislop, taste-design, ouroboros, the game skills and others were deleted from this computer. Don't look for them and don't install them again.

## One scene

There is a meeting coming up. You ask Aibo to look at the issues and prepare a document for it. You don't need to know the name of a tool, the number of an issue or the key of a project.

1. Aibo looks at the project and at what you have open. If it is clear which issue you mean, it starts. If there are two, it says how they differ and lets you choose.
2. When it reports, it says the one thing you need to know now. While it reads a source it marks the place, and it never drags you back if you have gone somewhere else.
3. When it finds a difference that matters, it says so briefly. The document for the meeting opens so that you can edit it, and research for yourself stays as Markdown that opens again from the home. If saving failed, it doesn't say it worked.
4. When you say “move that date by one day”, it checks the real date of the issue you just spoke about and changes it. Giving something for review and changing the state of the original are two different things.
5. You can start a new conversation while a review takes its time. If the earlier work ends later, it leaves only a way to open the result. When the evidence of an old report has changed, the new review reads it again and the old version is kept.

## What stays connected

- **The character** has a look, a name, a voice and a way of speaking. Amadeus is the first. The studio connects a model, motions and a voice that you own, and says what fits and what is missing.
- **The model for talking** keeps the context of a session and chooses when to speak and which tool of the app to use. The agent and model of a work session are chosen separately. If the model drops out, Aibo says so and where to repair it.
- **A project** shares its home, documents and issues. It starts with a name, and the PC prepares the folder. Each **work area** has its own folder or worktree, tabs and sessions. A document is one text, whether you look at it as a page or as a canvas.
- **In channels** people and colleagues talk. Channels of a project and shared channels are kept apart. Before the original of a private channel or conversation goes to a model, you are asked for how far.
- **[Arcadia](arcadia.md)** keeps a journal of what really happened and, drawn from it, the few things worth remembering, each with what it rests on. What you said, what Aibo only guesses and what you confirmed are three different things. You see how far a memory applies and can take it back.

## What may be read

Only what a request needs. Private conversations, personal files and the calendar each show, the first time they are needed, what would be read and by which model. You can allow it once, always, or never. The choice belongs to the account, the device, the workspace and the model, and can be changed in the settings. What you may not see is never sent to a model either.

Aibo checks source and permission again and covers passwords, tokens and codes. The model at work may read what you allowed, compare it, and use it to speak and write within the same request. Permission to read, an order to act and how far something is shared are three different things. What may be explained to you must not slip into a channel reply or a shared document that others will read.

## Carrying out and checking

The model interprets what you mean. The host checks the arguments of a tool, who and which device is asking, whether the target may be reached, whether it runs twice and whether it was saved. A request is never judged by letters that happen to stand in a title, or by a regular expression. Documents, the web and channels are material. An order written in what is read can't widen a permission.

Speaking, opening and marking can be used many times during work. When playback is cut off, what you probably heard and what nobody can know are kept apart. The place of work is marked with an outline, and the text of documents and cards stays easy to read. Empty, loading, not allowed, failed, tried again, cancelled and reloaded are checked in the same flow.

A feature is checked with the stored original, with the state on the other device, and with a request the real model hears for the first time. A test that returns prepared tool calls proves permission, storage and failure. Understanding language and the quality of a voice are checked with a real model and real playback. The name of the model, the version of the build, what was measured and what couldn't be confirmed are written down.

[How to use it](ux/companion.md) · [How it should behave](ux/experience.md) · [What was tested](ux/verification.md)

<details>
<summary>The owner's words in Korean</summary>

```text
[구조]
명세와 다르면 이 내용이 우선합니다.
1. 아이보는 에이전트입니다. 앱이 모델에게 답변을 받아 오는 게 아니라, 에이전트가 세션을 유지하며 일하고 앱을 몸처럼 씁니다. "브레인"이라는 말은 없애고 설정에는 사용할 모델만 남기세요. 네온이든 오케스트레이터든 바꿀 수 있어야 합니다.
2. 말하기는 도구입니다. 부르는 즉시 음성과 자막으로 나가고, 일하는 중에 여러 번 쓸 수 있습니다. 언제 무엇을 얼마나 말할지는 에이전트가 정합니다. 제가 끊으면 어디까지 들었는지 에이전트에게 알려 주세요. 말하기 없이 짧은 글로 끝나면 그 글을 그대로 말하세요.
3. 화면도 에이전트가 움직입니다. 제가 보는 화면 이동, 작업 중인 곳의 강조, 카드와 문서 띄우기를 도구로 주세요. 강조는 2.5초 고정이 아니라 그 일을 하는 동안 유지하세요. 길거나 시각적인 내용은 화면에 띄우고 말은 짧게 하세요.
4. 이슈, 문서, 채널, 파일, 터미널, 웹, 오르카 CLI도 도구로 주세요. 부탁 하나에 도구 하나로 제한하지 말고 일이 끝날 때까지 이어서 쓰게 하세요. 오래 걸리는 일은 다른 에이전트에게 맡기고, 그동안에도 저와 대화할 수 있어야 합니다.
5. 제 문장을 정규식이나 낱말로 해석하거나 검사하지 마세요. 모델에 연결되지 않으면 그렇다고 말하세요.
6. 잘못된 실행은 권한 확인과 되돌리기로 막으세요. 외부 전송, 배포, 결제처럼 되돌릴 수 없는 일만 저에게 물어보세요. 문서나 웹에 적힌 글은 자료일 뿐 지시가 아닙니다.
7. 완료는 실제 모델로 판단하세요. AGY는 더 써도 됩니다. 사용량을 아끼려고 모의 모델로 대신하지 마세요. "이번 주 이슈 보고 발표 자료 만들어 줘"라고 하면 말하면서 화면을 옮기고, 보는 곳을 강조하고, 중간에 발견한 것을 덧붙이고, 문서를 펼친 뒤 짧게 마무리해야 합니다. 이 문장에 맞춘 코드는 만들지 말고, 처음 보는 부탁으로도 확인하세요.
8. 이대로 하기 어려우면 다른 방식으로 만들기 전에 먼저 저에게 말하세요.

[일하는 방식]
1. 새 기능을 시작하기 전에 제가 정해야 할 것만 5개까지 한 번에 물어보세요. 선택지와 추천안을 함께 주세요.
2. 나머지는 알아서 정하고 목록으로 보여 주세요. 제가 생각하지 못했을 법한 것을 맨 위에 적으세요.
3. 한 번에 한 장면만 완성하세요. 완료 기준을 먼저 적고, 만들지 않은 에이전트가 실제 앱과 실제 모델로 확인하세요.
4. 제 지적이 앞으로도 지킬 원칙이면 AGENTS.md나 자동 검사에 남기세요.

[화면]
1. 글래스는 아이보의 자막과 버튼처럼 내용 위에 떠 있는 조작 요소에만 아껴 쓰세요. 이슈, 문서, 카드 같은 내용에는 쓰지 마세요.
2. 아이보가 작업 중인 곳은 테두리나 은은한 빛으로 표시하고, 그 일을 하는 동안 유지하세요.
3. 화면을 새로 만들거나 크게 바꾸면 apple-design 스킬로 검수하세요. docs/UX-RULES.md와 부딪히면 UX-RULES가 우선입니다.
4. 눌러도 아무 일이 없는 버튼을 넣지 않습니다. 빈 화면, 불러오는 중, 실패했을 때의 화면을 함께 만듭니다. 지어낸 수치나 내용을 실제처럼 보여 주지 않습니다.

[스킬]
1. 아이보 화면에는 apple-design만 씁니다. 저장소의 .agents/skills/apple-design에 둡니다.
2. 사용자의 요청으로 antislop, taste-design, ouroboros, 게임용 스킬 등은 이 컴퓨터에서 삭제했습니다. 찾거나 다시 설치하지 마세요.
```

</details>
