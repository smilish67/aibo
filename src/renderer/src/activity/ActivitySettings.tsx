import { useEffect, useState } from 'react'
import { ArrowUpRight, Trash2 } from 'lucide-react'
import {
  activityGroups,
  retentionDays,
  type ActivityGroup,
  type ActivitySettingsInfo,
  type ActivityPreferences
} from '../../../shared/activity'
import { ipc, useDesk, useAction, errorText } from '../app'

export function ActivitySettings() {
  const { open, go, notify } = useDesk()
  const { busy, act } = useAction()
  const [info, set] = useState<ActivitySettingsInfo>()
  const [failure, fail] = useState('')
  useEffect(() => {
    let live = true
    ipc<ActivitySettingsInfo>('activity:settings', {})
      .then((v) => {
        if (live) set(v)
      })
      .catch((e) => {
        if (live) fail(errorText(e))
      })
    return () => {
      live = false
    }
  }, [])
  if (failure)
    return (
      <p className="error-note" role="alert">
        {failure}
      </p>
    )
  if (!info)
    return (
      <p className="hint" role="status">
        활동 기록 설정을 확인하고 있어요.
      </p>
    )
  const { prefs, count, hidden } = info
  const change = (patch: Partial<ActivityPreferences>) => {
    const save = async () => {
      const next = await ipc<ActivitySettingsInfo>('activity:save', {
        prefs: { ...prefs, ...patch },
        approved: true
      })
      set(next)
      if (patch.enabled !== undefined)
        notify(patch.enabled ? '활동 기록을 다시 시작했어요.' : '새 활동을 기록하지 않아요.')
    }
    if (patch.days && patch.days < prefs.days && count) {
      open({
        type: 'confirm',
        title: '보관 기간을 ' + patch.days + '일로 줄일까요?',
        body: '기간이 지난 기록은 숨긴 기록까지 바로 지워져요. 대화와 작업 원본은 그대로 남아요.',
        accept: '기간 줄이기',
        danger: true,
        onConfirm: save
      })
    } else act(save)
  }
  const clear = (scope: 'hidden' | 'all') => {
    const all = scope === 'all'
    open({
      type: 'confirm',
      title: all ? '활동 기록을 모두 지울까요?' : '숨긴 기록을 지울까요?',
      body:
        (all ? '숨긴 기록을 포함한 모든 활동 기록' : '숨긴 활동 기록') +
        '을 지우면 복구할 수 없어요. 원래 대화, 파일, 일정과 협업 결과는 그대로 남아요.',
      accept: all ? '모두 삭제' : '숨긴 기록 삭제',
      danger: true,
      onConfirm: async () => {
        set(await ipc<ActivitySettingsInfo>('activity:clear', { scope, approved: true }))
        notify('선택한 기록을 지웠어요.')
      }
    })
  }
  const toggle = (
    name: keyof Pick<ActivityPreferences, 'enabled' | 'searchable'>,
    title: string,
    hint: string
  ) => (
    <div className="pref-line">
      <div className="grow">
        <b>{title}</b>
        <p className="hint">{hint}</p>
      </div>
      <button
        className="switcher"
        role="switch"
        aria-label={title}
        aria-checked={prefs[name]}
        disabled={busy}
        onClick={() => change({ [name]: !prefs[name] })}
      >
        <i />
      </button>
    </div>
  )
  return (
    <section className="av-settings" aria-label="활동 기록 설정">
      <div className="between wrap">
        <h2>활동 기록</h2>
        <button className="link-button" onClick={() => go('activity')}>
          기록 열기
          <ArrowUpRight size={15} />
        </button>
      </div>
      <p className="explain">
        이 PC에 캐릭터, 동작 종류, 시간, 결과 상태와 원본을 여는 연결 정보만 남겨요. 입력한 문장,
        파일 경로, 명령과 음성은 기록에 복사하지 않아요.
      </p>
      {info.warning && (
        <p role="alert" className="error-note">
          {info.warning}
        </p>
      )}
      {toggle(
        'enabled',
        '새 활동 기록하기',
        '끄면 기존 기록은 보관 기간까지 남아요. 진행 중인 작업은 원래 화면에서 계속 확인할 수 있어요.'
      )}
      {toggle(
        'searchable',
        '검색과 요약에 표시하기',
        '숨긴 활동과 Planetarium 기록은 제외해요. 꺼도 활동 기록 화면에서 직접 찾을 수 있어요.'
      )}
      <div className="pref-line wrap">
        <div className="grow">
          <b>Planetarium 연결</b>
          <p className="hint">
            이 PC에서 실행 중인 Planetarium의 기록을 동의한 동안만 볼 수 있어요.
          </p>
        </div>
        <button className="subtle" onClick={() => go('activity', { tab: 'planetarium' })}>
          연결 화면 열기 <ArrowUpRight size={15} />
        </button>
      </div>
      <div className="pref-line">
        <div className="grow">
          <b>보관 기간</b>
          <p className="hint">기간이 지난 기록부터 자동으로 지우며 최대 10,000건까지 보관해요.</p>
        </div>
        <select
          aria-label="활동 기록 보관 기간"
          disabled={busy}
          value={prefs.days}
          onChange={(e) => change({ days: Number(e.target.value) as ActivityPreferences['days'] })}
        >
          {retentionDays.map((d) => (
            <option key={d} value={d}>
              {d}일
            </option>
          ))}
        </select>
      </div>
      <fieldset className="av-choices" disabled={busy || !prefs.enabled}>
        <legend>기록할 활동</legend>
        <p className="hint">선택을 해제하면 해당 도구의 새 기록만 남기지 않아요.</p>
        <div>
          {(Object.keys(activityGroups) as ActivityGroup[]).map((g) => (
            <label key={g}>
              <input
                type="checkbox"
                checked={!prefs.excluded.includes(g)}
                onChange={(e) =>
                  change({
                    excluded: e.target.checked
                      ? prefs.excluded.filter((k) => k !== g)
                      : [...prefs.excluded, g]
                  })
                }
              />
              {activityGroups[g]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="av-erase">
        <div>
          <b>이 기기의 기록 {count.toLocaleString('ko-KR')}건</b>
          <p className="hint">이 중 숨긴 기록은 {hidden.toLocaleString('ko-KR')}건이에요.</p>
        </div>
        <div className="row wrap">
          <button className="subtle" disabled={busy || !hidden} onClick={() => clear('hidden')}>
            숨긴 기록 삭제
          </button>
          <button className="subtle danger" disabled={busy || !count} onClick={() => clear('all')}>
            <Trash2 size={15} />
            모두 삭제
          </button>
        </div>
      </div>
    </section>
  )
}
