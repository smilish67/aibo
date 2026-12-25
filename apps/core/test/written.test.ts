import assert from 'node:assert/strict'
import { test } from 'node:test'
import { written, type Paper } from '../src/assistant/written.ts'

function listen() {
  const heard: { papers: (Paper & { text: string; whole?: boolean })[]; said: string; by: string[] } = {
    papers: [],
    said: '',
    by: []
  }
  const reader = written({
    begin: (paper) => heard.papers.push({ ...paper, text: '' }),
    more: (text) => (heard.papers.at(-1)!.text += text),
    end: (whole) => (heard.papers.at(-1)!.whole = whole),
    said: (text) => (heard.said += text),
    by: (names) => heard.by.push(names)
  })
  return { heard, reader }
}
const source =
  'Here it comes…\n<document title="Handing over the payments">\n# What is left\n\n| a | b |\n|---|---|\n| x < y | </docu |\n</document>\nIt is ready.'

test('what is written and what is said are told apart, however the pieces fall', () => {
  for (const size of [1, 2, 3, 7, 50, source.length]) {
    const { heard, reader } = listen()
    for (let i = 0; i < source.length; i += size) reader.push(source.slice(i, i + size))
    reader.end()
    assert.deepEqual(heard.papers, [
      {
        kind: 'document',
        title: 'Handing over the payments',
        text: '# What is left\n\n| a | b |\n|---|---|\n| x < y | </docu |\n',
        whole: true
      }
    ])
    assert.equal(heard.said, 'Here it comes…\n\nIt is ready.')
  }
})

test('it can be watched while it is written: nothing waits for the end', () => {
  const { heard, reader } = listen()
  reader.push('<document title="Plan">First li')
  assert.equal(heard.papers[0].text, 'First li')
  reader.push('ne.\nSecond')
  assert.equal(heard.papers[0].text, 'First line.\nSecond')
  assert.equal(heard.papers[0].whole, undefined)
})

test('a view keeps its page as it is, and says how wide it wants to be', () => {
  const { heard, reader } = listen()
  const page = '<style>p{color:red}</style><p title="view">a</p><script>if (a<b) go()</script>'
  reader.push(`<view title='Who does "what"' width="820">${page}</view>`)
  reader.end()
  assert.deepEqual(heard.papers, [
    { kind: 'view', title: 'Who does "what"', width: 820, text: page, whole: true }
  ])
  assert.equal(heard.said, '')
})

test('what breaks off is told as not whole, and a mark that never became one is said', () => {
  const broken = listen()
  broken.reader.push('<document title="Plan">Only the beg')
  broken.reader.end()
  assert.equal(broken.heard.papers[0].text, 'Only the beg')
  assert.equal(broken.heard.papers[0].whole, false)

  const words = listen()
  words.reader.push('Three is <vie')
  assert.equal(words.heard.said, 'Three is ')
  words.reader.push('wed> as few')
  words.reader.end()
  assert.equal(words.heard.said, 'Three is <viewed> as few')
})

test('L1: words about such marks are words, and nothing after them is lost or held back', () => {
  for (const words of [
    'In SVG the <view> element names a part of a drawing. You link to it.',
    'A <document> is what they call it, and a <sketch> comes before it.',
    'Write <by> or <view title> and go on, then <viewBox="0 0 1 1"> as well.',
    'It is 3 <  4, and <documents> are many. a<b>c</b>'
  ])
    for (const size of [1, 4, words.length]) {
      const { heard, reader } = listen()
      for (let i = 0; i < words.length; i += size) reader.push(words.slice(i, i + size))
      assert.equal(heard.said, words, 'nothing waits for the end')
      reader.end()
      assert.deepEqual([heard.said, heard.papers], [words, []])
    }
  // One whose name was forgotten stands on a line of its own.
  const { heard, reader } = listen()
  for (const piece of ['Here it is.\n<docu', 'ment>', '\n# Plan\n</document>']) reader.push(piece)
  assert.deepEqual(heard.papers, [{ kind: 'document', title: '', text: '# Plan\n', whole: true }])
})

