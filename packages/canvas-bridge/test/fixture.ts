import '@aibo/words/test/page'
import { mountBoard, type BoardHandle, type BoardOptions } from '@aibo/canvas-bridge'
import { CanvasToAiboEvent, type BoardCard } from '@aibo/protocol'
const projectId = 'sample'
const cards: BoardCard[] = [
  {
    projectId,
    id: 'alpha',
    cardType: 'material',
    x: 60,
    y: 80,
    payload: { title: '조사 노트', summary: '첫 번째 자료' }
  },
  {
    projectId,
    id: 'beta',
    cardType: 'material',
    x: 380,
    y: 80,
    payload: { title: '분석 보고서', text: '두 번째 자료' }
  },
  {
    projectId,
    id: 'issue',
    cardType: 'live_ref',
    x: 60,
    y: 300,
    payload: { title: 'DR-24', refType: 'issue', refId: 'issue-1', status: 'started' }
  },
  {
    projectId,
    id: 'session',
    cardType: 'anchor',
    x: 380,
    y: 300,
    payload: { title: '비용 분석', anchorId: 'run', colorAccent: '#bc97ff', status: 'completed' }
  },
  {
    projectId,
    id: 'result',
    cardType: 'artifact',
    x: 1140,
    y: 840,
    payload: { title: '비용 워치독', manifest: { name: '비용 워치독' } }
  }
]

const events: CanvasToAiboEvent[] = []
const changes: BoardCard[][] = []
const highlights: (string | null)[] = []
const opened: BoardCard[] = []
const closed: string[] = []
const links: unknown[] = []
const entered: string[] = []
const blanks: { x: number; y: number }[] = []
let moves = 0
let board: BoardHandle
async function start(options: Partial<BoardOptions> = {}) {
  board?.destroy()
  for (const list of [events, changes, highlights, opened, closed, links, entered, blanks])
    list.length = 0
  moves = 0
  board = await mountBoard(document.querySelector('main')!, {
    projectId,
    cards,
    emit: (e) => events.push(CanvasToAiboEvent.parse(e)),
    onChange: (c) => changes.push(c),
    onOpen: (c) => opened.push(c),
    // Only what is made out of a card needs to say which card.
    onLink: (link, card) => links.push(link.kind === 'lift' ? { ...link, card: card.id } : link),
    onCloseTabs: (id) => closed.push(id),
    onHighlight: (id) => highlights.push(id),
    onEnter: (c) => {
      entered.push(c.id)
      board.enter(c.id)
    },
    onMove: () => moves++,
    onBlank: (at) => blanks.push(at),
    ...options
  })
}
const fixture = {
  start,
  cards,
  events,
  changes,
  highlights,
  opened,
  closed,
  links,
  entered,
  blanks,
  get moves() {
    return moves
  },
  get board() {
    return board
  }
}
declare global {
  interface Window {
    fixture: typeof fixture
  }
}
window.fixture = fixture
