import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { saveView } from '../../../apps/core/src/desk/views.ts'
import { pc } from './fixture.mjs'

test('a view on the phone keeps what is entered', { timeout: 60000 }, async (t) => {
  const it = await pc(t)
  const { owner, project } = it
  const [, workspaceId, projectId] = /workspaces\/([^/]+)\/projects\/([^/]+)/.exec(project)
  const actor = {
    user: { id: owner.userId, email: '', name: '' },
    deviceId: owner.deviceId,
    workspaceId,
    role: 'owner'
  }
  const id = randomUUID()
  // Nobody is at the PC who could look at how it turned out.
  const off = AbortSignal.abort()
  const html = `<script>
    const { h, show, keep } = aibo
    const state = keep({ text: '', done: false })
    show(() => [
      h('textarea', { 'aria-label': '메모', value: state.text, oninput: (e) => (state.text = e.target.value) }),
      h('button', { 'aria-pressed': String(state.done), onclick: () => (state.done = !state.done) }, '끝났어요')
    ])
  </script>`
  await saveView(it.ctx, actor, projectId, id, { title: '장보기', html }, off)
  const state = async () => (await owner.api(project + '/views/' + id + '/state')).value

  const { page, button } = await it.phone()
  await page.goto(await it.key())
  await button('프로젝트').tap()
  await button(/장보기/).tap()
  const screen = page.getByRole('region', { name: '장보기' })
  const view = screen.frameLocator('iframe')
  const field = view.getByLabel('메모')

  await t.test('also the last words before it is closed', async () => {
    await field.fill('우유')
    await field.fill('우유랑 달걀')
    await screen.getByRole('button', { name: '닫기' }).evaluate((close) => close.click())
    await expect(screen).toHaveCount(0)
    await expect.poll(state).toEqual({ text: '우유랑 달걀', done: false })
    await button(/장보기/).tap()
    await expect(field).toHaveValue('우유랑 달걀')
  })

  await t.test('together with what the PC enters meanwhile', async () => {
    const { value, version } = await owner.api(project + '/views/' + id + '/state')
    await owner.api(project + '/views/' + id + '/state', 'PUT', {
      value: { ...value, text: '우유랑 달걀이랑 빵' },
      version
    })
    await view.getByRole('button', { name: '끝났어요' }).tap()
    await expect.poll(state).toEqual({ text: '우유랑 달걀이랑 빵', done: true })
    await expect(field).toHaveValue('우유랑 달걀이랑 빵')
  })
})
