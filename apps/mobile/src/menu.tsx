import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Bell,
  BookHeart,
  Check,
  ChevronDown,
  ChevronRight,
  Hash,
  MessagesSquare,
  Plus,
  Search,
  Settings as Gear,
  Smartphone,
  Volume2
} from 'lucide-react'
import {
  chooseLanguage,
  dayMarks,
  dayName,
  evidenceOf,
  memoryKinds,
  memoryText,
  post,
  projectPath,
  restingLine,
  skillName,
  voices,
  type Memory as Remembered,
  type MemoryKind,
  type MemoryVault,
  type Speaking
} from '@aibo/client'
import type { AssistantLink } from '@aibo/protocol'
import { language, languages, tr, type Language } from '@aibo/words'
import { rich } from '@aibo/words/react'
import { Engine } from './engine'
import { failure, NewProject, Quiet, since, useHost, useRead } from './host'
import { allowNotices, noticesPossible, stopNotices } from './notices'
import { Text } from './paper'
import { Results } from './stage'
import type { Voice } from './voice'

export function Menu() {
  const { projects, projectId, selectProject, push, go, workspace } = useHost()
  const [naming, name] = useState(false)
  const places = [
    ['talks', tr('Earlier talk'), MessagesSquare],
    ['channels', tr('Channels'), Hash],
    // Guests have no memory of their own.
    ...(workspace.role !== 'guest' ? ([['memory', tr('Memory'), BookHeart]] as const) : []),
    ['settings', tr('Settings'), Gear]
  ] as const
  return (
    <div className="page menu">
      <section className="rows">
        {places.map(([at, label, Icon]) => (
          <button key={at} onClick={() => push({ at })}>
            <Icon />
            <span>{label}</span>
            <ChevronRight />
          </button>
        ))}
      </section>
      <h2>{tr('Projects')}</h2>
      <section className="rows" role="radiogroup" aria-label={tr('Projects')}>
        {projects
          .filter((p) => !p.archivedAt)
          .map((p) => (
            <button
              key={p.id}
              role="radio"
              aria-checked={p.id === projectId}
              onClick={() => {
                if (p.id !== projectId) selectProject(p.id)
                go('aibo')
              }}
            >
              <span>{p.name}</span>
              {p.id === projectId && <Check />}
            </button>
          ))}
        {workspace.role !== 'guest' &&
          (naming ? (
            <NewProject done={() => name(false)} />
          ) : (
            <button onClick={() => name(true)}>
              <Plus />
              <span>{tr('New project')}</span>
            </button>
          ))}
      </section>
    </div>
  )
}

type Trail = {
  steps: { kind: string; label: string }[]
  pages: { url: string; title: string }[]
  files: { path: string; added: number; removed: number }[]
}
type Said = { id: string; at?: string; links?: AssistantLink[] } & (
  { restricted: true } | { restricted: false; prompt: string; text: string; trail?: Trail }
)
/** How an answer came about, folded up. */
function Way({ trail }: { trail: Trail }) {
  return (
    <details>
      <summary>
        {tr('{count} {count/step/steps}', { count: trail.steps.length })} <ChevronDown />
      </summary>
      <ol className="way">
        {trail.steps.map((s, i) => (
          <li key={i}>
            <span>{s.label.replace(/^https?:\/\/(www\.)?/, '')}</span>
          </li>
        ))}
      </ol>
      {trail.files.map((f) => (
        <div className="line" key={f.path}>
          <span>{f.path}</span>
          <small>
            +{f.added} −{f.removed}
          </small>
        </div>
      ))}
      {trail.pages.map((p) => (
        <a key={p.url} className="line" href={p.url} target="_blank" rel="noopener noreferrer">
          <span>{p.title}</span>
        </a>
      ))}
    </details>
  )
}

/** What was said before. The newest words are at the bottom, where the eye starts. */
export function Talks() {
  const { client, workspace, projectId, deviceId, root } = useHost()
  const path = (projectId ? projectPath(workspace.id, projectId) : root) + '/conversation'
  const said = useRead<Said[]>(client, path, ['aibo:reply'], deviceId)
  const end = useRef<HTMLDivElement>(null)
  const count = said.data?.length
  const days = dayMarks(said.data?.map((t) => t.at) ?? [])
  useLayoutEffect(() => {
    if (count) end.current?.closest('.sheet-body')?.scrollTo(0, 1e7)
  }, [count])
  return (
    <div className="page talks">
      <Quiet read={said} empty={said.data && !count && tr('No conversations yet')}>
        {said.data?.map((t, i) => (
          <article key={t.id}>
            {days[i] && <h2>{days[i]}</h2>}
            {t.restricted ? (
              <p className="unkept">{tr("The conversation wasn't saved, to protect your privacy.")}</p>
            ) : (
              <>
                {t.prompt && <p className="mine">{t.prompt}</p>}
                <Text source={t.text} />
              </>
            )}
            {!!t.links?.length && <Results links={t.links} />}
            {!t.restricted && !!t.trail?.steps.length && <Way trail={t.trail} />}
          </article>
        ))}
        <div ref={end} />
      </Quiet>
    </div>
  )
}

