import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ChevronRight,
  Cloud,
  Cpu,
  HardDrive,
  LoaderCircle,
  MessageCircle,
  Pencil,
  Plug,
  Terminal,
  Trash2
} from 'lucide-react'
import { ACP_PROFILES, type ProviderInfo, type ManualKind } from '../../../shared/providers'
import { ProviderForm } from './ProviderForm'
import { DeviceSetup } from './DeviceSetup'
import { invoke, message } from './bridge'
import './providers.css'

type Props = {
  onChange: () => void
  notify: (text: string) => void
  assistantName?: string
  currentId?: string
  onUse?: (providerId: string) => void
}

function chatSuffix(value: string) {
  if (!value) return '새 대화'
  const last = value.charCodeAt(value.length - 1)
  if (last < 0xac00 || last > 0xd7a3) return ' · 대화하기'
  return (last - 0xac00) % 28 === 0 ? '와 대화' : '과 대화'
}

const kinds = {
  ollama: { icon: Cpu, label: 'Ollama', hint: '이 컴퓨터에 설치한 모델' },
  acp: { icon: Terminal, label: 'CLI · ACP', hint: 'Antigravity, Gemini 등' },
  openai: { icon: Cloud, label: 'OpenAI 호환', hint: 'API 키 또는 자체 서버' }
}

function subtitle(item: ProviderInfo) {
  if (item.kind === 'ondevice') return '이 PC에서 대화 · ' + item.model
  if (item.cli) return ACP_PROFILES[item.cli].title + ' · CLI 기본 모델'
  const account = item.needsKey
    ? '키 입력 필요'
    : item.sessionKey
      ? '이번 실행에만 키 보관'
      : item.hasKey
        ? '키 암호화됨'
        : ''
  return [kinds[item.kind].label, item.model, account].filter(Boolean).join(' · ')
}

