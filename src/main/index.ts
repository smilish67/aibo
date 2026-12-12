import { app, dialog, ipcMain, Menu, protocol, session, type IpcMainInvokeEvent } from 'electron'
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { idSchema } from '../shared/domain'
import { exportIcs } from '../shared/schedule'
import { Store } from './store'
import { Desk, userError, asFile } from './desk'
import { Providers } from './providers'
import { Workroom } from './workroom'
import { Surfaces } from './surfaces'
import { Project } from './project'
import { Hearing } from './hearing'
import { Knowledge } from './knowledge'
import { Sekai } from './sekai'
import { Connectors } from './connectors'
import { CalendarImport } from './ical'
import { Activity } from './activity'
import { Tasks, isTaskMutation } from './tasks'
import { receipt } from './guide/receipt'
import type { ActivityInput } from '../shared/activity'
import { Assets } from './assets'
import { VoiceHost } from './voice'
import { AmadeusLink, authorizedVoice } from './amadeus'
import { AmadeusSpeech } from './amadeus/speech'
import { readKoreanImage } from './vision'
import { makeDocument } from './publish'
import { jobMarkdown } from './team'
import type { RoomPreview } from '../shared/workroom'
import { serve } from './protocol'
import { background, Windows } from './windows'

app.setName('Aibo')
app.setAppUserModelId('io.github.smilish67.aibo')
const testing = background && !!process.env.AIBO_PROFILE
const root = testing
  ? path.resolve(process.env.AIBO_PROFILE!)
  : path.join(app.getPath('appData'), 'Aibo')
mkdirSync(root, { recursive: true, mode: 0o700 })
app.setPath('userData', root)
app.setPath('sessionData', root)
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
app.commandLine.appendSwitch('disable-sync')
app.commandLine.appendSwitch('disable-domain-reliability')
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'aibo',
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