/** What a memory rests on. The phone has no record of a day to go to. */
export function Sources({ lines }: { lines: string[] }) {
  const [all, more] = useState(false)
  const entries = evidenceOf(lines)
  if (!entries.length) return null
  return (
    <div className="sources">
      <ol aria-label={tr('What it saw')}>
        {entries.slice(0, all ? entries.length : 5).map((e) => (
          <li key={e.line}>
            {e.day && <time dateTime={e.day + 'T' + e.time}>{dayName(e.day)}</time>}
            <span>{e.words}</span>
          </li>
        ))}
      </ol>
      {entries.length > 5 && (
        <button aria-expanded={all} onClick={() => more(!all)}>
          {all ? tr('Show less') : tr('{count} more', { count: entries.length - 5 })}
        </button>
      )}
    </div>
  )
}

export function Memory() {
  const { client, root, run, notify } = useHost()
  const path = root + '/arcadia/vault'
  const vault = useRead<MemoryVault>(client, path, ['arcadia:question', 'aibo:reply'])
  const [only, choose] = useState<MemoryKind>()
  const [query, search] = useState('')
  const all = vault.data?.memories
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = all
    ?.filter(
      (m) =>
        (!only || m.kind === only) &&
        words.every((w) =>
          (m.title + '\n' + m.body + '\n' + (m.project ?? '')).toLowerCase().includes(w)
        )
    )
    .sort((a, b) => b.updated.localeCompare(a.updated))
  const night = vault.data?.dreams.find((d) => d.changes.length)
  const restore = (name?: string) =>
    void run(() => client.request(path + '/restore', post({ name }))).then(vault.reload)
  const put = (m: Remembered, how: 'archive' | 'wrong' | 'right') =>
    void run(async () => {
      const { name } = await client.request<{ name?: string }>(
        path + (how === 'archive' ? '/archive' : '/guess'),
        post(how === 'archive' ? { title: m.title } : { title: m.title, right: how === 'right' })
      )
      vault.reload()
      if (how === 'archive') notify(tr('Forgotten.'), () => restore(name))
      if (how === 'wrong') notify(tr("It won't be guessed again."), () => restore(name))
    })
  return (
    <div className="page memory">
      {vault.data?.resting && <p className="resting">{restingLine(vault.data.resting)}</p>}
      <Quiet read={vault} empty={all && !all.length && tr('It fills up as you work together')}>
        {night && (
          <details className="group night">
            <summary>
              <h2>{tr('Sorted overnight')}</h2>
              <small>{night.changes.length}</small>
              <ChevronDown />
            </summary>
            <Text source={night.digest} />
          </details>
        )}
        {(all?.length ?? 0) > 9 && (
          <label className="find">
            <Search />
            <input
              type="search"
              aria-label={tr('Search memory')}
              placeholder={tr('Find')}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
        )}
        <div className="pick" role="group" aria-label={tr('Kind')}>
          {(Object.keys(memoryKinds) as MemoryKind[]).map((k) => (
            <button key={k} aria-pressed={only === k} onClick={() => choose(only === k ? undefined : k)}>
              <i className="dot" style={{ color: memoryKinds[k][1] }} />
              {memoryKinds[k][0]}
            </button>
          ))}
        </div>
        {shown?.map((m) => (
          <details className="kept" key={m.id}>
            <summary>
              <i
                className="dot"
                data-guess={m.guess || undefined}
                style={{ color: memoryKinds[m.kind][1] }}
              />
              <span>{m.title}</span>
              {m.guess && <small>{tr('Guess')}</small>}
            </summary>
            {(m.when || m.skill) && (
              <div className="chips">
                {m.when && <span>{m.when}</span>}
                {m.skill && <span>{skillName(m.skill)}</span>}
              </div>
            )}
            <Text source={memoryText(m.body)} />
            <Sources lines={m.seen} />
            <small>
              {[
                memoryKinds[m.kind][0],
                m.project,
                m.guess &&
                  (m.times < m.enough!
                    ? tr('Used once it shows up {note} more {note/time/times}', {
                        note: m.enough! - m.times
                      })
                    : tr('How it is used')),
                since(m.updated)
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
            <div className="choices">
              {m.guess ? (
                <>
                  <button onClick={() => put(m, 'right')}>{tr("That's right")}</button>
                  <button onClick={() => put(m, 'wrong')}>{tr("That's wrong")}</button>
                </>
              ) : (
                <button onClick={() => put(m, 'archive')}>{tr('Forget')}</button>
              )}
            </div>
          </details>
        ))}
        {shown && !shown.length && !!all?.length && <div className="empty">{tr('Nothing')}</div>}
      </Quiet>
    </div>
  )
}

function Pick<T extends string>({
  label,
  value,
  options,
  change
}: {
  label: string
  value: T
  options: Partial<Record<T, string>>
  change: (value: T) => void
}) {
  return (
    <div className="pick" role="radiogroup" aria-label={label}>
      {(Object.keys(options) as T[]).map((key) => (
        <button key={key} role="radio" aria-checked={value === key} onClick={() => change(key)}>
          {options[key]}
        </button>
      ))}
    </div>
  )
}
export function Settings({ voice }: { voice: Voice }) {
  const { client, pc, notify, workspace, workspaces, selectWorkspace, logout, run, user } = useHost()
  const { style, restyle, muted, silence } = voice
  const foreign = style.language !== language()
  const phone = useRead<{ phone: { id: string; name: string }; notified: boolean }>(
    client,
    pc ? '/api/phone' : undefined
  )
  const possible = noticesPossible()
  const [notified, set] = useState(false)
  const known = phone.data?.notified
  useEffect(() => {
    if (known !== undefined) set(known && possible && Notification.permission === 'granted')
  }, [known, possible])
  return (
    <div className="page settings">
      {pc && <Engine />}
      <h2>{tr('Language')}</h2>
      <Pick<Language>
        label={tr('Language')}
        value={language()}
        options={languages}
        change={(which) => void run(() => chooseLanguage(which))}
      />
      <h2>{tr('Spoken language')}</h2>
      <Pick<Language>
        label={tr('Spoken language')}
        value={style.language}
        options={voices}
        change={(language) => void restyle({ ...style, language })}
      />
      <h2>{tr('Subtitles')}</h2>
      <Pick<Speaking['subtitles']>
        label={tr('Subtitles')}
        value={!foreign && style.subtitles !== 'off' ? 'both' : style.subtitles}
        options={
          foreign
            ? {
                both: tr('Both'),
                translated: voices[language()],
                original: tr('Original'),
                off: tr('None')
              }
            : { both: tr('Show'), off: tr('None') }
        }
        change={(subtitles) => void restyle({ ...style, subtitles })}
      />
      <section className="rows">
        <label>
          <Volume2 />
          <span>{tr('Voice')}</span>
          <input
            type="checkbox"
            role="switch"
            checked={!muted}
            onChange={(e) => silence(!e.target.checked)}
          />
        </label>
        {pc && (
          <label>
            <Bell />
            <span>
              {rich('Notifications{note}', {
                note: !possible && <small>{tr('Turn them on in the app on your Home Screen')}</small>
              })}
            </span>
            <input
              type="checkbox"
              role="switch"
              disabled={!possible || !phone.data}
              checked={notified}
              onChange={(e) => {
                const on = e.target.checked
                set(on)
                void (on ? allowNotices(client) : stopNotices(client).then(() => true)).then(
                  (done) => {
                    if (done) return
                    set(false)
                    notify(tr("Turn notifications on in the iPhone's Settings."))
                  },
                  (error) => {
                    set(!on)
                    notify(failure(error))
                  }
                )
              }}
            />
          </label>
        )}
      </section>
      {workspaces.length > 1 && (
        <>
          <h2>{tr('Workspace')}</h2>
          <section className="rows" role="radiogroup" aria-label={tr('Workspace')}>
            {workspaces.map((w) => (
              <button
                key={w.id}
                role="radio"
                aria-checked={w.id === workspace.id}
                onClick={() => selectWorkspace(w.id)}
              >
                <span>{w.name}</span>
                {w.id === workspace.id && <Check />}
              </button>
            ))}
          </section>
        </>
      )}
      <section className="rows">
        {pc ? (
          phone.data && (
            <button
              className="bad"
              onClick={() =>
                void run(async () => {
                  await client.request('/api/phone/devices/' + phone.data!.phone.id, {
                    method: 'DELETE'
                  })
                  location.reload()
                })
              }
            >
              <Smartphone />
              <span>{tr('Disconnect this phone')}</span>
            </button>
          )
        ) : (
          <button className="bad" onClick={() => void run(logout)}>
            <span>{tr('Log out')}</span>
            <small>{user.email}</small>
          </button>
        )}
      </section>
      <a className="fine" href="/source.html" target="_blank" rel="noopener noreferrer">
        {tr('Source code and licences')}
      </a>
    </div>
  )
}
