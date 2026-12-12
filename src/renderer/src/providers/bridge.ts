interface Bridge {
  invoke<T>(name: string, args?: unknown): Promise<T>
}

export function invoke<T = unknown>(
  op:
    | 'list'
    | 'save'
    | 'remove'
    | 'models'
    | 'storage'
    | 'choose-cli'
    | 'test'
    | 'device-status'
    | 'install'
    | 'cancel-install'
    | 'clear-install',
  args?: unknown
): Promise<T> {
  const bridge = (window as Window & { aibo?: Bridge }).aibo
  if (!bridge) return Promise.reject(new Error('아이보 연결을 시작하지 못했어요.'))
  return bridge.invoke<T>('provider:' + op, args)
}

export function message(error: unknown): string {
  return error instanceof Error
    ? error.message.replace(/^Error invoking remote method [^:]+:\s*(?:\w*Error:\s*)?/, '')
    : '모델 연결을 처리하지 못했어요. 입력값을 확인해 주세요.'
}
