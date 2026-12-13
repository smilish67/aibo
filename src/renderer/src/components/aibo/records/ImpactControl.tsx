import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { standardKey } from '../knowledge/standards'
import { DispatchResult } from '../sessions/DispatchResult'
import { Choice, stamp } from './controls'
import { caution, linkedChannel, type Evidence, type Target } from './impact'
import { newId, type RecordsViewProps, type Watch } from './model'

type Props = {
  view: RecordsViewProps
  target: Target
  watch: Watch
  evidence?: Evidence
  onWatch: (watch: Watch) => void
}

export function ImpactControl({ view, target, watch, evidence, onWatch }: Props) {
  const t = useTranslate()
  const source = target.source
  const channel = linkedChannel(view.channels, view.areaId, source)
  const { auto } = watch
  const [searching, setSearching] = useState(false)
  const [models, setModels] = useState<string[]>()
  const [model, setModel] = useState('')
  const bridge = window.aiboWorkspace
  async function discover() {
    if (!bridge || searching) {
      return
    }
    setSearching(true)
    const list = await bridge.impactModels().catch(() => [])
    setModels(list)
    setModel(list[0] ?? '')
    setSearching(false)
  }
  if (auto) {
    return (
      <div className="space-y-1 border-t pt-2">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <div className="text-xs font-medium break-all">
            {t('aibo.impact_enabled', 'Automatic comparison · {{model}}', { model: auto.model })}
          </div>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() =>
              onWatch({
                ...watch,
                includeTextThrough:
                  evidence?.update.thread.replies.length ?? watch.includeTextThrough,
                auto: undefined
              })
            }
          >
            {t('aibo.impact_disable', 'Turn off automatic comparison')}
          </Button>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {channel?.id !== auto.channel || source.id !== auto.thread || !bridge
            ? t(
                'aibo.impact_pause',
                'Paused. Check the original channel and open this area in the desktop app.'
              )
            : t(
                'aibo.impact_mode',
                'This model compares new replies on this post. Aibo only alerts you when it finds a potential impact. Decisions and tickets stay as you left them.'
              )}
        </p>
      </div>
    )
  }
  if (!bridge || !channel) {
    return null
  }
  return (
    <div className="space-y-2 border-t pt-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-xs font-medium">
          {t('aibo.impact_local', 'Compare meaning with a local model')}
        </span>
        <Button size="xs" variant="outline" disabled={searching} onClick={() => void discover()}>
          {searching
            ? t('aibo.impact_searching', 'Looking for models…')
            : t('aibo.impact_discover', 'Find local models')}
        </Button>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t(
          'aibo.impact_host',
          'Use a trusted LM Studio compatible server at 127.0.0.1:1234. Looking for models only requests the model list.'
        )}
      </p>
      {models && !models.length && (
        <div role="status" className="text-xs">
          {t(
            'aibo.impact_empty',
            'No models found. Check that the local server is running and allows access without a key.'
          )}
        </div>
      )}
      {model && models && (
        <>
          <p className="text-xs leading-relaxed">
            {t(
              'aibo.impact_consent',
              'When enabled, Aibo sends this record, its quoted source and all distinct new replies on this post to the selected server for comparison. Only file names are included unless you separately allow file text. The server may load the model. Check how it handles your data.'
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Choice
              value={model}
              items={models.map((name) => [name, name])}
              label={t('aibo.impact_model', 'Comparison model')}
              onChange={setModel}
            />
            <Button
              size="xs"
              disabled={searching}
              onClick={() =>
                onWatch({
                  ...watch,
                  auto: { model, channel: channel.id, thread: source.id, token: newId() }
                })
              }
            >
              {t('aibo.impact_enable', 'Turn on automatic comparison')}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

export function ImpactSummary({
  view,
  target,
  evidence,
  watch,
  onWatch
}: Props & { evidence: Evidence }) {
  const t = useTranslate()
  const { comparison, facts, file, input, tooLong } = evidence
  const { auto } = watch
  const result = comparison?.result
  const area = view.assignment?.area
  const note = target.kind === 'arcadia' && area?.records.notes.find((n) => n.id === target.id)
  const key = note && standardKey(note)
  const recipients = area?.dispatches.filter(
    (row) =>
      (key && row.knowledgeKeys?.includes(key)) ||
      (target.kind === 'tickets' &&
        row.origin?.kind === 'tickets' &&
        row.origin.id === target.id) ||
      (row.origin?.kind === 'channels' &&
        row.origin.id === target.source.id &&
        row.origin.channelId === evidence.update.channel.id)
  )
  return (
    <div className="space-y-2 border-t pt-2">
      {facts.length > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-xs text-muted-foreground">
            {t('aibo.impact_values', 'Values in the record and replies')}
          </span>
          {facts.map(({ before, after, reply }) => (
            <span
              key={JSON.stringify([reply, before, after])}
              className="text-sm font-medium tabular-nums"
            >
              {before} → {after}
            </span>
          ))}
        </div>
      )}
      {auto && (
        <div role="status" className="space-y-1">
          {result && (
            <>
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-sm font-medium">
                  {result.verdict === 'impact'
                    ? t('aibo.impact_found', 'Model assessment · Outcome affected')
                    : result.verdict === 'uncertain' || caution(evidence, result)
                      ? t('aibo.impact_uncertain', 'Needs your review')
                      : t('aibo.impact_unchanged', 'Model assessment · No impact detected')}
                </span>
                <span className="text-2xs text-muted-foreground">{stamp(comparison.at)}</span>
              </div>
              {result.verdict === 'unchanged' ? (
                <details className="text-xs">
                  <summary className="cursor-pointer">
                    {t('aibo.impact_reason', 'See the model’s explanation')}
                  </summary>
                  <p className="select-text leading-relaxed break-words">{result.reason}</p>
                </details>
              ) : (
                <p className="select-text text-sm leading-relaxed break-words">{result.reason}</p>
              )}
              {caution(evidence, result) && (
                <p className="text-xs">
                  {t(
                    'aibo.impact_disagree',
                    'The model found no impact. Check the new file or changed value before dismissing this update.'
                  )}
                </p>
              )}
            </>
          )}
          {input && !comparison && (
            <p className="text-xs">
              {t('aibo.impact_comparing', 'Waiting for the local comparison…')}
            </p>
          )}
          {input && comparison && !result && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs">
                {t(
                  'aibo.impact_error',
                  'Could not verify the model response. Check the server and use a model that supports structured output.'
                )}
              </p>
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  onWatch({ ...watch, auto: { ...auto, token: newId(), comparison: undefined } })
                }
              >
                {t('aibo.impact_retry', 'Compare again')}
              </Button>
            </div>
          )}
          {tooLong && (
            <p className="text-xs">
              {t(
                'aibo.impact_limit',
                'Too much text for automatic comparison. Nothing was sent. Review the replies below.'
              )}
            </p>
          )}
        </div>
      )}
      {file && !evidence.plan && (
        <p className="text-xs text-muted-foreground">
          {t(
            'aibo.impact_files',
            'Only file names were compared. Open the files to check their contents.'
          )}
        </p>
      )}
      {area && !!recipients?.length && (
        <details>
          <summary className="cursor-pointer text-xs font-medium">
            {t('aibo.impact_tasks', 'Related requests ({{count}})', { count: recipients.length })}
          </summary>
          {recipients.map((row) => (
            <DispatchResult key={row.token} area={area} row={row} inline />
          ))}
        </details>
      )}
    </div>
  )
}
