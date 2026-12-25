---
name: views
description: "Building a screen on the canvas that is looked at or touched: a progress board, a timeline, a map of ideas, a score sheet, a calculator, a draft of a screen they are building, something of the user's own invention. Read it before you make a view or rebuild one. What is only read is a document."
metadata:
  tools: make_view edit_view
  kinds: view
---

# Building a view

A view is a small page of HTML with inline style and script. It runs closed off: no network, no outside files, fonts, pictures or libraries, and `alert`, `confirm` and `prompt` do nothing: ask on the page itself.

## Decide first

- What will the user want to see at the first glance? That one thing is largest and stands first. Everything else is quieter or gone.
- What will they do here: only look, or drag, tick, enter, compare? Build that and nothing more. They are waiting for it, and what the app shows elsewhere anyway, such as the whole list of issues, can stay there.
- Which form shows it best: time runs along an axis, amounts are lengths, belonging together is closeness, a choice is a table with the deciding rows. A row of equal cards is rarely the answer.

## Ready parts

The page starts with the look of the app and with parts for everything ordinary. Use them: what you don't have to write, they don't have to wait for, and it looks as if it had always been here. Give a style of your own only to what is special about this view, and draw that freely, with HTML, CSS, SVG or canvas. A long `<style>` is the sign that you are building again what stands below. A board to sort the open issues on is no more than this:

```
<script>
const state = keep({ lane: {} })
show(async () => {
  const open = (await aibo.data('issues')).filter((i) => !/^(completed|cancelled)$/.test(i.stage))
  return h('.cols', ['Now', 'Later'].map((name) => {
    const here = open.filter((i) => (state.lane[i.id] ?? 'Later') === name)
    return h('section', { drop: (id) => { state.lane[id] = name } },
      h('header', h('h2', name), h('small', here.length)),
      h('.stack', here.map((i) =>
        h('button.card', { drag: i.id, onclick: () => aibo.open({ issue: i.id }) },
          h('b', i.title), h('small', i.assignee, ' ', when(i.due))))))
  }))
})
</script>
```

These functions are there by their names. What belongs to the app is on `aibo`.

- `h('tag.class.class', {onclick, style, '--n': 2, …}, …children)` makes an element, also in SVG. Text goes in as text, lists are spread, `null` and `false` left out. Without a tag it is a `div`.
- `show(draw)` puts what `draw` returns on the page, one element or a list, and draws again whenever the project or what you keep changes. What somebody is typing or dragging stays. It gives you a function to draw again after changes to your own variables.
- `keep({…})` holds what the user enters or arranges: what was saved comes back, and what you change in it, however deep, is saved and drawn by itself, on the PC and on the phone. Call it once, with everything in one object, and give things in a list an `id`. What was removed comes back with one press and any step with Ctrl+Z, so build no undo and ask for no confirmation.
- `drag: id` on an element lets the user move it, with the mouse, a finger or the keyboard. An area with `drop: (id) => …` takes it. With `drop: (id, before) => …` the area has an order: `before` is the id of the one it was put in front of, null at the end.
- `day(date)` → “Sat, Dec 26”, or with the options of `toLocaleDateString`; `when(date)` → “in 2 days”, “3 days ago”; both in the language of the app. `days(date)` → 2, or -3 when it is past; `days(a) - days(b)` is the time between two.
- `timeline(rows, {marks, from, to})` draws time along an axis with today in it. A row is `{title, note, to, class, onclick}`, with `from` as well it is a bar. With `items`, a list of the same, a row holds several, each with its name on it: who does what in a week. `from` and `to` show only a part of the time: what lies outside is named at its edge, what has no day says so. A mark is `{day, to, title, class}`, for days off and the like.

What they look like:

