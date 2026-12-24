import assert from 'node:assert/strict'
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { sql } from '../../../apps/core/db/connect.ts'
import { evidence, quoteOf } from '../../../apps/core/src/arcadia/journal.ts'
import { memoryOf } from '../../../apps/core/src/arcadia/vault.ts'
import { mountCharacter } from '../../../apps/core/test/character-files.ts'
import { host, pc } from './fixture.mjs'

const steps = (...list) => JSON.stringify(list)
const pictures = process.env.AIBO_PICTURES
async function picture(page, name) {
  if (!pictures) return
  await mkdir(pictures, { recursive: true })
  // Sheets slide in.
  await page.waitForTimeout(500)
  await page.screenshot({ path: join(pictures, name + '.png') })
}

test('Aibo on the phone', { timeout: 170000 }, async (t) => {
  const it = await pc(t)
  const { owner, project, base } = it
  const mine = await it.phone()
  const { page, button, sheet } = mine
  const speak = page.getByRole('textbox', { name: /에게 말하기/ })
  const tell = async (words) => {
    await speak.fill(words)
    await speak.press('Enter')
  }

  await t.test('a code on the PC lets one phone in, once', async () => {
    const url = await it.key()
    assert.match(url, new RegExp('^https://' + host + '/mobile/\\?k='))
    const visitor = await it.phone({ installed: false })
    await visitor.page.goto(url)
    // In the browser the way to the home screen comes first, with a key for the app that will be there.
    await expect(visitor.page.getByRole('heading', { name: /홈 화면/ })).toBeVisible()
    const own = visitor.page.url()
    assert.notEqual(own, url)
    await page.goto(own)
    await expect(button('아이보')).toHaveAttribute('aria-current', 'page')
    assert.equal(new URL(page.url()).search, '', 'the key does not stay in the address')
    const { phones } = await owner.api('/api/phone')
    assert.deepEqual(
      phones.map((p) => p.name),
      ['iPhone'],
      'the page in the browser and the app are one phone'
    )
    const late = await it.phone()
    await late.page.goto(url)
    await expect(late.page.getByRole('heading', { name: 'PC에서 연결해 주세요' })).toBeVisible()
    await late.context.close()
  })

  await t.test('without a code the PC asks about a number', async () => {
    const window = await it.window()
    const other = await it.phone()
    await other.page.goto('https://' + host + '/')
    const number = other.page.locator('.gate-number')
    await expect(number).toHaveText(/^\d{4}$/)
    const asked = window.getByRole('alert').filter({ hasText: await number.innerText() })
    await asked.getByRole('button', { name: '네, 연결하기' }).click()
    await expect(other.button('아이보')).toBeVisible()
    await expect(asked).toHaveCount(0)
    // And it can be sent away again, at once.
    await window.getByRole('button', { name: '휴대폰에서 쓰기' }).click()
    const list = window.getByRole('list', { name: '연결된 휴대폰' })
    await expect(list.getByRole('listitem')).toHaveCount(2)
    await list.getByRole('button', { name: 'iPhone 연결 끊기' }).last().click()
    await expect(other.page.locator('.gate-number')).toBeVisible()
    await expect(button('아이보')).toBeVisible()
    await window.context().close()
    await other.context.close()
  })

  await t.test('she is on the first screen, and every other place is a sheet over her', async () => {
    await expect(sheet).toHaveCount(0)
    await expect(speak).toBeVisible()
    await button('이슈').tap()
    await expect(sheet.getByRole('heading', { name: '이슈' })).toBeVisible()
    const top = async () => (await sheet.boundingBox()).y
    // It rises, and rests where her face is still free.
    let half
    await expect
      .poll(async () => {
        const before = half
        half = await top()
        return half === before
      })
      .toBe(true)
    assert.ok(half > 200 && half < 260, String(half))
    await mine.swipe([200, half + 14], [200, 120])
    await expect.poll(top).toBeLessThan(12)
    await mine.swipe([200, 90], [200, 400], 30)
    await expect.poll(top).toBe(half)
    await mine.swipe([200, half + 14], [200, half + 60], 30)
    await expect.poll(top).toBe(half)
    await mine.swipe([200, half + 14], [200, 700], 6)
    await expect(sheet).toHaveCount(0)
    await button('이슈').tap()
    await expect(sheet).toBeVisible()
    await page.goBack()
    await expect(sheet).toHaveCount(0)
    await expect(button('아이보')).toHaveAttribute('aria-current', 'page')
  })

  await t.test('she answers, and the PC sees it too', async () => {
    const window = await it.window()
    await expect(window.getByRole('textbox', { name: '아이보에게 질문' })).toBeVisible()
    await tell(steps(['wait', 600], ['say', '네, 여기 있어요.']))
    await expect(page.locator('.words')).toContainText('네, 여기 있어요.')
    await expect(window.locator('.st-subtitle')).toContainText('네, 여기 있어요.')

    await tell(steps(['permit', 'npm publish'], ['say', '끝']))
    const card = page.locator('.words .ask')
    await expect(card).toContainText('npm publish')
    const there = window.locator('.st-ask')
    await expect(there).toContainText('npm publish')
    await card.getByRole('button').first().tap()
    await expect(card).toHaveCount(0)
    await expect(there).toHaveCount(0)
    await expect(page.locator('.words')).toContainText('allow')
    await window.context().close()
  })

  await t.test(
    'a question stays when the PC window is loaded anew, or the phone comes back',
    async () => {
      const room = await owner.api(base + '/channels', 'POST', {
        name: '연봉',
        kind: 'private',
        projectId: project.split('/').at(-1)
      })
      await owner.api(base + '/channels/' + room.id + '/messages', 'POST', {
        clientMsgId: crypto.randomUUID(),
        contentMd: '7%'
      })
      const window = await it.window()
      const field = window.getByRole('textbox', { name: '아이보에게 질문' })
      await field.fill(
        steps(['read', { things: ['#연봉'] }], ['permit', 'npm publish'], ['say', '둘 다 물어봤어요.'])
      )
      await field.press('Enter')
      const reading = window.locator('[data-aibo-consent]')
      await expect(reading).toContainText('#연봉')

      await window.reload()
      await expect(reading).toContainText('#연봉')
      await expect(reading).toHaveCount(1)
      // What was sent is not in the bar again.
      await expect(field).toHaveValue('')

      // The phone was not there when it was asked for.
      await page.reload()
      const card = page.locator('.words .ask')
      await expect(card).toContainText('#연봉')
      await button(/^오늘/).tap()
      await expect(sheet.locator('.ask')).toContainText('#연봉')
      await expect(page.locator('.words .ask')).toHaveCount(0)
      await page.goBack()

      // The PC's line is down while the phone answers.
      let back
      const down = new Promise((now) => (back = now))
      const line = '**/companion/watch'
      await window.route(line, async (route) => {
        await down
        await route.continue().catch(() => {})
      })
      const hidden = (value) =>
        window.evaluate((value) => {
          Object.defineProperty(document, 'hidden', { get: () => value, configurable: true })
          document.dispatchEvent(new Event('visibilitychange'))
        }, value)
      const again = window.waitForRequest((request) => request.url().includes('/companion/watch'))
      await hidden(true)
      await window.waitForTimeout(4200)
      await hidden(false)
      await again
      await card.getByRole('button', { name: '이번만' }).tap()
      await expect(card).not.toContainText('#연봉')
      await expect(reading).toHaveCount(1)
      back()
      await expect(reading).toHaveCount(0)
      await window.unroute(line)

      // What was sent is not typed again, what was not is.
      await speak.fill('아직 안 보낸 말')
      await page.reload()
      await expect(speak).toHaveValue('아직 안 보낸 말')
      await speak.fill('')

      const there = window.locator('.st-ask')
      await expect(there).toContainText('npm publish')
      await window.reload()
      await expect(there).toContainText('npm publish')
      await there.getByRole('button').first().click()
      await expect(there).toHaveCount(0)
      await expect(card).toHaveCount(0)
      // The answer stands in the window that only followed, once.
      await window.getByRole('button', { name: '지난 대화', exact: true }).click()
      await expect(window.locator('.st-said').filter({ hasText: '둘 다 물어봤어요.' })).toHaveCount(1)
      await window.context().close()
    }
  )

  await t.test('a touch opens the sound, and opens it again after a call', async () => {
    const other = await it.phone()
    await other.page.addInitScript(() => {
      const sounds = (window.sounds = [])
      window.AudioContext = class extends AudioContext {
        constructor(...given) {
          super(...given)
          sounds.push(this)
        }
      }
    })
    await other.page.goto(await it.key())
    await expect(other.button('아이보')).toBeVisible()
    const state = () => other.page.evaluate(() => window.sounds.map((sound) => sound.state).join())
    await other.page.touchscreen.tap(200, 300)
    await expect.poll(state).toBe('running')
    await other.page.evaluate(() => window.sounds[0].suspend())
    assert.equal(await state(), 'suspended')
    await other.page.touchscreen.tap(200, 300)
    await expect.poll(state).toBe('running')
    await other.context.close()
  })

  await t.test('her words come at once, and her voice as soon as it is awake', async () => {
    const folder = await it.voice()
    await mountCharacter(it.data, 'sora')
    await owner.api(base + '/characters', 'POST', { handle: 'sora' })
    await owner.api(base + '/characters/sora/activate', 'POST', {})
    await owner.api(base + '/voice/engine', 'POST', { action: 'connect' })
    const style = (language, subtitles) =>
      owner.api(base + '/assistant/speaking', 'PUT', { language, subtitles })
    await style('ja', 'off')
    const listen = async (context) => {
      await context.addInitScript(() => {
        window.heard = 0
        window.lit = []
        WakeLock.prototype.request = async () => {
          window.lit.push('on')
          return { release: async () => window.lit.push('off') }
        }
        const { start } = AudioBufferSourceNode.prototype
        AudioBufferSourceNode.prototype.start = function (...given) {
          window.heard++
          return start.apply(this, given)
        }
      })
    }
    const other = await it.phone()
    await listen(other.context)
    await other.page.goto(await it.key())
    const heard = (page) => page.evaluate(() => window.heard)
    const ask = async (words) => {
      const box = other.page.getByRole('textbox', { name: /에게 말하기/ })
      await box.fill(JSON.stringify([['say', words]]))
      await box.press('Enter')
    }
    // Without subtitles they are written only as long as nobody can hear them.
    await ask('목소리는 아직이에요.')
    await expect(other.page.locator('.words .subtitle')).toContainText('목소리는 아직이에요.')
    assert.equal(await heard(other.page), 0)
    await writeFile(join(folder, 'loaded'), '')
    await owner.api(base + '/voice/engine', 'POST', { action: 'prepare' })
    const window = await it.window()
    await listen(window.context())
    await window.reload()
    await expect(window.getByRole('textbox', { name: '아이보에게 질문' })).toBeVisible()
    await ask('이제 들려요.')
    await expect.poll(() => heard(other.page)).toBe(1)
    await expect(other.page.getByText('이제 들려요.')).toHaveCount(0)
    // The phone stays lit while she speaks, and no longer.
    const lit = () => other.page.evaluate(() => window.lit.join())
    await expect.poll(lit).toMatch(/^(on,off,)*on,off$/)
    // The PC only writes what was asked on the phone.
    await expect(window.locator('.st-subtitle')).toContainText('이제 들려요.')
    assert.equal(await heard(window), 0)
    await window.context().close()
    await other.context.close()
    await owner.api(base + '/voice/engine', 'POST', { action: 'forget' })
    await style('ko', 'both')
  })

  await t.test('issues are made, finished and taken back', async () => {
    await button('이슈').tap()
    await button('이슈 만들기').tap()
    const title = page.getByRole('dialog').getByRole('textbox', { name: '이슈 제목' })
    await title.fill('폰에서 적은 일')
    await title.press('Enter')
    await expect(sheet.getByRole('textbox', { name: '이슈 제목' })).toHaveValue('폰에서 적은 일')
    await sheet.getByRole('button', { name: '뒤로' }).tap()
    const state = async () =>
      (await owner.api(base + '/issues')).find((i) => i.title === '폰에서 적은 일').stateId
    const before = await state()
    await button('폰에서 적은 일 완료').tap()
    await expect.poll(state).not.toBe(before)
    await button('되돌리기').tap()
    await expect.poll(state).toBe(before)
    await expect(button('폰에서 적은 일 완료')).toBeVisible()
  })

  await t.test('what she changed goes back with one tap, on the phone and on the PC', async () => {
    const of = async (title) => (await owner.api(base + '/issues')).find((i) => i.title === title)
    const { issueKey: key } = await of('폰에서 적은 일')
    const change = (title) => ['quiet', ['write_issues', { issues: [{ key, title, priority: 'high' }] }]]
    await button('아이보').tap()
    await tell(steps(change('휴대폰에서 바꾼 일'), ['say', '바꿔 두었어요.']))
    await expect(page.locator('.toast')).toContainText('이슈 1개를 바꿨어요')
    await expect(page.locator('.results')).toContainText('휴대폰에서 바꾼 일')
    await button('되돌리기').tap()
    await expect(page.locator('.toast')).toContainText('되돌렸어요.')
    await expect.poll(async () => (await of('폰에서 적은 일'))?.priority).toBe('none')

    const window = await it.window()
    const ask = window.getByRole('textbox', { name: '아이보에게 질문' })
    await ask.fill(steps(change('PC에서 바꾼 일'), ['say', '여기서도 바꿨어요.']))
    await ask.press('Enter')
    const offer = window.locator('.d-toast').filter({ hasText: '실행 취소' })
    await expect(offer).toContainText('이슈 1개를 바꿨어요')
    await expect(page.locator('.words')).toContainText('여기서도 바꿨어요.')
    await expect(button('되돌리기')).toHaveCount(0)
    await expect.poll(() => of('PC에서 바꾼 일')).toBeTruthy()
    await offer.getByRole('button', { name: '실행 취소', exact: true }).click()
    await expect.poll(() => of('폰에서 적은 일')).toBeTruthy()
    await window.context().close()
  })

  await t.test('[T1][T5] what she does at set times is set, seen, told and taken away', async () => {
    const text = '오늘 마감은 두 개예요.'
    const task = { name: '아침 정리', task: steps(['say', text]), cron: '0 9 * * 1-5' }
    await tell(steps(['quiet', ['schedule_task', task]], ['say', '정해 뒀어요.']))
    await expect(page.locator('.words')).toContainText('정해 뒀어요.')
    // Her answer leads to all of them.
    await page.locator('.results').getByRole('button', { name: '예약한 일' }).tap()
    const row = sheet.getByRole('button', { name: /^아침 정리/ })
    await expect(row).toContainText('평일 오전 9:00')
    await row.tap()
    await sheet.getByRole('button', { name: '지금 하기' }).tap()
    await expect(sheet.locator('.went')).toContainText(text)
    // She tells it by herself, in her own words.
    await expect(page.locator('.words')).toContainText('소식을 들었어요.')
    await sheet.getByRole('switch').click()
    const kept = async () => (await owner.api(base + '/scheduled'))[0]
    await expect.poll(async () => (await kept()).on).toBe(false)
    await speak.fill('그리고 내일은 ')
    await sheet.getByRole('button', { name: '바꾸기' }).tap()
    await expect(speak).toHaveValue('그리고 내일은 “아침 정리” 바꿔 줘: ')
    await speak.fill('')
    await sheet.getByRole('button', { name: '바꾸기' }).tap()
    await expect(speak).toHaveValue('“아침 정리” 바꿔 줘: ')
    await speak.fill('')
    await sheet.getByRole('button', { name: '삭제' }).tap()
    await expect(sheet).toContainText('때맞춰 할 일을 말해 주세요')
    await button('되돌리기').tap()
    await expect(row).toBeVisible()
    await owner.api(base + '/scheduled/' + (await kept()).id, 'DELETE', undefined, 204)
    await button('아이보').tap()
  })

  await t.test('a terminal of the PC in the hand', async () => {
    await button(/^작업/).tap()
    await button('새로 시작').tap()
    await page.getByRole('dialog').getByRole('button', { name: '터미널' }).tap()
    const line = page.getByRole('textbox', { name: '세션에 입력' })
    await expect(line).toBeEnabled()
    await line.fill('echo 폰에서-$((40+2)); pwd')
    await button('보내기').tap()
    const rows = page.locator('.xterm-rows')
    await expect(rows).toContainText('폰에서-42')
    await button('세션 메뉴').tap()
    await page.getByRole('menuitem', { name: '이름 바꾸기' }).tap()
    await page.getByRole('textbox', { name: '세션 이름' }).fill('빌드 보기')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: '빌드 보기' })).toBeVisible()
    await button('뒤로').tap()
    const row = sheet.locator('.session').filter({ hasText: '빌드 보기' })
    await expect(row).toBeVisible()
    assert.equal(it.sessions.list().length, 1, 'it goes on when nobody looks')
    await row.tap()
    await expect(rows).toContainText('폰에서-42')
    await button('세션 메뉴').tap()
    await page.getByRole('menuitem', { name: '끝내기' }).tap()
    await expect(row).toHaveCount(0)
    await expect.poll(() => it.sessions.list().length).toBe(0)
  })

  await t.test('a page she has in hand is seen here, and used here', async () => {
    const { web } = it
    const last = (what) => web.done.findLast((d) => d.op === 'touch' && d.do === what) ?? {}
    await tell(steps(['open', { thing: 'https://library.example/' }]))
    await expect(page.locator('.doing')).toHaveCount(0)
    const { tabs } = await owner.api(project + '/tabs')
    const { id } = tabs.find((tab) => tab.url === 'https://library.example/')
    await tell(steps(['hand_over', { page: id.slice(0, 6), what: '도서관에 로그인해 주세요' }]))
    await expect(button('library.example, 크게 보기').locator('canvas[data-seen]')).toBeVisible()
    await button('여기서 하기').tap()
    // The page is laid out for the place it has here.
    const place = page.locator('.hand-box')
    // It slides in first.
    await expect.poll(async () => (await place.boundingBox()).x).toBe(0)
    const { width, height, x, y } = await place.boundingBox()
    await expect
      .poll(() => web.done.find((d) => d.op === 'lend') ?? {})
      .toMatchObject({
        width,
        height: Math.round(height)
      })
    await expect(place.locator('canvas[data-seen]')).toBeVisible()

    web.answer = { field: { kind: 'password', label: '비밀번호', value: '' } }
    await page.touchscreen.tap(x + width / 2, y + width / 4)
    await expect.poll(() => last('tap')).toMatchObject({ x: 500, y: expect.closeTo(250, -1) })
    const field = page.getByLabel('비밀번호')
    await expect(field).toHaveAttribute('type', 'password')
    await field.fill('열려라 1')
    await expect.poll(() => last('type')).toMatchObject({ text: '열려라 1' })
    await field.fill('열려라 12')
    // What was written is there before the next touch.
    web.answer = { field: { kind: 'choice', label: '', value: '가', options: ['가', '나'] } }
    await page.touchscreen.tap(x + 40, y + 40)
    await expect.poll(() => web.done.slice(-2).map((d) => d.text ?? d.do)).toEqual(['열려라 12', 'tap'])
    web.answer = { question: { kind: 'confirm', text: '바꿀까요?' } }
    await page.getByRole('radio', { name: '나' }).tap()
    await expect(page.getByText('바꿀까요?')).toBeVisible()
    web.answer = {}
    await button('확인').tap()
    await expect.poll(() => last('answer')).toMatchObject({ yes: true })
    assert.equal(last('choose').text, '나')
    // A finger that moves scrolls the page itself.
    await mine.swipe([x + 200, y + 500], [x + 200, y + 200])
    await expect
      .poll(() => web.done.reduce((far, d) => far + (d.do === 'scroll' ? d.dy : 0), 0))
      .toBeGreaterThan(500)

    await page.locator('.hand-over').tap()
    await expect(page.locator('.hand')).toHaveCount(0)
    await expect(speak).toBeVisible()
    assert.deepEqual(web.done.findLast((d) => d.op === 'leave').person, false)
    await expect(button('여기서 하기')).toHaveCount(0)
  })

  await t.test('the canvas is read, and changed by asking', async () => {
    await button('아이보').tap()
    const markdown = '**4,900원**으로 시작해요.\n\n| 요금 | 가격 |\n|---|---|\n| 달빛 | 4,900 |'
    await tell(steps(['write_document', { title: '요금 정리', text: markdown }]))
    const result = page.locator('.results').getByRole('button', { name: /요금 정리/ })
    await expect(result).toBeVisible()
    await result.tap()
    await expect(sheet.locator('table')).toContainText('달빛')
    await expect(speak).toHaveAttribute('placeholder', '이 문서에 대해 말하기')
    await button('프로젝트').tap()
    await expect(page.getByText('읽기 전용')).toBeVisible()
    await expect(button(/아이보에게 수정 요청/)).toHaveCount(1)
    await expect(sheet.getByText('요금 정리').first()).toBeVisible()
  })

  await t.test('a finding of a research is taken out as a page of its own', async () => {
    const found = '정률이 가장 싸요.\n\n| 업체 | 수수료 |\n|---|---|\n| 해님 | 3% |'
    const map = {
      state: 'done',
      branches: [{ id: 'b1', title: '요금 비교', state: 'found', way: [], found, sources: [] }]
    }
    const research = await owner.api(project + '/documents', 'POST', {
      title: '결제 업체 조사',
      markdown: '해님을 추천해요.'
    })
    await it.db.rows(sql`UPDATE board_cards SET
      payload_json=${JSON.stringify({ documentId: research.id, title: '결제 업체 조사', map })}
      WHERE id=${research.id}`)
    // Saved once more, so that the phone hears of it.
    await owner.api(project + '/documents/' + research.id, 'PUT', { revision: 1, mode: 'page' })
    await button('아이보').tap()
    await button('프로젝트').tap()
    await sheet.getByText('결제 업체 조사').tap()
    await sheet.getByText('조사 과정').tap()
    await sheet.getByText('과정과 근거').tap()
    const takeOut = sheet.getByRole('button', { name: '문서로 꺼내기' })
    assert.ok((await takeOut.boundingBox()).height >= 44)
    await takeOut.scrollIntoViewIfNeeded()
    await takeOut.tap()
    await expect(sheet.getByRole('heading', { name: '요금 비교' })).toBeVisible()
    await expect(sheet.locator('table')).toContainText('해님')
    await page.goBack()
    await page.goBack()
  })

  await t.test('a photo is made small, asked about once and really seen', async () => {
    await button('아이보').tap()
    const [choose] = await Promise.all([
      page.waitForEvent('filechooser'),
      button('사진이나 파일 보여 주기').tap()
    ])
    // As large as the camera of a phone makes them.
    const photo = await page.evaluate(async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 4032
      canvas.height = 3024
      canvas.getContext('2d').fillRect(0, 0, 4032, 3024)
      const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.9))
      return Array.from(new Uint8Array(await blob.arrayBuffer()))
    })
    await choose.setFiles({ name: 'IMG_1.jpeg', mimeType: 'image/jpeg', buffer: Buffer.from(photo) })
    await expect(page.getByRole('img', { name: 'IMG_1.jpeg' })).toBeVisible()
    await speak.fill(steps(['seen', 0]))
    await expect(button('보내기')).toBeEnabled()
    await button('보내기').tap()
    const card = page.getByRole('group', { name: '보여 줄까요?' })
    await expect(card).toContainText('IMG_1.jpg')
    await card.getByRole('button', { name: '앞으로도' }).tap()
    await expect(card).toHaveCount(0)
    await expect(page.locator('.words')).toContainText('image image/jpeg')
    const [file] = (await owner.api(project + '/pages')).filter((x) => x.title === 'IMG_1.jpg')
    assert.equal(file.kind, 'picture')
    const size = await page.evaluate(
      async (path) => {
        const bitmap = await createImageBitmap(await (await fetch(path)).blob())
        return [bitmap.width, bitmap.height]
      },
      project + '/files/' + file.file
    )
    assert.deepEqual(size, [2200, 1650])
  })

  await t.test('another project has its own issues and its own talk', async () => {
    await button('드래곤, 메뉴 열기').tap()
    await button('새 프로젝트').tap()
    await page.getByRole('textbox', { name: '프로젝트 이름' }).fill('블로그')
    await button('만들기').tap()
    await expect(button('블로그, 메뉴 열기')).toBeVisible()
    await expect(sheet).toHaveCount(0)
    await button('이슈').tap()
    await expect(sheet.getByText('아직 이슈가 없어요')).toBeVisible()
    await sheet.getByRole('radio', { name: '모든 프로젝트' }).tap()
    await expect(sheet.getByText('폰에서 적은 일')).toBeVisible()
    // A list that fills the screen covers the name of the project. Aibo's place shows it again.
    await button('아이보').tap()
    await button('블로그, 메뉴 열기').tap()
    await sheet.getByRole('button', { name: '지난 대화' }).tap()
    await expect(sheet.getByText('아직 나눈 대화가 없어요')).toBeVisible()
    await button('아이보').tap()
    await button('블로그, 메뉴 열기').tap()
    await sheet.getByRole('radio', { name: '드래곤' }).tap()
    await expect(button('드래곤, 메뉴 열기')).toBeVisible()
  })

  await t.test('a question of another project leaves the stage with it', async () => {
    const window = await it.window()
    const field = window.getByRole('textbox', { name: '아이보에게 질문' })
    await field.fill(steps(['read', { things: ['#연봉'] }], ['say', '봤어요.']))
    await field.press('Enter')
    const card = page.locator('.words .ask')
    await expect(card).toContainText('#연봉')
    const due = page.locator('.hud .due b')
    await expect(due).toHaveCount(0)
    const changeTo = async (from, to) => {
      await button(from + ', 메뉴 열기').tap()
      // Her question may lie over the list.
      await sheet.getByRole('radio', { name: to }).dispatchEvent('click')
      await expect(button(to + ', 메뉴 열기')).toBeVisible()
      await button('아이보').tap()
      await expect(sheet).toHaveCount(0)
    }
    // Elsewhere it is not on the stage, and it waits under “Today”.
    await changeTo('드래곤', '블로그')
    await expect(card).toHaveCount(0)
    await expect(due).toHaveText('1')
    await changeTo('블로그', '드래곤')
    await expect(card).toContainText('#연봉')
    await expect(due).toHaveCount(0)
    await card.getByRole('button', { name: '이번만' }).tap()
    await expect(card).toHaveCount(0)
    await window.context().close()
  })

  await t.test(
    'what she wants to remember is asked about, and what she remembers is there',
    async () => {
      const memory = memoryOf(it.ctx, { workspaceId: it.w, user: { id: owner.userId } })
      const seen = [12, 13, 14, 15, 16, 17].map((day) =>
        evidence({ day: '2026-12-' + day, time: '09:05' }, quoteOf(day + '일에도 결론부터 써 줘'))
      )
      const note = { title: '결론의 자리', kind: 'preference', body: '결론은 끝에 둔다.' }
      await memory.save({ ...note, when: '긴 문서를 쓸 때', everywhere: true }, undefined, {
        seen,
        skill: 'research',
        confirmed: true
      })
      await memory.saveDream({
        date: '2026-12-18',
        digest: '하나를 물어봐요.',
        changes: [],
        question: {
          text: '늘 결론부터 말할까요?',
          note: { ...note, body: '결론부터 말한다.', when: '긴 문서를 쓸 때', everywhere: true },
          was: note.body,
          seen,
          status: 'pending'
        }
      })
      await page.reload()
      await button(/^확인할 것/).tap()
      const card = sheet.getByRole('group', { name: '늘 결론부터 말할까요?' })
      await expect(card).toContainText('지금까지는' + note.body)
      const yes = card.getByRole('button', { name: '네, 늘 그렇게' })
      // Where the answer stands on its card. The list may scroll under a finger.
      const place = () =>
        yes.evaluate((answer) => {
          const [y, top] = [answer, answer.closest('.card')].map((el) => el.getBoundingClientRect().y)
          return Math.round(y - top)
        })
      const before = await place()
      await card.getByRole('button', { name: '왜요?' }).tap()
      const reasons = card.getByRole('list', { name: '본 것' }).getByRole('listitem')
      await expect(reasons).toHaveCount(5)
      await expect(reasons.first()).toContainText('17일에도 결론부터')
      // The answers did not move.
      assert.equal(await place(), before)
      await card.getByRole('button', { name: '1개 더 보기' }).tap()
      await expect(reasons).toHaveCount(6)
      await yes.tap()
      await expect(card).toHaveCount(0)
      await expect.poll(async () => (await memory.list())[0].body).toBe('결론부터 말한다.')
      assert.deepEqual(await owner.api(base + '/arcadia/vault/question'), {})

      await button('아이보').tap()
      await button(/메뉴 열기/).tap()
      await button('기억').tap()
      const kept = sheet.locator('.kept').filter({ hasText: '결론의 자리' })
      await kept.locator('summary').tap()
      await expect(kept.locator('.chips span')).toHaveText(['긴 문서를 쓸 때', '조사'])
      await expect(kept.getByRole('list', { name: '본 것' }).getByRole('listitem')).toHaveCount(5)
      await kept.getByRole('button', { name: '잊기' }).tap()
      await expect(kept).toHaveCount(0)
      await button('되돌리기').tap()
      await expect(kept).toHaveCount(1)

      // The nights wait while the model has nothing left to give. Until when, it says there.
      const json = {
        ...(await owner.api(base + '/arcadia/vault')),
        resting: '2036-01-02T03:00:00.000Z'
      }
      const asked = (url) => url.pathname === base + '/arcadia/vault'
      await page.route(asked, (route) => route.fulfill({ json }))
      await button('아이보').tap()
      await button(/메뉴 열기/).tap()
      await button('기억').tap()
      await expect(sheet.locator('.resting')).toContainText('1월 2일')
      await page.unroute(asked)
    }
  )

  await t.test('it waits for the PC and goes on by itself', async () => {
    await button('아이보').tap()
    it.line.reach(false)
    await expect(page.getByText('연결 중…')).toBeVisible({ timeout: 15000 })
    it.line.reach(true)
    await expect(page.getByText('연결 중…')).toHaveCount(0, { timeout: 25000 })
    await tell(steps(['say', '다시 왔네요.']))
    await expect(page.locator('.words')).toContainText('다시 왔네요.')
  })

  await t.test('the app opens without the PC, and she comes when it is back', async () => {
    const other = await it.phone({ worker: true })
    await other.page.goto(await it.key())
    await expect(other.button('아이보')).toBeVisible()
    await other.page.evaluate(async () => {
      await navigator.serviceWorker.ready
      if (!navigator.serviceWorker.controller)
        await new Promise((next) => navigator.serviceWorker.addEventListener('controllerchange', next))
    })
    it.line.reach(false)
    await other.page.goto('https://' + host + '/mobile/')
    await expect(other.page.getByRole('heading', { name: 'PC와 연결되지 않았어요' })).toBeVisible({
      timeout: 15000
    })
    it.line.reach(true)
    await expect(other.button('아이보')).toBeVisible({ timeout: 15000 })
    await other.context.close()
  })
})

