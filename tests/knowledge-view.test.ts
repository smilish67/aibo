import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { join } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { Workroom } from '../src/main/workroom'
import type { NoteList } from '../src/shared/knowledge'
import { fixture } from './knowledge-fixture'

async function screen(t: TestContext) {
  const bundle = await build({
    stdin: {
      contents: [
        'import {createRoot} from "react-dom/client"',
        'import {useState} from "react"',
        'import {KnowledgeView, KnowledgeSettings} from "./src/renderer/src/knowledge"',
        'import {Context,SimpleModal} from "./src/renderer/src/app"',
        'import "./src/renderer/src/base.css"',
        'const root=createRoot(document.getElementById("root"))',
        'const who={id:"one",name:"나래",tools:["files","team","knowledge"]}',
        'function App(){',
        ' const [route,routeTo]=useState({view:"knowledge",seq:0}),[sheet,show]=useState(null)',
        ' window.navigate=(view,target={})=>routeTo(current=>({view,...target,seq:current.seq+1}))',
        ' const controller={who,state:{active:who.id,activeChat:"current"},route,go:window.navigate,notify:()=>{},close:()=>show(null),open:value=>value.type==="job"?window.job(value):show(value),insert:window.insert}',
        ' return <Context.Provider value={controller}>{route.view==="knowledge"?<KnowledgeView/>:<KnowledgeSettings/>}{sheet&&<SimpleModal sheet={sheet}/>}</Context.Provider>',
        '}root.render(<App/>)'
      ].join('\n'),
      resolveDir: process.cwd(),
      loader: 'tsx'
    },
    bundle: true,
    write: false,
    jsx: 'automatic',
    target: 'es2022',
    outfile: 'virtual/shelf.js',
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
  const f = await fixture(t)
  const room = new Workroom(join(f.folder, 'copies'))
  const errors: string[] = [],
    outbound: string[] = [],
    inserted: unknown[] = [],
    jobs: unknown[] = []
  const page = await browser.newPage({ viewport: { width: 1024, height: 740 } })
  page.setDefaultTimeout(4000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    outbound.push(route.request().url())
    return route.abort()
  })
  await page.exposeFunction('job', (args: unknown) => {
    jobs.push(args)
  })
  await page.exposeFunction('insert', (args: unknown) => {
    inserted.push(args)
  })
  await page.exposeFunction('invoke', (op: string, data: object) =>
    op.startsWith('files:') ? room.invoke(op, data) : f.library.invoke(op, data)
  )
  await page.setContent('<!doctype html><html lang="ko"><div id="root"></div></html>')
  await page.addScriptTag({
    content:
      'const listeners=new Set();window.aibo={invoke:window.invoke,on:f=>{listeners.add(f);return ()=>listeners.delete(f)}};window.dispatchRecords=view=>listeners.forEach(f=>f({kind:"records",view}))'
  })
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text })
    if (file.path.endsWith('.js')) await page.addScriptTag({ content: file.text })
  }
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const dlg = page.getByRole('dialog')
  const noOverflow = async () =>
    assert.equal(
      await page.evaluate(() => {
        const elements = [
          document.body,
          ...document.querySelectorAll(
            '.ks,.ks-head,.ks-toolbar,.ks-page,.ks-rail,dialog[open],.modal-body,dialog[open] footer,.ks-settings'
          )
        ]
        return elements.every((el) => el.scrollWidth <= el.clientWidth + 1)
      }),
      true
    )
  const navigate = (target: { tab?: string; task?: string }) =>
    page.evaluate((target) => {
      ;(window as unknown as { navigate: (view: string, target: object) => void }).navigate(
        'knowledge',
        target
      )
    }, target)
  await page.getByText('어떤 기록을 남길까요?').waitFor()
  return { ...f, page, room, errors, outbound, inserted, jobs, button, dlg, noOverflow, navigate }
}
test(
  'a records event refreshes the filtered shelf without replacing its open editor or current document',
  { timeout: 30000 },
  async (t) => {
    const ui = await screen(t)
    if (!ui) return
    const { page, call, button, dlg, errors, outbound } = ui
    const add = (title: string) =>
      call('createBrief', { title, body: '합성 저장 본문', approved: true })
    const announce = (view: string) =>
      page.evaluate((view) => {
        ;(window as unknown as { dispatchRecords: (view: string) => void }).dispatchRecords(view)
      }, view)
    await add('봄 발표')
    await announce('knowledge')
    await page.getByRole('heading', { name: '봄 발표' }).waitFor()
    await page.getByLabel('노트 검색').fill('봄')
    await page.getByText('검색 결과 1').waitFor()
    await button('편집').click()
    const draft = '제출 전 편집한 원고'
    await dlg.getByLabel('노트 본문').fill(draft)
    await add('봄 리허설')
    await add('가을 전시')
    await announce('tasks')
    assert.equal(await page.locator('.ks-index button').count(), 1)
    await announce('knowledge')
    await page.locator('.ks-index button').filter({ hasText: '봄 리허설' }).waitFor()
    assert.equal(await page.locator('.ks-index button').count(), 2)
    assert.equal(await page.locator('input[aria-label="노트 검색"]').inputValue(), '봄')
    assert.equal(await dlg.getByLabel('노트 본문').inputValue(), draft)
    assert.equal(await dlg.getByLabel('노트 제목').inputValue(), '봄 발표')
    assert.equal(
      await dlg.getByLabel('노트 본문').evaluate((el) => document.activeElement === el),
      true
    )
    await button('노트 저장').click()
    await page.locator('.ks-reading').getByText(draft).waitFor()
    assert.equal((await call<NoteList>('list')).total, 3)
    assert.deepEqual(errors, [])
    assert.deepEqual(outbound, [])
  }
)
test(
  'the production shelf creates decisions, clips excerpts, attaches a reviewed copy, recovers versions and protects ownership offline',
  { timeout: 30000 },
  async (t) => {
    const ui = await screen(t)
    if (!ui) return
    const {
      page,
      room,
      errors,
      outbound,
      inserted,
      jobs,
      button,
      dlg,
      noOverflow,
      navigate,
      call
    } = ui
    await noOverflow()
    await page.getByRole('button', { name: /결정 기록/ }).click()
    await dlg.getByLabel('노트 제목').fill('봄 공연 준비')
    await dlg.getByLabel('프로젝트').fill('연주회')
    const selected = '공연은 오전에 시작합니다.'
    await dlg
      .getByLabel('노트 본문')
      .fill(
        selected +
          '\n\n![원격 이미지](https://example.invalid/ignored.png)\n\n<img src="https://example.invalid/raw-image">\n\n[무시할 링크](https://example.invalid/)'
      )
    assert.equal(await button('노트 저장').isDisabled(), true)
    await dlg.getByLabel(/결정 이유/).fill('오후에는 홀을 쓸 수 없어요.')
    await dlg.getByRole('textbox', { name: '출처', exact: true }).fill('시간표 원본')
    await dlg.getByLabel('확인 상태').selectOption('confirmed')
    await button('노트 저장').click()
    await page.getByRole('heading', { name: '봄 공연 준비' }).waitFor()
    await noOverflow()
    assert.equal(await page.locator('.ks-page-content img,.ks-page-content a').count(), 0)
    await page
      .locator('.ks-reading p')
      .first()
      .evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        const selection = getSelection()!
        selection.removeAllRanges()
        selection.addRange(range)
      })
    await button('발췌 첨부').click()
    assert.ok((await dlg.innerText()).includes(selected))
    assert.ok(!(await dlg.innerText()).includes('시간표 원본'))
    await button('사본 만들고 첨부').click()
    await dlg.waitFor({ state: 'detached' })
    const [copy] = await room.list('one')
    assert.equal(copy.group, '지식 서재')
    assert.equal(inserted.length, 1)
    assert.ok((await room.readText('one', copy.id, copy.revision)).includes(selected))
    assert.ok(!(await room.readText('one', copy.id, copy.revision)).includes('시간표 원본'))
    await button('협업 초안').click()
    await button('사본 만들고 협업 작성').click()
    await dlg.waitFor({ state: 'detached' })
    assert.equal((jobs[0] as { draft: { chatId: string } }).draft.chatId, 'current')
    await button('편집').click()
    await dlg.getByLabel('노트 본문').fill('바뀐 문장')
    await dlg.getByLabel('서재에서만 보기').check()
    await dlg.getByLabel('노트 본문').press('Control+s')
    await page.locator('.ks-reading').getByText('바뀐 문장').waitFor()
    assert.deepEqual(await call('summary'), [])
    await button('버전 기록').click()
    await dlg.getByLabel('확인할 버전').selectOption('1')
    await button('이 버전 복원').click()
    await page.locator('.ks-reading').getByText(selected).waitFor()
    await button('대화에 첨부').click()
    assert.equal(await button('사본 만들고 첨부').isDisabled(), true)
    await button('취소').click()
    await page.setViewportSize({ width: 356, height: 610 })
    await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
    await noOverflow()
    await button('노트 목록으로').click()
    await noOverflow()
    await page.getByLabel('노트 검색').fill('오후 홀')
    await page.getByText('검색 결과 1').waitFor()
    await page.locator('.ks-index button').first().click()
    await button('휴지통으로 이동').click()
    await dlg.getByRole('button', { name: '휴지통으로 이동', exact: true }).click()
    await page.getByText('어떤 기록을 남길까요?').waitFor()
    await button('휴지통').click()
    await page.locator('.ks-index button').first().click()
    await button('복구').click()
    await dlg.getByRole('button', { name: '복구', exact: true }).click()
    await page.locator('.ks-index button').first().waitFor()
    const existing = await call<NoteList>('list')
    assert.equal(existing.total, 1)
    await navigate({ tab: existing.items[0].id })
    await page.getByRole('heading', { name: '봄 공연 준비' }).waitFor()
    await navigate({ task: '# 새 결정\n합성 자료' })
    assert.equal(await dlg.getByLabel('노트 제목').inputValue(), '새 결정')
    await noOverflow()
    await button('취소').click()
    assert.equal((await call<NoteList>('list')).total, 1)
    assert.deepEqual(outbound, [])
    assert.deepEqual(errors, [])
  }
)