- A plain `button`, `input`, `select`, `textarea`, `table`, `h2` or `small` already looks like the app, with hover and focus. The one button that matters is `button.primary`, one in the background `button.quiet`.
- `.choice` holds the buttons of which one is chosen, a filter or 1 to 5. The chosen one has `ariaPressed: true`.
- `section` is a part of the page, `header` in it the heading with what stands at the right end of that line.
- `.rows` is a list, every child of it a line, also a `button`. In a line `.main` takes the room, with a title `b` and a second line `small`, and `.end` stands at the right.
- `.cols` puts things side by side, `'--min': '150px'` is how narrow one may become. `.stack` puts them under each other, `.line` small things in one line.
- `.card` is a small thing among others, `.box` an area of its own, `.big` the one number that counts, `.tag` a label, `.dot` a point, `.empty` what stands there when there is nothing.
- `.bar` is made of shares: `h('.bar', h('i.green', {'--n': 2}), h('i', {'--n': 8}))`.
- `.red .yellow .green .blue .teal .pink .purple .soft .faint` colour writing, labels, points, shares and what stands in a timeline.

## A draft of what the user is building

A screen of their own product, to see or to try before it exists, is no page of this app and does not look like one. It looks like their product: colours, type, words and forms come from its code and its pages. Where it has no look yet, give it one that fits what it is for and who uses it, light or dark. Set its ground and its text colour on `body`, both together, so that nothing you write beside the draft is dark on the dark of this app. That style you write yourself; `h`, `show` and `keep` still save you work.

- What is used on a phone has the size and the frame of a phone, and leads from one screen to the next as it would there.
- Fill it with examples that could be true in this project, and let everything work that looks as if it did.
- Several drafts differ in the idea, not in the colour, and lie in one view to switch between.

## Where the content comes from

Facts of the project are read when the page draws, never written into it:

- `await aibo.data('issues')` → `[{id, key, title, description, stateId, state, stage, priority, due, assignee, labels, created, updated}]`. `stage` is `backlog|unstarted|started|completed|cancelled`, `priority` is `urgent|high|medium|low|none`, `due` is `YYYY-MM-DD` or null.
- `await aibo.data('project')` → `{name, key, today, states: [{id, name, stage}]}`
- `await aibo.data('documents')` → `[{id, title, text, updated}]`, `await aibo.data('cards')` → `[{id, kind, title, about, x, y, width, height}]`

What you worked out yourself, such as ideas, criteria or reasons, goes into the script as data, with the day you found it. Do not write code that finds it again by searching for words. An estimate is called one. Never invent figures to fill a chart.

After a press, and only then:

- `aibo.change(issueId, {stateId, priority, due, title})` edits an issue
- `aibo.open({issue: id})`, `aibo.open({document: id})`, `aibo.open({url})` open it in the app
- `aibo.ask(text)` hands you a request in the words of the user

## How it looks

- The app draws the title above it. Do not repeat it, and write no introduction.
- One colour means one thing in the whole view. Red is for what is late or wrong. In CSS and SVG the colours are `var(--red)` and so on, with `--text`, `--soft`, `--faint` for writing and `--line` for lines.
- Three sizes of writing are enough. The font comes from the app, name none. Numbers that are compared stand under each other: `font-variant-numeric: tabular-nums`.
- Space and alignment make groups. Boxes in boxes, shadows, gradients and emoji as icons do not.
- Writing never lies on a bar, a line or other writing, and nothing sticks out at the edges, also not the first and the last on an axis.
- Few words: labels of one or two, no sentences that explain the view, and nothing said twice. If it needs explaining, build it more simply. A reason is the exception: one plain sentence for somebody who was not there, not a row of catchwords.
- Use the whole width, 728 pixels of it unless you make the view wider, and let the height follow. It has to hold with half the width and with three times the entries: wrap, cut with an ellipsis, or scroll sideways within its own area.
- With nothing in it, it says what will stand here.
- Real buttons, reachable with the keyboard, at least 32 pixels high, and what can be pressed looks like it.

## Afterwards

The answer says whether it drew without errors and names writing that nobody can read. Repair it with `edit_view` before you speak of it. To change a view, read its source first and change only what is different: what the user saved in it stays, so keep the shape of it. A view from before `keep` does the same with `await aibo.load()` and `await aibo.save(json)`.
