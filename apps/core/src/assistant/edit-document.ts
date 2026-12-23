import { randomUUID } from 'node:crypto'
import { toUSVString } from 'node:util'
import { Worker, parentPort, workerData } from 'node:worker_threads'
import * as Y from 'yjs'
import type { AssistantLink, AssistantSubject } from '@aibo/protocol'
import { language, tr } from '@aibo/words'
import { start } from '@aibo/words/start'
import type { Actor, Context } from '../contract.ts'
import type { Answer } from './grounding.ts'
import type { Change } from './undo.ts'
import {
  children,
  describe,
  drop,
  fill,
  parse,
  plain as textOf,
  revise,
  same,
  seed,
  transcript,
  words,
  write,
  type Block,
  type Piece,
  type Run
} from '../desk/markdown.ts'

type Input = {
  subject?: AssistantSubject
  last?: AssistantLink
  blockIds: string[]
  /** Hears how an edit is taken back. */
  undoable?: (change: Change) => void
}
type Edit = {
  title?: string
  mode: 'append' | 'replace' | 'replace_text'
  content: string
  match?: string
  revision?: number
}
type Body = {
  plainText: string
  snapshot: string
  markdown: string
  previews?: Map<string, string>
}
type Past = Record<'before' | 'after', { snapshot: string; plain: string }>
type Result = { answer: Answer; refused?: boolean; facts?: unknown }

function targetFor(p: string, title: string | undefined, { subject, last, blockIds }: Input) {
  if (title !== undefined) return { title }
  if (subject?.kind === 'document') return { id: subject.id }
  if (blockIds.length) return blockIds.length === 1 ? { id: blockIds[0] } : undefined
  if (last?.kind === 'document' && last.projectId === p) return { id: last.id }
}

// This is the complete, local review source. The caller controls sharing and
// redaction. Never return editor bytes, other documents or a board excerpt.
export async function readDocument(
  ctx: Context,
  a: Actor,
  p: string,
  title: string | undefined,
  input: Input
) {
  const target = targetFor(p, title, input)
  if (!target) return
  const { sharedDocument } = await import('../desk/documents.ts')
  const row = await sharedDocument(ctx.db, a, p, target)
  if (!row) return
  const { id, mode, revision, plainText, snapshot } = row
  const { readSnapshot } = await import('../desk/snapshots.ts')
  // Read what Aibo writes: a heading or a ticked box is part of the content.
  const markdown = (snapshot && (await readSnapshot(ctx, snapshot, Infinity))) || plainText
  return { id, title: row.title, mode, revision, plainText, markdown }
}

function unique(text: string, match: string) {
  const at = text.indexOf(match)
  return at >= 0 && at === text.lastIndexOf(match) ? at : -1
}

const refuse = (text: string): Result => ({ refused: true, answer: { text } })
const conflict = () =>
  refuse(tr('The document changed while I was editing. Look at the latest version again.'))
const receipts = new WeakMap<Context, Map<string, { hash: string; revision: number }>>()

