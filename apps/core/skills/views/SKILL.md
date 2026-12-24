---
name: views
description: "Building a screen on the canvas that is looked at or touched: a progress board, a timeline, a map of ideas, a score sheet, a calculator, something of the user's own invention. Read it before make_view and before you rebuild a view. What is only read is a document."
metadata:
  tools: make_view edit_view
---

# Building a view

A view is a small page of HTML with inline style and script. It runs closed off: no network, no outside files, fonts, pictures or libraries. Draw with HTML, CSS, SVG or canvas.

## Decide first

- What will the user want to see at the first glance? That one thing is largest and stands first. Everything else is quieter or gone.
- What will they do here: only look, or drag, tick, enter, compare? Build that and nothing more. They are waiting for it, and what the app shows elsewhere anyway, such as the whole list of issues, can stay there.
- Which form shows it best: time runs along an axis, amounts are lengths, belonging together is closeness, a choice is a table with the deciding rows. A row of equal cards is rarely the answer.

## Where the content comes from

Facts of the project are read when the page draws, never written into it:

- `await aibo.data('issues')` → `[{id, key, title, description, stateId, state, stage, priority, due, assignee, labels, created, updated}]`. `stage` is `backlog|unstarted|started|completed|cancelled`, `priority` is `urgent|high|medium|low|none`, `due` is `YYYY-MM-DD` or null.
- `await aibo.data('project')` → `{name, key, today, states: [{id, name, stage}]}`. Take today from here.
- `await aibo.data('documents')` → `[{id, title, text, updated}]`, `await aibo.data('cards')` → `[{id, kind, title, about, x, y, width, height}]`.
- `aibo.onchange(draw)` runs when any of it changes. Read and draw again.

What you worked out yourself (ideas, criteria, estimates) goes into the script as data, and an estimate is called one. Never invent figures to fill a chart.

What the user enters or arranges is kept with `await aibo.save(json)` and comes back with `await aibo.load()`, which is null the first time.

After a press, and only then:

- `aibo.change(issueId, {stateId, priority, due, title})` edits an issue
- `aibo.open({issue: id})`, `aibo.open({document: id})`, `aibo.open({url})` open it in the app
- `aibo.ask(text)` hands you a request in the words of the user

## How it looks

It lies on the dark canvas of the app and should look as if it had always been part of it.

- The app draws the title above it. Do not repeat it, and write no introduction.
- Colours: `--text`, `--soft`, `--faint` for writing, `--panel` and `--line` for areas and lines, `--blue --green --yellow --red --pink --teal --purple` for meaning. One colour means one thing in the whole view. Red is for what is late or wrong.
- Three sizes of writing are enough. The font comes from the app, name none. Numbers that are compared stand under each other: `font-variant-numeric: tabular-nums`.
- Writing never lies on a bar, a line or other writing, and nothing sticks out at the edges, also not the first and the last on an axis.
- Space and alignment make groups. Boxes in boxes, shadows, gradients and emoji as icons do not.
- Few words: labels of one or two, no sentences that explain the view. If it needs explaining, build it more simply.
- Use the whole width and let the height follow. It has to hold with half the width and with three times the entries: wrap, cut with an ellipsis, or scroll sideways within its own area.
- With nothing in it, it says what will stand here.
- Real buttons, reachable with the keyboard, at least 32 pixels high, and what can be pressed looks like it. What is dragged also works without dragging.
- Dates and numbers in the form of the app's language: `toLocaleDateString(document.documentElement.lang)`.
- Text from data goes in with `textContent`.

## Afterwards

The answer says whether it drew without errors. Repair it with `edit_view` before you speak of it. To change a view, read its source first and change only what is different: what the user saved in it stays, so keep the shape of what you save.
