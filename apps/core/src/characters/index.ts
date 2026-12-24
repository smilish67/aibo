import { systemSpeak, pcmVoiceResponse } from './system-voice.ts'
import { piperSpeak } from '../desktop/piper.ts'
import { localVoice } from '../desktop/index.ts'
import { embedded, operator } from '../desktop/host.ts'
import { picked, selectedFolder } from '../desk/areas.ts'
import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { Readable } from 'node:stream'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { CharacterManifest, Emotion, Id } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Module } from '../contract.ts'
import { Handle, asset, inspectMount, installZip } from './mount.ts'
import { addRuntime } from './runtime.ts'
import { inspectStudio, missingRuntime } from './studio-assets.ts'
import { voiceStream } from './stream.ts'
import { engineSpeaks, expected, speaksIn, voicesHere } from './voices.ts'
import { engineOf, installVoiceEngine } from '../desktop/voice-engine.ts'
import { speaking as speakingStyle } from '../assistant/speaking.ts'

const base = '/api/workspaces/:workspaceId'
const path = base + '/characters'
const params = z.object({ workspaceId: Id })
const speech = z.strictObject({
  handle: Handle,
  sessionId: Id,
  text: z.string().trim().min(1).max(2048),
  emotion: Emotion.default('neutral'),
  voice: CharacterManifest.shape.voice.optional()
})
type Stored = { id: string; manifest_json: string; is_active: number }
const unpack = (row: Stored) => ({
  id: row.id,
  manifest: CharacterManifest.parse(JSON.parse(row.manifest_json)),
  active: !!row.is_active
})
async function worker(url: string | undefined, endpoint: string, init: RequestInit = {}) {
  if (!url) fail(503, 'voice_unavailable')
  const res = await fetch(new URL(endpoint, url), {
    redirect: 'error',
    signal: AbortSignal.timeout(180_000),
    ...init
  }).catch(() => fail(503, 'voice_unavailable'))
  if (!res.ok) {
    await res.body?.cancel()
    fail(503, 'voice_unavailable')
  }
  return res
}
export const installCharacters: Module = async (ctx) => {
  const { app, db } = ctx
  const voiceLifetime = new AbortController()
  installVoiceEngine(ctx)
  let speaking = 0
  app.addHook('preClose', async () => voiceLifetime.abort())
  function voiceSignal(reply: FastifyReply) {
    const client = new AbortController()
    if (reply.raw.destroyed) client.abort()
    else reply.raw.once('close', () => client.abort())
    return AbortSignal.any([client.signal, voiceLifetime.signal, AbortSignal.timeout(180_000)])
  }
  const root = resolve(ctx.dataRoot, 'characters')
  await mkdir(root, { recursive: true })
  const access = async (req: FastifyRequest, admin = false) => {
    const { workspaceId } = params.parse(req.params)
    const actor = await ctx.security.actor(req, workspaceId, admin)
    if (admin && actor.role !== 'owner') fail(403, 'owner_only')
    return actor
  }
  // Only the personal instance operator can discover host-mounted files.
  async function checkOperator(userId: string) {
    const operator = await db.one(sql`SELECT id FROM users ORDER BY created_at,id LIMIT 1`)
    if (operator?.id !== userId) fail(403, 'operator_only')
  }
  async function find(workspaceId: string, handle: string) {
    const data = await db.one<Stored>(
      sql`SELECT id,manifest_json,is_active FROM characters WHERE workspace_id=${workspaceId} AND handle=${handle}`
    )
    if (!data) fail(404, 'character_not_found')
    return unpack(data)
  }
  async function save(workspaceId: string, m: CharacterManifest) {
    const text = JSON.stringify
    const row = await db.one<Stored>(sql`INSERT INTO characters
    (id,workspace_id,name,handle,model_mount_path,tts_voice_id,tts_config_json,persona_prompt,emotion_map_json,manifest_json)
    VALUES (${randomUUID()},${workspaceId},${m.displayName},${m.handle},${m.live2d.modelJsonPath},${m.voice.voiceId},${text(m.voice)},${m.personaPrompt},${text(m.emotionMap)},${text(m)})
    ON CONFLICT(workspace_id,handle) DO UPDATE SET name=excluded.name,tts_voice_id=excluded.tts_voice_id,
      tts_config_json=excluded.tts_config_json,persona_prompt=excluded.persona_prompt,
      emotion_map_json=excluded.emotion_map_json,manifest_json=excluded.manifest_json
    RETURNING id,manifest_json,is_active`)
    if (!row) fail(500, 'character_not_saved')
    if (row.is_active)
      await ctx.security.publish({ workspaceId }, { type: 'character:active', handle: m.handle })
    return unpack(row)
  }
  app.get(path, async (req) => {
    const actor = await access(req)
    const { workspaceId } = actor
    // An optional external pack supplies the first character on this PC.
    // Never overwrite a chosen character, a custom persona or edits.
    if (
      (await operator(db, actor)) &&
      !(await db.one(sql`SELECT id FROM characters WHERE workspace_id=${workspaceId} LIMIT 1`))
    ) {
      const m = await inspectMount(join(root, 'amadeus'), 'amadeus').catch(() => null)
      if (m)
        await db.rows(sql`INSERT INTO characters(id,workspace_id,name,handle,model_mount_path,tts_voice_id,tts_config_json,persona_prompt,emotion_map_json,manifest_json,is_active)
        SELECT ${randomUUID()},${workspaceId},${m.displayName},${m.handle},${m.live2d.modelJsonPath},${m.voice.voiceId},${JSON.stringify(m.voice)},${m.personaPrompt},${JSON.stringify(m.emotionMap)},${JSON.stringify(m)},1
        WHERE NOT EXISTS(SELECT id FROM characters WHERE workspace_id=${workspaceId}) ON CONFLICT DO NOTHING`)
    }
    return (
      await db.rows<Stored>(
        sql`SELECT id,manifest_json,is_active FROM characters WHERE workspace_id=${workspaceId} ORDER BY is_active DESC,name`
      )
    ).map(unpack)
  })
  app.get(path + '/mounts', async (req) => {
    const actor = await access(req, true)
    await checkOperator(actor.user.id)
    const result = []
    for (const dir of await readdir(root, { withFileTypes: true })) {
      if (!dir.isDirectory() || !Handle.safeParse(dir.name).success) continue
      try {
        const m = await inspectMount(join(root, dir.name), dir.name)
        result.push({ handle: m.handle, displayName: m.displayName, valid: true })
      } catch {
        result.push({ handle: dir.name, displayName: dir.name, valid: false })
      }
    }
    return result
  })
  if (embedded()) {
    app.post(path + '/local/inspect', async (req) => {
      const actor = await access(req, true)
      await checkOperator(actor.user.id)
      const directory = await selectedFolder(picked.parse(req.body))
      const { scanModels } = await import('./local-model.ts')
      return scanModels(directory)
    })
    app.post(path + '/local/import', async (req) => {
      const actor = await access(req, true)
      await checkOperator(actor.user.id)
      const input = z
        .strictObject({ directory: picked, file: z.string().min(1).max(255) })
        .parse(req.body)
      const directory = await selectedFolder(input.directory)
      await ctx.security.guard(actor, {
        action: 'character.register',
        tier: 1,
        label: tr('Add a character')
      })
      const { importModel } = await import('./local-model.ts')
      const manifest = await importModel(root, directory, input.file)
      return save(actor.workspaceId, manifest)
    })
    app.get(path + '/local/runtime', async (req) => {
      await checkOperator((await access(req, true)).user.id)
      return { missing: await missingRuntime(root) }
    })
    app.post(path + '/local/runtime', async (req) => {
      const actor = await access(req, true)
      await checkOperator(actor.user.id)
      await ctx.security.guard(actor, {
        action: 'character.register',
        tier: 1,
        label: tr('Add the files that move a character')
      })
      let strange = 0
      for await (const file of req.files({ limits: { files: 12, fileSize: 8 * 1024 * 1024 } }))
        if (!(await addRuntime(root, await file.toBuffer()))) strange++
      return { missing: await missingRuntime(root), strange }
    })
  }
  app.post(path, async (req) => {
    const actor = await access(req, true)
    await ctx.security.guard(actor, {
      action: 'character.register',
      tier: 1,
      label: tr('Add a character')
    })
    if (req.isMultipart()) {
      const file = await req.file()
      if (!file) fail(400, 'missing_archive')
      const manifest = await installZip(root, await file.toBuffer())
      return save(actor.workspaceId, manifest)
    }
    await checkOperator(actor.user.id)
    const { handle } = z.strictObject({ handle: Handle }).parse(req.body)
    if (
      await db.one(
        sql`SELECT id FROM characters WHERE workspace_id=${actor.workspaceId} AND handle=${handle}`
      )
    )
      fail(409, 'already_registered')
    return save(
      actor.workspaceId,
      await inspectMount(join(root, handle), handle).catch(() => fail(422, 'invalid_mount'))
    )
  })
  app.put(path + '/:handle', async (req) => {
    const actor = await access(req, true)
    const { handle } = z.object({ handle: Handle }).parse(req.params)
    const current = await find(actor.workspaceId, handle)
    const next = CharacterManifest.parse(req.body)
    if (next.handle !== handle || next.live2d.modelJsonPath !== current.manifest.live2d.modelJsonPath)
      fail(400, 'mount_immutable')
    await inspectStudio(root, current.manifest).catch(() => fail(422, 'invalid_mount'))
    await ctx.security.guard(actor, {
      action: 'character.edit',
      tier: 1,
      label: tr('Change character settings')
    })
    return save(actor.workspaceId, next)
  })
  app.post(path + '/:handle/activate', async (req) => {
    const actor = await access(req, true)
    const { workspaceId } = actor
    const { handle } = z.object({ handle: Handle }).parse(req.params)
    const character = await find(workspaceId, handle)
    await inspectStudio(root, character.manifest).catch(() => fail(422, 'invalid_mount'))
    await ctx.security.guard(actor, {
      action: 'character.activate',
      tier: 1,
      label: tr('Change the active character')
    })
    await db.transaction(async (tx) => {
      if (tx.dialect === 'pg')
        await tx.one(sql`SELECT id FROM workspaces WHERE id=${workspaceId} FOR UPDATE`)
      await tx.rows(
        sql`UPDATE characters SET is_active=0 WHERE workspace_id=${workspaceId} AND is_active=1`
      )
      await tx.rows(
        sql`UPDATE characters SET is_active=1 WHERE workspace_id=${workspaceId} AND id=${character.id}`
      )
    })
    await ctx.security.publish({ workspaceId }, { type: 'character:active', handle })
    return { ...character, active: true }
  })
  app.get(path + '/:handle/assets/*', async (req, reply) => {
    const { workspaceId } = await access(req)
    const { handle, '*': name } = z.object({ handle: z.string(), '*': z.string() }).parse(req.params)
    const runtime = handle === 'runtime'
    if (!runtime) await find(workspaceId, Handle.parse(handle))
    const { file, info, type } = await asset(join(root, handle), name, runtime)
    const etag = '"' + info.size + '-' + info.mtimeMs + '"'
    reply
      .header('Cache-Control', 'private, no-cache')
      .header('ETag', etag)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cross-Origin-Resource-Policy', 'same-origin')
    if (req.headers['if-none-match'] === etag) return reply.code(304).send()
    return reply.type(type).send(createReadStream(file))
  })
  app.get(base + '/voice/health', async (req) => {
    const actor = await access(req)
    const pc = await operator(db, actor)
    const local = pc ? await voicesHere(ctx.dataRoot, voiceLifetime.signal) : []
    const voiceIds = local.map((v) => v.id)
    let workerReady = false
    let workerSttReady = false
    let workerTtsReady = false
    const remote = await localVoice(ctx, actor)
    if (remote)
      try {
        const response = await worker(remote, '/health', { signal: AbortSignal.timeout(2500) })
        const info = z
          .object({
            ready: z.boolean(),
            stt: z.object({ ready: z.boolean() }).optional(),
            tts: z.object({ ready: z.boolean() }).optional(),
            voices: z.array(z.string()).default([])
          })
          .parse(await response.json())
        workerReady = info.ready
        // Aggregate readiness needs both backends. A user can dictate without
        // installing a voice, or use a local voice without transcription.
        workerSttReady = info.stt?.ready ?? info.ready
        workerTtsReady = info.tts?.ready ?? info.ready
        if (workerTtsReady)
          for (const id of info.voices)
            if (
              /^[A-Za-z0-9][A-Za-z0-9_.: -]{0,127}$/.test(id) &&
              id === id.trim() &&
              !id.includes('..')
            )
              voiceIds.push(id)
      } catch {
        /* A disconnected optional worker does not disable installed local voices. */
      }
    // An installed engine starts on demand, so connected already means ready.
    const engine = pc && !!(await engineOf(ctx)?.connected())
    if (engine) workerSttReady = true
    const { language } = await speakingStyle(ctx, actor)
    const speaks =
      workerTtsReady || (engine && engineSpeaks(language)) || local.some((v) => speaksIn(v, language))
    return {
      engine,
      language,
      speaks,
      workerReady,
      workerSttReady,
      workerTtsReady,
      ready: workerTtsReady || voiceIds.length > 0,
      voices: [...new Set(voiceIds.filter((v) => v.length <= 200))]
    }
  })
  app.post(base + '/voice/speak', async (req, reply) => {
    const actor = await access(req)
    const data = speech.parse(req.body)
    const { manifest } = await find(actor.workspaceId, data.handle)
    if (data.voice && actor.role !== 'owner') fail(403, 'owner_only')
    const signal = voiceSignal(reply)
    const voice = data.voice ?? manifest.voice
    const { text, sessionId, emotion } = data
    const { speed, pitch } = voice
    let { voiceId } = voice
    let res: Response
    const { language } = await speakingStyle(ctx, actor)
    const pc = await operator(db, actor)
    const remote = await localVoice(ctx, actor)
    if (pc && !data.voice) {
      // The installed engine is her own voice, in the languages it knows.
      if (engineSpeaks(language)) {
        const engine = engineOf(ctx)
        const awake = await engine?.awake()
        // The words are read meanwhile. A stranger's voice for the first few would be worse than none.
        if (awake === 'soon') fail(503, 'voice_waking')
        const spoken =
          awake === 'yes'
            ? await engine!
                .request('/speak', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ text, sessionId, emotion }),
                  signal
                })
                .catch(() => undefined)
            : undefined
        signal.throwIfAborted()
        if (spoken?.ok)
          return reply
            .header('Cache-Control', 'no-store')
            .type('application/x-ndjson')
            .send(Readable.from(voiceStream(spoken, sessionId), { objectMode: false }))
        await spoken?.body?.cancel()
      }
      // A Korean voice cannot read English, whoever chose it. One of this PC that can takes over.
      const own = /^(Windows|Piper) · /.test(voiceId)
      if (own || !remote) {
        const here = await voicesHere(ctx.dataRoot, signal)
        if (!here.some((v) => v.id === voiceId && speaksIn(v, language))) {
          const match = here.find((v) => speaksIn(v, language))
          if (!match) fail(503, 'voice_language_missing')
          voiceId = match.id
        }
      }
    }
    if (voiceId.startsWith('Windows · ') || voiceId.startsWith('Piper · ')) {
      if (!(await operator(db, actor))) fail(403, 'operator_only')
      if (speaking >= 2) fail(429, 'voice_busy')
      speaking++
      try {
        res = voiceId.startsWith('Windows · ')
          ? await systemSpeak(
              { name: voiceId.slice('Windows · '.length), text, sessionId, emotion, speed, pitch },
              signal
            )
          : pcmVoiceResponse(await piperSpeak(ctx.dataRoot, voiceId, { text, speed, pitch }, signal), {
              text,
              sessionId,
              emotion
            })
      } finally {
        speaking--
      }
    } else
      res = await worker(remote, '/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, voice, ...(data.voice ? {} : { language }) }),
        signal
      })
    return reply
      .header('Cache-Control', 'no-store')
      .type('application/x-ndjson')
      .send(Readable.from(voiceStream(res, data.sessionId), { objectMode: false }))
  })
  app.post(base + '/voice/transcribe', async (req, reply) => {
    const signal = voiceSignal(reply)
    const actor = await access(req)
    const file = await req.file({ limits: { fileSize: 12 * 1024 * 1024 } })
    if (!file || !/^audio\/(webm|x-wav|wav|ogg|mp4|mpeg|flac)$/.test(file.mimetype))
      fail(400, 'invalid_audio')
    const form = new FormData()
    form.append('language', expected())
    form.append(
      'file',
      new Blob([Uint8Array.from(await file.toBuffer())], { type: file.mimetype }),
      'speech.' + file.mimetype.split('/')[1]
    )
    if (await operator(db, actor)) {
      const words = await engineOf(ctx)
        ?.request('/transcribe', { method: 'POST', body: form, signal })
        .catch(() => undefined)
      signal.throwIfAborted()
      if (words?.ok) return z.object({ text: z.string().max(32768) }).parse(await words.json())
      await words?.body?.cancel()
    }
    const res = await worker(await localVoice(ctx, actor), '/transcribe', {
      method: 'POST',
      body: form,
      signal
    })
    return z.object({ text: z.string().max(32768) }).parse(await res.json())
  })
}
