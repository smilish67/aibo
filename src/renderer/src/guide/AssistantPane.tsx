import { useEffect, useState } from 'react'
import { ArrowUpRight, Plus, Search, TextSelect, X } from 'lucide-react'
import type { Character, View } from '../../../shared/domain'
import { useDesk, labels } from '../app'
import { Badge } from '../character/Character'
import { Chat } from '../chat/Chat'
import './pane.css'

type Hint = { tool?: Character['tools'][number]; text: string; label: string }
const actions: Partial<Record<View, Hint[]>> = {
  calendar: [
    { tool: 'schedule', text: '/빈시간 ', label: '빈 시간 찾기' },
    { tool: 'schedule', text: '/일정 내일 ', label: '일정 잡기' }
  ],
  tasks: [
    { tool: 'tasks', text: '/할일 ', label: '할 일 추가' },
    { tool: 'tasks', text: '/완료 ', label: '완료 처리' }
  ],
  knowledge: [
    { tool: 'knowledge', text: '/찾기 서재 ', label: '근거 찾기' },
    { tool: 'knowledge', text: '/서재 ', label: '노트 작성' }
  ],
  team: [
    { tool: 'team', text: '/협업 ', label: '일 맡기기' },
    { tool: 'team', text: '/찾기 협업 ', label: '결과 찾기' }
  ],
  files: [
    { tool: 'files', text: '/정리', label: '분류 제안' },
    { tool: 'files', text: '/찾기 파일 ', label: '파일 찾기' }
  ],
  activity: [
    { tool: 'activity', text: '/활동', label: '최근 활동' },
    { tool: 'team', text: '/협업 ', label: '후속 작업' }
  ],
  project: [{ tool: 'files', text: '/프로젝트', label: '코드 보기' }],
  browser: [
    { tool: 'browser', text: '/웹 ', label: '주소 확인' },
    { tool: 'browser', text: '/PC', label: '지원 창 보기' }
  ],
  settings: [{ text: '/설정 ', label: '설정 찾기' }],
  studio: [{ tool: 'memory', text: '/기억 ', label: '기억하기' }],
  connectors: [{ tool: 'connectors', text: '/도구 ', label: '도구 찾기' }]
}
export function AssistantPane() {
  const { who, go, state, route, insert, open, togglePanel, notify, run, newChat } = useDesk()
  const [selection, set] = useState(false)
  useEffect(() => {
    const changed = () => {
      const current = window.getSelection()
      const body = document.querySelector('.view')
      set(
        !!current?.rangeCount &&
          !current.isCollapsed &&
          !!body?.contains(current.getRangeAt(0).commonAncestorContainer)
      )
    }
    document.addEventListener('selectionchange', changed)
    changed()
    return () => document.removeEventListener('selectionchange', changed)
  }, [route.view])
  const quote = () => {
    const selected = window.getSelection()
    if (
      !selected?.rangeCount ||
      !document.querySelector('.view')?.contains(selected.getRangeAt(0).commonAncestorContainer)
    )
      return
    const node = selected.anchorNode
    const el = node instanceof Element ? node : node?.parentElement
    if (el?.closest('input,textarea,select,[contenteditable]') || route.view === 'settings') return
    const value = selected.toString().trim()
    if (!value) return
    if (value.length > 6000) {
      notify('한 번에 6,000자까지 담을 수 있어요. 조금 더 짧게 선택해 주세요.')
      return
    }
    insert({
      text:
        '[' + labels[route.view] + '에서 선택한 내용]\n> ' + value.replace(/\n/g, '\n> ') + '\n\n'
    })
    selected.removeAllRanges()
  }
  const hints = (actions[route.view] ?? []).filter((h) => !h.tool || who.tools.includes(h.tool))
  return (
    <aside className="assistant-pane" aria-label="아이보와 나란히 대화">
      <header>
        <Badge who={who} size={33} />
        <b className="grow clip">{who.name}</b>
        <button
          className="icon-button"
          title="작업실에서 찾기"
          aria-label="자료 찾기"
          onClick={() => open({ type: 'find' })}
        >
          <Search size={16} />
        </button>
        <button
          className="icon-button"
          aria-label="새 대화 열기"
          title="새 대화 열기"
          onClick={() => run(() => newChat())}
        >
          <Plus size={16} />
        </button>
        <button
          className="icon-button"
          aria-label="전체 대화로"
          title="전체 대화로"
          onClick={() => go('chat')}
        >
          <ArrowUpRight size={18} />
        </button>
        <button
          className="icon-button"
          title="대화 패널 닫기"
          aria-label="대화 패널 닫기"
          onClick={togglePanel}
        >
          <X size={17} />
        </button>
      </header>
      <div className="pane-quick">
        {selection && route.view !== 'settings' && (
          <button onMouseDown={(e) => e.preventDefault()} onClick={quote}>
            <TextSelect size={14} />
            선택 글 담기
          </button>
        )}
        {hints.map((h) => (
          <button title={h.text} key={h.text} onClick={() => insert({ text: h.text })}>
            {h.label}
          </button>
        ))}
        <button onClick={() => insert({ text: '/오늘' })}>하루 정리</button>
      </div>
      <Chat key={state.activeChat} />
    </aside>
  )
}
