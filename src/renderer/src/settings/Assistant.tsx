import { useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Plus,
  RotateCcw,
  Save,
  Trash2
} from 'lucide-react'
import { Badge } from '../character/Character'
import { ipc, useAction, useDesk, errorText } from '../app'
import { Switch, Line } from './Settings'
import {
  agentTools,
  preferences,
  briefingLabels,
  parts,
  workspaceSchema,
  defaults,
  pageNames,
  pageList,
  type Workspace,
  type Support,
  type Plan,
  type Interruptions
} from '../../../shared/guide'
import type { Character } from '../../../shared/domain'
import './assistant.css'

type Tool = Character['tools'][number]
const impact: Record<Tool, string> = {
  chats: '지난 대화 제목과 메시지',
  files: '이 캐릭터에게 건넨 파일',
  tasks: '개인 티켓과 마감',
  knowledge: '검색을 허용한 로컬 노트',
  activity: '기기에 남긴 작업 기록',
  schedule: '달력 조회와 일정 제안',
  team: '이 캐릭터에게 맡긴 일과 결과',
  memory: '승인한 기억과 모델 공유',
  focus: '집중과 휴식 기록',
  browser: '격리된 웹과 지원 창',
  connectors: '연결한 서버에 실행 제안'
}
function Reorder<T extends string>({
  names,
  order,
  all,
  set,
  allowed
}: {
  names: Record<T, string>
  order: T[]
  all: T[]
  set: (next: T[]) => void
  allowed?: (item: T) => boolean
}) {
  function move(value: T, offset: number) {
    const next = order.slice()
    const index = order.indexOf(value)
    next.splice(index, 1)
    next.splice(index + offset, 0, value)
    set(next)
  }
  return (
    <div className="pref-ordered">
      {[...order, ...all.filter((i) => !order.includes(i))].map((item) => {
        const on = order.includes(item)
        const can = !allowed || allowed(item)
        return (
          <div className="between" key={item}>
            <label>
              <input
                type="checkbox"
                checked={on}
                onChange={() => set(on ? order.filter((p) => p !== item) : [...order, item])}
              />
              {names[item]}
              {!can && <span className="fine">도구 꺼짐</span>}
            </label>
            {on && (
              <div className="row">
                <button
                  className="icon-button"
                  disabled={order[0] === item}
                  aria-label={names[item] + ' 위로'}
                  onClick={() => move(item, -1)}
                >
                  <ArrowUp size={15} />
                </button>
                <button
                  className="icon-button"
                  disabled={order.at(-1) === item}
                  aria-label={names[item] + ' 아래로'}
                  onClick={() => move(item, 1)}
                >
                  <ArrowDown size={15} />
                </button>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
function SaveRow({
  disabled,
  error,
  save,
  cancel,
  title
}: {
  disabled: boolean
  error: string
  save: () => void
  cancel: () => void
  title: string
}) {
  return (
    <div className="preferences-save">
      <span className="grow">
        {error ? (
          <span role="alert" className="error-note">
            {error}
          </span>
        ) : disabled ? (
          ''
        ) : (
          '저장 전 변경사항이 있어요.'
        )}
      </span>
      <button className="subtle" disabled={disabled} onClick={cancel}>
        되돌리기
      </button>
      <button className="primary" disabled={disabled} onClick={save}>
        <Save size={15} />
        {title}
      </button>
    </div>
  )
}
const presets: {
  label: string
  hint: string
  values: Pick<Support, 'parts' | 'response' | 'suggestions'>
}[] = [
  {
    label: '일상 정리',
    hint: '오늘 일정과 마감부터 짧게',
    values: { response: 'short', parts: ['schedule', 'tasks', 'team'], suggestions: true }
  },
  {
    label: '자료 조사',
    hint: '최근 기록부터 근거 중심으로',
    values: { response: 'grounded', parts: ['knowledge', 'activity', 'tasks'], suggestions: false }
  },
  {
    label: '원고 검토',
    hint: '맡긴 일부터 단계별로',
    values: {
      response: 'steps',
      parts: ['team', 'knowledge', 'tasks', 'schedule'],
      suggestions: true
    }
  }
]
export function AssistantSettings() {
  const { who, go, notify, refresh } = useDesk()
  const [support, edit] = useState(() => preferences(who))
  const [tools, change] = useState(who.tools)
  const [rev, version] = useState(who.rev)
  const [error, fail] = useState('')
  const { act, busy } = useAction()
  const saved =
    JSON.stringify(preferences(who)) === JSON.stringify(support) &&
    JSON.stringify(tools) === JSON.stringify(who.tools)
  const patch = (delta: Partial<Support>) => {
    fail('')
    edit((s) => ({ ...s, ...delta }))
  }
  const reset = () => {
    fail('')
    version(who.rev)
    edit(preferences(who))
    change(who.tools)
  }
  const save = () =>
    act(async () => {
      try {
        const result = await ipc<Character>('character:save', {
          id: who.id,
          rev,
          profile: { ...who, tools, support }
        })
        version(result.rev)
        await refresh()
        notify(who.name + '의 비서 설정을 저장했어요.')
      } catch (e) {
        fail(errorText(e))
      }
    })
  return (
    <>
      <h2>비서 설정</h2>
      <div className="assistant-head">
        <Badge who={who} size={54} />
        <div className="grow">
          <h3>{who.name}</h3>
          <span className="fine">{who.role} · 이 캐릭터에만 적용해요.</span>
        </div>
        <button
          className="subtle"
          onClick={() => go('studio', { studioId: who.id, tab: 'profile' })}
        >
          말투와 성격 <ChevronRight size={14} />
        </button>
      </div>
      <h3>어떻게 도와드릴까요?</h3>
      <div className="assistant-presets">
        {presets.map(({ label, hint, values }) => (
          <button
            key={label}
            aria-pressed={
              support.response === values.response &&
              support.suggestions === values.suggestions &&
              support.parts.join() === values.parts.join()
            }
            onClick={() => patch(values)}
          >
            <b>{label}</b>
            <span>{hint}</span>
          </button>
        ))}
      </div>
      <p className="hint">
        저장하면 답변 방식, 오늘 볼 항목과 순서, 빈 시간 제안이 바뀌어요. 도구 권한은 그대로예요.
      </p>
      <Line
        title="일상 표현으로 작업 요청"
        hint="“발표 자료를 찾아줘”처럼 말하면 작업실에서 먼저 찾아요. 끄면 검색과 티켓, 서재 등은 /찾기, /할일 같은 명령으로 요청할 수 있어요."
      >
        <Switch
          checked={support.native}
          label="일상 표현으로 작업 요청"
          onChange={(native) => patch({ native })}
        />
      </Line>
      <Line title="답변 방식" hint="연결한 모델에 전달하는 지침이에요.">
        <select
          value={support.response}
          aria-label="답변 방식"
          onChange={(e) => patch({ response: e.target.value as Support['response'] })}
        >
          <option value="free">캐릭터 말투대로</option>
          <option value="short">결론부터 짧게</option>
          <option value="steps">단계별로</option>
          <option value="grounded">근거와 의견을 구분해</option>
        </select>
      </Line>
      <Line
        title="모델의 도구 제안"
        hint="연결한 모델이 검색이나 일정, 티켓 등의 동작을 제안해요. 데이터 조회와 변경은 각각 확인을 받고, 결과를 모델에 자동 전달하지 않아요."
      >
        <Switch
          checked={support.modelActions}
          label="모델의 도구 제안"
          onChange={(modelActions) => patch({ modelActions })}
        />
      </Line>
      <h3>쓸 수 있는 도구</h3>
      <p className="hint">
        대화와 통합 검색, 오늘 화면에서 참고할 범위예요. 파일과 기억은 다른 캐릭터와 섞이지 않아요.
        서비스 인증과 외부 프로그램의 권한은 별도로 관리해요.
      </p>
      <div className="scope-grid">
        {(Object.keys(agentTools) as Tool[]).map((key) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={tools.includes(key)}
              onChange={(e) =>
                change(e.target.checked ? [...tools, key] : tools.filter((t) => t !== key))
              }
            />
            <span>
              <b>{agentTools[key]}</b>
              <span>{impact[key]}</span>
            </span>
          </label>
        ))}
      </div>
      <Line
        title="다른 캐릭터의 대화도 찾기"
        hint="켜면 보관되거나 비활성인 대화를 제외하고 다른 캐릭터의 메시지까지 검색해요. 이 설정을 꺼도 이미 대화에 적은 내용은 남아요."
      >
        <Switch
          label="다른 캐릭터의 대화도 찾기"
          checked={support.allChats}
          disabled={!tools.includes('chats')}
          onChange={(allChats) => patch({ allChats })}
        />
      </Line>
      <Line
        title="검색 결과에 본문 발췌"
        hint="검색 결과에서 일치한 문장을 함께 보여 줘요. 보관함에서는 최근 텍스트 사본의 내용도 검색해요."
      >
        <Switch
          label="검색 결과에 본문 발췌"
          checked={support.excerpts}
          onChange={(excerpts) => patch({ excerpts })}
        />
      </Line>
      <h3>오늘 먼저 챙길 일</h3>
      <p className="hint">오늘 화면과 /오늘 답변에 표시할 항목을 순서대로 고르세요.</p>
      <Reorder
        all={parts}
        names={briefingLabels}
        order={support.parts}
        set={(parts) => patch({ parts })}
        allowed={(part) => tools.includes(part)}
      />
      <Line
        title="빈 시간 먼저 제안"
        hint="할 일과 일정이 둘 다 켜져 있으면 작업 시간을 추천해요. 달력은 직접 저장한 뒤에만 바뀌어요."
      >
        <Switch
          label="빈 시간 먼저 제안"
          checked={support.suggestions}
          onChange={(suggestions) => patch({ suggestions })}
        />
      </Line>
      <SaveRow
        disabled={saved || busy}
        cancel={reset}
        title="비서 설정 저장"
        error={error}
        save={save}
      />
    </>
  )
}

const hours = Array.from({ length: 25 }, (_, i) => i)
export function WorkspaceSettings() {
  const { state, notify, refresh } = useDesk()
  const stored = state.settings.workspace
  const [draft, set] = useState(stored)
  const [error, fail] = useState('')
  const { busy, act } = useAction()
  const patch = (values: Partial<Workspace>) => {
    fail('')
    set((s) => ({ ...s, ...values }))
  }
  const rules = draft.interruptions
  const adjust = (values: Partial<Interruptions>) =>
    patch({ interruptions: { ...rules, ...values } })
  const plan = draft.plan
  const edit = (values: Partial<Plan>) => patch({ plan: { ...plan, ...values } })
  const number = (key: 'minutes' | 'buffer' | 'focus', name: string, min: number, max: number) => (
    <label>
      {name}
      <input
        type="number"
        min={min}
        max={max}
        value={plan[key]}
        onChange={(e) => edit({ [key]: +e.target.value })}
      />
    </label>
  )
  const shortcut = (i: number, values: Partial<Workspace['shortcuts'][number]>) =>
    patch({ shortcuts: draft.shortcuts.map((s, j) => (i === j ? { ...s, ...values } : s)) })
  const save = () =>
    act(async () => {
      const result = workspaceSchema.safeParse(draft)
      if (!result.success) {
        const msg = result.error.issues[0].message
        fail(/[가-힣]/.test(msg) ? msg : '요일, 작업 시간, 바로가기 이름과 내용을 확인해 주세요.')
        return
      }
      try {
        await ipc('settings:save', { ...state.settings, workspace: result.data })
        set(result.data)
        await refresh()
        notify('작업실 설정을 저장했어요.')
      } catch (e) {
        fail(errorText(e))
      }
    })
  return (
    <>
      <h2>작업실 설정</h2>
      <Line title="처음 열 화면">
        <select
          aria-label="처음 열 화면"
          value={draft.start}
          onChange={(e) => patch({ start: e.target.value as Workspace['start'] })}
        >
          <option value="chat">대화</option>
          <option value="today">오늘</option>
          <option value="tasks">할 일</option>
          <option value="calendar">일정</option>
        </select>
      </Line>
      <Line title="기본 달력">
        <select
          aria-label="기본 달력"
          value={plan.calendar}
          onChange={(e) => edit({ calendar: e.target.value as Plan['calendar'] })}
        >
          {['월', '주', '시간표', '목록'].map((v) => (
            <option value={v} key={v}>
              {v}
            </option>
          ))}
        </select>
      </Line>
      <Line title="강조 색상">
        <div className="pref-colors">
          {(['orange', 'green', 'iris', 'rose', 'blue'] as const).map((accent, i) => (
            <button
              aria-label={['살구', '숲', '라일락', '장미', '바다'][i]}
              aria-pressed={draft.accent === accent}
              key={accent}
              style={{ background: ['#d35b3c', '#29786a', '#805db0', '#b34570', '#426cb0'][i] }}
              onClick={() => patch({ accent })}
            >
              {draft.accent === accent && <Check size={17} />}
            </button>
          ))}
        </div>
      </Line>
      <Line title="정보 간격">
        <div className="segment">
          {(['cozy', 'compact'] as const).map((density, i) => (
            <button
              key={density}
              aria-pressed={draft.density === density}
              onClick={() => patch({ density })}
            >
              {i ? '촘촘하게' : '여유롭게'}
            </button>
          ))}
        </div>
      </Line>
      <h3>내 시간표</h3>
      <p className="hint">
        빈 시간을 추천할 때 쓰는 기본값이에요. 요일을 지정해 요청하면 선택한 요일 이외에도 시간을
        찾아요.
      </p>
      <div className="pref-week">
        {[1, 2, 3, 4, 5, 6, 7].map((n) => (
          <button
            key={n}
            aria-pressed={plan.weekdays.includes(n)}
            onClick={() =>
              edit({
                weekdays: plan.weekdays.includes(n)
                  ? plan.weekdays.filter((x) => x !== n)
                  : [...plan.weekdays, n]
              })
            }
          >
            {'월화수목금토일'[n - 1]}
          </button>
        ))}
      </div>
      <div className="pref-time">
        <label>
          시작
          <select value={plan.start} onChange={(e) => edit({ start: +e.target.value })}>
            {hours.slice(0, -1).map((n) => (
              <option key={n} value={n}>
                {n}시
              </option>
            ))}
          </select>
        </label>
        <label>
          종료
          <select value={plan.end} onChange={(e) => edit({ end: +e.target.value })}>
            {hours.slice(1).map((n) => (
              <option key={n} value={n}>
                {n}시
              </option>
            ))}
          </select>
        </label>
        {number('minutes', '한 작업(분)', 10, 240)}
        {number('buffer', '여유(분)', 0, 60)}
        {number('focus', '집중(분)', 1, 180)}
      </div>
      <h3>알림을 받는 시간</h3>
      <p className="hint">
        아이보를 열어 둔 동안 {state.settings.timezone} 기준으로 적용해요. 통화 중인 알림은 통화가
        끝나고 확인할 수 있어요.
      </p>
      <Line
        title="할 일 마감 요약"
        hint="선택한 시각 이후 오늘 마감이거나 기한이 지난 할 일이 있으면 하루 한 번 알려 줘요. 현재 캐릭터의 할 일 도구가 켜져 있어야 해요."
      >
        {rules.deadlines && (
          <input
            className="rule-time"
            type="time"
            aria-label="마감 요약 시각"
            value={rules.at}
            onChange={(e) => adjust({ at: e.target.value })}
          />
        )}
        <Switch
          label="할 일 마감 요약"
          checked={rules.deadlines}
          onChange={(deadlines) => adjust({ deadlines })}
        />
      </Line>
      <Line
        title="조용한 시간"
        hint="일정과 작업 알림은 알림함에 남겨 두고, 이 시간이 지나면 아직 유효한 알림만 모아서 알려 드려요."
      >
        <Switch label="조용한 시간" checked={rules.calm} onChange={(calm) => adjust({ calm })} />
      </Line>
      {rules.calm && (
        <div className="pref-time rule-range">
          <label>
            조용한 시간 시작
            <input
              type="time"
              value={rules.from}
              onChange={(e) => adjust({ from: e.target.value })}
            />
          </label>
          <label>
            다시 알릴 시각
            <input
              type="time"
              value={rules.until}
              onChange={(e) => adjust({ until: e.target.value })}
            />
          </label>
        </div>
      )}
      <Line
        title="시스템 알림에 제목 숨기기"
        hint="일반에서 기기 알림을 켰을 때도 잠금 화면과 알림에 일정이나 작업 제목을 표시하지 않아요."
      >
        <Switch
          label="시스템 알림에 제목 숨기기"
          checked={rules.privateTitle}
          onChange={(privateTitle) => adjust({ privateTitle })}
        />
      </Line>
      <h3>자주 하는 요청</h3>
      <p className="hint">
        오늘 화면과 Ctrl+K에서 골라 대화 초안으로 옮겨요. {'{이름}'}은 캐릭터 이름으로, {'{오늘}'}과{' '}
        {'{시간}'}은 날짜와 시각으로 바뀌어요. 자세한 내용은 보내기 전에 덧붙이세요.
      </p>
      {draft.shortcuts.map((item, i) => (
        <div className="pref-shortcut" key={i}>
          <input
            value={item.label}
            onChange={(e) => shortcut(i, { label: e.target.value })}
            maxLength={24}
            aria-label={'바로가기 이름 ' + (i + 1)}
            placeholder="이름"
          />
          <textarea
            rows={1}
            value={item.text}
            maxLength={4000}
            aria-label={'바로가기 내용 ' + (i + 1)}
            placeholder="/오늘"
            onChange={(e) => shortcut(i, { text: e.target.value })}
          />
          <button
            className="icon-button"
            aria-label={item.label + ' 바로가기 삭제'}
            onClick={() => patch({ shortcuts: draft.shortcuts.filter((_, j) => i !== j) })}
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      {draft.shortcuts.length < 14 && (
        <button
          className="link-button"
          onClick={() => patch({ shortcuts: [...draft.shortcuts, { label: '', text: '' }] })}
        >
          <Plus size={15} /> 바로가기 추가
        </button>
      )}
      <h3>메뉴에 표시할 화면</h3>
      <p className="hint">
        숨긴 화면도 작업실 검색에서 열 수 있어요. 브라우저와 프로젝트, 외부 도구는 메뉴 아래쪽에
        모여 있어요.
      </p>
      <Reorder names={pageNames} order={draft.nav} all={pageList} set={(nav) => patch({ nav })} />
      <button
        className="link-button"
        onClick={() => {
          set(defaults())
          fail('')
        }}
      >
        <RotateCcw size={15} />
        작업실 설정 기본값 불러오기
      </button>
      <SaveRow
        disabled={busy || JSON.stringify(draft) === JSON.stringify(stored)}
        title="작업실 설정 저장"
        cancel={() => {
          set(stored)
          fail('')
        }}
        save={save}
        error={error}
      />
    </>
  )
}
