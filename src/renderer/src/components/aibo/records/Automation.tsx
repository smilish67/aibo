import { useToday } from './use-today'
import { useState } from 'react'
import { Clock, History, Pause, Pencil, Play } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Choice, Desk, Field, Row, stamp } from './controls'
import {
  advanceRules,
  localDate,
  newId,
  runRule,
  saveItem,
  type Rule,
  type RecordsViewProps
} from './model'
import { useTranslate } from '@/i18n/use-translate'

const actions = {
  create: '같은 제목으로 오늘 마감 티켓 만들기',
  due: '마감일이 지난 티켓과 오늘 마감 모으기',
  review: '검토할 아르카디아 초안 모으기'
}
const periods = { daily: '매일', weekdays: '평일마다', weekly: '매주 시작 요일' }
function schedule(rule: Rule) {
  const weekly =
    rule.repeat === 'weekly'
      ? `매주 ${new Date(`${rule.from}T12:00`).toLocaleDateString('ko-KR', { weekday: 'long' })}`
      : periods[rule.repeat]
  return `${weekly} ${rule.time}`
}
export function RuleRow({
  item,
  open,
  current,
  today
}: {
  item: Rule
  open: () => void
  current?: boolean
  today: string
}) {
  const expired = item.until && item.until < today
  return (
    <Row
      label={item.title}
      current={current}
      detail={schedule(item)}
      icon={!item.enabled || expired ? <Pause /> : <Clock />}
      onClick={open}
      meta={expired ? '종료' : !item.enabled ? '중지' : item.lastDay === today ? '오늘 실행됨' : ''}
    />
  )
}

