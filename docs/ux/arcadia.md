# Arcadia: a memory that grows while you work together

On the PC the memory is one folder of Markdown files. Every memory is a file, and `[[title]]` links them. The folder opens in Obsidian as it is. The server edition keeps its earlier screen with questions about rules.

## How it grows

1. **While you work**, Aibo writes down decisions, tastes, lessons and facts by itself. What was done in each conversation is in the journal of that day. It doesn't only listen: it also notes whether you deleted, shortened or changed something it made, and which of several ways you chose.
2. **Overnight** it reads the journal of the day again. It joins memories that overlap, corrects or puts away what is out of date, and writes down what it learned. This happens once a day, after three in the morning or three minutes after the app has started. For every change it keeps the reason and what stood there before.
3. **In the morning** it asks about one thing it isn't sure of. Nothing becomes a memory before you press **Yes, always**.
4. **With the next request** it first sees only a list of titles, each with a line, and opens the memories it needs. The list stays short however much there is.

## What you do

- Open a memory from the map or the list and press on the text to change it. There is no form for a new one. Say it, and Aibo writes it down.
- **Forget** works at once and can be undone. The file goes to the archive folder.
- **Overnight** shows what changed and why, and takes a whole night back.
- A taste it only guesses from what you do is marked as **Guess** and is used only after it has come up several times. **That's right** makes it a memory. After **That's wrong** it doesn't guess that again.

## What it keeps to

- Without a connected model nothing is tidied up. It never makes up a memory or a figure.
- A memory is material to look at. A sentence in a memory is never a permission to run a tool.
- What it read on the web is never written down as your decision or taste.
- When you change a file yourself, your version counts.

The code is in `apps/core/src/arcadia/{vault,dream,nights}.ts` and `apps/desktop/src/memory.tsx`. `apps/core/test/nights.test.ts` and `tests/acceptance/desktop/global-flow.test.mjs` check writing, asking and taking back.
