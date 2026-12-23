import { z } from 'zod'
import { Id, Label } from '@aibo/protocol'
import { language, tr, word } from '@aibo/words'
import { embedded } from '../../desktop/host.ts'
import { changeLanguage } from '../../language.ts'
import { listAssistantChannels } from '../../work/channel-service.ts'
import { unsend } from '../../work/messages.ts'
import { fileBy, type Found } from '../app-files.ts'
import { postMessage, roomFor, type Enclosed } from '../post-message.ts'
import { speaking, speakLike, Spoken, Styles } from '../speaking.ts'
import type { LiveInput } from '../turn.ts'
import { refused, tool, type Shared } from './tool.ts'

/** The person has said that files of this kind stay closed. */
export const barred = async ({ reading }: LiveInput, file: Found) =>
  !file.own && !file.shared && (await reading.barred(file.closed === undefined ? 'file' : 'channel'))

export const talkTools = ({ ctx }: Shared) => ({
  ask: tool({
    always: true,
    description:
      'Ask the user one question that only they can decide, with 2 to 4 short choices, the recommended one first. They may also answer in their own words. Never ask what you can find out or sensibly decide yourself.',
    args: z.strictObject({
      question: z.string().trim().min(1).max(300),
      choices: z.array(z.string().trim().min(1).max(80)).min(2).max(4)
    }),
    async run({ a, input, chosen }, { question, choices }) {
      const answer = await input.ask(
        a,
        {
          kind: 'question',
          title: question,
          options: choices.map((label) => ({ id: label, label }))
        },
        input.emit,
        input.signal
      )
      if (!answer) return refused('No answer. Decide sensibly yourself or stop here.')
      const others = choices.filter((choice) => choice !== answer)
      chosen.push(
        `${question} → ${answer}${others.length ? ` (the others: ${others.join(' / ')})` : ''}`
      )
      return { status: 'result', message: 'The user answered: ' + answer }
    }
  }),
  send_message: tool({
    always: true,
    doing: word('Writing in the channel'),
    about: ({ channel }) => channel,
    shows: {
      words: ({ text }) => [text],
      room: ({ a, p, input, last }, { channel, reply_to }) =>
        roomFor(ctx, a, p, { channel, replyTo: reply_to }, { subject: input.subject, last, wide: true }),
      files: ({ a, p, folder }, { files = [] }) =>
        Promise.all(files.map((ref) => fileBy(ctx, a, p, folder, ref)))
    },
    description:
      'Write in a channel, or answer one message in its thread. Only when the user asks for it. It appears under your name. Never carry what you read in a private room to other people. The user can take it back.',
    args: z.strictObject({
      channel: Label.optional().describe('Its name. Without it the conversation on the screen'),
      reply_to: Id.optional().describe('Id of the message you answer'),
      text: z.string().trim().min(1).max(8000).describe('Markdown'),
      files: z
        .array(z.string().trim().min(1).max(1000))
        .max(8)
        .optional()
        .describe('Ids of files as read shows them, or paths inside a project folder where there is one')
    }),
    async run(run, { channel, reply_to, text, files = [] }, id) {
      const { a, p, input } = run
      const enclosed: Enclosed[] = []
      for (const ref of files) {
        const found = await fileBy(ctx, a, p, run.folder, ref)
        if (!found) return refused('There is no file ' + ref + '.')
        if (found.locked) return refused(found.name + ' holds keys. It stays here.')
        if (found.closed !== undefined)
          return refused(found.name + ' hangs in a private room. The user has to carry it over.')
        if (await barred(input, found)) return refused('The user does not let you open files of theirs.')
        enclosed.push(found)
      }
      const {
        answer,
        refused: not,
        facts
      } = await postMessage(
        ctx,
        a,
        p,
        id,
        { channel, text, ...(reply_to ? { replyTo: reply_to } : {}) },
        { subject: input.subject, last: run.last, wide: true, enclosed }
      )
      if (not)
        return refused(answer.text, {
          channels: (await listAssistantChannels(ctx.db, a, p || undefined)).map((room) => room.name)
        })
      const sent = (facts as { id: string }).id
      run.touched.push(...(answer.links ?? []))
      run.last = answer.links?.[0]
      run.undoable({
        what: tr('Message'),
        ids: [sent],
        verb: tr('sent'),
        back: () => unsend(ctx, a, sent)
      })
      return { status: 'result', message: 'Sent.', data: { id: sent } }
    }
  }),
  set_language: tool({
    description:
      'Change the setting of the language, only when the user asks for that. Which language they speak to you is no reason. app for the screens and everything you write, voice for what you speak, subtitles for the text under a voice in another language. Give only what should change. Do it before you say anything and without asking back. The result tells you how to speak and write from then on, this answer included. Say in one short sentence that it is done, and go on with whatever else they asked.',
    args: z.strictObject({
      app: Spoken.optional(),
      voice: Spoken.optional().describe(
        'Only when what you speak is to change. Without it you keep to what is set for your voice'
      ),
      subtitles: Styles.optional()
    }),
    async run(run, { app, voice, subtitles }) {
      // A server speaks to many people, so there the screens of each one follow their own browser.
      if (app && app !== language() && !embedded())
        return refused(
          'The user chooses the language of the screens themself, in the settings. Nothing was changed.'
        )
      if (voice || subtitles)
        await speakLike(
          ctx,
          run.a,
          { ...(voice ? { language: voice } : {}), ...(subtitles ? { subtitles } : {}) },
          app
        )
      if (app && app !== language()) {
        await changeLanguage(ctx, app)
        run.outdated = true
      }
      const { language: spoken } = await speaking(ctx, run.a)
      return { status: 'result', message: 'Done. ' + run.speakAnew(spoken) }
    }
  })
})