test(
  'settings select a scoped Makara session and only the explicit final click submits a wiki replacement',
  { timeout: 30000 },
  async (t) => {
    const ui = await screen(t)
    if (!ui) return
    const { page, button, dlg, noOverflow, errors, outbound, type, doc, calls, call } = ui
    await page.setViewportSize({ width: 356, height: 610 })
    await button('Makara 위키').click()
    await button('인증 파일로 연결').waitFor()
    assert.equal(calls.length, 0)
    await button('인증 파일로 연결').click()
    await page.getByLabel('조회할 범위').selectOption(type)
    await page.getByLabel(/기존 위키 문서 수정 허용/).check()
    await button('범위 적용').click()
    await button('문서 목록 불러오기').waitFor()
    assert.equal(calls.filter((c) => c.name === 'search').length, 0)
    await button('문서 목록 불러오기').click()
    await page.locator('.ks-index button').first().click()
    await page.getByText('오래된 자료 · 현재 상황 확인 필요').waitFor()
    await noOverflow()
    await page.getByRole('button', { name: /출처 1 ·/ }).click()
    await page.getByText('합성 출처 본문').waitFor()
    await button('문서 수정').click()
    await dlg.getByLabel('문서 전체').fill('# 합성 결정\n발표 시각은 오전입니다.')
    await dlg.getByLabel('수정 이유').fill('문장 교정')
    await button('변경 확인').click()
    await dlg.getByText('발표 시각은 오전입니다.').waitFor()
    assert.equal(await button('위키에 반영').isDisabled(), true)
    assert.equal(calls.filter((c) => c.name === 'propose').length, 0)
    await noOverflow()
    await dlg.getByRole('checkbox').check()
    await button('위키에 반영').click()
    await dlg.waitFor({ state: 'detached' })
    await page.getByText('발표 시각은 오전입니다.', { exact: true }).waitFor()
    assert.equal(calls.filter((c) => c.name === 'propose').length, 1)
    assert.ok(doc.body.includes('발표 시각은 오전입니다.'))
    assert.deepEqual(await call('summary'), [])
    await button('서재 연결 설정').click()
    await button('연결 끊기').click()
    await button('인증 파일로 연결').waitFor()
    assert.deepEqual(await call('status'), { connected: false })
    assert.deepEqual(outbound, [])
    assert.deepEqual(errors, [])
  }
)
