/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 * Adapted by Aibo contributors on 2026-12-18. Project identifier controls, native feature switches, atomic intake review and timezone-aware snoozing.
 * 2026-12-20 Aibo contributors: allow Core to allocate an identifier for name-only creation.
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/projects/create/root.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/project/create/common-attributes.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/project/form.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/inbox/content/inbox-issue-header.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/inbox/sidebar/root.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/inbox/modals/snooze-issue-modal.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/inbox/modals/select-duplicate.tsx
 */
import { useState, useEffect, type FormEvent } from 'react'
import { Trash2, Plus, RefreshCw, X } from 'lucide-react'
import type { Project } from '@aibo/protocol'
import { Overlay, person, stamp, write, useData } from '../shared.tsx'
import { Created } from './create.tsx'
import { Alert, usePlane } from './context.tsx'
import { day, plusDays, keys, type Item } from './model.ts'
const kinds = { cycles: '사이클', modules: '모듈', labels: '라벨' }
type Kind = keyof typeof kinds
const names = Object.keys(kinds) as Kind[]
function options(items: Item[]) {
  return items.map((i) => (
    <option key={i.id} value={i.id}>
      {i.name}
    </option>
  ))
}
function nullable(data: FormData, key: string) {
  return data.get(key) || null
}
function Catalog() {
  const {
    p,
    path: base,
    catalog,
    run,
    refresh,
    project,
    lib: library,
    setError,
    moving,
    remove
  } = usePlane()
  const [kind, setKind] = useState<Kind>('cycles')
  const [id, select] = useState('')
  const item = library[kind].find((i) => i.id === id)
  const path = base + '/projects/' + project + '/' + kind
  const [saving, setSaving] = useState(false)
  const busy = saving || moving.has(id)
  useEffect(() => {
    setError('')
  }, [kind, id, project, setError])
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setSaving(true)
    const data = new FormData(e.currentTarget)
    const patch = {
      ...Object.fromEntries(data),
      ...(kind === 'cycles'
        ? { startDate: nullable(data, 'startDate'), endDate: nullable(data, 'endDate') }
        : kind === 'modules'
          ? { leadId: nullable(data, 'leadId') }
          : {})
    }
    void run(async () => {
      const saved = await write<Item>(
        p.client,
        path + (item ? '/' + id : ''),
        patch,
        item ? 'PATCH' : 'POST'
      )
      select(saved.id)
      refresh()
    }).finally(() => setSaving(false))
  }
  return (
    <div className="aw-pad">
      <div className="aw-actions">
        {names.map((n) => (
          <button
            key={n}
            disabled={busy}
            aria-pressed={kind === n}
            onClick={() => {
              setKind(n)
              select('')
            }}
          >
            {kinds[n]}
          </button>
        ))}
      </div>
      <select disabled={busy} aria-label="관리 항목" value={id} onChange={(e) => select(e.target.value)}>
        <option value="">새 {kinds[kind]}</option>
        {options(library[kind])}
      </select>
      <form key={kind + item?.id} className="aw-form" onSubmit={save}>
        <label>
          이름
          <input name="name" required maxLength={200} defaultValue={item?.name} />
        </label>
        {kind === 'cycles' ? (
          <>
            <label>
              시작일
              <input type="date" name="startDate" defaultValue={item?.startDate ?? ''} />
            </label>
            <label>
              종료일
              <input type="date" name="endDate" defaultValue={item?.endDate ?? ''} />
            </label>
            <label>
              상태
              <input required name="status" defaultValue={item?.status ?? '예정'} />
            </label>
          </>
        ) : kind === 'labels' ? (
          <label>
            색상
            <input type="color" name="color" defaultValue={item?.color ?? '#6f91dc'} />
          </label>
        ) : (
          <>
            <label>
              설명
              <input name="description" defaultValue={item?.description} />
            </label>
            <label>
              리드
              <select name="leadId" defaultValue={item?.leadId ?? ''}>
                <option value="">없음</option>
                {options(catalog.people)}
              </select>
            </label>
          </>
        )}
        <div className="aw-actions">
          <button disabled={busy} className="aw-primary">
            저장
          </button>
          {item && (
            <button
              type="button"
              disabled={busy}
              className="pl-danger"
              onClick={async () => {
                if (await remove(project, kind, id, item.name)) select('')
              }}
            >
              <Trash2 />
              삭제
            </button>
          )}
        </div>
      </form>
    </div>
  )
}

