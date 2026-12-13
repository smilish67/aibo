import { useTranslate } from '@/i18n/use-translate'
import type { Note } from '../records/model'
import type { Dispatch } from '../sessions/delegation'
import { sentEdition } from './model'

type Props = { notes: Note[]; row: Pick<Dispatch, 'knowledgeKeys' | 'acceptance'> }

export function SentKnowledge({ notes, row }: Props) {
  const t = useTranslate()
  const { knowledgeKeys: keys, acceptance } = row
  if (!keys?.length) {
    return null
  }
  return (
    <details className="min-w-0 text-xs leading-relaxed">
      <summary className="cursor-pointer rounded-sm text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring">
        {acceptance === 'rejected' || acceptance === 'unconfirmed'
          ? t('aibo.knowledge_attempted', 'Records selected for this request ({{total}})', {
              total: keys.length
            })
          : t('aibo.knowledge_sent', 'Attached records ({{total}})', { total: keys.length })}
      </summary>
      {keys.map((key) => {
        const sent = sentEdition(notes, key)
        if (!sent) {
          return (
            <p key={key} className="mt-1">
              {t(
                'aibo.knowledge_no_edition',
                'This edition is no longer available. Check the original chat.'
              )}
            </p>
          )
        }
        const { title, body, version, citation } = sent.entry
        return (
          <div key={key} className="mt-2 border-l-2 pl-3 space-y-1 break-words select-text">
            <div className="font-medium">
              {t('aibo.knowledge_sent_title', '{{title}} · Version {{version}}', {
                title: title || t('aibo.knowledge_reference', 'Source reference'),
                version
              })}
              {!sent.current && (
                <span className="ml-2 text-muted-foreground">
                  {t('aibo.knowledge_later', 'A newer version exists')}
                </span>
              )}
            </div>
            {body && <p className="whitespace-pre-wrap">{body}</p>}
            {citation && (
              <p className="whitespace-pre-wrap text-muted-foreground">
                {t('aibo.knowledge_citation', 'Evidence')} · {citation}
              </p>
            )}
          </div>
        )
      })}
    </details>
  )
}
