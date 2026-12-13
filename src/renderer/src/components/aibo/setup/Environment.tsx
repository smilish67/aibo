import { useState } from 'react'
import { Monitor } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import type { SetupEnvironment } from '../../../../../shared/aibo/setup-environment'

type Props = { data?: SetupEnvironment; onResult: (data?: SetupEnvironment) => void }

export function Environment({ data, onResult }: Props) {
  const t = useTranslate()
  const [reading, setReading] = useState(false)
  const [failed, setFailed] = useState(false)
  const slow = useDeferredPending(reading)
  const bridge = window.aiboWorkspace
  if (!bridge?.inspectEnvironment) {
    return null
  }

  async function inspect() {
    if (reading || !bridge) {
      return
    }
    setReading(true)
    setFailed(false)
    onResult()
    try {
      onResult(await bridge.inspectEnvironment())
    } catch {
      setFailed(true)
    }
    setReading(false)
  }

  const unknown = t('aibo.setup_unknown', 'Unknown')
  const windows = data?.platform === 'win32'
  const system = windows
    ? 'Windows'
    : data?.platform === 'darwin'
      ? 'macOS'
      : data?.platform === 'linux'
        ? 'Linux'
        : data?.platform
  return (
    <section className="space-y-2 py-4 border-t" aria-busy={reading}>
      <div className="flex flex-wrap items-center gap-2">
        <Monitor className="size-4 text-muted-foreground" />
        <h3 className="mr-auto font-medium">{t('aibo.setup_local_device', 'Device details')}</h3>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={reading}
          onClick={() => void inspect()}
        >
          {slow
            ? t('aibo.setup_inspecting', 'Checking…')
            : data
              ? t('aibo.setup_refresh_device', 'Check again')
              : t('aibo.setup_check_device', 'Check this computer')}
        </Button>
      </div>
      {failed && (
        <p role="alert" className="text-xs text-destructive">
          {t(
            'aibo.setup_device_error',
            'Could not read device information. You can continue without it.'
          )}
        </p>
      )}
      {!data ? (
        <p className="text-muted-foreground text-xs leading-relaxed">
          {t(
            'aibo.setup_device_hint',
            'View memory and graphics. On Windows, also check WSL registrations and Amadeus installation details. This does not start either one.'
          )}
        </p>
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 text-xs [&_dt]:text-muted-foreground [&_dd]:break-words [&_dd]:min-w-0">
          <dt>{t('aibo.setup_system', 'System')}</dt>
          <dd>
            {system} · {data.arch} ·{' '}
            {t('aibo.setup_ram', '{{memory}} GiB RAM', {
              memory: Math.round(data.memoryBytes / 2 ** 30)
            })}
          </dd>
          <dt>{t('aibo.setup_gpu', 'GPU')}</dt>
          <dd>{data.gpus.join(', ') || unknown}</dd>
          {windows && (
            <>
              <dt>{t('aibo.setup_wsl', 'WSL')}</dt>
              <dd>
                {data.wslDistros?.join(', ') ?? unknown}
                {data.wslDistros?.length === 0 &&
                  t('aibo.setup_no_distro', 'No registered distributions found')}
              </dd>
              <dt>{t('aibo.setup_install_record', 'Amadeus setup file')}</dt>
              <dd>
                {data.amadeusManifest === null
                  ? unknown
                  : data.amadeusManifest
                    ? t('aibo.setup_manifest', 'Found. Verify the service in Character studio.')
                    : t('aibo.setup_no_manifest', 'No valid setup file found')}
              </dd>
            </>
          )}
        </dl>
      )}
    </section>
  )
}