function ProjectForm({ create }: { create: boolean }) {
  const c = usePlane()
  const project = create ? undefined : c.catalog.projects.find((p) => p.id === c.project)
  const [name, setName] = useState(project?.name ?? '')
  const [identifier, change] = useState(project?.keyPrefix ?? '')
  const [shouldAutoSyncIdentifier, setShouldAutoSyncIdentifier] = useState(create)
  const sanitize = (text: string) =>
    text
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .replace(/^[0-9]+/, '')
      .slice(0, 10)
  const duplicate = c.catalog.projects.some((p) => p.id !== project?.id && identifier === p.keyPrefix)
  const automatic = create && (!identifier || (shouldAutoSyncIdentifier && duplicate))
  const invalid = !automatic && (!identifier || duplicate)
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="aw-pad"
      onSubmit={(e) => {
        e.preventDefault()
        if (invalid || !name.trim() || busy) return
        setBusy(true)
        void c
          .run(async () => {
            const result = await write<Project>(
              c.client,
              c.path + '/projects' + (project ? '/' + project.id : ''),
              { name, keyPrefix: automatic ? undefined : identifier },
              create ? 'POST' : 'PATCH'
            )
            c.setManage(undefined)
            c.refresh()
            c.reload()
            if (create) c.setScope(result.id)
          })
          .finally(() => setBusy(false))
      }}
    >
      <label>
        프로젝트 이름
        <input
          required
          data-autofocus
          maxLength={200}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            if (shouldAutoSyncIdentifier) change(sanitize(e.target.value))
          }}
        />
      </label>
      <label>
        식별자
        <input
          required={!create}
          pattern="[A-Z][A-Z0-9]{0,9}"
          placeholder={create ? '자동 생성' : undefined}
          value={automatic ? '' : identifier}
          onChange={(e) => {
            setShouldAutoSyncIdentifier(false)
            change(sanitize(e.target.value))
          }}
          aria-invalid={invalid}
        />
      </label>
      {duplicate && !automatic ? (
        <small role="alert">이미 사용 중인 식별자입니다.</small>
      ) : (
        <small>
          {create && '비워 두면 자동으로 생성됩니다. '}영문으로 시작하는 영문 대문자와 숫자 조합, 최대
          10자
        </small>
      )}
      <button className="aw-primary" disabled={busy || invalid || !name.trim()}>
        {create ? '프로젝트 생성' : '변경사항 저장'}
      </button>
    </form>
  )
}
function Settings() {
  const { client, path, project, lib, setManage, run, refresh } = usePlane()
  const [settings, set] = useState(lib.settings)
  const names = { intake: '접수', views: '공유 보기', cycles: '사이클', modules: '모듈' }
  return (
    <form
      className="aw-pad"
      onSubmit={(e) => {
        e.preventDefault()
        void run(async () => {
          await write(client, path + '/projects/' + project + '/issue-settings', settings, 'PUT')
          refresh()
          setManage(undefined)
        })
      }}
    >
      {keys(names).map((k) => (
        <button
          type="button"
          key={k}
          role="switch"
          aria-checked={!!settings[k]}
          onClick={() => set({ ...settings, [k]: Number(!settings[k]) })}
        >
          {names[k]}
          <span className="pl-switch" />
        </button>
      ))}
      <label>
        프로젝트 시간대
        <input
          required
          value={settings.timezone}
          onChange={(e) => set({ ...settings, timezone: e.target.value })}
          list="pl-timezones"
        />
      </label>
      <datalist id="pl-timezones">
        {Intl.supportedValuesOf('timeZone').map((t) => (
          <option key={t}>{t}</option>
        ))}
      </datalist>
      <button className="aw-primary">설정 저장</button>
    </form>
  )
}
export function Manage() {
  const { manage, setManage, catalog, project, setError } = usePlane()
  const label = {
    catalog: '항목 관리',
    settings: '기능 설정',
    project: '일반 설정',
    newProject: '프로젝트 만들기'
  }
  if (!manage) return null
  return (
    <Overlay
      title={
        (manage === 'newProject' ? '' : catalog.projects.find((x) => x.id === project)?.name + ' · ') +
        label[manage]
      }
      close={() => {
        setError('')
        setManage(undefined)
      }}
    >
      <Alert />
      {manage === 'catalog' ? (
        <>
          <Catalog />
          <Created />
        </>
      ) : manage === 'settings' ? (
        <Settings />
      ) : (
        <ProjectForm create={manage === 'newProject'} />
      )}
    </Overlay>
  )
}
type Ticket = {
  id: string
  title: string
  authorId: string
  descriptionMd: string
  status: keyof typeof statuses
  createdAt: string
  issueId: string | null
  snoozedUntil: string | null
}
const statuses = { pending: '대기', accept: '수락', decline: '거절', duplicate: '중복' }
export function Intake() {
  const c = usePlane()
  const { project, lib, client, run, canWrite, admin, catalog } = c
  const path = c.path + '/projects/' + project + '/issue-intake'
  const [version, refresh] = useState(0)
  const tickets = useData<Ticket[]>(client, lib.settings.intake ? path : undefined, version + c.version)
  const [closed, tab] = useState(false)
  const [id, select] = useState('')
  const [modal, set] = useState<'decline' | 'new' | 'duplicate' | 'snooze'>()
  const [query, search] = useState('')
  const rows = (tickets.data ?? []).filter((r) =>
    closed ? r.status !== 'pending' : r.status === 'pending'
  )
  const current = rows.find((r) => r.id === id) ?? rows[0]
  const index = rows.indexOf(current)
  const tomorrow = plusDays(day(new Date(), lib.settings.timezone), 1)
  const onClose = () => {
    set(undefined)
    search('')
  }
  function advance() {
    select(rows[index + 1]?.id ?? rows[index - 1]?.id ?? '')
    refresh((v) => v + 1)
    onClose()
  }
  function action(job: () => void) {
    if (admin) job()
    else c.setError('관리자만 접수 건을 처리할 수 있습니다.')
  }
  function review(data: { action: string; until?: string | null; issueId?: string }) {
    void run(async () => {
      await write(client, path + '/' + current.id, data, 'PATCH')
      advance()
      if (data.action === 'snooze')
        c.notify(
          data.until ? '검토를 보류했습니다.' : '보류를 해제했습니다.',
          () =>
            void run(async () => {
              await write(
                client,
                path + '/' + current.id,
                { action: 'snooze', until: current.snoozedUntil },
                'PATCH'
              )
              select(current.id)
              refresh((v) => v + 1)
            })
        )
    })
  }
  useEffect(() => {
    function navigate(e: KeyboardEvent) {
      if (
        !current ||
        e.defaultPrevented ||
        e.isComposing ||
        c.selected ||
        document.querySelector('dialog[open]') ||
        (e.target as Element)?.closest?.('input,textarea,select,[contenteditable=true]')
      )
        return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const nextIssueIndex =
          e.key === 'ArrowDown' ? (index + 1) % rows.length : (index - 1 + rows.length) % rows.length
        select(rows[nextIssueIndex].id)
      }
    }
    document.addEventListener('keydown', navigate)
    return () => document.removeEventListener('keydown', navigate)
  })
  const projectName = catalog.projects.find((x) => x.id === project)?.name
  if (!lib.settings.intake)
    return (
      <div className="pl-empty">
        <p>{projectName} 프로젝트에서 접수를 사용하지 않습니다.</p>
        {admin && <button onClick={() => c.setManage('settings')}>기능 설정</button>}
        <button onClick={() => c.setIntake(false)}>이슈로 돌아가기</button>
      </div>
    )
  return (
    <div className="pl-intake-screen">
      <section className="aw-scroll">
        <div className="pl-line">
          <button
            aria-pressed={!closed}
            onClick={() => {
              tab(false)
              select('')
            }}
          >
            미처리
          </button>
          <button
            aria-pressed={closed}
            onClick={() => {
              tab(true)
              select('')
            }}
          >
            종료
          </button>
          <button aria-label="접수 새로 고침" onClick={() => refresh((v) => v + 1)}>
            <RefreshCw />
          </button>
          {canWrite && (
            <button onClick={() => set('new')}>
              <Plus />새 접수
            </button>
          )}
        </div>
        {tickets.error ? (
          <p role="alert">접수를 불러오지 못했습니다.</p>
        ) : !rows.length ? (
          <p className="aw-empty">{tickets.data ? '접수 건이 없습니다.' : '불러오는 중…'}</p>
        ) : (
          rows.map((row) => (
            <button
              key={row.id}
              className="pl-ticket"
              aria-pressed={current === row}
              onClick={() => select(row.id)}
              ref={(el) => {
                if (el && current === row) el.scrollIntoView({ block: 'nearest' })
              }}
            >
              <small>
                {row.snoozedUntil ? '보류' : statuses[row.status]} · {stamp(row.createdAt)}
              </small>
              {row.title}
            </button>
          ))
        )}
      </section>
      <section className="aw-scroll aw-pad">
        <div className="pl-line">
          <strong>{projectName} · 접수</strong>
          <div className="pl-spacer" />
          <button aria-label="접수 닫기" onClick={() => c.setIntake(false)}>
            <X />
          </button>
        </div>
        {current && (
          <>
            <h3>{current.title}</h3>
            <small>
              {person(catalog.people, current.authorId)} · {stamp(current.createdAt)}
            </small>
            <p>{current.descriptionMd}</p>
            {current.issueId && (
              <button onClick={() => c.open(current.issueId!)}>연결된 이슈 열기</button>
            )}
            {current.snoozedUntil && (
              <small>
                {current.snoozedUntil}까지 보류 · {lib.settings.timezone}
              </small>
            )}
            {canWrite && !closed && (
              <div className="aw-actions">
                <button
                  className="aw-primary"
                  onClick={() =>
                    action(() =>
                      c.edit({
                        project,
                        seed: { title: current.title, descriptionMd: current.descriptionMd },
                        accept: { id: current.id, done: advance }
                      })
                    )
                  }
                >
                  수락
                </button>
                <button onClick={() => action(() => set('decline'))}>거절</button>
                <button
                  onClick={() =>
                    action(() =>
                      current.snoozedUntil ? review({ action: 'snooze', until: null }) : set('snooze')
                    )
                  }
                >
                  {current.snoozedUntil ? '보류 해제' : '보류'}
                </button>
                <button onClick={() => action(() => set('duplicate'))}>중복 지정</button>
              </div>
            )}
          </>
        )}
      </section>
      {modal && (
        <Overlay
          title={
            { new: '새 접수', decline: '접수 거절', snooze: '검토 보류', duplicate: '원본 이슈 선택' }[
              modal
            ]
          }
          close={onClose}
        >
          <Alert />
          {modal === 'new' ? (
            <form
              className="aw-pad"
              onSubmit={(e) => {
                e.preventDefault()
                const data = Object.fromEntries(new FormData(e.currentTarget))
                void run(async () => {
                  const saved = await write<Ticket>(client, path, data)
                  tab(false)
                  select(saved.id)
                  refresh((v) => v + 1)
                  onClose()
                })
              }}
            >
              <label>
                제목
                <input name="title" maxLength={255} required data-autofocus />
              </label>
              <label>
                설명
                <textarea name="descriptionMd" maxLength={100000} />
              </label>
              <button className="aw-primary">접수 등록</button>
            </form>
          ) : modal === 'decline' ? (
            <div className="aw-pad">
              <p>{current.title}</p>
              <button onClick={() => review({ action: 'decline' })}>거절 확인</button>
            </div>
          ) : modal === 'snooze' ? (
            <form
              className="aw-pad"
              onSubmit={(e) => {
                e.preventDefault()
                review({ action: 'snooze', until: String(new FormData(e.currentTarget).get('until')) })
              }}
            >
              <label>
                다시 검토할 날짜
                <input required type="date" name="until" defaultValue={tomorrow} min={tomorrow} />
              </label>
              <small>{lib.settings.timezone}</small>
              <button>날짜 적용</button>
            </form>
          ) : (
            <div className="aw-pad">
              <input
                data-autofocus
                type="search"
                aria-label="원본 검색"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              {c.all
                .filter(
                  (r) =>
                    r.projectId === project &&
                    !r.archivedAt &&
                    (r.issueKey + ' ' + r.title).toLowerCase().includes(query.toLowerCase())
                )
                .map((r) => (
                  <button
                    className="aw-hit"
                    key={r.id}
                    onClick={() => review({ action: 'duplicate', issueId: r.id })}
                  >
                    {r.issueKey} · {r.title}
                  </button>
                ))}
            </div>
          )}
        </Overlay>
      )}
    </div>
  )
}
