import { parentPort, workerData } from 'node:worker_threads'
import { Validator, type Schema } from '@cfworker/json-schema'

// One bounded schema check. No reference loader, network access or generated JavaScript.
if (!parentPort) throw Error('외부 도구 입력을 검토하는 작업 전용입니다.')
try {
  const { schema, input } = workerData as { schema: Schema | boolean; input: unknown }
  const validator = new Validator(schema, '2020-12', true)
  const result = validator.validate(input)
  const error = result.errors.at(-1)
  parentPort.postMessage({
    valid: result.valid,
    path: error?.instanceLocation?.slice(0, 120),
    keyword: error?.keyword?.slice(0, 80)
  })
} catch {
  parentPort.postMessage({ valid: false })
}
