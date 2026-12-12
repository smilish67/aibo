import { useEffect, useState } from 'react'
import { AudioLines, Check, Link2, Unlink } from 'lucide-react'
import type { AmadeusPreview, AmadeusStatus, AmadeusSetup } from '../../../shared/amadeus'
import { errorText, ipc, useAction, useDesk } from '../app'

export function Amadeus() {
  const { go, open, notify, refresh } = useDesk()
  const [status, show] = useState<AmadeusStatus>()
  const [preview, set] = useState<AmadeusPreview>()
  const [form, edit] = useState<AmadeusSetup>()
  const [error, fail] = useState('')
  const { busy, act } = useAction()
  useEffect(() => {
    if (window.aibo.platform !== 'win32') return
    let live = true
    void ipc<AmadeusStatus>('amadeus:status')
      .then((value) => {
        if (live) show(value)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])
  if (!status?.present && !status?.voiceEnabled && !status?.profile) return null
  const prepare = () =>
    act(async () => {
      fail('')
      try {
        const info = await ipc<AmadeusPreview>('amadeus:prepare')
        set(info)
        edit({
          token: info.token,
          name: status.name ?? '아마데우스',
          appearance: false,
          agent: false,
          speaker: 'off',
          microphone: false,
          approved: true
        })
      } catch (e) {
        fail(errorText(e))
      }
    })
  const cancel = () => {
    set(undefined)
    edit(undefined)
    void ipc('amadeus:cancel').catch(() => {})
  }
  const apply = () =>
    act(async () => {
      if (!form) return
      try {
        const result = await ipc<{ id: string; warning: string }>('amadeus:apply', form)
        await refresh()
        go('chat')
        notify(
          result.warning ||
            form.name + '의 작업실을 준비했어요. 자동 읽기는 목소리 설정에서 켤 수 있어요.'
        )
      } catch (e) {
        fail(errorText(e))
        cancel()
      }
    })
  const disconnect = () =>
    open({
      type: 'confirm',
      title: '아마데우스 음성 연결을 끊을까요?',
      body: '사용 중인 인식과 합성을 종료하고 이 목소리를 쓰는 모든 캐릭터의 자동 읽기를 꺼요. 가져온 모습과 대화 모델은 남아요.',
      accept: '음성 연결 끊기',
      onConfirm: async () => {
        await ipc('amadeus:disconnect-voice', { approved: true })
        await refresh()
        show(await ipc<AmadeusStatus>('amadeus:status'))
      }
    })
  return (
    <section className="amadeus-link" aria-label="아마데우스 연결">
      <div className="between">
        <b>
          <Link2 size={17} />{' '}
          {status.profile ? status.name + ' · 아마데우스' : '아마데우스에서 시작하기'}
        </b>
        {!preview && status.present && (
          <button className="subtle" onClick={prepare} disabled={busy}>
            {busy ? '확인 중…' : status.profile ? '연결 검토' : '가져올 항목 확인'}
          </button>
        )}
      </div>
      {!preview && (
        <p className="hint">
          기존 Windows 설치에서 선택한 항목을{' '}
          {status.profile ? '이 캐릭터에 다시 적용할 수 있어요.' : '새 캐릭터로 가져올 수 있어요.'}{' '}
          이전 앱의 대화와 일정, 파일은 그대로 두고 이곳에서 새로 시작해요.
        </p>
      )}
      {status.voiceEnabled && !preview && (
        <div className="between">
          <span className="row fine">
            <AudioLines size={15} /> 음성 연결됨
          </span>
          <button className="link-button" disabled={busy} onClick={disconnect}>
            <Unlink size={14} /> 음성 연결 끊기
          </button>
        </div>
      )}
      {preview && form && (
        <>
          <label className="between">
            캐릭터 이름
            <input
              aria-label="가져올 캐릭터 이름"
              value={form.name}
              maxLength={32}
              onChange={(e) => edit({ ...form, name: e.target.value })}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={form.appearance}
              disabled={!preview.avatar || busy}
              onChange={(e) => edit({ ...form, appearance: e.target.checked })}
            />
            모습과 실행 파일 복사{' '}
            {preview.avatar ? '· ' + preview.avatar : '· 호환 파일을 찾지 못했어요'}
          </label>
          <label>
            <input
              type="checkbox"
              checked={form.agent}
              disabled={!preview.agent || busy}
              onChange={(e) => edit({ ...form, agent: e.target.checked })}
            />
            대화에 설치된 agy 사용 {!preview.agent && '· 실행 파일을 찾지 못했어요'}
          </label>
          <label>
            <input
              type="checkbox"
              checked={form.microphone}
              disabled={!preview.speech || busy}
              onChange={(e) => edit({ ...form, microphone: e.target.checked })}
            />
            한국어 음성 입력 연결 · 작업실 전체
          </label>
          <label className="between">
            답변 목소리
            <select
              aria-label="가져올 목소리"
              value={form.speaker}
              disabled={!preview.speech || busy}
              onChange={(e) =>
                edit({ ...form, speaker: e.target.value as AmadeusSetup['speaker'] })
              }
            >
              <option value="off">{status.profile ? '현재 설정 유지' : '연결 안 함'}</option>
              <option value="ja">일본어</option>
              <option value="en">영어</option>
            </select>
          </label>
          <p className="hint">
            {preview.speech
              ? '음성을 사용할 때 ' +
                preview.distribution +
                '의 아마데우스 Python 프로그램을 실행해요. 신뢰하는 설치만 연결해 주세요. 인식과 합성에 기존 모델을 사용해요.'
              : 'WSL의 음성 프로그램을 확인하지 못했어요.'}
          </p>
          {form.appearance && (
            <p className="hint">
              사용 권한이 있는 캐릭터와 Live2D 실행 파일만 가져오세요. 사본은 이 PC에 저장돼요.
            </p>
          )}
          {form.agent && (
            <p className="hint">
              이 PC의 로그인 상태를 이용합니다. 메시지를 보내면 agy에 캐릭터 설정과 대화가 전달되며
              이용량이 발생할 수 있어요.
            </p>
          )}
          {status.profile && (
            <p className="hint">체크한 항목만 교체해요. 음성 연결은 따로 끊을 수 있어요.</p>
          )}
          <div className="row">
            <button
              className="primary"
              onClick={apply}
              disabled={
                busy ||
                !form.name.trim() ||
                (!form.appearance && !form.agent && !form.microphone && form.speaker === 'off')
              }
            >
              <Check size={15} />
              {busy ? '연결 중…' : '승인하고 연결'}
            </button>
            <button className="subtle" onClick={cancel} disabled={busy}>
              취소
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="error-note" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
