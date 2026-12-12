import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  Blocks,
  Check,
  ChevronRight,
  Cloud,
  Database,
  LockKeyhole,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Unplug
} from 'lucide-react'
import {
  type ConnectorServer,
  type ConnectorDirectory,
  type ExternalTool
} from '../../../shared/connectors'
import { clock, dayOf } from '../../../shared/schedule'
import { preferences } from '../../../shared/guide'
import { Badge } from '../character/Character'
import { errorText, ipc, Loading, useAction, useDesk } from '../app'
import { ConnectionEditor, ReadDialog, serverRef } from './Connection'
import { ToolForm } from './ToolForm'
import './connectors.css'

export function ConnectorsView() {
  const { who, route } = useDesk()
  return <ConnectorDesk key={who.id + '-' + route.seq} />
}
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().trim()
type Panel = 'add' | 'settings' | 'read' | 'disconnect'

function ConnectorDesk() {
  const { who, state, route, notify } = useDesk()
  const zone = state.settings.timezone
  const [data, fill] = useState<ConnectorDirectory>()
  const [selected, choose] = useState('')
  const [toolId, pick] = useState(route.tab ?? '')
  const [panel, open] = useState<Panel>()
  const [query, search] = useState('')
  const [enabled, filter] = useState(false)
  const [error, fail] = useState('')
  const [epoch, reload] = useState(0)
  const { act, busy } = useAction()
  const servers = data?.servers ?? []
  const server = servers.find((x) => x.id === selected) ?? servers[0]
  const tools = server?.tools ?? []
  const count = tools.filter((t) => t.enabled).length
  const visible = useMemo(() => {
    const word = normalize(query)
    return tools.filter(
      (t) =>
        (!enabled || t.enabled) &&
        (!word || normalize(t.title + ' ' + t.name + ' ' + t.description).includes(word))
    )
  }, [tools, query, enabled])
  const tool = tools.find((t) => t.id === toolId)
  const close = () => open(undefined)
  const reset = () => {
    close()
    reload((n) => n + 1)
  }
  function swap(id: string) {
    choose(id)
    pick('')
    search('')
    filter(false)
    fail('')
  }
  useEffect(() => {
    let active = true
    void ipc<ConnectorDirectory>('connectors:list').then(
      (next) => {
        if (!active) return
        fill(next)
        fail('')
        if (epoch === 0 && route.tab) {
          const match = next.servers.find((s) =>
            s.tools.some(
              (t) =>
                t.id === route.tab && t.enabled && (!route.toolName || t.name === route.toolName)
            )
          )
          if (match) {
            choose(match.id)
            pick(route.tab)
          } else {
            pick('')
            notify('이 도구의 허용 상태가 바뀌었어요. 연결 설정에서 다시 확인해 주세요.')
          }
        }
      },
      (err) => {
        if (active) fail(errorText(err))
      }
    )
    return () => {
      active = false
    }
  }, [epoch])
  function updated(next?: ConnectorServer) {
    if (!next) {
      reset()
      return
    }
    const known = servers.some((item) => item.id === next.id)
    fill(
      (old) =>
        old && {
          ...old,
          servers: known
            ? old.servers.map((s) => (s.id === next.id ? next : s))
            : [...old.servers, next]
        }
    )
    if (!server || server.id !== next.id) swap(next.id)
    if (!next.tools.some((t) => t.id === toolId)) pick('')
    close()
    fail('')
  }
  function allow(t: ExternalTool) {
    if (!server) return
    act(async () => {
      try {
        const next = await ipc<ConnectorServer>('connectors:grant', {
          ...serverRef(server),
          tool: t.id,
          enabled: !t.enabled
        })
        updated(next)
        if (t.enabled) {
          filter(false)
          pick(next.tools.find((x) => x.name === t.name)?.id ?? '')
        }
        notify(
          t.enabled
            ? '이 도구의 허용을 해제했어요.'
            : '도구를 허용했어요. 실행할 때마다 내용을 확인합니다.'
        )
      } catch (e) {
        fail(errorText(e))
      }
    })
  }
  return (
    <main className="cx-root">
      <header className="cx-head">
        <h1>
          <Blocks size={22} />
          외부 도구
        </h1>
        <div className="cx-person">
          <Badge who={who} size={31} />
          <b className="clip">{who.name}</b>
        </div>
        <button className="primary" disabled={!data || busy} onClick={() => open('add')}>
          <Plus size={16} />
          서버 추가
        </button>
      </header>
      {error && (
        <div className="cx-issue error-note" role="alert">
          <span>{error}</span>
          <button className="link-button" onClick={reset}>
            목록 다시 보기
          </button>
        </div>
      )}
      {route.task && !route.toolName && (
        <div className="cx-request">
          <b>대화에서 가져온 요청</b>
          <p>{route.task}</p>
          <small>아래 도구의 입력란에 필요한 값만 직접 적어 주세요.</small>
        </div>
      )}
      {!data && !error ? (
        <Loading />
      ) : data && !server ? (
        <div className="cx-start">
          <div className="cx-hello">
            <Badge who={who} size={85} />
            <span>
              <Plug size={18} />
            </span>
          </div>
          <h2>{who.name}에게 어떤 도구를 맡길까요?</h2>
          <p>
            이미 사용하는 MCP 서버를 연결하면 이곳에서 도구를 고르고,
            <br />
            보낼 내용을 확인한 뒤 한 번씩 실행할 수 있어요.
          </p>
          <div className="cx-journey">
            <span>
              <Cloud size={16} />
              서버 등록
            </span>
            <ArrowRight size={15} />
            <span>
              <ShieldCheck size={16} />
              도구별 허용
            </span>
            <ArrowRight size={15} />
            <span>
              <Check size={16} />
              실행 검토
            </span>
          </div>
          <button className="primary" onClick={() => open('add')}>
            <Plus size={16} />첫 서버 등록하기
          </button>
          <p className="hint">
            등록해도 자동으로 접속하지 않아요. 실행 파일과 터미널은 사용하지 않습니다.
          </p>
        </div>
      ) : (
        server && (
          <>
            <div className="cx-switch">
              <div className="cx-summary">
                <div className="cx-line">
                  <select
                    aria-label="서버 선택"
                    value={server.id}
                    disabled={busy}
                    onChange={(e) => swap(e.target.value)}
                  >
                    {servers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                  <span className={'cx-badge' + (server.connected ? ' live' : '')}>
                    {!server.ready
                      ? '토큰 필요'
                      : server.connected
                        ? '연결됨'
                        : server.at
                          ? '저장한 목록'
                          : '미조회'}
                  </span>
                </div>
                <p className="hint" dir="ltr">
                  {server.endpoint}
                </p>
              </div>
              <div className="cx-line">
                <button
                  className="icon-button"
                  aria-label="서버 설정"
                  title="서버 설정"
                  disabled={busy}
                  onClick={() => open('settings')}
                >
                  <Settings2 size={17} />
                </button>
                {server.connected && (
                  <button
                    className="icon-button"
                    aria-label="연결 종료"
                    title="연결 종료"
                    onClick={() => open('disconnect')}
                  >
                    <Unplug size={17} />
                  </button>
                )}
                {server.ready ? (
                  <button className="subtle" disabled={busy} onClick={() => open('read')}>
                    <RefreshCw size={14} />
                    {server.at ? '목록 새로 읽기' : '목록 읽기'}
                  </button>
                ) : (
                  <button className="subtle" disabled={busy} onClick={() => open('settings')}>
                    <LockKeyhole size={14} />
                    토큰 입력
                  </button>
                )}
              </div>
            </div>
            {!server.at ? (
              <div className="cx-start">
                <div className="cx-symbol">
                  <Database size={27} />
                </div>
                <h2>아직 목록을 읽지 않았어요.</h2>
                <p>
                  ‘{server.label}’에서 사용할 수 있는 도구를 확인해 보세요.
                  <br />
                  처음 읽은 도구는 모두 꺼져 있어요.
                </p>
                {server.ready && (
                  <button className="primary" onClick={() => open('read')}>
                    서버에서 도구 확인
                    <ArrowRight size={16} />
                  </button>
                )}
              </div>
            ) : (
              <div className="cx-workbench">
                <aside className="cx-tools">
                  <div className="between wrap">
                    <b>
                      {tools.length}개 중 {count}개 허용
                    </b>
                    <span className="fine">{server.version}</span>
                  </div>
                  <p className="fine">
                    {dayOf(server.at, zone)} {clock(server.at, zone)} 조회
                  </p>
                  {server.skipped > 0 && (
                    <p className="hint">
                      지원할 수 없는 형식이나 명령 도구 {server.skipped}개 제외
                    </p>
                  )}
                  <label className="cx-search">
                    <Search size={15} />
                    <input
                      type="search"
                      value={query}
                      maxLength={140}
                      placeholder="도구 찾기"
                      aria-label="도구 찾기"
                      onChange={(e) => search(e.target.value)}
                    />
                  </label>
                  <div className="segment">
                    <button aria-pressed={!enabled} onClick={() => filter(false)}>
                      전체
                    </button>
                    <button aria-pressed={enabled} onClick={() => filter(true)}>
                      허용함
                    </button>
                  </div>
                  <div className="cx-tool-list">
                    {!visible.length && (
                      <p className="empty">
                        {tools.length ? '조건에 맞는 도구가 없어요.' : '표시할 도구가 없어요.'}
                      </p>
                    )}
                    {visible.map((t) => (
                      <button
                        key={t.id}
                        className="cx-choice"
                        aria-pressed={t.id === tool?.id}
                        onClick={() => pick(t.id)}
                      >
                        <span>
                          <b>{t.title}</b>
                          {t.title !== t.name && <small>{t.name}</small>}
                        </span>
                        {t.enabled ? (
                          <Check className="cx-allowed" size={16} />
                        ) : (
                          <ChevronRight size={16} />
                        )}
                      </button>
                    ))}
                  </div>
                </aside>
                <section className="cx-detail" key={tool?.id}>
                  {tool ? (
                    <div className="cx-content">
                      <div className="between wrap">
                        <div className="cx-label">
                          <h2>{tool.title}</h2>
                          <code>{tool.name}</code>
                        </div>
                        <button
                          className={tool.enabled ? 'subtle' : 'primary'}
                          disabled={busy || !server.ready}
                          onClick={() => allow(tool)}
                        >
                          <ShieldCheck size={16} />
                          {tool.enabled ? '허용 해제' : '이 도구 허용'}
                        </button>
                      </div>
                      {tool.description && (
                        <div className="cx-description">
                          <small>서버가 제공한 설명</small>
                          <p>{tool.description}</p>
                        </div>
                      )}
                      {!tool.enabled || !server.ready ? (
                        <div className="cx-note">
                          <LockKeyhole size={16} />
                          <p>
                            {server.ready
                              ? preferences(who).modelActions
                                ? who.name +
                                  '에게 허용하면 대화에서 도구를 찾고 입력을 제안받을 수 있어요. 실행 전에는 직접 확인해야 합니다.'
                                : '허용하면 이곳에서 도구를 사용하고 대화로 입력을 준비할 수 있어요. 모델의 도구 제안은 꺼져 있습니다.'
                              : '서버 설정에서 토큰을 입력하고 목록을 다시 읽어 주세요.'}
                          </p>
                        </div>
                      ) : (
                        <ToolForm key={tool.id} server={server} tool={tool} reset={reset} />
                      )}
                    </div>
                  ) : (
                    <div className="cx-start">
                      <Badge who={who} size={64} />
                      <h3>목록에서 도구를 골라 주세요.</h3>
                      <p>
                        이 캐릭터에게 필요한 것만 허용하세요.
                        <br />
                        도구의 설명과 결과는 연결한 서버에서 제공합니다.
                      </p>
                    </div>
                  )}
                </section>
              </div>
            )}
          </>
        )
      )}
      {(panel === 'add' || panel === 'settings') && data && (
        <ConnectionEditor
          server={panel === 'settings' ? server : undefined}
          canRemember={data.canRemember}
          close={close}
          done={(next) => {
            updated(next)
            if (!next) swap('')
            notify(next ? '연결 설정을 저장했어요.' : '이 기기에서 연결을 삭제했어요.')
          }}
        />
      )}
      {server && (panel === 'read' || panel === 'disconnect') && (
        <ReadDialog
          server={server}
          close={close}
          disconnect={panel === 'disconnect'}
          done={updated}
        />
      )}
    </main>
  )
}