async function saveFile(contents: Uint8Array | string, name: string, extension: string) {
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: '사본 내보내기',
    defaultPath: name + '.' + extension,
    filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    properties: ['createDirectory', 'dontAddToRecent']
  })
  if (canceled || !filePath) return false
  if (
    filePath.startsWith('\\\\') ||
    filePath.startsWith('//') ||
    path.extname(filePath).toLowerCase() !== '.' + extension
  )
    throw Error('이 컴퓨터에 원래 확장자로 저장해 주세요.')
  await writeFile(filePath, contents, { flag: 'wx', mode: 0o600 }).catch(() => {
    throw Error('새 이름과 쓰기 가능한 폴더를 선택해 주세요.')
  })
  return true
}
function boot() {
  Menu.setApplicationMenu(
    process.platform === 'darwin'
      ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
      : null
  )
  const s = new Store(root)
  const activity = new Activity(root)
  const tasks = new Tasks(root)
  const knowledge = new Knowledge(root)
  const connectors = new Connectors(root)
  const record = (entry?: ActivityInput) => {
    if (entry && !windows.quitting) activity.record(entry)
  }
  const models = new Providers(root)
  const surfaces = new Surfaces()
  const projects = new Project()
  const room = new Workroom(path.join(root, 'workroom'))
  const speech = new AmadeusSpeech(() => authorizedVoice(s))
  const hearing = new Hearing(root, undefined, speech)
  const voice = new VoiceHost(speech)
  const assets = new Assets(s)
  let captureId: string | undefined
  const meter = z.strictObject({
    owner: idSchema,
    chatId: idSchema,
    playing: z.boolean(),
    level: z.number().min(0).max(1)
  })
  const windows: Windows = new Windows(
    s,
    (sender) => {
      surfaces.release(sender)
      projects.release(sender)
      if (sender === windows.main?.webContents) {
        captureId = undefined
        hearing.release()
        voice.close()
        speech.release()
        activity.release()
        imports.release()
        sekai.release()
        connectors.release()
        desk.evidence?.release()
        desk.planner.call = false
      }
    },
    (stopPlayback) => {
      const wasCalling = desk.planner.call
      if (captureId) {
        void hearing.invoke('hearing:cancel', { id: captureId }).catch(() => {})
        captureId = undefined
      }
      if (wasCalling) {
        desk.planner.call = false
        desk.refresh()
      }
      if (stopPlayback || wasCalling) voice.close()
      return stopPlayback || wasCalling
    }
  )
  const desk: Desk = new Desk(
    s,
    room,
    models,
    (e) => {
      if (e.kind === 'reply') {
        const { message } = e
        record({
          op: 'chat:reply',
          owner: message.sender,
          at: Date.now(),
          outcome: message.state === 'error' ? 'error' : 'done',
          duration: Math.max(0, Date.now() - message.created),
          chatId: message.chatId,
          jobId: message.jobId
        })
      }
      windows.send(e)
    },
    {
      activity,
      knowledge,
      tasks,
      record,
      deadlines: (day) => tasks.deadlines(day),
      catalog: (owner) => connectors.invoke('connectors:catalog', {}, owner)
    }
  )
  const sekai = new Sekai(desk, tasks)
  const link = new AmadeusLink(s, assets, models, hearing, () => {
    windows.endCapture()
    voice.close()
    speech.release()
  })
  const imports = new CalendarImport(desk)
  const sessionApp = session.defaultSession
  serve(sessionApp, assets)
  sessionApp.on('will-download', (e) => e.preventDefault())
  sessionApp.setPermissionCheckHandler(
    (web, permission, _origin, details) =>
      permission === 'media' && details.mediaType !== 'video' && windows.canRecord(web)
  )
  sessionApp.setPermissionRequestHandler((web, permission, cb, details) =>
    cb(
      permission === 'media' &&
        windows.canRecord(web) &&
        'mediaTypes' in details &&
        details.mediaTypes?.length === 1 &&
        details.mediaTypes[0] === 'audio'
    )
  )
  sessionApp.setDevicePermissionHandler(() => false)
  sessionApp.setDisplayMediaRequestHandler((_, cb) => cb({}))
  const guard =
    (fn: (event: IpcMainInvokeEvent, mode: string, ...args: any[]) => unknown) =>
    async (event: IpcMainInvokeEvent, ...args: any[]) => {
      try {
        const mode = windows.verify(event)
        const owner = s.active,
          start = Date.now()
        const op =
          typeof args[0] === 'string'
            ? Array.isArray(args[1]) && args[0] === owner
              ? 'aibo:drop'
              : args[0]
            : ''
        let value: unknown
        try {
          value = await fn(event, mode, ...args)
        } catch (e) {
          if (mode === 'desk') record(receipt(op, owner, Date.now(), start, 'error', args[1]))
          throw e
        }
        record(receipt(op, owner, Date.now(), start, 'done', args[1], value))
        return { ok: true, value }
      } catch (error) {
        const e = error as NodeJS.ErrnoException
        const reason =
          e.code && e.path ? '선택한 파일의 위치와 접근 권한을 확인해 주세요.' : userError(error)
        return { ok: false, error: reason }
      }
    }
  const enforceTool = (owner: string, tool: 'files' | 'browser') => {
    if (!s.profile(owner).tools.includes(tool)) throw Error('제작소에서 이 도구를 먼저 켜 주세요.')
  }
  ipcMain.handle(
    'aibo:drop',
    guard(async (_event, mode, key, paths) => {
      const owner = idSchema.parse(key)
      if (s.active !== owner) throw Error('캐릭터를 다시 확인한 후 파일을 놓아 주세요.')
      const chatId = s.activeChat
      enforceTool(owner, 'files')
      const files = await room.importPaths(
        owner,
        z.array(z.string().max(32768)).min(1).max(100).parse(paths)
      )
      desk.filesChanged()
      if (mode === 'companion')
        setImmediate(() => {
          windows.restore()
          windows.send({ kind: 'go', view: 'chat', owner, chatId, files: files.map(asFile) })
        })
      return files
    })
  )
  ipcMain.handle(
    'aibo:invoke',
    guard(async (event, mode, operation, data) => {
      const op = z.string().min(1).max(60).parse(operation)
      if (op === 'app:state')
        return mode === 'companion'
          ? desk.companionState(app.getVersion(), assets.hasCore)
          : desk.snapshot(app.getVersion(), assets.hasCore, !!windows.mini)
      if (op.startsWith('window:')) return windows.action(op, event.sender)
      if (mode !== 'desk') throw Error('작업실을 열어 확인해 주세요.')
      if (op.startsWith('connectors:')) {
        if (!s.profile(s.active).tools.includes('connectors'))
          throw Error('비서 설정에서 외부 도구를 먼저 켜 주세요.')
        return connectors.invoke(op, data, s.active)
      }
      if (op.startsWith('sekai:')) {
        const result = await sekai.invoke(op, data)
        if (op === 'sekai:apply') desk.refresh()
        return result
      }
      if (op.startsWith('ical:')) {
        const value = await imports.invoke(op, data)
        if (op === 'ical:commit') desk.refresh()
        return value
      }
      if (op.startsWith('activity:')) return activity.invoke(op, data)
      if (op.startsWith('tasks:')) {
        const value = await tasks.invoke(op, data)
        if (isTaskMutation(op)) desk.refresh()
        return value
      }
      if (op.startsWith('knowledge:')) {
        const value = await knowledge.invoke(op, data)
        if (/^knowledge:(save|createBrief|trash|recover|restore|purge|publishWiki)$/.test(op))
          desk.refresh()
        return value
      }
      if (op.startsWith('amadeus:')) {
        try {
          return await link.invoke(op, data)
        } finally {
          if (op === 'amadeus:apply' || op === 'amadeus:disconnect-voice') {
            surfaces.release(event.sender)
            projects.release(event.sender)
            connectors.release()
            sekai.release()
            desk.evidence?.release()
            desk.refresh()
          }
        }
      }
      if (op === 'app:call') {
        const { active, chatId } = z
          .strictObject({ active: z.boolean(), chatId: idSchema })
          .parse(data)
        if (chatId !== s.activeChat) return
        if (
          active &&
          (!captureId || !s.settings.voiceAutoSend || !windows.canListen(event.sender))
        ) {
          windows.endCapture()
          return
        }
        desk.planner.call = active
        desk.refresh()
        return
      }
      if (
        op === 'chat:send' &&
        data?.voiceCall === true &&
        (!desk.planner.call ||
          !s.settings.voiceAutoSend ||
          data.chatId !== s.activeChat ||
          !windows.canListen(event.sender))
      )
        throw Error('연속 대화가 종료되어 음성 입력을 보내지 않았어요.')
      if (op === 'app:gesture') {
        const mood = z.enum(['wave', 'happy', 'celebrate', 'sleep']).parse(data)
        windows.send({ kind: 'gesture', owner: s.active, mood })
        return
      }
      if (op.startsWith('provider:')) {
        if (op === 'provider:remove')
          desk.canRemoveProvider(z.object({ id: idSchema }).parse(data).id)
        const output = await models.invoke(op, data)
        if (['provider:remove', 'provider:save', 'provider:install'].includes(op)) desk.refresh()
        return output
      }
      if (op.startsWith('files:')) {
        const owner = z.object({ characterId: idSchema }).parse(data).characterId
        if (owner !== s.active) throw Error('현재 캐릭터의 보관함을 다시 열어 주세요.')
        enforceTool(owner, 'files')
        const result = await room.invoke(op, data)
        if (op === 'files:purge' && !desk.closed && typeof data?.id === 'string')
          s.forgetLinks(owner, data.id)
        if (
          ![
            'files:list',
            'files:preview',
            'files:history',
            'files:export',
            'files:exportGroup',
            'files:suggestGroups',
            'files:previewGroups'
          ].includes(op)
        )
          desk.filesChanged()
        return result
      }
      if (op.startsWith('surface:') || op.startsWith('project:')) {
        if (
          op.endsWith(':start') &&
          z.object({ characterId: idSchema }).parse(data).characterId !== s.active
        )
          throw Error('현재 캐릭터로 시작해 주세요.')
        if (!op.endsWith(':close'))
          enforceTool(s.active, op.startsWith('surface:') ? 'browser' : 'files')
        return op.startsWith('surface:')
          ? surfaces.invoke(op, data, event.sender)
          : projects.invoke(op, data, event.sender)
      }
      if (op === 'hearing:start') {
        if (!windows.canListen(event.sender)) throw Error('대화 창에서 다시 마이크를 눌러 주세요.')
        const started = await hearing.invoke(op, data)
        if (!windows.canListen(event.sender)) {
          await hearing.invoke('hearing:cancel', { id: data.id })
          throw Error('대화 창에서 다시 마이크를 눌러 주세요.')
        }
        captureId = data.id
        return started
      }
      if (op === 'hearing:transcribe' || op === 'hearing:cancel') {
        if (captureId && captureId === data?.id) windows.finishMic(event.sender)
        try {
          return await hearing.invoke(op, data)
        } finally {
          if (data?.id === captureId) captureId = undefined
        }
      }
      if (op.startsWith('hearing:')) return hearing.invoke(op, data)
      if (op === 'voice:level') {
        if (windows.mini) windows.voiceLevel({ kind: 'voice-level', ...meter.parse(data) })
        return
      }
      if (op.startsWith('voice:')) return voice.invoke(op, data)
      if (op === 'asset:list') return s.list('assets')
      if (op === 'asset:remove') {
        assets.remove(data)
        desk.refresh()
        return
      }
      if (op === 'asset:import') {
        const { sheet } = z.object({ sheet: z.boolean().optional() }).parse(data ?? {})
        const selected = await dialog.showOpenDialog({
          title: sheet ? '스프라이트 시트 선택' : '캐릭터나 모습 가져오기',
          filters: [
            {
              name: '아이보 · 모델 · 이미지',
              extensions: sheet
                ? ['png', 'webp']
                : ['aibo', 'json', 'zip', 'codex-pet', 'vrm', 'png', 'webp', 'gif', 'jpg', 'jpeg']
            }
          ],
          properties: ['openFile', 'dontAddToRecent']
        })
        if (selected.canceled) return null
        const result = await assets.import(selected.filePaths[0], sheet)
        desk.refresh()
        return result
      }
      if (op === 'asset:runtime') {
        const selected = await dialog.showOpenDialog({
          title: '사용이 허가된 Cubism Core와 어댑터 2개를 선택하세요',
          filters: [{ name: 'Core 5.1.0 + Cubism4 adapter 0.4.0', extensions: ['js'] }],
          properties: ['openFile', 'multiSelections', 'dontAddToRecent']
        })
        if (selected.canceled) return false
        const result = await assets.installRuntime(selected.filePaths)
        desk.refresh()
        return result
      }
      if (op === 'asset:export') {
        const { id, art } = z.object({ id: idSchema, art: z.boolean() }).parse(data)
        return saveFile(
          assets.export(id, art),
          s.profile(id).name.replace(/[:*?|"<>]/g, '_'),
          'aibo'
        )
      }
      if (op === 'calendar:export')
        return saveFile(exportIcs(s.list('events'), s.settings.timezone), '아이보 일정', 'ics')
      if (op === 'image:read') {
        const { id, revision } = z
          .object({ id: idSchema, revision: z.number().int().positive() })
          .parse(data)
        enforceTool(s.active, 'files')
        const preview = (await room.invoke('files:preview', {
          characterId: s.active,
          id,
          revision
        })) as RoomPreview
        const image = preview.imageUrl?.match(/^data:image\/(?:png|jpeg);base64,(.+)$/)
        if (!image || image[1].length > 12 * 1024 * 1024)
          throw Error('8MB 이하의 PNG 또는 JPEG 파일을 선택해 주세요.')
        return readKoreanImage(Buffer.from(image[1], 'base64'))
      }
      if (op === 'document:export') {
        const req = z
          .object({
            source: z.enum(['message', 'job']),
            id: idSchema,
            format: z.enum(['docx', 'xlsx', 'pptx', 'md']),
            title: z.string().trim().min(1).max(100)
          })
          .parse(data)
        let markdown: string
        if (req.source === 'message') {
          const message = s.require('messages', req.id)
          if (message.state !== 'ready' || s.require('chats', message.chatId).owner !== s.active)
            throw Error('이 대화를 먼저 열어 주세요.')
          markdown = message.body
        } else {
          const job = s.require('jobs', req.id)
          if (job.owner !== s.active) throw Error('작업을 맡긴 캐릭터의 작업실에서 내보내 주세요.')
          if (job.state !== 'done') throw Error('작업이 끝나면 내보낼 수 있어요.')
          markdown = jobMarkdown(job)
        }
        const bytes =
          req.format === 'md' ? markdown : await makeDocument(req.format, req.title, markdown)
        return saveFile(
          bytes,
          req.title.replace(/[<>:|?*"/\\\x00-\x1f]/g, ' ').slice(0, 48),
          req.format
        )
      }
      if (op === 'chat:export') {
        const chat = s.require('chats', idSchema.parse(data))
        const entries = s.history(chat.id, undefined, 100000)
        const text = [
          '# ' + chat.title,
          ...entries
            .filter((m) => m.state === 'ready')
            .map(
              (m) =>
                '## ' +
                (m.role === 'user' ? '나' : s.require('characters', m.sender).name) +
                ' · ' +
                new Date(m.created).toISOString() +
                '\n\n' +
                m.body
            )
        ].join('\n\n')
        return saveFile(text, '아이보 대화', 'md')
      }
      const voiceChat = s.activeChat
      const before = s.active
      const result = await desk.invoke(op, data)
      if (
        voiceChat !== s.activeChat &&
        /^(?:character:|chat:(?:new|select|branch|archive|delete))/.test(op)
      )
        windows.endCapture()
      if (before !== s.active || op === 'character:save') {
        surfaces.release(event.sender)
        projects.release(event.sender)
        connectors.release()
        sekai.release()
        desk.evidence?.release()
      }
      return result
    })
  )
  const timer = setInterval(() => {
    if (!windows.quitting) desk.planner.tick()
  }, 1000)
  app.on('activate', () => windows.restore())
  app.on('second-instance', () => windows.restore(true))
  app.on('before-quit', () => {
    windows.quitting = true
  })
  app.once('will-quit', () => {
    clearInterval(timer)
    imports.close()
    sekai.close()
    connectors.close()
    desk.close()
    hearing.close()
    voice.close()
    speech.close()
    activity.close()
    tasks.close()
    knowledge.close()
    surfaces.close()
    projects.close()
    models.close()
    s.close()
  })
  windows.open()
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('window-all-closed', () => app.quit())
  void app
    .whenReady()
    .then(boot)
    .catch((error) => {
      if (background) console.error('Aibo startup:', error)
      else dialog.showErrorBox('아이보 작업실을 열지 못했어요', userError(error))
      app.exit(1)
    })
}
