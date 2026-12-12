import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { Workroom } from '../src/main/workroom'
import { ROOM_INBOX } from '../src/shared/workroom'

test(
  'workroom organization reviews a character-specific inbox, user edits, selected copies, stale files and rollback offline',
  { timeout: 30000 },
  async (t) => {
    const bundle = await build({
      stdin: {
        contents: [
          'import {createRoot} from "react-dom/client"',
          'import {Workspace} from "./src/renderer/src/workroom/Workspace"',
          'window.aibo={invoke:window.roomInvoke}',
          'const root=createRoot(document.getElementById("root"))',
          'window.show=(characterId,organize=false,refresh=0)=>root.render(<Workspace characterId={characterId} assistantName={characterId==="one"?"나래":"하늘"} organize={organize} refresh={refresh} notify={()=>{}} onAttach={()=>{}}/>)',
          'window.show("one",true)'
        ].join('\n'),
        resolveDir: process.cwd(),
        loader: 'tsx'
      },
      bundle: true,
      write: false,
      jsx: 'automatic',
      target: 'es2022',
      outfile: 'virtual/organizer.js',
      define: { 'process.env.NODE_ENV': '"production"' }
    })
    const browser = await chromium
      .launch({ headless: true, chromiumSandbox: true, args: ['--disable-background-networking'] })
      .catch((error) => {
        if (!String(error).includes("Executable doesn't exist")) throw error
        t.skip('Optional Chromium shell is unavailable.')
      })
    if (!browser) return
    t.after(() => browser.close())
    const folder = await mkdtemp(join(tmpdir(), 'aibo-organizer-ui-'))
    t.after(() => rm(folder, { recursive: true, force: true }))
    const room = new Workroom(folder)
    const old = await room.saveText('one', '회계.csv', 'x,y\n1,2', '정산')
    const notes = await room.saveText(
      'one',
      '[봄] 회의록.md',
      '파일 제목과 분류는 무관한 본문',
      ROOM_INBOX
    )
    const table = await room.saveText('one', '회계.csv', 'x,y\n3,4', ROOM_INBOX)
    const long = await room.saveText('one', '가나다라마바사'.repeat(8) + '.md', '자료', ROOM_INBOX)
    const calls: string[] = [],
      errors: string[] = []
    const page = await browser.newPage({ viewport: { width: 350, height: 580 } })
    page.setDefaultTimeout(3500)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => route.abort())
    await page.exposeFunction('roomInvoke', (op: string, args: unknown) => {
      calls.push(op)
      return room.invoke(op, args)
    })
    await page.setContent(
      '<!doctype html><html lang="ko"><style>body{margin:0;--surface:white;--line:#ddd;--bg:#fafafa;--muted:#666;--ink:#111;--text:#333;--accent:#ae3d23;--accent-soft:#ffeede;--danger:#ae1321}#root{height:100vh}</style><div id="root"></div></html>'
    )
    for (const file of bundle.outputFiles) {
      if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text })
      if (file.path.endsWith('.js')) await page.addScriptTag({ content: file.text })
    }
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const dialog = page.getByRole('dialog')
    const target = (name: string) => dialog.getByLabel(name + '의 새 프로젝트', { exact: true })
    const checkbox = (name: string) =>
      dialog.getByRole('checkbox', { name: name + ' 정리', exact: true })
    const clickEntry = async (name: string) =>
      page.getByRole('button', { name: new RegExp(name) }).click()
    const noOverflow = async () => {
      assert.equal(
        await dialog.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth &&
            el.scrollHeight <= el.clientHeight + 1 &&
            [...el.querySelectorAll('li')].every((li) => li.scrollWidth <= li.clientWidth + 1)
        ),
        true
      )
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true
      )
    }
    await dialog.getByText('나래의 정리 제안').waitFor()
    await button('3개 미리보기').waitFor()
    assert.deepEqual(new Set(calls), new Set(['files:list', 'files:suggestGroups']))
    assert.equal(await target(notes.name).inputValue(), '봄')
    await noOverflow()
    await button('전체 해제').click()
    assert.ok(await button('0개 미리보기').isDisabled())
    await checkbox(table.name).check()
    await target(table.name).fill('../불가')
    await dialog.getByRole('alert').waitFor()
    assert.ok(await button('1개 미리보기').isDisabled())
    await target(table.name).fill('정산')
    await button('1개 미리보기').click()
    await dialog.getByText('회계 (2).csv').waitFor()
    assert.equal(await dialog.getByText(notes.name).count(), 0)
    await button('수정').click()
    assert.equal(await target(table.name).inputValue(), '정산')
    await button('1개 미리보기').click()
    await button('취소').click()
    await dialog.waitFor({ state: 'detached' })
    assert.ok((await room.list('one')).every((item) => item.revision === 1))
    await page.setViewportSize({ width: 980, height: 660 })
    await page.getByRole('checkbox', { name: notes.name + ' 선택', exact: true }).check()
    await clickEntry('선택 파일 정리 제안')
    await button('1개 미리보기').waitFor()
    assert.equal(await dialog.getByRole('checkbox').count(), 1)
    await target(notes.name).fill('회의')
    await button('1개 미리보기').click()
    await noOverflow()
    await button('1개 정리하기').click()
    await button('정리 되돌리기').waitFor()
    const find = async (id: string) => (await room.list('one')).find((item) => item.id === id)
    assert.equal((await find(notes.id))?.group, '회의')
    await button('정리 되돌리기').click()
    await dialog.getByText('정리를 되돌렸어요').waitFor()
    await button('완료').click()
    assert.equal((await find(notes.id))?.revision, 3)
    assert.equal((await find(notes.id))?.group, ROOM_INBOX)
    await clickEntry('받은 파일 정리 제안')
    await button('3개 미리보기').click()
    await room.invoke('files:edit', {
      characterId: 'one',
      id: long.id,
      revision: 1,
      text: '다른 창에서 수정'
    })
    await button('3개 정리하기').click()
    await dialog.getByRole('alert').waitFor()
    assert.equal((await find(notes.id))?.revision, 3)
    assert.equal((await find(old.id))?.revision, 1)
    assert.equal((await find(table.id))?.revision, 1)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    const show = (owner: string, organize: boolean) =>
      page.evaluate(
        ([owner, organize]) => {
          ;(window as unknown as { show: (owner: string, organize: boolean) => void }).show(
            owner,
            organize
          )
        },
        [owner, organize] as const
      )
    await show('two', true)
    await dialog.getByText('하늘의 정리 제안').waitFor()
    await dialog.getByText(/받은 파일이 비어/).waitFor()
    assert.ok(!(await dialog.innerText()).includes(notes.name))
    await show('one', false)
    await dialog.waitFor({ state: 'detached' })
    await show('one', true)
    await button('3개 미리보기').waitFor()
    assert.deepEqual(errors, [])
  }
)
