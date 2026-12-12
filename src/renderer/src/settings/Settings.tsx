import { useState, type ReactNode } from 'react'
import {
  BookOpen,
  ChevronRight,
  Mic,
  Monitor,
  Moon,
  Plug,
  Settings2,
  ShieldCheck,
  Sun,
  Volume2
} from 'lucide-react'
import { useDesk, ipc } from '../app'
import { Providers } from '../providers/Providers'
import { HearingSettings } from '../hearing/Hearing'
import { TimeZones } from '../calendar/Editor'
import { Logo } from '../Desktop'
import { Amadeus } from './Amadeus'
import type { Settings as Preferences } from '../../../shared/domain'
import './settings.css'
import { History, LayoutDashboard, ListChecks, SlidersHorizontal } from 'lucide-react'
import { AssistantSettings, WorkspaceSettings } from './Assistant'
import { KnowledgeSettings } from '../knowledge'
import { SekaiSettings } from '../sekai'
import { TasksSettings } from '../tasks'
import { ActivitySettings } from '../activity'
const navigation = [
  { id: 'general', text: '일반', icon: Settings2 },
  { id: 'guide', text: '비서 설정', icon: SlidersHorizontal },
  { id: 'workspace', text: '작업실 설정', icon: LayoutDashboard },
  { id: 'providers', text: '모델 연결', icon: Plug },
  { id: 'voice', text: '음성 입력', icon: Mic },
  { id: 'tasks', text: '할 일과 Plane', icon: ListChecks },
  { id: 'knowledge', text: '서재와 Makara', icon: BookOpen },
  { id: 'activity', text: '활동 기록', icon: History },
  { id: 'about', text: '정보와 개인 설정', icon: ShieldCheck }
]
export function Line({
  title,
  hint,
  children
}: {
  title: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="pref-line">
      <div className="grow">
        <b>{title}</b>
        {hint && <p className="hint">{hint}</p>}
      </div>
      {children}
    </div>
  )
}
export function Switch({
  checked,
  onChange,
  label,
  disabled
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      className="switcher"
      aria-label={label}
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      disabled={disabled}
    >
      <i />
    </button>
  )
}
export default function Settings() {
  const { state, route, run, notify, refresh, go, who, open, newChat } = useDesk()
  const [page, setPage] = useState(route.tab ?? 'general')
  const s = state.settings
  const [name, setName] = useState(s.nickname)
  const update = (change: Partial<Preferences>, feedback = '') =>
    run(async () => {
      await ipc('settings:save', { ...s, ...change })
      if (feedback) notify(feedback)
    })
  const connect = (providerId: string) => {
    const local = providerId === 'local'
    const name = local ? '기본 도우미' : state.providers.find((p) => p.id === providerId)?.name
    if (!name) {
      notify('모델 목록을 새로고침해 주세요.')
      void refresh()
      return
    }
    open({
      type: 'confirm',
      title: who.name + ' · ' + name + '로 새 대화를 열까요?',
      body:
        (providerId !== who.providerId ? '이 캐릭터의 기본 모델이 바뀌어요. ' : '') +
        '이전 대화는 그대로 남아요.' +
        (local
          ? ' 기기에서 일정과 파일 명령을 처리합니다.'
          : ' 메시지를 보내면 이 모델에 캐릭터 설정, 이 대화의 최근 문답과 기억 도구를 켜 두었을 때 승인한 기억이 전달됩니다.'),
      accept: '새 대화 열기',
      onConfirm: async () => {
        if (providerId === who.providerId) return newChat(who.id)
        await ipc('character:save', { id: who.id, rev: who.rev, profile: { ...who, providerId } })
        await refresh()
        go('chat')
      }
    })
  }
  return (
    <div className="preferences">
      <nav>
        {navigation.map(({ id, text, icon: I }) => (
          <button key={id} onClick={() => setPage(id)} aria-pressed={page === id}>
            <I size={17} />
            {text}
          </button>
        ))}
      </nav>
      <div className="pref-main">
        {page === 'providers' ? (
          <>
            {state.providers.length > 0 && (
              <div className="choose-model-row">
                <span>
                  {who.name}의 기본 모델 ·{' '}
                  {state.providers.find((p) => p.id === who.providerId)?.name ?? '기본 도우미'}
                </span>
                <button
                  className="link-button"
                  onClick={() => go('studio', { studioId: who.id, tab: 'profile' })}
                >
                  모델 선택 <ChevronRight size={14} />
                </button>
              </div>
            )}
            <Providers
              assistantName={who.name}
              currentId={who.providerId}
              onUse={connect}
              onChange={refresh}
              notify={notify}
            />
          </>
        ) : (
          <div className="pref-scroll" key={page}>
            <div className="pref-section">
              {page === 'guide' ? (
                <AssistantSettings key={who.id} />
              ) : page === 'workspace' ? (
                <WorkspaceSettings />
              ) : page === 'activity' ? (
                <ActivitySettings />
              ) : page === 'knowledge' ? (
                <KnowledgeSettings />
              ) : page === 'tasks' ? (
                <>
                  <TasksSettings />
                  <SekaiSettings />
                </>
              ) : page === 'general' ? (
                <>
                  <h2>일반</h2>
                  <Amadeus />
                  <Line title="나를 부르는 이름" hint="대화에서 아이보가 이 이름으로 불러요.">
                    <div className="row">
                      <input
                        maxLength={30}
                        placeholder="호칭"
                        aria-label="호칭"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                      <button
                        className="subtle"
                        disabled={name === s.nickname}
                        onClick={() => update({ nickname: name }, '호칭을 바꿨어요.')}
                      >
                        저장
                      </button>
                    </div>
                  </Line>
                  <Line title="화면 모드">
                    <div className="segment">
                      {(['system', 'light', 'dark'] as const).map((key, i) => {
                        const I = [Monitor, Sun, Moon][i]
                        return (
                          <button
                            key={key}
                            aria-pressed={s.theme === key}
                            onClick={() => update({ theme: key })}
                          >
                            <I size={14} />
                            {['시스템', '밝게', '어둡게'][i]}
                          </button>
                        )
                      })}
                    </div>
                  </Line>
                  <Line title="캐릭터 움직임">
                    <div className="segment">
                      {(['system', 'full', 'reduced'] as const).map((key, i) => (
                        <button
                          key={key}
                          aria-pressed={s.motion === key}
                          onClick={() => update({ motion: key })}
                        >
                          {['시스템', '활발하게', '줄이기'][i]}
                        </button>
                      ))}
                    </div>
                  </Line>
                  <Line title="바탕화면 캐릭터 크기" hint="다음에 캐릭터만 띄울 때 적용돼요.">
                    <select
                      aria-label="캐릭터 크기"
                      value={s.companionSize}
                      onChange={(e) => update({ companionSize: +e.target.value })}
                    >
                      <option value="190">작게</option>
                      <option value="254">기본</option>
                      <option value="360">크게</option>
                    </select>
                  </Line>
                  <Line title="Enter로 전송" hint="끄면 Ctrl+Enter 또는 ⌘+Enter로 보내요.">
                    <Switch
                      label="Enter로 전송"
                      checked={s.sendOnEnter}
                      onChange={(sendOnEnter) => update({ sendOnEnter })}
                    />
                  </Line>
                  <h3>일정과 알림</h3>
                  <Line title="기본 시간대">
                    <TimeZones value={s.timezone} onChange={(timezone) => update({ timezone })} />
                  </Line>
                  <Line title="한 주의 시작">
                    <div className="segment">
                      {([0, 1] as const).map((v) => (
                        <button
                          key={v}
                          aria-pressed={s.firstDay === v}
                          onClick={() => update({ firstDay: v })}
                        >
                          {v ? '월요일' : '일요일'}
                        </button>
                      ))}
                    </div>
                  </Line>
                  <Line
                    title="기기 알림"
                    hint="창이 뒤에 있을 때 시스템 알림을 받아요. 제목 표시와 조용한 시간은 작업실 설정에서 조절해요. 앱을 열어 둬야 해요."
                  >
                    <Switch
                      label="기기 알림"
                      checked={s.notify}
                      onChange={(notify) => update({ notify })}
                    />
                  </Line>
                  <Line title="집중 중에 알림 받기" hint="끄면 집중이 끝난 뒤 모아서 알려드려요.">
                    <Switch
                      label="집중 중에 알림 받기"
                      checked={s.remindersInFocus}
                      onChange={(remindersInFocus) => update({ remindersInFocus })}
                    />
                  </Line>
                </>
              ) : page === 'voice' ? (
                <>
                  <h2>말하고 듣기</h2>
                  <Line
                    title="연속 대화"
                    hint="마이크를 누른 뒤 인식된 문장을 자동으로 전송하고 답변을 읽어요. 대화 화면을 떠나면 종료돼요."
                  >
                    <Switch
                      label="연속 대화"
                      checked={s.voiceAutoSend}
                      onChange={(v) =>
                        v
                          ? open({
                              type: 'confirm',
                              title: '연속 대화를 사용할까요?',
                              body: '마이크 버튼을 직접 누른 뒤부터 인식한 목소리가 현재 모델에 전송돼요. 주변의 말소리도 들어갈 수 있어요. 첨부 자료나 작성 중인 내용이 있으면 자동으로 보내지 않아요.',
                              accept: '켜기',
                              onConfirm: () => update({ voiceAutoSend: true })
                            })
                          : update({ voiceAutoSend: false })
                      }
                    />
                  </Line>
                  <Line
                    title="답변 목소리"
                    hint="캐릭터마다 기기의 목소리와 속도를 선택할 수 있어요."
                  >
                    <button
                      className="subtle"
                      onClick={() => go('studio', { studioId: who.id, tab: 'voice' })}
                    >
                      <Volume2 size={15} />
                      목소리 설정
                    </button>
                  </Line>
                  <HearingSettings
                    notify={notify}
                    deviceId={s.microphone}
                    onDevice={(microphone) => update({ microphone })}
                  />
                </>
              ) : (
                <>
                  <Logo />
                  <p className="fine">아이보 {state.version} · MIT</p>
                  <h3>작업실에 남는 정보</h3>
                  <p>
                    대화, 일정, 기억, 모델 설정과 가져온 파일의 사본은 이 기기의 아이보 폴더에
                    저장합니다. 작업 데이터베이스는 별도로 암호화하지 않아요. 외부 연결 키는
                    지원되는 보안 저장소를 쓰거나 앱을 닫을 때까지 메모리에만 둘 수 있어요.
                  </p>
                  <p>
                    연결한 모델로 대화할 때 최근 발화와 캐릭터 설정, 사용자가 승인한 기억을 함께
                    전달합니다. 분리된 브라우저에서 가져온 내용과 프로젝트 코드는 직접 첨부한 범위만
                    전달합니다.
                  </p>
                  <h3>창을 닫을 때</h3>
                  <p>
                    오른쪽 위 닫기를 누르면 아이보와 실행 중인 로컬 도구가 함께 종료돼요. 계속 옆에
                    두려면 모니터 아이콘을 눌러 캐릭터만 띄우세요.
                  </p>
                  <h3>오픈소스와 모델</h3>
                  <p>
                    Orca v1.4.304를 기반으로 만들었습니다. © 2026 Lovecast Inc. 및 아이보 기여자.
                    패키지의 LICENSE와 THIRD-PARTY.txt에서 자세한 고지를 확인할 수 있어요. 사용자가
                    추가한 모델, 이미지와 Cubism 실행 파일은 각각의 사용 조건을 따릅니다.
                  </p>
                  <button
                    className="subtle"
                    onClick={() => go('browser', { url: 'https://github.com/smilish67/aibo' })}
                  >
                    <BookOpen size={16} />
                    소스와 사용 안내
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
