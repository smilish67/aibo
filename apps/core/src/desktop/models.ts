import type { z } from 'zod'
import { AgentChoice } from '@aibo/protocol'
import { AgentName, catalog, type ModelItem } from '../agents/choice.ts'
import type { Context } from '../contract.ts'
import { lifeOf } from '../life.ts'
import { agentName } from './work-sessions.ts'

// Which models the agents of this PC have, and which one is meant when a person names one. An agent
// takes seconds to list them, so what it said is kept.

type Listing = z.output<typeof AgentName>
type Agent = Exclude<AgentChoice['agent'], 'shell'>
/** An agent on one of the systems of this PC. */
export type Post = { agent: Agent; host: string }
/** The model somebody asked for, with the agent that has it. */
export type Hired = Post & { model: string; name: string }

type List = { at: number; reading: Promise<ModelItem[]> }
const lists = new WeakMap<Context, Map<string, List>>()
/** What an agent has, as it said within the last `most` milliseconds or says now. The promise is kept,
 * so that a slow older answer never takes the place of a newer one. */
export function modelsOf(ctx: Context, agent: Listing, host: string, most = 0) {
  const known = lists.get(ctx) ?? new Map<string, List>()
  lists.set(ctx, known)
  const key = agent + ' ' + host
  const last = known.get(key)
  if (last && Date.now() - last.at < most) return last.reading
  const reading = catalog({ agent, host, data: ctx.dataRoot }, lifeOf(ctx))
  known.set(key, { at: Date.now(), reading })
  // Nobody has to live with an answer that never came.
  reading.catch(() => known.get(key)?.reading === reading && known.delete(key))
  return reading
}
export const forgetModels = (ctx: Context) => void lists.delete(ctx)

const letters = (text: string) => text.normalize('NFKC').toLowerCase()
const bare = (text: string) => letters(text).replace(/[^\p{L}\p{N}]+/gu, '')
const words = (text: string): string[] =>
  letters(text).match(/[\p{L}\p{N}]+(?:\.[\p{L}\p{N}]+)*/gu) ?? []

/** Finds the model a person means among agents that could do the work, the usual one first. It never
 * takes a guess: whoever asked for a certain model gets that one or hears which there are. */
export async function modelCalled(
  ctx: Context,
  wanted: string,
  posts: Post[]
): Promise<Hired | { refused: string }> {
  const listing = posts.flatMap(({ agent, host }) => {
    const { data } = AgentName.safeParse(agent)
    return data ? [{ agent: data, host }] : []
  })
  // These have no list to ask for and find out by themselves whether there is such a model.
  const silent = posts.filter(({ agent }) => !AgentName.safeParse(agent).success)
  const named = silent.map(({ agent }) => agentName(agent)).join(' and ')
  if (!listing.length) {
    if (silent.length === 1 && AgentChoice.shape.model.unwrap().safeParse(wanted).success)
      return { ...silent[0], model: wanted, name: wanted }
    return {
      refused: `${named} cannot list their models. Name one agent, and the model the way its command line takes it.`
    }
  }
  async function has(most: number): Promise<Hired[]> {
    const all = await Promise.all(
      listing.map(async ({ agent, host }) => {
        const models = await modelsOf(ctx, agent, host, most).catch(() => [])
        return models.map(({ id, name }) => ({ agent, host, model: id, name }))
      })
    )
    return all.flat()
  }
  const exactly = (all: Hired[]) =>
    all.find(({ model, name }) => [model, name].some((x) => bare(x) === bare(wanted)))
  let all = await has(Infinity)
  let found = exactly(all)
  if (!found) {
    // It may be newer than the list.
    all = await has(60_000)
    found = exactly(all)
  }
  if (found) return found
  const asked = words(wanted)
  const near = all.filter(({ model, name }) => {
    const said = words(model + ' ' + name)
    return asked.length > 0 && asked.every((word) => said.includes(word))
  })
  if (near.length === 1) return near[0]
  const shown = near.length ? near : all
  const by = new Map<Agent, string[]>()
  for (const { agent, name } of shown) by.set(agent, [...(by.get(agent) ?? []), name])
  const there = [...by].map(([agent, names]) => `${agentName(agent)}: ${names.join(', ')}`).join('. ')
  const more = named
    ? ` ${named} can take a model as well: name the agent too, and the model the way its command line takes it.`
    : ''
  if (near.length) return { refused: `Several models are called “${wanted}”. ${there}. Say which.` }
  return {
    refused: there
      ? `There is no model called “${wanted}” here. ${there}.${more}`
      : `The models could not be listed just now.${more}`
  }
}
