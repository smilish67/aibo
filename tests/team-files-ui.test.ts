import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { Store, id } from '../src/main/store'
import { Desk, asFile } from '../src/main/desk'
import { Workroom } from '../src/main/workroom'
import type { Message, Snapshot } from '../src/shared/domain'
import { jobMarkdown } from '../src/shared/job-markdown'

const entry = [
  'import {useState} from "react"',
  'import {createRoot} from "react-dom/client"',
  'import {Context} from "./src/renderer/src/app"',
  'import {ChatMessage} from "./src/renderer/src/chat/Message"',
  'import Team from "./src/renderer/src/team/Team"',
  'import {JobEditor} from "./src/renderer/src/team/JobEditor"',
  'const root=createRoot(document.querySelector("#fixture"))',
  'function Fixture({state,message}){',
  ' const [sheet,open]=useState(null)',
  ' const who=state.profiles.find(p=>p.id===state.active)',
  ' const ctx={state,who,open,close:()=>open(null),activeSheet:sheet,motion:false,now:Date.now(),route:{view:"team",seq:1},',
  '   run:job=>Promise.resolve().then(job).catch(e=>window.reviewError(e.message)),',
  '   activate:window.reviewActivate,notify:()=>{},go:()=>{}}',
  ' return <Context.Provider value={ctx}>',
  '   {!state.jobs.length?<ChatMessage m={message}/>:<Team/>}',
  '   {sheet?.type==="job"&&<JobEditor sheet={sheet}/>}',
  '   {sheet?.type==="publish"&&<pre data-approved="yes">{sheet.markdown}</pre>}',
  ' </Context.Provider>',
  '}',
  'window.redraw=([state,message])=>root.render(<Fixture state={state} message={message}/>)'
].join('\n')

test(
  'the actual chat proposal, attachment revision prompt, team review and export picker agree',
  { timeout: 30_000 },
  async (t) => {
    const bundle = await build({
      stdin: { contents: entry, resolveDir: process.cwd(), loader: 'tsx' },
      bundle: true,
      write: false,
      jsx: 'automatic',
      outfile: 'virtual/team.js',
      target: 'es2022',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        {
          name: 'no-character-assets',
          setup(builder) {
            builder.onResolve({ filter: /\/character\/Character$/ }, () => ({
              path: 'character',
              namespace: 'fake'
            }))
            builder.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({
              contents: 'export function Badge(){return null}'
            }))
          }
        }
      ]
    })
    const browser = await chromium
      .launch({ headless: true, chromiumSandbox: true, args: ['--disable-background-networking'] })
      .catch((error) => {
        if (!String(error).includes("Executable doesn't exist")) throw error
        t.skip('Optional Playwright Chromium shell is unavailable.')
      })
    if (!browser) return
    t.after(() => browser.close())
    const temp = await mkdtemp(join(tmpdir(), 'aibo-team-ui-'))
    const room = new Workroom(join(temp, 'room'))
    const store = new Store(temp)
    const desk = new Desk(
      store,
      room,
      {
        list: () => [],
        generate: async () => {
          throw Error('unexpected network operation')
        }
      },
      () => {}
    )
    t.after(async () => {
      desk.close()
      store.close()
      await rm(temp, { recursive: true, force: true })
    })
    const owner = store.active,
      chatId = store.activeChat
    const source = await room.saveText(owner, '검토 자료.md', '교체 전 원고')
    await desk.invoke('chat:send', {
      chatId,
      providerId: 'local',
      requestId: id(),
      body: '/협업 @' + store.profile(owner).name + ' 검토 요청',
      files: [asFile(source)]
    })
    async function waitFor(check: () => boolean) {
      for (let i = 0; i < 400; i++) {
        if (check()) return
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      assert.fail('review did not reach expected state')
    }
    await waitFor(() => !store.require('chats', chatId).running)
    const message = store.history(chatId).at(-1)!
    assert.equal(message.proposal?.action, 'team')
    await room.invoke('files:edit', { ...source, text: '새 원고를 확인해 주세요.' })
    const errors: string[] = []
    const destinations: string[][] = []
    const page = await browser.newPage({ viewport: { width: 960, height: 750 } })
    page.setDefaultTimeout(4000)
    page.on('pageerror', (err) => errors.push(err.message))
    await page.route('**/*', (route) => route.abort())
    await page.exposeFunction('reviewError', (text: string) => {
      errors.push(text)
    })
    await page.exposeFunction('reviewActivate', (owner: string, chat: string) => {
      destinations.push([owner, chat])
    })
    await page.exposeFunction('invoke', (op: string, args: unknown) =>
      op.startsWith('files:') ? room.invoke(op, args) : desk.invoke(op, args)
    )
    await page.setContent(
      '<!doctype html><html lang="ko"><style>body{margin:0;font-family:sans-serif}dialog{max-height:90vh;overflow:auto}</style><div id="fixture"></div></html>'
    )
    await page.evaluate(() => {
      const w = window as unknown as { aibo: unknown; invoke: unknown }
      w.aibo = { invoke: w.invoke }
    })
    for (const file of bundle.outputFiles) {
      if (file.path.endsWith('.js')) await page.addScriptTag({ content: file.text })
      if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text })
    }
    const redraw = () =>
      page.evaluate(
        (data) =>
          (window as unknown as { redraw: (input: [Snapshot, Message]) => void }).redraw(data),
        [desk.snapshot('test', false, false), message] as [Snapshot, Message]
      )
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await redraw()
    await button('참여자 선택').click()
    await page.getByText(/보관함에서 바뀐 자료/).waitFor()
    assert.equal(await button('작업 시작').isDisabled(), true)
    await page.getByRole('button', { name: /v2로 교체/ }).click()
    await page.getByText(/본문 보기/).click()
    await page.getByText('새 원고를 확인해 주세요.', { exact: true }).waitFor()
    await button('단계별 검토').click()
    await button('작업 시작').click()
    const current = () => store.list('jobs')[0]
    await waitFor(() => current()?.state === 'review')
    assert.deepEqual(current().files, [{ ...asFile(source), revision: 2 }])
    assert.match(current().steps[0].body, /새 원고/)
    await redraw()
    await button('직접 수정하기').click()
    await page.getByLabel('수정할 결과').fill('사용자가 고친 문장입니다.')
    await page.getByLabel('다시 맡길 때 전달할 의견').fill('표현을 다듬어 주세요')
    await button('다시 맡기기').click()
    await waitFor(() => current().run === 2 && current().state === 'review')
    await redraw()
    await button('직접 수정하기').click()
    await page.getByLabel('수정할 결과').fill('최종 승인한 원고')
    await button('승인하고 저장').click()
    await waitFor(() => current().state === 'done')
    await redraw()
    await page.getByText(/검토 의견이 들어가요/).waitFor()
    await button('내보내기').click()
    const published = await page.locator('[data-approved]').textContent()
    assert.equal(published, jobMarkdown(current()))
    assert.match(published ?? '', /표현을 다듬어 주세요/)
    assert.match(published ?? '', /최종 승인한 원고/)
    assert.deepEqual(destinations, [[owner, chatId]])
    assert.deepEqual(errors, [])
  }
)