export async function editDocument(
  ctx: Context,
  a: Actor,
  p: string,
  step: string,
  args: Edit,
  input: Input
): Promise<Result> {
  const target = targetFor(p, args.title, input)
  const missing = tr(
    'Open the one shared document to change, or tell me its exact title in this project.'
  )
  if (!target) return refuse(missing)
  const { sharedDocument, saveDocumentProse } = await import('../desk/documents.ts')
  const { scrub } = await import('./model.ts')
  const { digest } = await import('../security/identity.ts')
  const row = await sharedDocument(ctx.db, a, p, target, true)
  if (!row) return refuse(missing)
  if (
    !args.content.trim() ||
    args.content.includes('\0') ||
    toUSVString(args.content) !== args.content ||
    (args.mode !== 'replace_text' && args.match !== undefined)
  )
    return refuse(tr('Check again which text to change and how.'))
  if (scrub(args.content) !== args.content)
    return refuse(tr("Something looks like a credential, so it wasn't saved to the shared document."))

  const key = digest(JSON.stringify([a.workspaceId, a.user.id, a.deviceId, p, step]))
  const hash = digest(JSON.stringify([row.id, args.mode, args.match, args.content, args.revision]))
  const recent = receipts.get(ctx) ?? new Map<string, { hash: string; revision: number }>()
  receipts.set(ctx, recent)
  const prior = recent.get(key)
  const { title, id, mode } = row
  function receipt(revision: number, saved: boolean): Result {
    const label = scrub(title) || tr('Untitled')
    return {
      answer: {
        text: saved
          ? tr('Changed the shared document. You can open the earlier text in its versions.')
          : tr('That is already in it.'),
        links: [{ kind: 'document', projectId: p, id, mode, label }],
        reveal: true
      },
      facts: { revision, changed: saved }
    }
  }
  if (prior)
    return prior.hash === hash && prior.revision === row.revision
      ? receipt(row.revision, false)
      : conflict()
  if (args.revision !== undefined && args.revision !== row.revision) return conflict()
  if (args.mode === 'replace' && args.revision === undefined && (row.snapshot || row.plainText))
    return refuse(tr('Check the current version of the document before replacing all of its text.'))

  const edit = { ...args, content: args.content.replaceAll('\r\n', '\n').replaceAll('\r', '\n') }
  if (row.plainText.length + edit.content.length > 1024 * 1024)
    return refuse(tr('The changed text is larger than a document may be.'))
  let snapshot = row.snapshot
  if (!snapshot) {
    // Until the editor has saved a document its sole source is its text.
    const doc = seed(row.plainText)
    snapshot = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
    doc.destroy()
  }
  const body = await work({ snapshot, plain: row.plainText, edit })
  if (body === 'missing')
    return refuse(
      tr('Name a passage that occurs only once in the original, exactly as written, spaces included.')
    )
  if (!body)
    return refuse(
      tr(
        "This can't be changed without breaking the structure of the document. Name a passage inside one paragraph."
      )
    )
  if (body === 'same') return receipt(row.revision, false)
  if (body.plainText.length > 1024 * 1024)
    return refuse(tr('The changed text is larger than a document may be.'))
  const { deeds } = await import('../arcadia/deeds.ts')
  const mine = deeds(ctx, a)
  await mine.look(row.id)
  const saved = await saveDocumentProse(ctx, a, p, target, row, body)
  if (!saved) return conflict()
  if (row.id.startsWith('turn-')) void mine.leave(row.id)
  recent.set(key, { hash, revision: saved.revision })
  if (recent.size > 1000) recent.delete(recent.keys().next().value!)
  input.undoable?.({
    what: tr('Document'),
    ids: [row.id],
    verb: tr('changed§document'),
    async back() {
      await withdraw(ctx, a, p, row.id, {
        before: { snapshot, plain: row.plainText },
        after: { snapshot: body.snapshot, plain: body.plainText }
      })
      if (row.id.startsWith('turn-')) await mine.leave(row.id)
    }
  })
  return receipt(saved.revision, true)
}

/** Takes one edit out again. What the person wrote since then stays. */
async function withdraw(ctx: Context, a: Actor, p: string, id: string, edit: Past) {
  const { fail } = await import('../contract.ts')
  const { sharedDocument, saveDocumentProse } = await import('../desk/documents.ts')
  // Somebody may be typing in it right now.
  for (let i = 0; i < 3; i++) {
    const row = await sharedDocument(ctx.db, a, p, { id }, true)
    if (!row?.snapshot) return fail(404, 'document_not_found')
    const body = await work({ snapshot: row.snapshot, plain: row.plainText, withdraw: edit })
    if (body === 'same') return
    if (!body || body === 'missing') return fail(409, 'edit_conflict')
    if (await saveDocumentProse(ctx, a, p, { id }, row, body)) return
  }
  fail(409, 'edit_conflict')
}

