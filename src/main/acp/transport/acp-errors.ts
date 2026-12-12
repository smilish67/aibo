// Adapted from Orca v1.4.304 (MIT). Aibo uses the transport without Orca's account and diagnostic layers.
export class AcpRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown
  ) {
    super(message)
    this.name = 'AcpRpcError'
  }
}

/** A rejection received from the agent, distinct from local transport failures. */
export class AcpAgentError extends AcpRpcError {
  constructor(code: number, message: string, data?: unknown) {
    super(code, message, data)
    this.name = 'AcpAgentError'
  }
}

/** Retains the raw answer in `data` and validation failures in `issues`. */
export class AcpInvalidResponseError extends AcpRpcError {
  constructor(
    message: string,
    raw: unknown,
    readonly issues?: unknown
  ) {
    super(-32603, message, raw)
    this.name = 'AcpInvalidResponseError'
  }
}

export class AcpFrameTooLargeError extends Error {
  constructor(
    readonly method: string | null,
    readonly observedBytes: number,
    readonly maxBytes: number
  ) {
    super(
      `ACP${method ? ` ${method}` : ''} message exceeds ${maxBytes} byte limit (${observedBytes} bytes received)`
    )
    this.name = 'AcpFrameTooLargeError'
  }
}

export class AcpConnectionClosedError extends Error {
  constructor(message = 'ACP connection closed') {
    super(message)
    this.name = 'AcpConnectionClosedError'
  }
}

export class AcpRequestTimeoutError extends Error {
  constructor(
    readonly method: string,
    readonly timeoutMs: number
  ) {
    super(`ACP request timed out: ${method}`)
    this.name = 'AcpRequestTimeoutError'
  }
}

/** Null waits for the answer; otherwise `expire` runs once the call goes unanswered. */
export function startAcpRequestDeadline(
  method: string,
  timeoutMs: number | null,
  expire: (error: AcpRequestTimeoutError) => void
): ReturnType<typeof setTimeout> | undefined {
  return timeoutMs === null
    ? undefined
    : setTimeout(() => expire(new AcpRequestTimeoutError(method, timeoutMs)), timeoutMs)
}