test('the agent Aibo talks through is changed on the phone', { timeout: 60000 }, async (t) => {
  const it = await pc(t)
  const { owner, base } = it
  const bin = process.env.PATH.split(':')[0]
  // An agent installed on the machine that runs the test must be neither found nor started.
  process.env.PATH = bin
  const [agy, codex] = [join(bin, 'agy'), join(bin, 'codex')]
  // One program stands in for both and goes by how it is called.
  await copyFile(agy, codex)
  const found = () => owner.api(base + '/desktop?refresh=1')
  await found()
  const talks = async () => (await owner.api(base + '/desktop')).settings.brain

  const { page, button, sheet } = await it.phone({ size: { width: 390, height: 844 } })
  await page.goto(await it.key())
  const open = async () => {
    await button(/메뉴 열기/).tap()
    await sheet.getByRole('button', { name: '설정' }).tap()
  }
  const agents = sheet.getByRole('radiogroup', { name: '대화 에이전트' })
  const agent = (name) => agents.getByRole('radio', { name })
  const model = sheet.getByRole('combobox', { name: '모델' })
  const fits = async (name) => {
    for (const size of [
      { width: 320, height: 568 },
      { width: 390, height: 844 }
    ]) {
      await page.setViewportSize(size)
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(size.width)
      const { low, wide } = await sheet.locator('.settings').evaluate((settings) => ({
        low: [...settings.querySelectorAll('button, a, select, label')]
          .map((one) => [one.textContent, one.getBoundingClientRect().height])
          .filter(([, height]) => Math.round(height) < 44),
        wide: [document.documentElement, settings.closest('.sheet-body')]
          .map((box) => box.scrollWidth - box.clientWidth)
          .filter((over) => over > 0)
      }))
      assert.deepEqual({ low, wide }, { low: [], wide: [] }, `${size.width} wide`)
      await picture(page, `phone-agent-${name}-${size.width}`)
    }
  }

  await t.test('the agents that were found are there to press, with their models', async () => {
    await open()
    await expect(agents.getByRole('radio')).toHaveText([/AGY$/, /Codex$/])
    await expect(agent('AGY')).toBeChecked()
    await expect(model).toHaveValue('gemini-helium-high')
    await fits('agy')
  })

  await t.test('a press counts at once, and each agent keeps the model it had', async () => {
    await model.selectOption('gemini-4-neon-low')
    await expect.poll(talks).toMatchObject({ agent: 'agy', model: 'gemini-4-neon-low' })

    let release
    const held = new Promise((now) => (release = now))
    await page.route('**/desktop', async (route) => {
      if (route.request().method() === 'PUT') await held
      await route.continue()
    })
    await agent('Codex').tap()
    // It shows before the PC has answered.
    await expect(agent('Codex')).toBeChecked()
    assert.equal((await talks()).agent, 'agy')
    release()
    await expect.poll(async () => (await talks()).agent).toBe('codex')
    await page.unroute('**/desktop')

    await expect(model).toHaveValue('')
    await expect(model.locator('option:checked')).toHaveText('Codex 기본값')
    await model.selectOption({ label: 'Stand-in' })
    await expect.poll(talks).toMatchObject({ agent: 'codex', model: 'gpt-stand-in' })
    await agent('AGY').tap()
    await expect.poll(talks).toMatchObject({ agent: 'agy', model: 'gemini-4-neon-low' })
    await expect(model).toHaveValue('gemini-4-neon-low')
    await agent('Codex').tap()
    await expect.poll(talks).toMatchObject({ agent: 'codex', model: 'gpt-stand-in' })
    await agent('AGY').tap()
    await expect.poll(talks).toMatchObject({ agent: 'agy' })
  })

  await t.test('what the PC refuses goes back, and says why', async () => {
    await rm(codex)
    await agent('Codex').tap()
    await expect(page.locator('.toast')).toContainText('선택한 실행 위치에 에이전트가 없어요.')
    await expect(agent('AGY')).toBeChecked()
    assert.equal((await talks()).agent, 'agy')

    // The phone still lists a model that the agent has dropped since.
    const gone = {
      id: 'gone-model',
      name: 'Gemini Experimental Thinking Preview with Extended Reasoning (High)'
    }
    await page.route('**/desktop/models?*', async (route) => {
      const listed = await route.fetch()
      if (!listed.ok()) return route.fulfill({ response: listed })
      await route.fulfill({ json: [...(await listed.json()), gone] })
    })
    await button('아이보').tap()
    await open()
    await model.selectOption(gone.id)
    await expect(page.getByText('선택한 모델이 설치된 에이전트의 목록에 없어요.')).toBeVisible()
    await expect(model).toHaveValue('gemini-4-neon-low')
    assert.equal((await talks()).model, 'gemini-4-neon-low')
    // A name that long is cut off and pushes nothing aside.
    await page.route('**/desktop', async (route) => {
      const status = await (await route.fetch()).json()
      status.settings.brain.model = gone.id
      await route.fulfill({ json: status })
    })
    await button('아이보').tap()
    await open()
    await expect(model).toHaveValue(gone.id)
    await fits('long')
    await page.unroute('**/desktop')
  })

  await t.test('without an agent it says where to connect one', async () => {
    await rm(agy)
    await found()
    await button('아이보').tap()
    await open()
    await expect(sheet.getByText('PC에서 먼저 에이전트를 연결해 주세요.')).toBeVisible()
    await expect(agents).toHaveCount(0)
    await expect(model).toHaveCount(0)
    await fits('none')
  })
})
