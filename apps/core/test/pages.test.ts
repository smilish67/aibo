import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { Actor } from '../src/contract.ts'
import { createDocument } from '../src/desk/documents.ts'
import { installDesk } from '../src/desk/index.ts'
import { saveView } from '../src/desk/views.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'

test('the canvas as a list, for a screen too small to be one', async (t) => {
  const { owner, project, p, w, ctx, origin } = await live(t, [installWork, installDesk])
  const actor = {
    user: { id: owner.userId, email: '', name: '' },
    workspaceId: w,
    role: 'owner',
    deviceId: owner.deviceId
  } as Actor
  await createDocument(
    ctx,
    actor,
    p,
    {
      title: '요금 비교',
      markdown:
        '## 결론\n\n**달빛**으로 [시작해요](https://one.example/a).\n\n| 요금 | 값 |\n|---|---|\n| 달빛 | 4,900 |'
    },
    'page-1'
  )
  await saveView(ctx, actor, p, 'view-1', { title: '점수판', html: '<h1>점수판</h1>' })
  const form = new FormData()
  form.set('file', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], '화이트보드.jpg'))
  const upload = await fetch(origin + project + '/companion-files?requestId=' + randomUUID(), {
    method: 'POST',
    headers: { cookie: owner.cookie, origin },
    body: form
  })
  assert.equal(upload.status, 200)
  const list = await owner.api(project + '/pages')
  const page = list.find((x: { id: string }) => x.id === 'page-1')
  assert.equal(page.kind, 'page')
  assert.equal(page.title, '요금 비교')
  // The first words that say something, without marks, headings and tables.
  assert.equal(page.excerpt, '달빛으로 시작해요.')
  const view = list.find((x: { id: string }) => x.id === 'view-1')
  assert.deepEqual([view.kind, view.version, view.excerpt], ['view', 1, ''])
  const picture = list.find((x: { kind: string }) => x.kind === 'picture')
  assert.equal(picture.title, '화이트보드.jpg')
  assert.match(picture.file, /^[0-9a-f-]{36}$/)
  assert.deepEqual(
    [picture.x, picture.y].map((n) => typeof n),
    ['number', 'number']
  )
  assert(list[0].at >= list.at(-1).at, 'the latest first')

  const full = await owner.api(project + '/pages/page-1')
  assert.equal(full.document, true)
  assert.match(full.text, /\| 달빛 \| 4,900 \|/)
  assert.match(full.text, /https:\/\/one\.example\/a/)
  await owner.api(project + '/pages/none', 'GET', undefined, 404)
  assert.equal((await fetch(origin + project + '/pages', { headers: { origin } })).status, 401)
})
