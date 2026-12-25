// Everybody starts in English and chooses from there. The app on a PC speaks one language for its
// window, the phone and Aibo. A server speaks to every browser in its own.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import WebSocket from 'ws'
import type { TabSpace } from '@aibo/protocol'
import { language } from '@aibo/words'
import { connect, sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import type { Module } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installSecurity } from '../src/security/index.ts'
import { serveShell } from '../src/shell.ts'
import { installWork } from '../src/work/index.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { windowProcess } from './stand-in-pc.ts'

/** Without the word that makes all other tests run in Korean. */
function unasked(t: TestContext) {
  const { AIBO_LANGUAGE } = process.env
  delete process.env.AIBO_LANGUAGE
  t.after(() => void (process.env.AIBO_LANGUAGE = AIBO_LANGUAGE))
}
const names = (states: { name: string }[]) => states.map(({ name }) => name).join()
const inEnglish = 'Backlog,To do,In progress,Please check,Done,Cancelled'
const inKorean = '백로그,예정,진행 중,확인해 주세요,완료,취소'

test('a server speaks English until a browser says otherwise, and to each its own', async (t) => {
  unasked(t)
  const root = await mkdtemp(join(tmpdir(), 'aibo-pages-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'mobile', 'dist'), { recursive: true })
  await writeFile(
    join(root, 'mobile', 'dist', 'index.html'),
    '<!doctype html><html lang="en" data-aibo-edition="local"><title>Aibo</title><meta name="apple-mobile-web-app-title" content="Aibo">'
  )
  await writeFile(
    join(root, 'mobile', 'dist', 'app.webmanifest'),
    '{ "lang": "en", "name": "Aibo", "short_name": "Aibo" }'
  )
  const { origin, owner, project } = await live(t, [installWork, serveShell(root)])
  const get = (path: string, cookie = '', init: RequestInit = {}) =>
    fetch(origin + path, { ...init, headers: { origin, cookie, ...init.headers } })
  const choose = (which: string) =>
    get('/api/language', '', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ language: which })
    })

  const first = await get('/api/language')
  assert.deepEqual(await first.json(), { language: 'en', chosen: false })
  assert.equal(first.headers.get('content-language'), 'en')
  const chosen = await choose('ko')
  assert.equal(chosen.status, 200)
  assert.equal(chosen.headers.get('content-language'), 'ko')
  const [korean] = chosen.headers.get('set-cookie')!.split(';')
  assert.equal(korean, 'aibo-language=ko')
  assert.deepEqual(await (await get('/api/language', korean)).json(), { language: 'ko', chosen: true })
  assert.deepEqual(await (await get('/api/language')).json(), { language: 'en', chosen: false })
  assert.equal((await choose('fr')).status, 400)
  const unknown = await get('/api/language', 'aibo-language=xx')
  assert.deepEqual(await unknown.json(), { language: 'en', chosen: false })

  // The page itself, which says it before one of its scripts has been read.
  const pages = new Map<string, string>()
  for (const [which, lang, name] of [
    ['en', 'en', 'Aibo'],
    ['ko', 'ko', '아이보'],
    ['ja', 'ja', 'Aibo'],
    ['zh', 'zh-CN', 'Aibo']
  ]) {
    const cookie = 'aibo-language=' + which
    const page = await get('/mobile/', cookie)
    const text = await page.text()
    assert.match(text, new RegExp(`^<!doctype html><html lang="${lang}" data-aibo-edition="local">`))
    assert.ok(text.includes(`<title>${name}</title>`) && text.includes(`content="${name}"`))
    const etag = page.headers.get('etag')!
    pages.set(etag, which)
    const again = (cookies: string) =>
      get('/mobile/', cookies, { headers: { 'If-None-Match': etag } }).then((r) => r.status)
    assert.equal(await again(cookie), 304)
    assert.equal(await again('aibo-language=' + (which === 'ko' ? 'ja' : 'ko')), 200)
    const manifest = await (await get('/mobile/app.webmanifest', cookie)).json()
    assert.deepEqual(manifest, { lang, name, short_name: name })
  }
  assert.equal(pages.size, 4, 'a browser cannot take one for the other')

  // Many at once, also with a body that is read on the way: nobody hears the language of another.
  const states = (cookie: string) =>
    get(project + '/states', owner.cookie + '; ' + cookie).then((r) => r.json())
  assert.equal(names(await states('')), inEnglish)
  const heard = await Promise.all(
    Array.from({ length: 24 }, async (_, i) => {
      const speaks = i % 2 ? 'aibo-language=ko' : 'aibo-language=en'
      const made = await get(project + '/issues', owner.cookie + '; ' + speaks, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'x'.repeat(200) + i })
      })
      assert.equal(made.status, 200)
      assert.equal(made.headers.get('content-language'), i % 2 ? 'ko' : 'en')
      return names(await states(speaks)) === (i % 2 ? inKorean : inEnglish)
    })
  )
  assert.ok(heard.every(Boolean))
})

