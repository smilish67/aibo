import { embedded } from '../desktop/host.ts'

// Where the model of a server is. It stands apart from the rest so that whoever needs to know can ask
// without drawing in an agent.

/** Nothing when this is a server without a model. A PC has its own way to a model and no address. */
export function connection() {
  const endpoint = process.env.AIBO_MODEL_URL,
    model = process.env.AIBO_MODEL,
    key = process.env.AIBO_MODEL_KEY
  const pc = embedded()
  if (!pc && (!endpoint || !model)) return
  const url = pc ? null : new URL(endpoint!)
  if (
    url &&
    (url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !(
        url.protocol === 'https:' ||
        (url.protocol === 'http:' &&
          ['127.0.0.1', 'localhost', '[::1]', 'host.docker.internal'].includes(url.hostname))
      ))
  )
    throw Error(
      'Set AIBO_MODEL_URL to an HTTPS or local chat completions endpoint without embedded credentials'
    )
  return { url, key, model }
}
