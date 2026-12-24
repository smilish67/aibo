import assert from 'node:assert/strict'
import { test } from 'node:test'
import { written, type Paper } from '../src/assistant/written.ts'

function listen() {
  const heard: { papers: (Paper & { text: string; whole?: boolean })[]; said: string } = {
    papers: [],
    said: ''
  }
  const reader = written({
    begin: (paper) => heard.papers.push({ ...paper, text: '' }),
    more: (text) => (heard.papers.at(-1)!.text += text),
    end: (whole) => (heard.papers.at(-1)!.whole = whole),
    said: (text) => (heard.said += text)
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