// Never convert a formatted reference, link or inline object into prose.
// Keep surrounding runs and only carry ordinary styling into new text.
function splice(text: Y.Text, start: number, count: number, content: Run[]) {
  let cursor = 0
  let style: Record<string, unknown> = {}
  for (const part of text.toDelta()) {
    if (typeof part.insert !== 'string') throw Error('inline_object')
    const end = cursor + part.insert.length
    if (cursor < start + count && end > start) {
      const attrs = part.attributes ?? {}
      if (
        Object.keys(attrs).some(
          (k) => !['bold', 'italic', 'underline', 'strike', 'code', 'color', 'background'].includes(k)
        )
      )
        throw Error('protected_range')
      if (cursor <= start) style = attrs
    }
    cursor = end
  }
  text.delete(start, count)
  for (const run of content) {
    text.insert(start, run.insert, { ...style, ...run.attributes })
    start += run.insert.length
  }
}

/** What a link from another document shows of this line. */
const preview = (text: Y.Text) =>
  text
    .toDelta()
    .map((part: { attributes?: { reference?: unknown }; insert: string }) =>
      part.attributes?.reference ? tr('Linked document') : part.insert
    )
    .join('')
    .trim()
    .slice(0, 256)
    .replace(/[\uD800-\uDBFF]$/, '')

type Slot = { id: string; text: Y.Text; parent: Block; block: Block }
/** Every line the editor would report, and the prose that can be edited in place. */
function survey(blocks: Y.Map<Block>, page: Block) {
  const seen = new Set<string>()
  const notes: Block[] = []
  const slots: Slot[] = []
  const lines: string[] = []
  function visit(parent: Block, editable: boolean) {
    for (const id of children(parent)) {
      const block = blocks.get(id)
      if (!block || block.get('sys:id') !== id || seen.has(id)) throw Error('invalid_block')
      seen.add(id)
      const kind = block.get('sys:flavour')
      const note =
        parent === page &&
        kind === 'affine:note' &&
        block.get('prop:displayMode') !== 'edgeless' &&
        !block.get('prop:hidden')
      if (note) notes.push(block)
      const prose = editable && (kind === 'affine:paragraph' || kind === 'affine:list')
      const text = block.get('prop:text')
      if (text instanceof Y.Text) {
        if (prose) slots.push({ id, text, parent, block })
        lines.push(text.toString())
      }
      if (kind === 'affine:table') {
        const table = describe(blocks, id)
        if (table) lines.push(...textOf([table]))
      }
      for (const key of ['prop:title', 'prop:name', 'prop:caption']) {
        const value = block.get(key)
        if (value) lines.push(String(value))
      }
      visit(block, note || prose || (editable && kind === 'affine:callout'))
    }
  }
  visit(page, false)
  return { notes, slots, text: lines.join('\n') }
}

/** The one place where these blocks follow each other on the page. */
function passage(blocks: Y.Map<Block>, notes: Block[], match: Piece[]) {
  const wanted = match.map(same)
  const found: { note: Block; at: number }[] = []
  for (const note of notes) {
    const keys = children(note).map((id) => {
      const piece = describe(blocks, id)
      return piece && same(piece)
    })
    for (let at = 0; at + wanted.length <= keys.length; at++)
      if (wanted.every((key, i) => key === keys[at + i])) found.push({ note, at })
  }
  return found.length === 1 ? found[0] : undefined
}

