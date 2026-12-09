import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import type { ConversationId } from '@earendil-works/pi-durable'
import { afterEach, expect, it } from 'vitest'
import { context } from '../../../../server/harness.ts'
import { fauxServer, post, removeTemp, temp, until } from '../../../../test/helpers.ts'
import type { Notes, Session } from '../../refs.ts'

let directory: string | undefined
afterEach(async () => {
  if (directory) await removeTemp(directory)
})

const lavish = async (url: string, path: string, body: unknown) => {
  const origin = new URL(url).origin
  const response = await fetch(`${origin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  })
  expect(response.status).toBe(200)
  return response.json()
}

it('opens a plan in Lavish and hands each batch of notes, and the end, back to its conversation', async () => {
  directory = await temp('ultimate-lavish-')
  const project = join(directory, 'project')
  const settings = join(project, '.ultimate/settings.json')
  await mkdir(dirname(settings), { recursive: true })
  await writeFile(settings, JSON.stringify({ extensions: { enable: ['lavish'] } }))
  await mkdir(join(project, '.lavish'))
  await writeFile(
    join(project, '.lavish/plan.html'),
    '<!doctype html><html><head><style>body{background:#fff}</style></head><body><p id="step">Step one: migrate.</p></body></html>',
  )
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: project,
    home: join(directory, 'home'),
    userHome: directory,
  })
  try {
    const reply: FauxResponseFactory = (request) => {
      const last = request.messages.at(-1)
      const text = last?.role === 'user' && typeof last.content === 'string' ? last.content : ''
      const call = /^Review: (.*)$/s.exec(text)?.[1]
      return call
        ? fauxAssistantMessage([fauxToolCall('review_with_lavish', JSON.parse(call))], {
            stopReason: 'toolUse',
          })
        : fauxAssistantMessage('ok')
    }
    server.host.faux!.setResponses(Array.from({ length: 20 }, () => reply))
    const id = (await post(server, '/api/conversations', { cwd: project })).data
      .id as ConversationId
    expect((await server.root.agent(context)).tools.map((one) => one.name)).toContain(
      'review_with_lavish',
    )
    const handle = (await server.harness.conversation(id, context))!
    const ask = async (args: object) => {
      await (
        await handle.submit({ type: 'input', content: `Review: ${JSON.stringify(args)}` }, context)
      ).wait(context)
      await handle.waitForIdle(context)
      const result = (await handle.context(context)).entries
        .flatMap((entry) => (entry.kind === 'pi.tool-result' ? (entry.model ?? []) : []))
        .findLast((message) => message.role === 'toolResult')
      const [part] =
        result && 'content' in result && Array.isArray(result.content) ? result.content : []
      return JSON.parse(part && 'text' in part ? part.text : 'null')
    }
    const notes = async (count: number) => {
      await until(
        async () =>
          (await handle.context(context)).entries.filter((entry) => entry.kind === 'lavish.notes')
            .length >= count,
      )
      await handle.waitForIdle(context)
      return (await handle.context(context)).entries.filter(
        (entry) => entry.kind === 'lavish.notes',
      )
    }

    const started = (await ask({ file: '.lavish/plan.html', title: 'Migration plan' })) as Session
    expect(started).toMatchObject({
      conversation: id,
      title: 'Migration plan',
      file: join(project, '.lavish/plan.html'),
      state: 'running',
    })
    expect(started.url).toMatch(/^http:\/\/127\.0\.0\.1:1943\d\/session\/[0-9a-f]+$/)
    const key = started.url!.split('/').at(-1)

    await lavish(started.url!, `/api/${key}/prompts`, {
      prompts: [
        {
          uid: 'a',
          prompt: 'Name the tables.',
          tag: 'p',
          selector: '#step',
          text: 'Step one: migrate.',
        },
        { uid: 'b', prompt: 'Otherwise fine.' },
      ],
    })
    const [first] = await notes(1)
    expect(first.data).toMatchObject({
      title: 'Migration plan',
      notes: [
        { text: 'Name the tables.', tag: 'p', excerpt: 'Step one: migrate.' },
        { text: 'Otherwise fine.' },
      ],
    } satisfies Partial<Notes>)
    expect(JSON.stringify(first.model)).toContain(
      'On <p> \\"Step one: migrate.\\": Name the tables.',
    )

    const replied = await ask({ file: '.lavish/plan.html', reply: 'Named them.' })
    expect(replied).toMatchObject({ id: started.id, replied: 'Named them.' })
    const sessions = join(directory, '.ultimate/lavish/sessions')
    const [owner] = await readdir(sessions)
    const saved = JSON.parse(
      await readFile(join(sessions, owner, started.id, 'state.json'), 'utf8'),
    ) as { sessions: Record<string, { chat: { role: string; text: string }[] }> }
    expect(saved.sessions[key!].chat.at(-1)).toMatchObject({ role: 'agent', text: 'Named them.' })

    await lavish(started.url!, `/api/${key}/prompts`, {
      prompts: [{ uid: 'c', prompt: 'Ship it.' }],
      endSession: true,
    })
    const second = (await notes(2))[1]
    expect(second.data).toMatchObject({ notes: [{ text: 'Ship it.' }], ended: true })
    await until(
      async () =>
        (await post(server, '/api/extensions/lavish/actions/overview', {})).data.result.sessions[0]
          .state === 'ended',
    )
  } finally {
    await server.close()
  }
})
