import { useState } from 'react'
import { Check, Languages } from 'lucide-react'
import { chooseLanguage } from '@aibo/client'
import { language, languages, tr, type Language } from '@aibo/words'
import { failure, Group, useHost } from './shared'

const all = Object.keys(languages) as Language[]

function useChoice(done?: () => void) {
  const { notify } = useHost()
  const [wanted, want] = useState<Language>()
  const choose = (which: Language) => {
    want(which)
    chooseLanguage(which)
      .then(done, (error) => notify(failure(error)))
      .finally(() => want(undefined))
  }
  return { wanted, choose }
}

export function LanguageSettings() {
  const { wanted, choose } = useChoice()
  return (
    <div className="d-stack">
      <Group note={tr('Also on your phone, and for what Aibo writes.')}>
        {all.map((which) => (
          <button
            key={which}
            lang={which}
            aria-pressed={which === language()}
            disabled={!!wanted}
            onClick={() => choose(which)}
          >
            {languages[which]}
            {which === (wanted ?? language()) && <Check className="d-end" />}
          </button>
        ))}
      </Group>
    </div>
  )
}

/** On the first start everything is in English. Whoever reads another language finds it here. */
export function LanguageNotice({ close }: { close: () => void }) {
  const { wanted, choose } = useChoice(close)
  return (
    <div className="d-toast d-languages" role="group" aria-label={tr('Language')}>
      <Languages size={17} />
      {all.map((which) => (
        <button
          key={which}
          lang={which}
          aria-pressed={which === language()}
          disabled={!!wanted}
          onClick={() => choose(which)}
        >
          {languages[which]}
        </button>
      ))}
    </div>
  )
}
