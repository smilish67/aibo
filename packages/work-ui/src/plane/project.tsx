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
import { tr } from '@aibo/words'
import { Overlay, person, stamp, write, useData } from '../shared.tsx'
import { Created } from './create.tsx'
import { Alert, usePlane } from './context.tsx'
import { day, plusDays, keys, type Item } from './model.ts'
const kinds = { cycles: tr('Cycle'), modules: tr('Module'), labels: tr('Labels') }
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
    remove,
    used
  } = usePlane()
  const shown = names.filter(
    (kind) =>
      kind === 'labels' || (kind === 'cycles' ? used('cycle', [library]) : used('module', [library]))
  )
  const [kind, setKind] = useState<Kind>(shown[0]!)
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
        {(shown.length > 1 ? shown : []).map((n) => (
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
      <select
        disabled={busy}
        aria-label={tr('Things to manage')}
        value={id}
        onChange={(e) => select(e.target.value)}
      >
        <option value="">{tr('New {kinds}', { kinds: kinds[kind] })}</option>
        {options(library[kind])}
      </select>
      <form key={kind + item?.id} className="aw-form" onSubmit={save}>
        <label>
          {tr('Name')}
          <input name="name" required maxLength={200} defaultValue={item?.name} />
        </label>
        {kind === 'cycles' ? (
          <>
            <label>
              {tr('Start date')}
              <input type="date" name="startDate" defaultValue={item?.startDate ?? ''} />
            </label>
            <label>
              {tr('End date')}
              <input type="date" name="endDate" defaultValue={item?.endDate ?? ''} />
            </label>
            <label>
              {tr('Status')}
              <input required name="status" defaultValue={item?.status ?? tr('To do')} />
            </label>
          </>
        ) : kind === 'labels' ? (
          <label>
            {tr('Colour')}
            <input type="color" name="color" defaultValue={item?.color ?? '#6f91dc'} />
          </label>
        ) : (
          <>
            <label>
              {tr('Description')}
              <input name="description" defaultValue={item?.description} />
            </label>
            <label>
              {tr('Lead')}
              <select name="leadId" defaultValue={item?.leadId ?? ''}>
                <option value="">{tr('None')}</option>
                {options(catalog.people)}
              </select>
            </label>
          </>
        )}
        <div className="aw-actions">
          <button disabled={busy} className="aw-primary">
            {tr('Save')}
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
              {tr('Delete')}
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
        {tr('Project name')}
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
        {tr('Identifier')}
        <input
          required={!create}
          pattern="[A-Z][A-Z0-9]{0,9}"
          placeholder={create ? tr('Created for you') : undefined}
          value={automatic ? '' : identifier}
          onChange={(e) => {
            setShouldAutoSyncIdentifier(false)
            change(sanitize(e.target.value))
          }}
          aria-invalid={invalid}
        />
      </label>
      {duplicate && !automatic ? (
        <small role="alert">{tr('This identifier is already in use.')}</small>
      ) : (
        <small>
          {tr('{note}Capital letters and digits, starting with a letter, up to 10', {
            note: create && tr('Leave it empty to have one made.') + ' '
          })}
        </small>
      )}
      <button className="aw-primary" disabled={busy || invalid || !name.trim()}>
        {create ? tr('Create project§form') : tr('Save changes§issue')}
      </button>
    </form>
  )
}
function Settings() {
  const { client, path, project, lib, setManage, run, refresh } = usePlane()
  const [settings, set] = useState(lib.settings)
  const names = {
    intake: tr('Requests'),
    views: tr('Shared views'),
    cycles: tr('Cycle'),
    modules: tr('Module')
  }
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
        {tr('Project time zone')}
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
      <button className="aw-primary">{tr('Save settings')}</button>
    </form>
  )
}
export function Manage() {
  const { manage, setManage, catalog, project, setError } = usePlane()
  const label = {
    catalog: tr('Manage items'),
    settings: tr('Features'),
    project: tr('General'),
    newProject: tr('Create project')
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
const statuses = {
  pending: tr('Waiting'),
  accept: tr('Accept'),
  decline: tr('Decline'),
  duplicate: tr('Duplicate§status')
}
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
    else c.setError(tr('Only administrators can handle requests.'))
  }
  function review(data: { action: string; until?: string | null; issueId?: string }) {
    void run(async () => {
      await write(client, path + '/' + current.id, data, 'PATCH')
      advance()
      if (data.action === 'snooze')
        c.notify(
          data.until ? tr('Put off the review.') : tr('No longer put off.'),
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
        <p>{tr("The project {projectName} doesn't take requests.", { projectName })}</p>
        {admin && <button onClick={() => c.setManage('settings')}>{tr('Features')}</button>}
        <button onClick={() => c.setIntake(false)}>{tr('Back to issues')}</button>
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
            {tr('Not handled')}
          </button>
          <button
            aria-pressed={closed}
            onClick={() => {
              tab(true)
              select('')
            }}
          >
            {tr('Closed')}
          </button>
          <button aria-label={tr('Refresh requests')} onClick={() => refresh((v) => v + 1)}>
            <RefreshCw />
          </button>
          {canWrite && (
            <button onClick={() => set('new')}>
              <Plus />
              {tr('New request')}
            </button>
          )}
        </div>
        {tickets.error ? (
          <p role="alert">{tr("Couldn't load the requests.")}</p>
        ) : !rows.length ? (
          <p className="aw-empty">{tickets.data ? tr('No requests.') : tr('Loading…')}</p>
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
                {row.snoozedUntil ? tr('Put off') : statuses[row.status]} · {stamp(row.createdAt)}
              </small>
              {row.title}
            </button>
          ))
        )}
      </section>
      <section className="aw-scroll aw-pad">
        <div className="pl-line">
          <strong>{tr('{projectName} · requests', { projectName })}</strong>
          <div className="pl-spacer" />
          <button aria-label={tr('Close requests')} onClick={() => c.setIntake(false)}>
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
              <button onClick={() => c.open(current.issueId!)}>{tr('Open the linked issue')}</button>
            )}
            {current.snoozedUntil && (
              <small>
                {tr('Put off until {snoozedUntil} · {timezone}', {
                  snoozedUntil: current.snoozedUntil,
                  timezone: lib.settings.timezone
                })}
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
                  {tr('Accept')}
                </button>
                <button onClick={() => action(() => set('decline'))}>{tr('Decline')}</button>
                <button
                  onClick={() =>
                    action(() =>
                      current.snoozedUntil ? review({ action: 'snooze', until: null }) : set('snooze')
                    )
                  }
                >
                  {current.snoozedUntil ? tr('Stop putting off') : tr('Put off')}
                </button>
                <button onClick={() => action(() => set('duplicate'))}>{tr('Mark as duplicate')}</button>
              </div>
            )}
          </>
        )}
      </section>
      {modal && (
        <Overlay
          title={
            {
              new: tr('New request'),
              decline: tr('Decline request'),
              snooze: tr('Put off review'),
              duplicate: tr('Choose the original issue')
            }[modal]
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
                {tr('Title')}
                <input name="title" maxLength={255} required data-autofocus />
              </label>
              <label>
                {tr('Description')}
                <textarea name="descriptionMd" maxLength={100000} />
              </label>
              <button className="aw-primary">{tr('Send request')}</button>
            </form>
          ) : modal === 'decline' ? (
            <div className="aw-pad">
              <p>{current.title}</p>
              <button onClick={() => review({ action: 'decline' })}>{tr('Yes, decline')}</button>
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
                {tr('Day to look at it again')}
                <input required type="date" name="until" defaultValue={tomorrow} min={tomorrow} />
              </label>
              <small>{lib.settings.timezone}</small>
              <button>{tr('Use this date')}</button>
            </form>
          ) : (
            <div className="aw-pad">
              <input
                data-autofocus
                type="search"
                aria-label={tr('Search the original')}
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