/** An open page. Tells how its line to Core ended. */
async function listening(origin: string, cookie: string, w: string) {
  const socket = new WebSocket(origin.replace('http', 'ws') + '/api/ws?workspaceId=' + w, {
    headers: { origin, cookie }
  })
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject))
  return { ended: new Promise((resolve) => socket.once('close', resolve)) }
}

test(
  'the app on a PC speaks one language, which its window and Aibo can change',
  { skip: process.platform === 'win32', timeout: 60000 },
  async (t) => {
    unasked(t)
    const root = await mkdtemp(join(tmpdir(), 'aibo-language-'))
    const restore = await fakeAgent(root)
    t.after(async () => {
      restore()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const data = join(root, 'core')
    const pc = windowProcess()
    const welcome = { run: async (_action: string): Promise<{ token?: string }> => ({}) }
    const open = async () => {
      const db = await connect('sqlite:' + join(root, 'aibo.sqlite'))
      const modules: Module[] = [
        async ({ app }) => {
          app.decorate('pcTerminals', pc)
          app.decorate('pcWelcome', welcome)
        },
        installSecurity,
        installWork,
        installCharacters,
        installDesk,
        installDesktop,
        installAssistant
      ]
      const app = await createApp(db, modules, data)
      t.after(() => app.close())
      const origin = await app.listen({ port: 0, host: '127.0.0.1' })
      const { token } = await welcome.run('create')
      const cookie = 'aibo_session=' + token
      const api = async (path: string, method = 'GET', body?: object, status = 200) => {
        const res = await fetch(origin + path, {
          method,
          headers: { origin, cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
          body: body && JSON.stringify(body)
        })
        const value = await res.json().catch(() => undefined)
        assert.equal(res.status, status, path + ' ' + JSON.stringify(value))
        return value
      }
      return { app, db, origin, cookie, api }
    }
    const { app, db, origin, cookie, api } = await open()
    const workspace = async () => (await api('/api/workspaces'))[0] as { id: string; name: string }
    const projects = async () =>
      (await api('/api/workspaces/' + (await workspace()).id + '/projects')) as {
        id: string
        name: string
      }[]
    const who = async () => (await api('/api/auth/me')).user.name as string

    assert.deepEqual(await api('/api/language'), { language: 'en', chosen: false })
    assert.deepEqual(
      [await who(), (await workspace()).name, (await projects())[0].name],
      ['Me', 'My workspace', 'My work']
    )
    assert.equal(
      (
        await fetch(origin + '/api/language', {
          method: 'PUT',
          headers: { origin, 'content-type': 'application/json' },
          body: '{"language":"ko"}'
        })
      ).status,
      401,
      'nobody else changes it'
    )

    const { id: w } = await workspace()
    const ask = async (p: string, ...steps: [string, unknown][]) =>
      (
        await api('/api/workspaces/' + w + '/projects/' + p + '/instructions', 'POST', {
          id: randomUUID(),
          projectId: p,
          blockIds: [],
          prompt: JSON.stringify(steps)
        })
      ).text as string
    // Language is a setting. Talking to her in another one changes nothing.
    const first = (await projects())[0].id
    await ask(first, ['say', '안녕하세요.'])
    assert.deepEqual(await api('/api/language'), { language: 'en', chosen: false })

    const closed = await listening(origin, cookie, w)
    await api('/api/language', 'PUT', { language: 'ko' })
    assert.equal(await closed.ended, 1012, 'an open page comes back and sees that it is out of date')
    assert.deepEqual(await api('/api/language'), { language: 'ko', chosen: true })
    assert.equal(await readFile(join(data, 'language'), 'utf8'), 'ko\n')
    assert.deepEqual(pc.asked.filter((m) => m.op === 'language').at(-1), {
      op: 'language',
      language: 'ko'
    })
    // What nobody has named yet, the app names anew.
    assert.deepEqual(
      [await who(), (await workspace()).name, (await projects())[0].name],
      ['나', '내 작업실', '내 작업']
    )
    const { id: p } = (await projects())[0]
    const project = '/api/workspaces/' + w + '/projects/' + p
    await api(project, 'PATCH', { name: '집 짓기' })
    const tabs = async () =>
      ((await api(project + '/tabs')) as TabSpace).tabs.map((tab) => tab.title).join()
    assert.equal(await tabs(), '보드')
    const web = (id: string, title: string) => ({ id, title, kind: 'web', resourceId: 'about:blank' })
    await api(project + '/tabs', 'PUT', {
      projectId: p,
      activeTabId: 'board',
      tabs: [
        { id: 'board', title: '보드', kind: 'board' },
        web('one', '웹 브라우저'),
        web('two', '터미널')
      ]
    })
    await api('/api/language', 'PUT', { language: 'ja' })
    assert.equal((await projects())[0].name, '집 짓기', 'a name somebody gave stays')
    assert.equal(await tabs(), 'ボード,ウェブブラウザー,터미널', 'and so does the title of a page')

    // Somebody tells Aibo, who goes on in the new language at once. The pages follow after the answer.
    const speaking = '/api/workspaces/' + w + '/assistant/speaking'
    const { language: spoken } = await api(speaking)
    assert.equal(spoken, 'ja', 'she speaks what the app speaks')
    const page = await listening(origin, cookie, w)
    const both = await ask(p, ['set_language', { app: 'en', voice: 'ja' }])
    assert.match(both, /English subtitle[\s\S]*The app is set to English/)
    assert.equal(language(), 'en')
    assert.equal(await page.ended, 1012)
    assert.equal((await api(speaking)).language, 'ja', 'the voice was to stay as it is')
    assert.match(
      await ask(p, ['set_language', { voice: 'en', subtitles: 'off' }]),
      /natural spoken English/
    )
    assert.deepEqual(await api(speaking), { language: 'en', subtitles: 'off' })
    await ask(p, ['set_language', { app: 'zh' }])
    assert.equal(language(), 'zh')
    assert.equal((await api(speaking)).language, 'zh', 'and follows the app again')

    // Amadeus is Makise Kurisu. She answers in Japanese, whatever the app and the person speak,
    // until somebody sets something else for her.
    await api(speaking, 'PUT', { language: 'zh', subtitles: 'both' })
    await db.rows(sql`INSERT INTO characters(id, workspace_id, name, handle, model_mount_path, tts_voice_id,
      tts_config_json, persona_prompt, emotion_map_json, manifest_json, is_active)
      VALUES ('kurisu', ${w}, 'Amadeus', 'amadeus', '', '', '{}', '', '{}', '{}', 1)`)
    const hers = { language: 'ja', subtitles: 'both' }
    assert.deepEqual(await api(speaking), hers)
    await ask(p, ['say', '오늘 할 일을 알려 줘.'])
    assert.deepEqual([await api(speaking), language()], [hers, 'zh'])
    // The model repeats all it was told. Of that only the subtitle is for the user, the English is not.
    assert.equal(await ask(p, ['set_language', { app: 'ko' }]), '한국어 자막')
    assert.deepEqual([await api(speaking), language()], [hers, 'ko'])
    await api(speaking, 'PUT', { language: 'ko', subtitles: 'both' })
    assert.equal((await api(speaking)).language, 'ko')
    await api('/api/language', 'PUT', { language: 'zh' })
    assert.equal((await api(speaking)).language, 'ko', 'what is set for her stays')
    await api(speaking, 'PUT', { language: 'ja', subtitles: 'both' })
    assert.deepEqual(await api(speaking), hers)

    // A page changes one of these and sends back everything it was told.
    const told = await api(speaking)
    await api(speaking, 'PUT', { ...told, subtitles: 'translated' })
    assert.deepEqual(await api(speaking), { ...told, subtitles: 'translated' })

    await db.rows(sql`UPDATE users SET name='Kim'`)
    await app.close()
    const later = await open()
    assert.deepEqual(await later.api('/api/language'), { language: 'zh', chosen: true }, 'it is kept')
    await later.api('/api/language', 'PUT', { language: 'en' })
    assert.equal((await later.api('/api/auth/me')).user.name, 'Kim')
  }
)
