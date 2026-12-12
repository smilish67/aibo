import { dirname, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { officeText } from './office'

type Answer = ReturnType<typeof officeText>
let active = 0

function startWorker(extension: string, bytes: Buffer) {
  const options = {
    workerData: { extension, bytes },
    stdout: true,
    stderr: true,
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 192, stackSizeMb: 4 }
  }
  if (typeof __filename === 'string' && __filename.endsWith('.cjs')) {
    return new Worker(join(dirname(__filename), 'workroom-office.cjs'), options)
  }
  // Source tests run before the app is built. The desktop build always has a .cjs entry point.
  return new Worker("require('tsx/cjs'); require('./src/main/workroom/office-worker.ts')", {
    ...options,
    eval: true
  })
}

export async function readOffice(extension: string, bytes: Buffer): Promise<Answer> {
  if (active >= 2) throw Error('다른 문서를 열고 있어요. 잠시 뒤 다시 시도해 주세요.')
  const worker = startWorker(extension, bytes)
  active++
  worker.stdout.resume()
  worker.stderr.resume()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<Answer>((resolve, reject) => {
      const fail = () =>
        reject(
          Error('문서가 너무 복잡하거나 형식을 읽을 수 없어요. 필요한 부분만 사본에 넣어 주세요.')
        )
      timer = setTimeout(
        () => reject(Error('문서를 여는 시간을 초과했어요. 내용을 나눠 저장해 주세요.')),
        10_000
      )
      worker.once('error', fail)
      worker.once('exit', fail)
      worker.once('message', (result: { answer?: Answer; error?: string }) => {
        if (result.answer) resolve(result.answer)
        else if (result.error) reject(Error(result.error))
        else fail()
      })
    })
  } finally {
    clearTimeout(timer)
    active--
    await worker.terminate()
  }
}
