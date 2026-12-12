import { z } from 'zod'
import { Notebook } from './local'
import { Makara } from './makara'
import { desktop, type MakaraRuntime } from './transport'

const localOps = new Set([
  'knowledge:summary',
  'knowledge:search',
  'knowledge:list',
  'knowledge:read',
  'knowledge:history',
  'knowledge:save',
  'knowledge:createBrief',
  'knowledge:restore',
  'knowledge:trash',
  'knowledge:recover',
  'knowledge:purge'
])

export class Knowledge {
  private readonly notebook: Notebook
  private readonly makara: Makara
  private closed = false

  constructor(root: string, runtime: MakaraRuntime = desktop) {
    this.notebook = new Notebook(root)
    this.makara = new Makara(runtime)
  }

  async invoke<T = unknown>(op: string, data: unknown = {}): Promise<T> {
    if (this.closed) throw Error('지식 서재가 닫혔어요.')
    try {
      if (localOps.has(op)) return this.notebook.invoke(op, data) as T
      return (await this.makara.invoke(op, data)) as T
    } catch (error) {
      if (error instanceof z.ZodError)
        throw Error('서재 입력과 확인 항목을 살펴보세요. 제목은 120자, 노트는 36,000자까지예요.')
      if (error instanceof Error && !('code' in error) && /[가-힣]/.test(error.message)) throw error
      if ((error as { errcode?: number })?.errcode === 13)
        throw Error('서재나 디스크에 저장 공간이 부족해요.')
      throw Error('지식 서재 요청을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.')
    }
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.makara.disconnect()
    this.notebook.close()
  }
}
