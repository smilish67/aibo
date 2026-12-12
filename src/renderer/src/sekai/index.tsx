import { useEffect, useRef, useState } from 'react'
import {
  ArchiveRestore,
  CalendarDays,
  CheckCircle2,
  FileJson2,
  HardDrive,
  ListChecks,
  RefreshCw,
  ShieldCheck
} from 'lucide-react'
import type { SekaiChoice, SekaiPreview, SekaiResult, SekaiSource } from '../../../shared/sekai'
import { errorText, ipc, Modal, useDesk } from '../app'
import { Review } from './Review'
import './sekai.css'

export function SekaiSettings() {
  const { who } = useDesk()
  return <ImportSettings key={who.id} />
}
function ImportSettings() {
  const { who, go } = useDesk()
  const [notice, setNotice] = useState(false)
  const [busy, setBusy] = useState<'loading' | 'saving'>()
  const [preview, setPreview] = useState<SekaiPreview>()
  const [result, setResult] = useState<SekaiResult>()
  const [error, setError] = useState('')
  const request = useRef<string | undefined>(undefined)
  const enabled = who.tools.includes('tasks')
  function discard() {
    const requestId = request.current
    request.current = undefined
    if (requestId) void ipc('sekai:discard', { requestId }).catch(() => {})
  }
  function reset() {
    discard()
    setPreview(undefined)
    setNotice(false)
    setBusy(undefined)
  }
  useEffect(() => () => discard(), [])
  useEffect(() => {
    if (!preview || busy) return
    const timer = setTimeout(
      () => {
        reset()
        setError('5분이 지나 검토 목록을 비웠어요. 필요할 때 다시 불러와 주세요.')
      },
      Math.max(0, preview.expires - Date.now())
    )
    return () => clearTimeout(timer)
  }, [preview, busy])
  async function load(source: SekaiSource) {
    if (busy || !enabled) return
    reset()
    setBusy('loading')
    setError('')
    setResult(undefined)
    const requestId = crypto.randomUUID()
    request.current = requestId
    try {
      const value = await ipc<SekaiPreview | null>('sekai:preview', {
        source,
        approved: true,
        requestId
      })
      if (request.current === requestId) {
        setPreview(value ?? undefined)
        if (!value) request.current = undefined
      }
    } catch (e) {
      if (request.current === requestId) setError(errorText(e))
    } finally {
      if (request.current === requestId || !request.current) setBusy(undefined)
    }
  }
  async function apply(rows: SekaiChoice[]) {
    if (!preview || !request.current || busy) return
    const active = request.current
    setBusy('saving')
    try {
      const receipt = await ipc<SekaiResult>('sekai:apply', {
        token: preview.token,
        approved: true,
        rows
      })
      if (request.current === active) setResult(receipt)
    } catch (e) {
      if (request.current === active) setError(errorText(e))
    } finally {
      if (request.current === active) {
        request.current = undefined
        setPreview(undefined)
        setBusy(undefined)
      }
    }
  }
  return (
    <section className="sk-settings" aria-label="세카이 개인 티켓">
      <h3>
        <ArchiveRestore size={18} /> 세카이 개인 티켓 가져오기
      </h3>
      <p>
        지난 할 일과 마감을 골라 아이보에 사본으로 남겨요. 배정했던 시간도 캘린더에 담을 수 있어요.
        세카이 원본은 그대로 유지됩니다.
      </p>
      {!enabled ? (
        <p className="sk-info">제작소에서 {who.name}의 할 일 도구를 켜 주세요.</p>
      ) : (
        <>
          <div className="sk-actions">
            <button className="subtle" disabled={!!busy} onClick={() => setNotice(true)}>
              <HardDrive size={16} />이 기기의 세카이
            </button>
            <button className="subtle" disabled={!!busy} onClick={() => void load('file')}>
              <FileJson2 size={16} />
              개인 티켓 JSON 선택
            </button>
          </div>
          <p className="sk-info">
            한 번만 가져오며 자동 동기화하지 않아요. JSON은 개인 티켓 배열만 담은 파일을 골라
            주세요. 최대 4MB · 2,000건
          </p>
        </>
      )}
      {busy === 'loading' && (
        <div className="sk-actions" role="status">
          개인 티켓을 확인하고 있어요.
          <button className="link-button" onClick={reset}>
            취소
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="sk-error">
          {error}
        </p>
      )}
      {result && (
        <div className="sk-result" role="status">
          <strong>
            {result.partial ? (
              <>
                <RefreshCw size={16} /> 저장을 잠시 멈췄어요
              </>
            ) : (
              <>
                <CheckCircle2 size={16} /> 선택한 사본을 저장했어요
              </>
            )}
          </strong>
          <p>
            새 할 일 {result.tasks}개 · 새 일정 {result.events}개
            {result.resumed > 0 ? ' · 이어서 마친 항목 ' + result.resumed + '개' : ''}
          </p>
          {result.partial && (
            <p>
              {result.remaining}개는 마무리가 필요해요. 저장 공간을 확인하고 다시 불러오세요. 이미
              추가한 할 일은 중복으로 만들지 않아요.
            </p>
          )}
          <div className="sk-actions">
            <button className="link-button" onClick={() => go('tasks')}>
              <ListChecks size={16} />할 일 보기
            </button>
            {!!result.events && (
              <button className="link-button" onClick={() => go('calendar')}>
                <CalendarDays size={16} />
                캘린더 보기
              </button>
            )}
          </div>
        </div>
      )}
      {notice && (
        <Modal
          title="세카이에서 불러오기"
          className="sk-notice"
          onClose={reset}
          actions={
            <>
              <button className="light" onClick={reset}>
                취소
              </button>
              <button className="primary" onClick={() => void load('local')}>
                목록만 읽기
              </button>
            </>
          }
        >
          <p>이 기기에서 직접 실행한 세카이가 맞는지 확인해 주세요.</p>
          <code>127.0.0.1:18769/api/snapshot</code>
          <p>
            세카이의 응답에는 <b>개인·Plane 티켓과 대화 미리보기, 제안</b>이 함께 들어 있어요.
            아이보는 티켓 배열에서 읽기를 멈추고 뒤따르는 대화와 제안을 해석하거나 저장하지 않아요.
          </p>
          <p>
            프로젝트나 원격 연결이 없는 티켓의 제목, 상태, 마감일과 배정만 보여 드려요. 메모, 파일,
            외부 링크와 Plane 티켓은 가져오지 않아요.
          </p>
          <p className="sk-fine">
            <ShieldCheck size={18} />
            목록을 확인한 뒤 저장을 누르면 같은 주소에서 원본을 한 번 더 확인해요. 선택 전에는
            아이보에 아무것도 저장되지 않아요.
          </p>
        </Modal>
      )}
      {preview && (
        <Review
          preview={preview}
          saving={busy === 'saving'}
          onCancel={reset}
          onApply={(rows) => void apply(rows)}
          onRefresh={() => void load(preview.source)}
        />
      )}
    </section>
  )
}