test('L1: a model that goes on thinking in its answer neither begins anything by it nor names anything', () => {
  // One wrote a view, thought about its marks where its last words belong, and wrote the view again.
  const thoughts = [
    '',
    'It is ready.',
    'Wait, how do I end? `Write what shaped it as <by>m1 c1</by>, with nothing between if none did.`',
    '- The mark: `<view title="Week" width="840">` is fine.',
    'Now the `<view>`, my last words and `<by></by>`.'
  ].join('\n')
  const view = (text: string) => `<view title="Week" width="840">\n<p>${text}</p>\n</view>`
  const source = `${view('first')}${thoughts}${view('second')}\nThere it is.\n<by>m2</by>`
  for (const size of [1, 7, source.length]) {
    const { heard, reader } = listen()
    for (let i = 0; i < source.length; i += size) reader.push(source.slice(i, i + size))
    reader.end()
    assert.deepEqual(
      heard.papers.map(({ text, whole }) => [text, whole]),
      [
        ['<p>first</p>\n', true],
        ['<p>second</p>\n', true]
      ]
    )
    assert.deepEqual([heard.said, heard.by], [thoughts + '\nThere it is.\n', ['m2']])
  }
})

test('L1: the example of a mark, as the rules show it, is no paper', () => {
  const example =
    '<document title="…">\nMarkdown, without the title\n</document>\n<view title="..." width="760">\nthe page\n</view>\n'
  for (const size of [1, 4, 400]) {
    const { heard, reader } = listen()
    const text = 'I write it between two marks:\n' + example + '<document title="Plan">Do it.</document>'
    for (let i = 0; i < text.length; i += size) reader.push(text.slice(i, i + size))
    reader.end()
    assert.deepEqual(heard.papers, [{ kind: 'document', title: 'Plan', text: 'Do it.', whole: true }])
  }
})

test('a document about prompts keeps the marks that stand in its examples', () => {
  const text =
    '# Prompt\n\nClose it with `</document>`.\n\n```xml\n<document>\n{{TEXT}}\n</document>\n```\n\nDone.\n'
  // Somebody forgot to end the code. The end mark is still the end.
  for (const body of [text, '# Prompt\n\n```sh\nls\n'])
    for (const size of [1, 3, 400]) {
      const { heard, reader } = listen()
      const source = `<sketch title="Prompt"># \`<view>\` and <view> in SVG\n</sketch><document title="Prompt">${body}</document>\n<by>m1</by>There.`
      for (let i = 0; i < source.length; i += size) reader.push(source.slice(i, i + size))
      reader.end()
      assert.deepEqual(
        heard.papers.map(({ text, whole }) => [text, whole]),
        [
          ['# `<view>` and <view> in SVG\n', true],
          [body, true]
        ]
      )
      assert.equal(heard.said, '\nThere.')
    }
})

test('the names of what shaped it are never said, even when their end is missing', () => {
  for (const end of ['</by>', '</b', '']) {
    const { heard, reader } = listen()
    reader.push('It is ready.\n<by>m1, c2' + end)
    reader.end()
    assert.equal(heard.said, 'It is ready.\n')
  }
})

test('a sketch ends where the real one begins', () => {
  for (const between of ['</sketch>\n', '']) {
    const source = `<sketch title="Plan"># What for${between}<document title="Plan">All of it</document>`
    for (const size of [1, 5, source.length]) {
      const { heard, reader } = listen()
      for (let i = 0; i < source.length; i += size) reader.push(source.slice(i, i + size))
      reader.end()
      assert.deepEqual(
        heard.papers.map(({ kind, text }) => [kind, text]),
        [
          ['sketch', '# What for'],
          ['document', 'All of it']
        ]
      )
      assert.equal(heard.papers[1].whole, true)
    }
  }
})
