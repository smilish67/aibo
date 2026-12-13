import { createHash } from 'node:crypto'
import { get } from 'node:http'
import { createConnection } from 'node:net'
import { setTimeout as pause } from 'node:timers/promises'
import { AmadeusFailure, type AmadeusProof } from './amadeus-installation'

const host = '127.0.0.1'
const conflict = () =>
  new AmadeusFailure('설치된 아마데우스와 로컬 주소의 프로그램이 일치하지 않아 연결하지 않았어요.')

export async function requireUnusedWindowsPort(port: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const used = await new Promise<boolean>((resolve) => {
    const socket = createConnection({ host, port, signal })
    const finish = (active: boolean) => {
      socket.destroy()
      resolve(active)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', (e: NodeJS.ErrnoException) =>
      finish(e.code !== 'ECONNREFUSED' && e.code !== 'ETIMEDOUT')
    )
    // An unused mirrored WSL port can time out instead of refusing.
    socket.setTimeout(800, () => finish(false))
  })
  signal.throwIfAborted()
  if (used) {
    throw conflict()
  }
}

async function read(
  port: number,
  path: string,
  limit: number,
  signal: AbortSignal
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const request = get(
      {
        host,
        port,
        path,
        agent: false,
        signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
        headers: { Connection: 'close' }
      },
      (response) => {
        const chunks: Buffer[] = []
        let bytes = 0
        const invalid = () => {
          reject(conflict())
          response.destroy()
        }
        response.on('error', reject)
        if (response.statusCode !== 200) {
          invalid()
          return
        }
        response.on('data', (part: Buffer) => {
          bytes += part.length
          if (bytes > limit) {
            invalid()
          } else {
            chunks.push(part)
          }
        })
        response.once('end', () => {
          if (response.complete) {
            resolve(Buffer.concat(chunks))
          } else {
            reject(new Error('Incomplete response'))
          }
        })
      }
    )
    request.on('error', reject)
  })
}

async function verify(port: number, proof: AmadeusProof, signal: AbortSignal) {
  const data = await read(port, '/api/status', 64 * 1024, signal)
  let status
  try {
    status = JSON.parse(data.toString('utf8'))
  } catch {
    throw conflict()
  }
  if (
    status?.desktop_api !== 2 ||
    status.secretary !== true ||
    status.provider?.kind !== 'windows-agy' ||
    typeof status.voice?.speaker !== 'string' ||
    !status.voice.speaker
  ) {
    throw conflict()
  }
  for (const [path, expected] of [
    ['/float.html', proof.page],
    ['/app.js', proof.app],
    ['/float.js', proof.floating]
  ] as const) {
    const document = await read(port, path, 8 * 1024 * 1024, signal)
    if (createHash('sha256').update(document).digest('hex') !== expected) {
      throw conflict()
    }
  }
}

export async function verifyAmadeusEndpoint(
  port: number,
  proof: AmadeusProof,
  signal: AbortSignal
) {
  while (!signal.aborted) {
    try {
      await verify(port, proof, signal)
      return
    } catch (error) {
      if (error instanceof AmadeusFailure) {
        throw error
      }
      await pause(250, undefined, { signal })
    }
  }
  signal.throwIfAborted()
}
