import { totalmem } from 'node:os'
import { app } from 'electron'
import type { SetupEnvironment } from '../../shared/aibo/setup-environment'
import { waitForPromiseWithSignal } from '../../shared/concurrency/abort-signal-reason'
import { readWslBridgeDistroRegistrations } from '../wsl/discovery/wsl-bridge-distro-registrations'
import { readAmadeusInstallation } from './amadeus-installation'

function label(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 160 &&
    Boolean(value.trim()) &&
    !/[\p{Cc}\p{Cf}\\/]/u.test(value)
  )
}

function hardwareName(value: unknown): value is string {
  return (
    label(value) &&
    !/swiftshader|llvmpipe|softpipe|software|microsoft basic|warp rasterizer|unknown|^none$/i.test(
      value
    )
  )
}

async function graphics(): Promise<string[]> {
  const info = await app.getGPUInfo('complete')
  if (!info || typeof info !== 'object') {
    return []
  }
  const names = new Set<string>()
  if ('gpuDevice' in info && Array.isArray(info.gpuDevice)) {
    for (const device of info.gpuDevice) {
      const model: unknown = device?.deviceString
      if (hardwareName(model)) {
        names.add(model.trim())
      }
    }
  }
  // Some drivers report the adapter only inside ANGLE's renderer description.
  if (!names.size && 'auxAttributes' in info) {
    const aux = info.auxAttributes
    const renderer = aux && typeof aux === 'object' && 'glRenderer' in aux && aux.glRenderer
    if (typeof renderer === 'string') {
      const model = /^ANGLE \([^,]+,\s*([^,]+),/
        .exec(renderer)?.[1]
        ?.split(/\s+(?:\(0x|Direct3D|OpenGL|Vulkan)/i)[0]
      if (hardwareName(model)) {
        names.add(model.trim())
      }
    }
  }
  return [...names]
}

async function inspectDesktop(): Promise<SetupEnvironment> {
  const deadline = AbortSignal.timeout(5_000)
  const windows = process.platform === 'win32'
  const [gpus, registrations, amadeusManifest] = await Promise.all([
    waitForPromiseWithSignal(graphics(), deadline).catch(() => []),
    windows
      ? waitForPromiseWithSignal(readWslBridgeDistroRegistrations({ fresh: true }), deadline).catch(
          () => null
        )
      : null,
    windows
      ? waitForPromiseWithSignal(readAmadeusInstallation(deadline), deadline).then(
          (installation) => Boolean(installation),
          () => null
        )
      : null
  ])
  return {
    host: 'local',
    platform: process.platform,
    arch: process.arch,
    memoryBytes: totalmem(),
    gpus,
    wslDistros: registrations?.map(({ name }) => name).filter(label) ?? null,
    amadeusManifest
  }
}

let pending: Promise<SetupEnvironment> | undefined

export function inspectEnvironment(): Promise<SetupEnvironment> {
  pending ??= inspectDesktop().finally(() => {
    pending = undefined
  })
  return pending
}