export function Providers({ onChange, notify, assistantName, currentId, onUse }: Props) {
  const [items, setItems] = useState<ProviderInfo[]>([])
  const [editing, setEditing] = useState<{ kind: ManualKind; item?: ProviderInfo }>()
  const [remove, setRemove] = useState('')
  const [busy, setBusy] = useState('load')
  const [refreshing, setRefreshing] = useState(false)
  const [status, setStatus] = useState<{ id: string; text: string; error?: boolean }>()
  const page = useRef<HTMLDivElement>(null)
  const focusAfterSave = useRef<string | null>(null)
  const actor = assistantName?.trim().normalize('NFC') ?? ''
  const suffix = chatSuffix(actor)
  const chat = actor + suffix
  useLayoutEffect(() => {
    if (editing || busy || refreshing || !focusAfterSave.current) return
    const button = Array.from(
      page.current?.querySelectorAll<HTMLButtonElement>('[data-use-provider]') ?? []
    ).find((b) => b.dataset.useProvider === focusAfterSave.current)
    focusAfterSave.current = null
    button?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    button?.focus({ preventScroll: true })
  }, [editing, items, busy, refreshing])

  function chatButton(id: string, name: string, needsKey = false) {
    if (!onUse) return null
    return (
      <button
        type="button"
        data-use-provider={id}
        className="subtle ap-use"
        aria-label={chat}
        disabled={!!busy || refreshing || !!remove || needsKey}
        title={needsKey ? '키를 먼저 입력해 주세요.' : name + ' · ' + chat}
        onClick={() => onUse(id)}
      >
        <MessageCircle size={15} aria-hidden />
        <span className="ap-use-label">
          <span>{actor}</span>
          <span>{suffix}</span>
        </span>
      </button>
    )
  }

  useEffect(() => {
    let live = true
    invoke<ProviderInfo[]>('list')
      .then((items) => {
        if (live) setItems(items)
      })
      .catch((e) => {
        if (live) setStatus({ id: '', text: message(e), error: true })
      })
      .finally(() => {
        if (live) setBusy('')
      })
    return () => {
      live = false
    }
  }, [])

  function edit(kind?: ManualKind, item?: ProviderInfo) {
    setEditing(kind ? { kind, item } : undefined)
    setStatus(undefined)
    setRemove('')
    page.current?.scrollTo({ top: 0 })
  }

  async function saved(item: ProviderInfo) {
    if (onUse) focusAfterSave.current = item.id
    setItems((old) =>
      old.some((p) => p.id === item.id)
        ? old.map((p) => (p.id === item.id ? item : p))
        : [...old, item]
    )
    edit()
    // The confirmation dialog resolves the model name from the parent snapshot.
    // Wait for that snapshot before enabling or focusing the new chat action.
    setRefreshing(true)
    try {
      await onChange()
    } catch {
      notify('연결을 저장했지만 목록을 새로고침하지 못했어요. 모델 연결을 다시 열어 주세요.')
      return
    } finally {
      setRefreshing(false)
    }
    notify(
      editing?.item
        ? '연결을 저장했어요.'
        : onUse
          ? '연결을 추가했어요. 목록에서 ‘' + chat + '’를 선택하세요.'
          : '연결을 추가했어요. 제작소에서 캐릭터의 모델로 선택해 주세요.'
    )
  }

  async function run(item: ProviderInfo, action: 'test' | 'remove') {
    if (busy) return
    setBusy(item.id)
    setStatus(undefined)
    try {
      if (action === 'remove') {
        await invoke('remove', { id: item.id })
        setItems((old) => old.filter((p) => p.id !== item.id))
        setRemove('')
        notify('연결을 삭제했어요.')
        onChange()
      } else {
        setStatus({ id: item.id, text: await invoke<string>('test', { id: item.id }) })
      }
    } catch (error) {
      setStatus({ id: item.id, text: message(error), error: true })
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="aibo-providers" ref={page}>
      <div className="ap-page">
        {editing ? (
          <ProviderForm
            kind={editing.kind}
            item={editing.item}
            onCancel={() => edit()}
            onSaved={saved}
          />
        ) : (
          <>
            <header className="ap-heading">
              <h2>모델 연결</h2>
              <p>
                {onUse
                  ? '연결을 추가한 뒤 목록에서 모델을 선택해 새 대화를 시작하세요.'
                  : '연결을 추가하고 제작소에서 캐릭터마다 사용할 모델을 선택하세요.'}
              </p>
            </header>
            {busy !== 'load' && !items.some((p) => p.kind === 'ondevice') && (
              <DeviceSetup disabled={!!busy} added={saved} />
            )}
            <section aria-labelledby="ap-add">
              <h3 id="ap-add">연결 추가</h3>
              <div className="ap-choices">
                {(Object.keys(kinds) as ManualKind[]).map((kind) => {
                  const { icon: Icon, label, hint } = kinds[kind]
                  return (
                    <button
                      key={kind}
                      className="ap-choice"
                      disabled={!!busy}
                      onClick={() => edit(kind)}
                    >
                      <span className="ap-glyph">
                        <Icon size={20} />
                      </span>
                      <span>
                        <strong>{label}</strong>
                        <small>{hint}</small>
                      </span>
                      <ChevronRight size={16} aria-hidden />
                    </button>
                  )
                })}
              </div>
            </section>
            <section aria-labelledby="ap-known">
              <h3 id="ap-known">
                사용 가능한 연결 <span className="ap-count">{items.length + 1}</span>
              </h3>
              <div className="ap-list">
                <div className="ap-row" role="group" aria-label="기본 도우미">
                  <span className="ap-glyph">
                    <HardDrive size={18} />
                  </span>
                  <div className="ap-row-title">
                    <div className="ap-name">
                      <strong>기본 도우미</strong>
                      <span className="ap-badge">
                        {currentId === 'local' ? '사용 중' : '기본 제공'}
                      </span>
                    </div>
                    <small>추가 계정 없이 기본 기능을 사용할 수 있어요.</small>
                  </div>
                  {onUse && <div className="ap-actions">{chatButton('local', '기본 도우미')}</div>}
                </div>
                {items.map((item) => {
                  const manual = item.kind === 'ondevice' ? null : item.kind
                  const Icon = manual ? kinds[manual].icon : Cpu
                  const confirming = remove === item.id
                  return (
                    <article className="ap-entry" key={item.id} aria-label={item.name}>
                      <div className="ap-row">
                        <span className="ap-glyph">
                          <Icon size={18} />
                        </span>
                        <div className="ap-row-title">
                          <div className="ap-name">
                            <strong>{item.name}</strong>
                            {currentId === item.id && <span className="ap-badge">사용 중</span>}
                          </div>
                          <small className={item.needsKey ? 'ap-warning' : ''}>
                            {subtitle(item)}
                          </small>
                        </div>
                        <div className="ap-actions">
                          {chatButton(item.id, item.name, item.needsKey)}
                          <button
                            className="subtle"
                            disabled={!!busy || confirming}
                            onClick={() => run(item, 'test')}
                            title={
                              !manual
                                ? '설치한 파일 검증'
                                : item.kind === 'acp'
                                  ? 'CLI 통신만 확인'
                                  : '서버에서 모델 목록 조회'
                            }
                          >
                            {busy === item.id ? (
                              <LoaderCircle className="ap-spin" size={15} />
                            ) : (
                              <Plug size={15} />
                            )}
                            연결 확인
                          </button>
                          {manual && (
                            <button
                              className="icon-button"
                              aria-label={item.name + ' 수정'}
                              title="수정"
                              disabled={!!busy}
                              onClick={() => edit(manual, item)}
                            >
                              <Pencil size={16} />
                            </button>
                          )}
                          <button
                            className="icon-button"
                            aria-label={item.name + ' 삭제'}
                            title="삭제"
                            disabled={!!busy}
                            onClick={() => {
                              setRemove(confirming ? '' : item.id)
                              setStatus(undefined)
                            }}
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                      {confirming && (
                        <div className="ap-confirm">
                          <span>
                            {manual
                              ? '이 연결과 아이보에 보관한 키를 삭제할까요?'
                              : '이 연결과 내려받은 모델·실행 파일을 삭제할까요?'}{' '}
                            이전 대화 기록은 남아요.
                          </span>
                          <div className="ap-actions">
                            <button
                              className="subtle"
                              disabled={!!busy}
                              onClick={() => {
                                setRemove('')
                                setStatus(undefined)
                              }}
                            >
                              취소
                            </button>
                            <button
                              className="subtle ap-warning"
                              disabled={!!busy}
                              onClick={() => run(item, 'remove')}
                            >
                              연결 삭제
                            </button>
                          </div>
                        </div>
                      )}
                      {status?.id === item.id && (
                        <p
                          role="status"
                          className={'ap-result' + (status.error ? ' ap-warning' : '')}
                        >
                          {status.text}
                        </p>
                      )}
                    </article>
                  )
                })}
                {busy === 'load' && (
                  <p role="status" className="ap-result">
                    연결 정보를 불러오고 있어요.
                  </p>
                )}
                {status?.id === '' && (
                  <p role="alert" className="ap-result ap-warning">
                    {status.text}
                  </p>
                )}
              </div>
              <p className="ap-footnote">
                연결 확인은 설치 파일, CLI 통신이나 서버의 모델 목록만 확인해요. 대화 내용은 보내지
                않아요.
              </p>
            </section>
          </>
        )}
      </div>
    </div>
  )
}
