import { useMemo, useState } from 'react'
import { MessageCircle, MessageCirclePlus } from 'lucide-react'
import type { ExternalTool } from '../../../shared/connectors'
import { preferences } from '../../../shared/guide'
import { Modal, useDesk } from '../app'
import { inputHints, promptText } from './suggestion'

export function Prepare({ tool }: { tool: ExternalTool }) {
  const { who, state, insert } = useDesk()
  const enabled = preferences(who).modelActions
  const [open, show] = useState(false)
  const hints = useMemo(() => inputHints(tool.input), [tool.input])
  const [selected, choose] = useState(() => hints.filter((x) => x.required).map((x) => x.name))
  const prompt = promptText(
    tool.name,
    hints.filter((x) => selected.includes(x.name)),
    enabled
  )
  const room = 32000 - (state.chats.find((x) => x.id === state.activeChat)?.draft.length ?? 0) - 1
  return (
    <>
      <button className="link-button" onClick={() => show(true)}>
        <MessageCirclePlus size={15} />
        아이보와 입력 준비
      </button>
      {open && (
        <Modal
          title="대화에 넣을 내용 확인"
          wide
          className="cx-dialog"
          onClose={() => show(false)}
          actions={
            <>
              <button className="subtle" onClick={() => show(false)}>
                취소
              </button>
              <button
                className="primary"
                disabled={prompt.length > room}
                onClick={() => {
                  show(false)
                  insert({ text: prompt })
                }}
              >
                <MessageCircle size={15} />
                대화 초안에 넣기
              </button>
            </>
          }
        >
          <p className="explain">
            {who.name}에게 보여 줄 항목을 고르세요. 도구 이름과 선택한 입력 형식만 초안에 넣습니다.
            질문을 채우고 대화에서 직접 보내세요.
          </p>
          {hints.length > 0 ? (
            <div className="cx-hints">
              {hints.map((h) => (
                <label key={h.name} className="cx-permit">
                  <input
                    type="checkbox"
                    checked={selected.includes(h.name)}
                    onChange={(e) =>
                      choose(
                        e.target.checked
                          ? [...selected, h.name]
                          : selected.filter((k) => k !== h.name)
                      )
                    }
                  />
                  <span>
                    {h.name}{' '}
                    <small>
                      {h.type} · {h.required ? '필수' : '선택'}
                    </small>
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p className="hint">
              공유할 수 있는 단순 필드가 없어요. 필요한 값은 직접 설명해 주세요.
            </p>
          )}
          <div className="cx-note">
            {enabled
              ? '모델의 도구 제안이 켜져 있어요. 제안이 오면 이 화면에서 내용을 불러와 검토할 수 있습니다.'
              : '모델의 도구 제안이 꺼져 있어요. 대화에서 받은 답을 복사한 뒤 이 도구의 JSON 입력란에 붙여 넣으세요.'}
          </div>
          <pre className="cx-preview">{prompt}</pre>
          {prompt.length > room && (
            <p className="error-note" role="alert">
              현재 대화 초안과 합치면 32,000자를 넘어요. 선택한 항목을 줄여 주세요.
            </p>
          )}
        </Modal>
      )}
    </>
  )
}