function transformBlocks(doc: Y.Doc, plain: string, edit: Edit) {
  const blocks = doc.getMap<Block>('blocks')
  const pages = [...blocks.values()].filter((b) => b.get('sys:flavour') === 'affine:page')
  if (
    pages.length !== 1 ||
    [...blocks.values()].filter((b) => b.get('sys:flavour') === 'affine:surface').length !== 1
  )
    return
  const [page] = pages
  const before = survey(blocks, page)
  const { notes, slots } = before
  const next = parse(edit.content)
  const previews = new Map<string, string>()
  // Drawings and databases have text that is only readable in the editor. Then
  // the edited part is replaced in the saved text instead of reading it again.
  function result(was: string, now: string) {
    const after = survey(blocks, page).text
    if (before.text === plain) return { plainText: after, previews }
    const at = unique(plain, was)
    if (at < 0) return
    return { plainText: plain.slice(0, at) + now + plain.slice(at + was.length), previews }
  }

  if (edit.mode === 'append') {
    const note = notes.at(-1)
    if (!note || children(page).get(children(page).length - 1) !== note.get('sys:id')) return
    if (plain) {
      children(note).push(write(blocks, next))
      return { plainText: plain + '\n' + textOf(next).join('\n'), previews }
    }
  }
  if (edit.mode !== 'replace_text') {
    // A whole-body replacement must account for every indexed line.
    if (notes.length !== 1 || before.text !== plain) return
    if (!revise(blocks, notes[0], next)) return
    return { plainText: survey(blocks, page).text, previews }
  }

  const match = edit.match!
  if (!match.trim()) return 'missing'
  const wanted = parse(match)
  const words_ = textOf(wanted).join('\n')
  const only = next.length === 1 ? next[0] : undefined
  // Plain words keep the kind of block they are put into, such as a heading.
  const formless = next.every((n) => n.kind === 'paragraph' && n.type === 'text')
  const place = passage(blocks, notes, wanted)
  if (place && !(formless && next.length === 1 && wanted.length === 1)) {
    const list = children(place.note)
    const ids = list.toArray().slice(place.at, place.at + wanted.length)
    const target = blocks.get(ids[0])!
    if (
      ids.length === 1 &&
      only &&
      target.get('sys:flavour') === 'affine:' + only.kind &&
      only.kind !== 'table' &&
      !children(target).length &&
      !('children' in only && only.children.length)
    )
      fill(target, only)
    else {
      for (const id of ids) drop(blocks, id)
      list.delete(place.at, ids.length)
      list.insert(place.at, write(blocks, next))
    }
    return result(words_, textOf(next).join('\n'))
  }
  // Words within one block, written as they appear or as Markdown.
  const find = (value: string) => slots.filter((s) => value && s.text.toString().includes(value))
  const literal = find(match)
  const looked = literal.length ? match : words_
  const matches = literal.length ? literal : find(words_)
  if (!matches.length && unique(plain, match) < 0 && unique(plain, words_) < 0) return 'missing'
  if (matches.length !== 1 || (before.text !== plain && unique(plain, looked) < 0))
    return matches.length > 1 ? 'missing' : undefined
  const { text, id, block } = matches[0]
  const index = unique(text.toString(), looked)
  if (index < 0) return 'missing'
  const whole = text.toString() === looked
  let inserted: Run[] = only && 'runs' in only ? only.runs : []
  if (
    whole &&
    only &&
    !formless &&
    block.get('sys:flavour') === 'affine:' + only.kind &&
    !('children' in only && only.children.length)
  ) {
    // Check that nothing inside is protected before its text is replaced.
    splice(text, 0, text.length, [{ insert: looked }])
    fill(block, only)
  } else {
    inserted = formless ? keepSpaces(edit.content, inlineRuns(next)) : [{ insert: edit.content }]
    splice(text, index, looked.length, inserted)
  }
  previews.set(id, preview(text))
  return result(looked, words(inserted))
}
const inlineRuns = (all: Piece[]): Run[] =>
  all.flatMap((n, i) => [...(i ? [{ insert: '\n' }] : []), ...(n.kind === 'paragraph' ? n.runs : [])])
/** Markdown drops the outer spaces, but a phrase inside a sentence needs them. */
function keepSpaces(source: string, value: Run[]): Run[] {
  const [, start, end] = source.match(/^(\s*)[\s\S]*?(\s*)$/)!
  return [
    ...(start ? [{ insert: start }] : []),
    ...value,
    ...(end && value.length ? [{ insert: end }] : [])
  ]
}

