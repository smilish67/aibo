---
name: views
description: "Building a screen on the canvas that is looked at or touched: a progress board, a timeline, a map of ideas, a score sheet, a calculator, something of the user's own invention. Read it before make_view and before you rebuild a view. What is only read is a document."
metadata:
  tools: make_view edit_view
---

# Building a view

A view is a small page of HTML with inline style and script. It runs closed off: no network, no outside files, fonts, pictures or libraries.

## Decide first

- What will the user want to see at the first glance? That one thing is largest and stands first. Everything else is quieter or gone.
- What will they do here: only look, or drag, tick, enter, compare? Build that and nothing more. They are waiting for it, and what the app shows elsewhere anyway, such as the whole list of issues, can stay there.
- Which form shows it best: time runs along an axis, amounts are lengths, belonging together is closeness, a choice is a table with the deciding rows. A row of equal cards is rarely the answer.

## Ready parts

The page starts with the look of the app and with parts for everything ordinary. Use them: what you don't have to write, they don't have to wait for, and it looks as if it had always been here. What the idea needs beyond that you draw yourself, freely, with HTML, CSS, SVG or canvas.

```html
<script>
  const { h, show, day, days, when, timeline } = aibo
  show(async () => {
    const late = (await aibo.data('issues')).filter((i) => i.stage !== 'completed' && days(i.due) < 0)
    return h(
      'section',
      h('header', h('h2', 'Late'), h('small', late.length)),
      h(
        '.rows',
        late.map((i) =>
          h(
            'button',
            { onclick: () => aibo.open({ issue: i.id }) },
            h('.main', h('b', i.title), h('small', i.assignee)),
            h('span.end.red', when(i.due))
          )
        )
      )
    )
  })
</script>
```

- `h('tag.class.class', {onclick, style, '--n': 2, …}, …children)` makes an element, also in SVG. Text goes in as text. Lists are spread, `null` and `false` left out. Without a tag it is a `div`.
- `show(draw)` puts what `draw` returns on the page, one element or a list, and draws again whenever the project changes. It gives you a function to draw again after your own changes. What somebody is typing stays.
- `day(date)` → “Sat, Dec 26”, `when(date)` → “in 2 days” or “3 days ago”, both in the language of the app. `days(date)` → 2, or -3 when it is past.
- `timeline(rows, {marks})` draws time along an axis with today in it. A row is `{title, note, to, class, onclick}`, with `from` as well it is a bar. A mark is `{day, to, title, class}`, for days off and the like. Give the rows in the order they should stand in.

| Class                                                                        | What it is                                                                                                                                    |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `section`, `header`                                                          | A part of the page, and its heading with what stands at the right end of that line                                                            |
| `.rows`                                                                      | A list. Every child is a line, also a `button`. In it `.main` takes the room, with a title `b` and a second line `small`; `.end` stands right |
| `.cols` `.line`                                                              | Columns, or small things in a line. Both wrap                                                                                                 |
| `.big` `.tag` `.dot`                                                         | The one number that counts, a label, a point                                                                                                  |
| `.bar`                                                                       | A bar made of shares: `h('.bar', h('i.green', {'--n': 2}), h('i', {'--n': 8}))`                                                               |
| `.box` `.empty` `button.primary`                                             | An area of its own, what stands there when there is nothing, the one button that matters                                                      |
| `.red` `.yellow` `.green` `.blue` `.teal` `.pink` `.purple` `.soft` `.faint` | The colour of writing, label, point or share                                                                                                  |

## Where the content comes from

Facts of the project are read when the page draws, never written into it:

- `await aibo.data('issues')` → `[{id, key, title, description, stateId, state, stage, priority, due, assignee, labels, created, updated}]`. `stage` is `backlog|unstarted|started|completed|cancelled`, `priority` is `urgent|high|medium|low|none`, `due` is `YYYY-MM-DD` or null.
- `await aibo.data('project')` → `{name, key, today, states: [{id, name, stage}]}`
- `await aibo.data('documents')` → `[{id, title, text, updated}]`, `await aibo.data('cards')` → `[{id, kind, title, about, x, y, width, height}]`

What you worked out yourself (ideas, criteria, why something is stuck) goes into the script as data, with the day you found it. Do not write code that finds it again by searching for words. An estimate is called one. Never invent figures to fill a chart.

What the user enters or arranges is kept with `await aibo.save(json)` and comes back with `await aibo.load()`, which is null the first time.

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
- Few words: labels of one or two, no sentences that explain the view. If it needs explaining, build it more simply.
- Use the whole width and let the height follow. It has to hold with half the width and with three times the entries: wrap, cut with an ellipsis, or scroll sideways within its own area.
- With nothing in it, it says what will stand here.
- Real buttons, reachable with the keyboard, at least 32 pixels high, and what can be pressed looks like it. What is dragged also works without dragging.

## Afterwards

The answer says whether it drew without errors and names writing that nobody can read. Repair it with `edit_view` before you speak of it. To change a view, read its source first and change only what is different: what the user saved in it stays, so keep the shape of what you save.
