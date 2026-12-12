import type { TaskBrief, TaskDestination } from '../../shared/tasks'
import { LocalTasks, type PersonalInput } from './local'
import { Plane, type PlaneOptions } from './plane'
import { TaskError } from './schema'

export { isTaskMutation } from '../../shared/tasks'

export class Tasks {
  private local: LocalTasks
  private plane: Plane
  private closed = false
  constructor(root: string, dependencies: PlaneOptions = {}) {
    this.local = new LocalTasks(root)
    this.plane = new Plane(this.local, dependencies)
  }
  invoke(op: 'tasks:destination', data?: unknown): Promise<TaskDestination>
  invoke(
    op: 'tasks:search' | 'tasks:summary' | 'tasks:listBrief',
    data?: unknown
  ): Promise<TaskBrief[]>
  invoke(op: 'tasks:createBrief' | 'tasks:finishBrief', data: unknown): Promise<TaskBrief>
  invoke(op: string, data?: unknown): Promise<unknown>
  async invoke(op: string, data?: unknown): Promise<unknown> {
    if (this.closed) throw new TaskError('닫힌 할 일 목록이에요.')
    try {
      if (op.startsWith('tasks:plane')) return structuredClone(await this.plane.invoke(op, data))
      return this.local.invoke(op, data)
    } catch (e) {
      if (e instanceof TaskError) throw e
      throw new TaskError(
        op.startsWith('tasks:plane')
          ? 'Plane 연결을 확인해 주세요.'
          : '할 일 저장소를 확인해 주세요. 입력을 반영하지 못했어요.'
      )
    }
  }
  deadlines(day: string) {
    if (this.closed) throw new TaskError('닫힌 할 일 목록이에요.')
    return this.local.deadlines(day)
  }
  copyPersonal(input: PersonalInput) {
    if (this.closed) throw new TaskError('닫힌 할 일 목록이에요.')
    return this.local.copyPersonal(input)
  }
  personalCopy(requestId: string) {
    if (this.closed) throw new TaskError('닫힌 할 일 목록이에요.')
    return this.local.personalCopy(requestId)
  }
  close() {
    if (!this.closed) {
      this.closed = true
      this.plane.close()
      this.local.close()
    }
  }
}
