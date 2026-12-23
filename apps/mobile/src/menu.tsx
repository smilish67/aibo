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
import { post, projectPath } from '@aibo/client'
import type { AssistantLink } from '@aibo/protocol'
import { failure, NewProject, Quiet, since, useHost, useRead } from './host'
import { allowNotices, noticesPossible, stopNotices } from './notices'
import { Text } from './paper'
import { Results } from './stage'
import type { Style, Voice } from './voice'

export function Menu() {
  const { projects, projectId, selectProject, push, go, pc, workspace } = useHost()
  const [naming, name] = useState(false)
  const places = [
    ['talks', '지난 대화', MessagesSquare],
    ['channels', '채널', Hash],
    ...(pc ? ([['memory', '기억', BookHeart]] as const) : []),
    ['settings', '설정', Gear]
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
      <h2>프로젝트</h2>
      <section className="rows" role="radiogroup" aria-label="프로젝트">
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
              <span>새 프로젝트</span>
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
type Said = { id: string; prompt: string; text: string; links?: AssistantLink[]; trail?: Trail }
/** What was said before. The newest words are at the bottom, where the eye starts. */
export function Talks() {
  const { client, workspace, projectId, deviceId, root } = useHost()
  const path = (projectId ? projectPath(workspace.id, projectId) : root) + '/conversation'
  const said = useRead<Said[]>(client, path, ['aibo:reply'], deviceId)
  const end = useRef<HTMLDivElement>(null)
  const count = said.data?.length
  useLayoutEffect(() => {
    if (count) end.current?.closest('.sheet-body')?.scrollTo(0, 1e7)
  }, [count])
  return (
    <div className="page talks">
      <Quiet read={said} empty={said.data && !count && '아직 나눈 대화가 없어요'}>
        {said.data?.map((t) => (
          <article key={t.id}>
            {t.prompt && <p className="mine">{t.prompt}</p>}
            <Text source={t.text} />
            {!!t.links?.length && <Results links={t.links} />}
            {!!t.trail?.steps.length && (
              <details>
                <summary>
                  과정 {t.trail.steps.length} <ChevronDown />
                </summary>
                <ol className="way">
                  {t.trail.steps.map((s, i) => (
                    <li key={i}>
                      <span>{s.label.replace(/^https?:\/\/(www\.)?/, '')}</span>
                    </li>
                  ))}
                </ol>
                {t.trail.files.map((f) => (
                  <div className="line" key={f.path}>
                    <span>{f.path}</span>
                    <small>
                      +{f.added} −{f.removed}
                    </small>
                  </div>
                ))}
                {t.trail.pages.map((p) => (
                  <a key={p.url} className="line" href={p.url} target="_blank" rel="noopener noreferrer">
                    <span>{p.title}</span>
                  </a>
                ))}
              </details>
            )}
          </article>
        ))}
        <div ref={end} />
      </Quiet>
    </div>
  )
}

const kinds = {
  decision: ['결정', '#8fb2f2'],
  preference: ['취향', '#e79dc2'],
  lesson: ['배운 점', '#e3b96a'],
  fact: ['사실', '#76c9ab']
} as const
type Kind = keyof typeof kinds
type Kept = {
  id: string
  title: string
  kind: Kind
  project?: string
  updated: string
  guess: boolean
  seen: string[]
  times?: number
  enough?: number
  body: string
}
type Dream = { date: string; digest: string; changes: unknown[] }
export function Memory() {
  const { client, root, run, notify } = useHost()
  const path = root + '/arcadia/vault'
  const vault = useRead<{ memories: Kept[]; dreams: Dream[] }>(client, path, [
    'arcadia:question',
    'aibo:reply'
  ])
  const [only, choose] = useState<Kind>()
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
  const put = (m: Kept, how: 'archive' | 'wrong' | 'right') =>
    void run(async () => {
      const { name } = await client.request<{ name?: string }>(
        path + (how === 'archive' ? '/archive' : '/guess'),
        post(how === 'archive' ? { title: m.title } : { title: m.title, right: how === 'right' })
      )
      vault.reload()
      if (how === 'archive') notify('잊었어요.', () => restore(name))
      if (how === 'wrong') notify('다시 짐작하지 않을게요.', () => restore(name))
    })
  return (
    <div className="page memory">
      <Quiet read={vault} empty={all && !all.length && '함께 일하면 여기에 쌓여요'}>
        {night && (
          <details className="group night">
            <summary>
              <h2>밤사이 정리한 것</h2>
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
              aria-label="기억 찾기"
              placeholder="찾기"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
        )}
        <div className="pick" role="group" aria-label="종류">
          {(Object.keys(kinds) as Kind[]).map((k) => (
            <button key={k} aria-pressed={only === k} onClick={() => choose(only === k ? undefined : k)}>
              <i className="dot" style={{ color: kinds[k][1] }} />
              {kinds[k][0]}
            </button>
          ))}
        </div>
        {shown?.map((m) => (
          <details className="kept" key={m.id}>
            <summary>
              <i className="dot" data-guess={m.guess || undefined} style={{ color: kinds[m.kind][1] }} />
              <span>{m.title}</span>
              {m.guess && <small>짐작</small>}
            </summary>
            <Text
              source={m.body.replace(
                /\[\[([^\]|#]+)(?:[|#]([^\]]*))?\]\]/g,
                (_, t, label) => label || t
              )}
            />
            <small>
              {[
                kinds[m.kind][0],
                m.project,
                m.guess &&
                  (m.times! < m.enough!
                    ? m.enough! - m.times! + '번 더 보이면 쓰기 시작해요'
                    : '이렇게 쓰고 있어요'),
                since(m.updated)
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
            <div className="choices">
              {m.guess ? (
                <>
                  <button onClick={() => put(m, 'right')}>맞아요</button>
                  <button onClick={() => put(m, 'wrong')}>아니에요</button>
                </>
              ) : (
                <button onClick={() => put(m, 'archive')}>잊기</button>
              )}
            </div>
          </details>
        ))}
        {shown && !shown.length && !!all?.length && <div className="empty">없어요</div>}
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
      <h2>말하는 언어</h2>
      <Pick<Style['language']>
        label="말하는 언어"
        value={style.language}
        options={{ ko: '한국어', ja: '日本語', en: 'English' }}
        change={(language) => void restyle({ ...style, language })}
      />
      <h2>자막</h2>
      <Pick<Style['subtitles']>
        label="자막"
        value={style.language === 'ko' && style.subtitles !== 'off' ? 'both' : style.subtitles}
        options={
          style.language === 'ko'
            ? { both: '보기', off: '없음' }
            : { both: '둘 다', korean: '한국어', original: '원문', off: '없음' }
        }
        change={(subtitles) => void restyle({ ...style, subtitles })}
      />
      <section className="rows">
        <label>
          <Volume2 />
          <span>목소리</span>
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
              알림
              {!possible && <small>홈 화면에 추가한 앱에서 켤 수 있어요</small>}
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
                    notify('아이폰 설정에서 알림을 켤 수 있어요.')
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
          <h2>워크스페이스</h2>
          <section className="rows" role="radiogroup" aria-label="워크스페이스">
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
              <span>이 폰 연결 끊기</span>
            </button>
          )
        ) : (
          <button className="bad" onClick={() => void run(logout)}>
            <span>로그아웃</span>
            <small>{user.email}</small>
          </button>
        )}
      </section>
      <a className="fine" href="/source.html" target="_blank" rel="noopener noreferrer">
        소스 코드와 라이선스
      </a>
    </div>
  )
}