/** Everything the edit put in goes, everything it took out returns, and later changes stay. */
function takeOut(doc: Y.Doc, now: Uint8Array, plain: string, { before, after }: Past) {
  const [edited, later] = [Symbol('edited'), Symbol('later')]
  Y.applyUpdate(doc, Buffer.from(before.snapshot, 'base64'))
  const blocks = doc.getMap<Block>('blocks')
  const past = new Y.UndoManager(blocks, { trackedOrigins: new Set([edited]) })
  Y.applyUpdate(doc, Buffer.from(after.snapshot, 'base64'), edited)
  Y.applyUpdate(doc, now, later)
  const page = [...blocks.values()].find((b) => b.get('sys:flavour') === 'affine:page')
  if (!page) return
  // Text of drawings and databases is only known to the editor. Then the old text is the only one there is.
  const readable = survey(blocks, page).text === plain
  if (!readable && plain !== after.plain) return
  past.undo()
  const { text, slots } = survey(blocks, page)
  return {
    plainText: readable ? text : before.plain,
    previews: new Map(slots.map((slot) => [slot.id, preview(slot.text)]))
  }
}

// Like the reader in desk/snapshots.ts, process untrusted Yjs state off the request
// thread with a bounded heap. Only the worker's native and Yjs imports run
// there. No database, account configuration or additional entry file needed.
if (parentPort && workerData?.operation === 'edit-document') {
  await start(workerData.language)
  const doc = new Y.Doc({ gc: false })
  try {
    const { plain, edit, withdraw } = workerData
    const now = Buffer.from(workerData.snapshot, 'base64')
    let body: ReturnType<typeof transformBlocks>
    let removed = false
    let before: Uint8Array
    if (withdraw) {
      before = Y.encodeStateVectorFromUpdate(now)
      body = takeOut(doc, now, plain, withdraw)
    } else {
      Y.applyUpdate(doc, now)
      before = Y.encodeStateVector(doc)
    }
    if (doc.store.pendingStructs || doc.store.pendingDs) throw Error('incomplete_snapshot')
    if (edit) {
      doc.once('afterTransaction', (tr: Y.Transaction) => (removed = tr.deleteSet.clients.size > 0))
      doc.transact(() => {
        body = transformBlocks(doc, plain, edit)
      })
    }
    if (!body) throw Error('unsupported_document')
    if (typeof body === 'string') parentPort.postMessage(body)
    else if (edit && !removed && Buffer.compare(before, Y.encodeStateVector(doc)) === 0)
      parentPort.postMessage('same')
    else {
      const data = Y.encodeStateAsUpdate(doc)
      if (data.length > workerData.limit) throw Error('document_too_large')
      const markdown = transcript(doc, workerData.excerpt)
      parentPort.postMessage({ ...body, markdown, snapshot: Buffer.from(data).toString('base64') })
    }
  } catch {
    parentPort.postMessage(undefined)
  } finally {
    doc.destroy()
  }
}

let activeDecoders = 0
async function work(task: {
  snapshot: string
  plain: string
  edit?: Edit
  withdraw?: Past
}): Promise<Body | 'missing' | 'same' | undefined> {
  const { excerptSize, maxSnapshot } = await import('../desk/snapshots.ts')
  if (activeDecoders >= 2) {
    const { fail } = await import('../contract.ts')
    return fail(503, 'document_service_busy')
  }
  const worker = new Worker(new URL(import.meta.url), {
    execArgv: ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'],
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: 160, maxYoungGenerationSizeMb: 24 },
    workerData: {
      operation: 'edit-document',
      language: language(),
      ...task,
      limit: maxSnapshot,
      excerpt: excerptSize
    }
  })
  activeDecoders++
  try {
    return await new Promise<Body | 'missing' | 'same' | undefined>((resolve) => {
      const stop = () => resolve(undefined)
      const timer = setTimeout(stop, 4000)
      worker.once('exit', () => {
        clearTimeout(timer)
        stop()
      })
      worker.once('error', stop)
      worker.once('message', resolve)
    })
  } finally {
    await worker.terminate().finally(() => {
      activeDecoders--
    })
  }
}