function RuleEditor({
  item,
  save,
  cancel
}: {
  item?: Rule
  save: (item: Rule) => void
  cancel: () => void
}) {
  const t = useTranslate()
  const [draft, change] = useState<Rule>(
    () =>
      item ?? {
        id: newId(),
        enabled: true,
        action: 'create',
        repeat: 'daily',
        time: '09:00',
        from: localDate(new Date()),
        title: ''
      }
  )
  const invalid = Boolean(draft.until && draft.until < draft.from)
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (!invalid && draft.title.trim() && draft.time && draft.from) {
          save({ ...draft, title: draft.title.trim() })
        }
      }}
    >
      <h2 className="text-lg font-semibold">
        {item
          ? t('aibo.edit_automation_02a0e8', 'Edit automation')
          : t('aibo.new_automation_56ee36', 'New automation')}
      </h2>
      <Field label={t('aibo.name_9aa18e', 'Name')}>
        <Input
          variant="name"
          placeholder={t('aibo.what_should_happen_fbd081', 'What should happen?')}
          value={draft.title}
          maxLength={300}
          onChange={(e) => change({ ...draft, title: e.target.value })}
          required
        />
      </Field>
      <Field label={t('aibo.action_a2556b', 'Action')}>
        <Choice
          label={t('aibo.action_a2556b', 'Action')}
          value={draft.action}
          onChange={(action) => change({ ...draft, action })}
          items={(['create', 'due', 'review'] as const).map((key) => [key, actions[key]])}
        />
      </Field>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('aibo.loop_b65a1e', 'Loop')}>
          <Choice
            label={t('aibo.loop_b65a1e', 'Loop')}
            value={draft.repeat}
            onChange={(repeat) => change({ ...draft, repeat })}
            items={(['daily', 'weekdays', 'weekly'] as const).map((key) => [key, periods[key]])}
          />
        </Field>
        <Field label={t('aibo.time_8b60f5', 'Time')}>
          <Input
            type="time"
            value={draft.time}
            required
            onChange={(e) => change({ ...draft, time: e.target.value })}
          />
        </Field>
      </div>
      <div className="flex flex-wrap gap-3">
        <Field label={t('aibo.start_date_453c56', 'Start date')}>
          <Input
            type="date"
            max="9999-12-31"
            required
            value={draft.from}
            onChange={(e) => change({ ...draft, from: e.target.value })}
          />
        </Field>
        <Field label={t('aibo.end_date_optional_66b580', 'End date (optional)')}>
          <Input
            type="date"
            max="9999-12-31"
            min={draft.from}
            aria-invalid={invalid}
            value={draft.until ?? ''}
            onChange={(e) => change({ ...draft, until: e.target.value || undefined })}
          />
        </Field>
      </div>
      {invalid && (
        <p className="text-xs text-destructive">
          {t('aibo.the_end_date_is_before_6657ee', 'The end date is before the start date.')}
        </p>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t(
          'aibo.uses_this_devices_local_time_6c8e55',
          'Uses this device’s local time. When you open Aibo, it catches up once if it missed today’s run. It skips earlier dates.'
        )}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={cancel}>
          {t('aibo.cancel_19b2d1', 'Cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={invalid || !draft.title.trim()}>
          {item
            ? t('aibo.save_1f1712', 'Save')
            : t('aibo.enable_automation_281e73', 'Enable automation')}
        </Button>
      </div>
    </form>
  )
}

function RuleDetails({
  item,
  view,
  save
}: {
  item: Rule
  view: RecordsViewProps
  save: (rule: Rule) => void
}) {
  const t = useTranslate()
  const [editing, edit] = useState(false)
  const runs = view.records.runs.filter((run) => run.ruleId === item.id)
  if (editing) {
    return (
      <RuleEditor
        item={item}
        cancel={() => edit(false)}
        save={(rule) => {
          edit(false)
          save({ ...rule, lastDay: item.lastDay })
        }}
      />
    )
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Switch
          aria-label={t('aibo.run_automatically_e7a39f', 'Run automatically')}
          checked={item.enabled}
          onCheckedChange={(enabled) => save({ ...item, enabled })}
        />
        <span className="text-xs">
          {item.enabled
            ? t('aibo.automatic_runs_on_ab5181', 'Automatic runs on')
            : t('aibo.automatic_runs_off_68b99f', 'Automatic runs off')}
        </span>
        <Button variant="ghost" size="xs" className="ml-auto" onClick={() => edit(true)}>
          <Pencil />
          {t('aibo.edit_d482e1', 'Edit')}
        </Button>
      </div>
      <h2 className="text-xl font-semibold break-words">{item.title}</h2>
      <p className="text-sm">{actions[item.action]}</p>
      <p className="text-sm text-muted-foreground">
        {schedule(item)} · {t('aibo.from_2f48f6', 'From {{value0}}', { value0: item.from })}{' '}
        {item.until && t('aibo.through_076963', 'through {{value0}}', { value0: item.until })}
      </p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => view.onChange(runRule(view.records, item, new Date(), true))}
      >
        <Play />
        {t('aibo.run_again_now_1b867b', 'Run again now')}
      </Button>
      <section className="space-y-3 border-t pt-4">
        <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <History className="size-3.5" />
          {t('aibo.run_history_last_200_runs_6b0051', 'Run history · Last 200 runs per area')}
        </h3>
        {!runs.length && (
          <p className="text-sm text-muted-foreground">
            {t('aibo.no_runs_yet_359563', 'No runs yet.')}
          </p>
        )}
        {runs.map((run) => (
          <details key={run.id} className="space-y-1" open={runs[0].id === run.id}>
            <summary className="cursor-pointer rounded-md py-1 text-sm hover:bg-accent">
              {stamp(run.at)} ·{' '}
              {run.manual
                ? t('aibo.manual_a9034f', 'Manual')
                : t('aibo.scheduled_17f4b4', 'Scheduled')}{' '}
              <Badge variant="compactOutline">{run.items.length}건</Badge>
            </summary>
            <p className="text-xs text-muted-foreground">{run.title}</p>
            {run.items.map((result) => (
              <Row
                key={result.id}
                label={result.title}
                onClick={() => view.onOpen(run.kind, result.id)}
              />
            ))}
          </details>
        ))}
      </section>
    </>
  )
}

export function Automation(view: RecordsViewProps) {
  const [selected, select] = useState(view.focusId)
  const today = useToday()
  const { records, onChange } = view
  const item = selected ? records.rules.find((r) => r.id === selected) : records.rules[0]
  function save(rule: Rule) {
    onChange(advanceRules({ ...records, rules: saveItem(records.rules, rule) }))
    select(rule.id)
  }
  return (
    <Desk
      selected={selected}
      create="새 자동화"
      onCreate={() => select('new')}
      onBack={() => select(undefined)}
      list={
        <div>
          {records.rules.map((r) => (
            <RuleRow
              key={r.id}
              item={r}
              current={r.id === item?.id}
              open={() => select(r.id)}
              today={today}
            />
          ))}
        </div>
      }
    >
      {item ? (
        <RuleDetails key={item.id} item={item} view={view} save={save} />
      ) : (
        <RuleEditor save={save} cancel={() => select(undefined)} />
      )}
    </Desk>
  )
}
