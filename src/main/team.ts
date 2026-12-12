import { createHash } from 'node:crypto'
import { z } from 'zod'
import { idSchema, jobSchema, type Job, type JobStep } from '../shared/domain'
import { type Desk, asFile, userError } from './desk'
import { brief, id } from './store'
import { contextMessages, localContribution, finishReply, type InputFile } from './assistant'
import { sliceAtCodeUnitLimit as clip } from '../shared/text/surrogate-safe-text-slice'
import { jobMarkdown } from '../shared/job-markdown'
export { jobMarkdown }

const action = z.object({
  id: idSchema,
  run: z.number().int(),
  stepId: idSchema.optional(),
  instruction: z.string().trim().max(4000).optional(),
  body: z.string().trim().min(1).max(64000).optional(),
  consent: z.boolean().optional()
})
export class Team {
  private pending = new Map<string, AbortController>()
  constructor(readonly desk: Desk) {}
  private get s() {
    return this.desk.store
  }
  private binding(key: string) {
    this.desk.requireProvider(key)
    const p = this.desk.models.list().find((p) => p.id === key)
    return createHash('sha256')
      .update(
        JSON.stringify(p ? [p.id, p.kind, p.endpoint, p.cli, p.model, p.executable] : ['local'])
      )
      .digest('hex')
  }
  start(payload: unknown) {
    const input = jobSchema.parse(payload)
    const owner = this.s.profile(input.owner)
    if (owner.id !== this.s.active || (input.chatId && input.chatId !== this.s.activeChat))
      throw Error('담당 캐릭터의 원래 대화를 열고 다시 확인해 주세요.')
    if (!owner.tools.includes('team')) throw new Error('제작소에서 협업 도구를 먼저 켜 주세요.')
    if (input.files.length && !owner.tools.includes('files'))
      throw Error('담당 캐릭터의 보관함 도구를 켜 주세요.')
    if (new Set(input.files.map((file) => file.id)).size !== input.files.length)
      throw Error('중복 첨부된 파일을 확인해 주세요.')
    if (input.due && input.due <= Date.now())
      throw new Error('기한을 현재 시각 이후로 지정해 주세요.')
    if (new Set(input.members).size !== input.members.length)
      throw new Error('같은 캐릭터를 두 번 초대할 수 없어요.')
    const steps: JobStep[] = input.members.map((key) => {
      const p = this.s.profile(key)
      if (!p.tools.includes('team')) throw new Error(p.name + '의 협업 도구가 꺼져 있어요.')
      if (input.files.length && !p.tools.includes('files'))
        throw new Error(p.name + '의 파일 도구가 꺼져 있어요.')
      if (p.providerId !== 'local' && !input.consent)
        throw new Error('참여하는 모델과 공유할 자료를 확인해 주세요.')
      return {
        id: id(),
        characterId: p.id,
        providerId: p.providerId,
        name: p.name,
        role: p.role,
        body: '',
        state: 'waiting',
        binding: this.binding(p.providerId)
      }
    })
    const chat = this.s.require('chats', input.chatId ?? this.s.activeChat)
    if (chat.owner !== owner.id) throw new Error('이 작업의 대화와 담당 캐릭터가 달라요.')
    const now = Date.now()
    const job = this.s.tx(() => {
      const job = this.s.put('jobs', {
        ...input,
        id: id(),
        chatId: chat.id,
        steps,
        created: now,
        updated: now,
        run: 1,
        state: 'running'
      })
      this.s.append(job.chatId, {
        role: 'assistant',
        sender: job.owner,
        jobId: job.id,
        references: this.s.links(job.owner, job.files),
        body:
          '작업실에 맡겼어요. ' +
          job.steps.map((s) => s.name).join(job.mode === 'parallel' ? ' · ' : ' → ') +
          '와 함께할게요.\n\n' +
          brief(job.brief, 160)
      })
      return job
    })
    this.s.afterCommit(() => this.launch(job))
    return job
  }
  private save(j: Job) {
    j.updated = Date.now()
    this.s.put('jobs', j)
    this.desk.refresh()
  }
  private launch(j: Job) {
    const control = new AbortController()
    this.pending.set(j.id, control)
    const valid = () =>
      !this.desk.closed && !control.signal.aborted && this.pending.get(j.id) === control
    // Reading a set of attachments and generating each relay step take time. Never
    // hand an old snapshot to a new recipient after a rename, move or permission change.
    const checkHandoff = async (files: InputFile[]) => {
      if (!valid()) return false
      if (files.length) {
        if (files.some((f) => f.kind !== 'image' && !f.text.trim()))
          throw Error('본문을 읽을 수 없는 첨부가 있어요. 자료를 교체해 주세요.')
        const live = await this.desk.room.list(j.owner)
        if (!valid()) return false
        if (
          files.some(
            (f) =>
              !live.some(
                (entry) =>
                  entry.id === f.id &&
                  entry.revision === f.revision &&
                  entry.name === f.name &&
                  entry.kind === f.kind &&
                  !entry.trashedAt
              )
          )
        ) {
          throw Error('첨부 파일이 변경됐어요. 새 요청으로 복사해 다시 확인해 주세요.')
        }
      }
      const owner = this.s.profile(j.owner)
      if (!owner.tools.includes('team') || (files.length && !owner.tools.includes('files')))
        throw Error('담당 캐릭터의 협업과 보관함 도구를 확인해 주세요.')
      return true
    }
    const work = async (s: JobStep, files: InputFile[]) => {
      if (!valid() || s.state !== 'waiting') return
      const revision = s.instruction ? s.body : ''
      s.state = 'running'
      s.started = Date.now()
      s.body = revision
      s.error = undefined
      s.ended = undefined
      this.save(j)
      try {
        const p = this.s.profile(s.characterId)
        if (
          s.providerId !== p.providerId ||
          s.binding !== this.binding(p.providerId) ||
          !p.tools.includes('team') ||
          (files.length && !p.tools.includes('files'))
        )
          throw new Error(
            '캐릭터, 연결 또는 도구가 변경됐어요. 설정을 확인한 뒤 새 작업으로 시작해 주세요.'
          )
        const prior =
          j.mode === 'parallel'
            ? []
            : j.steps
                .slice(0, j.steps.indexOf(s))
                .filter((t) => t.state === 'done')
                .map((t) => t.name + '\n' + t.body)
        if (revision) prior.unshift('수정할 기존 원고\n' + revision)
        const task =
          j.brief + (s.instruction ? '\n\n검토 의견을 반영해 주세요.\n' + s.instruction : '')
        let result
        if (p.providerId === 'local') result = localContribution(p, task, files, prior)
        else {
          const ctx = this.desk.context(p, files)
          let last = 0
          const raw = await this.desk.models.generate(
            {
              providerId: p.providerId,
              sessionId: j.id + '-' + s.id,
              messages: contextMessages(ctx, task, [], prior.join('\n\n') || '첫 작업입니다.')
            },
            control.signal,
            (delta) => {
              if (!valid() || revision) return
              s.body = clip(s.body + delta, 64000)
              if (Date.now() - last > 200) {
                last = Date.now()
                this.save(j)
              }
            }
          )
          result = finishReply(raw).body
        }
        if (!valid()) return
        s.body = clip(result, 64000)
        s.state = j.mode === 'review' ? 'review' : 'done'
        s.ended = Date.now()
      } catch (error) {
        if (!valid()) return
        s.state = 'failed'
        s.error = userError(error)
        s.ended = Date.now()
      }
      this.save(j)
    }
    const run = async () => {
      if (!valid()) return
      const persisted = this.s.find('jobs', j.id)
      if (!persisted || persisted.run !== j.run || persisted.state !== 'running') return
      // A crash between persisting a step and announcing its review must not approve it.
      const awaiting = j.steps.find((s) => s.state === 'review')
      if (awaiting) return this.report(j, 'review', awaiting.name + '의 결과를 검토해 주세요.')
      const unfinished = j.steps.filter((s) => s.state === 'waiting')
      const files = unfinished.length
        ? await this.desk.inputs(j.owner, j.files, control.signal)
        : []
      if (!valid()) return
      if (j.mode === 'parallel') {
        if (unfinished.length && !(await checkHandoff(files))) return
        await Promise.all(unfinished.map((s) => work(s, files)))
      } else
        for (const s of unfinished) {
          if (!(await checkHandoff(files))) return
          await work(s, files)
          if (!valid() || s.state !== 'done') break
        }
      if (!valid()) return
      if (j.steps.some((s) => s.state === 'failed'))
        return this.report(j, 'failed', '작업 중 확인할 점이 있어요.')
      const check = j.steps.find((s) => s.state === 'review')
      if (check) return this.report(j, 'review', check.name + '의 결과를 검토해 주세요.')
      if (j.steps.some((s) => s.state !== 'done')) return
      // Saving a new artifact is a separate milestone. A failed save can be retried without generation.
      const room = this.desk.room
      const name =
        brief(j.brief, 42)
          .replace(/[\\/:*?"<>|]/g, ' ')
          .trim() + ' 작업.md'
      try {
        const owner = this.s.profile(j.owner)
        if (!owner.tools.includes('files')) throw Error('담당 캐릭터의 보관함 도구가 꺼져 있어요.')
        const markdown = jobMarkdown(j)
        const artifact = room.saveArtifact
          ? await room.saveArtifact(j.owner, name, markdown, j.id, control.signal)
          : await room.saveText(j.owner, name, markdown, '협업 결과')
        if (!valid()) return
        j.artifact = asFile(artifact)
        j.saveError = undefined
        this.desk.filesChanged()
      } catch (error) {
        if (!valid()) return
        j.saveError = userError(error)
        return this.report(
          j,
          'done',
          '검토한 결과는 작업실에 남겼어요. 보관함에는 저장하지 못했어요.'
        )
      }
      this.report(j, 'done', '함께 만든 결과를 보관함에 저장했어요.')
    }
    void Promise.resolve()
      .then(run)
      .catch((error) => {
        if (!valid()) return
        const step = j.steps.find((s) => s.state === 'waiting' || s.state === 'running')
        if (step) {
          step.state = 'failed'
          step.error = userError(error)
        }
        this.report(j, 'failed', userError(error))
      })
      .finally(() => {
        if (this.pending.get(j.id) === control) this.pending.delete(j.id)
      })
  }
  private report(j: Job, status: 'failed' | 'review' | 'done', text: string) {
    j.state = status
    const key = 'job:' + j.id + ':' + j.run + ':' + status
    this.s.tx(() => {
      this.save(j)
      if (this.s.claim('report:' + key, j.id) && this.s.find('chats', j.chatId))
        this.s.append(j.chatId, {
          sender: j.owner,
          role: 'assistant',
          jobId: j.id,
          body: text + (status === 'done' ? '\n\n' + brief(j.steps.at(-1)!.body, 320) : ''),
          mood: status === 'done' ? 'celebrate' : 'think',
          files: j.artifact ? [j.artifact] : []
        })
    })
    this.desk.services?.record?.({
      op: 'team:' + status,
      owner: j.owner,
      at: Date.now(),
      duration: Math.max(0, Date.now() - j.created),
      outcome: status === 'failed' ? 'error' : 'done',
      jobId: j.id,
      chatId: j.chatId
    })
    this.desk.planner.send({
      owner: j.owner,
      key,
      title: text,
      body: brief(j.brief, 120),
      target: { view: 'team', jobId: j.id }
    })
  }
  invoke(op: string, payload: unknown) {
    if (op === 'team:start') return this.start(payload)
    const r = action.parse(payload)
    const j = this.s.require('jobs', r.id)
    if (j.run !== r.run) throw new Error('이미 다른 단계로 넘어갔어요.')
    if (j.owner !== this.s.active) throw Error('담당 캐릭터를 먼저 선택해 주세요.')
    if (op === 'team:cancel' && (j.state === 'running' || j.state === 'review'))
      return this.cancel(j)
    if (op === 'team:remove' && !['running', 'review'].includes(j.state)) {
      this.s.remove('jobs', j.id)
      return
    }
    const saveOnly = j.steps.every((s) => s.state === 'done') && !j.artifact
    const recipients =
      op === 'team:revise'
        ? j.steps.filter((s) => s.id === r.stepId)
        : op === 'team:approve'
          ? j.steps.filter((s) => s.state === 'waiting')
          : op === 'team:retry' && !j.steps.some((s) => s.state === 'review')
            ? j.steps.filter((s) => ['waiting', 'failed', 'cancelled'].includes(s.state))
            : []
    const upcoming = j.mode === 'review' ? recipients.slice(0, 1) : recipients
    if (upcoming.some((s) => s.providerId !== 'local') && !r.consent)
      throw new Error('다음 작업의 모델과 공유할 내용을 확인해 주세요.')
    if (op === 'team:save' && j.state === 'done' && saveOnly) {
      if (!this.s.profile(j.owner).tools.includes('files'))
        throw Error('담당 캐릭터의 보관함 도구를 켜 주세요.')
      j.saveError = undefined
    } else if (op === 'team:retry' && (j.state === 'failed' || j.state === 'cancelled')) {
      for (const step of j.steps)
        if (step.state === 'failed' || step.state === 'cancelled') step.state = 'waiting'
    } else if ((op === 'team:approve' || op === 'team:revise') && j.state === 'review') {
      const step = j.steps.find((s) => s.id === r.stepId && s.state === 'review')
      if (!step) throw new Error('검토할 단계가 바뀌었어요.')
      if (op === 'team:approve') {
        if (r.body) step.body = r.body
        step.state = 'done'
      } else {
        if (!r.instruction) throw new Error('어떤 점을 고칠지 적어 주세요.')
        if (r.body) step.body = r.body
        step.instruction = r.instruction
        step.state = 'waiting'
      }
    } else throw new Error('이 작업은 지금 변경할 수 없어요.')
    j.state = 'running'
    j.run++
    this.save(j)
    this.s.afterCommit(() => this.launch(j))
    return j
  }
  private cancel(j: Job) {
    this.pending.get(j.id)?.abort()
    this.pending.delete(j.id)
    j.state = 'cancelled'
    j.steps.forEach((s) => {
      if (!['failed', 'done', 'review'].includes(s.state)) s.state = 'cancelled'
    })
    this.save(j)
  }
  close() {
    for (const [key, c] of this.pending) {
      c.abort()
      this.pending.delete(key)
    }
  }
}
