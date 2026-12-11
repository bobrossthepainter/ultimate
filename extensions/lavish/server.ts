import { deadline, pace } from '../../lib/timers.shared.ts'
import {
  ignoring,
  inProcess,
  isAborted,
  isMissing,
  meansNone,
  overshadowed,
  rebuiltOnOpen,
} from '../../lib/errors.shared.ts'
import { randomUUID } from 'node:crypto'
import { readdir, realpath, rm, mkdir, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { isAbsolute, join, resolve } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineEntry, defineExtension, defineTool } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { obj, opt, str } from '@earendil-works/pi-schema'
import { implementAction } from '../../lib/actions.ts'
import { identify, spawnGroup, stopGroup, sweepPidFiles } from '../../lib/process-group.ts'
import type { Group } from '../../lib/process-group.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { ExtensionAction } from '../../server/actions.ts'
import { UserInputEvent } from '../../shared/events.ts'
import { CaddyApi } from '../caddy/api.ts'
import { OverviewAction, StopAction } from './refs.ts'
import type { Note, Notes, Overview, Session } from './refs.ts'

const require = createRequire(import.meta.url)
export const VERSION = (require('lavish-axi/package.json') as { version: string }).version
const CLI = require.resolve('lavish-axi/dist/cli.mjs')
const PORTS = [19436, 19437, 19438, 19439]
const PUBLISH = 9484
const KEEP = 20

const free = (port: number) =>
  new Promise<boolean>((settle) => {
    const probe = createServer()
    probe.once('error', () => settle(false))
    probe.listen(port, '127.0.0.1', () => probe.close(() => settle(true)))
  })

export const NotesEntry = defineEntry<Notes>('lavish.notes')

const paths = (userHome: string) => {
  const owners = join(userHome, '.ultimate/lavish/sessions')
  return { owners, sessions: join(owners, owner()) }
}

const ownerOf = (pid: number) => `${pid}-${(identify(pid) ?? 'gone').replace(/[^A-Za-z0-9]/g, '')}`
let self: string | undefined
const owner = () => (self ??= ownerOf(process.pid))

type Running = Session & {
  port: number
  key?: string
  group?: Group
  published?: number
  polling?: AbortController
  delivering?: Promise<void>
  acquiring?: Promise<void>
  ended?: Promise<void>
  freed?: boolean
}

type Prompt = {
  prompt?: string
  tag?: string
  selector?: string
  text?: string
  attachments?: { path?: string }[]
}
type Poll =
  | {
      status: 'feedback'
      prompts?: Prompt[]
      artifact_failures?: unknown[]
      session_ended?: boolean
    }
  | { status: 'ended' | 'waiting' | 'browser_disconnected' | 'missing' }

function state(host: ExtensionHost) {
  return host.resource('lavish', () => {
    const sessions = new Map<string, Running>()
    host.onClose(async () => {
      await Promise.all([...sessions.values()].map((session) => finish(host, session, 'stopped')))
    })
    return sessions
  })
}

function swept(host: ExtensionHost) {
  return host.resource('lavish:sweep', async () => {
    const { owners } = paths(host.userHome)
    for (const name of await readdir(owners).catch(() => [] as string[])) {
      const pid = Number(name.split('-')[0])
      if (!Number.isSafeInteger(pid) || ownerOf(pid) === name) continue
      await sweepPidFiles(join(owners, name))
      await rm(join(owners, name), { recursive: true, force: true })
    }
  })
}

export function environment(stateDir: string, publicUrl?: string): NodeJS.ProcessEnv {
  const parent = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('LAVISH_AXI_')),
  )
  return {
    ...parent,
    BROWSER: 'none',
    LAVISH_AXI_NO_OPEN: '1',
    LAVISH_AXI_STATE_DIR: stateDir,
    LAVISH_AXI_HOST: '127.0.0.1',
    LAVISH_AXI_TELEMETRY: '0',
    LAVISH_AXI_HTML_APP_API_URL: 'http://127.0.0.1:9',
    LAVISH_AXI_DISCONNECT_GRACE_MS: 'off',
    LAVISH_AXI_IDLE_TIMEOUT_MS: 'off',
    ...(publicUrl && { LAVISH_AXI_PUBLIC_URL: publicUrl }),
  }
}

async function serve(host: ExtensionHost, session: Running, stateDir: string) {
  const files = paths(host.userHome)
  await mkdir(stateDir, { recursive: true, mode: 0o700 })
  if (session.ended) throw new Error('The Lavish session was stopped while it started')
  const group = spawnGroup(process.execPath, [CLI, 'server', '--port', String(session.port)], {
    cwd: stateDir,
    env: environment(stateDir, session.published === undefined ? undefined : session.url),
    grace: 3000,
    pidFile: join(files.sessions, `${session.id}.pid`),
  })
  session.group = group
  let output = ''
  group.child.stdout.setEncoding('utf8')
  group.child.stderr.setEncoding('utf8')
  const keep = (chunk: string) => (output = (output + chunk).slice(-4000))
  group.child.stdout.on('data', keep)
  group.child.stderr.on('data', keep)
  const exited = Promise.withResolvers<void>()
  group.child.once('error', (error) => exited.reject(error))
  group.child.once('exit', () => {
    exited.reject(new Error(output.trim() || 'Lavish exited before it served'))
    inProcess(
      'a session whose Lavish process exited is over',
      finish(host, session, session.state === 'ended' ? 'ended' : 'failed', output).catch(
        (error: unknown) => host.notice(`Lavish: ${String(error)}`),
      ),
    )
  })
  inProcess('the rejection is read by the race below', exited.promise.catch(overshadowed))
  const timedOut = Promise.withResolvers<void>()
  const cancel = deadline(30000, () =>
    timedOut.reject(new Error('Lavish did not serve within 30 s')),
  )
  const healthy = (async () => {
    for (;;) {
      if (session.ended) throw new Error('The Lavish session was stopped while it started')
      const ready = await fetch(`http://127.0.0.1:${session.port}/health`)
        .then(async (response) => response.ok && ((await response.json()) as { ok?: boolean }).ok)
        .catch(meansNone)
      if (ready) return
      await pace(100)
    }
  })()
  try {
    await Promise.race([healthy, exited.promise, timedOut.promise])
  } finally {
    cancel()
  }
}

async function call<T>(session: Running, path: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(`http://127.0.0.1:${session.port}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    ...(body !== undefined && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    signal,
  })
  const text = (await response.text()).trim()
  if (!response.ok) throw new Error(`Lavish ${path} failed (${response.status}): ${text}`)
  return JSON.parse(text) as T
}

export function notesOf(prompts: Prompt[] = []): Note[] {
  return prompts.map((prompt) => {
    if (prompt.tag === 'message' && !prompt.selector) prompt = { ...prompt, tag: '', text: '' }
    const images = (prompt.attachments ?? []).flatMap((item) => (item.path ? [item.path] : []))
    return {
      text: (prompt.prompt ?? '').trim(),
      ...(prompt.tag && { tag: prompt.tag }),
      ...(prompt.selector && { selector: prompt.selector }),
      ...(prompt.text?.trim() && { excerpt: prompt.text.trim().slice(0, 600) }),
      ...(images.length && { images }),
    }
  })
}

export function describe(notes: Notes) {
  const where = `the Lavish review "${notes.title}" (${notes.file})`
  const lines = notes.notes.map((note, index) => {
    const anchor = note.excerpt
      ? `On ${note.tag ? `<${note.tag}> ` : ''}"${note.excerpt}": `
      : note.tag
        ? `On <${note.tag}>${note.selector ? ` ${note.selector}` : ''}: `
        : ''
    const images = (note.images ?? []).map((path) => `\n   Attached image: ${path}`).join('')
    return `${index + 1}. ${anchor}${note.text}${images}`
  })
  const heading = notes.notes.length
    ? `The user sent ${notes.notes.length === 1 ? 'a note' : `${notes.notes.length} notes`} on ${where}${notes.ended ? ' and ended the review' : ''}.`
    : `The user ended ${where}.`
  return [heading, ...(lines.length ? ['', ...lines] : [])].join('\n')
}

async function watch(host: ExtensionHost, session: Running) {
  const polling = new AbortController()
  session.polling = polling
  const query = new URLSearchParams({ file: session.file, owner: 'ultimate' })
  for (;;) {
    const result = await call<Poll>(session, `/api/poll?${query}`, undefined, polling.signal)
    if (result.status === 'waiting' || result.status === 'browser_disconnected') continue
    const ended = result.status !== 'feedback' || result.session_ended === true
    const prompts = result.status === 'feedback' ? result.prompts : undefined
    const failures = result.status === 'feedback' ? (result.artifact_failures ?? []) : []
    const notes = notesOf(prompts)
    for (const failure of failures)
      notes.push({
        text: `Lavish could not show the artifact: ${JSON.stringify(failure).slice(0, 500)}`,
      })
    if (ended && !session.ended) session.state = 'ended'
    if (notes.length || ended) {
      session.batches += notes.length ? 1 : 0
      session.delivering = deliver(host, session, { notes, ended })
      await session.delivering
    }
    if (ended) {
      await finish(host, session, 'ended')
      return
    }
  }
}

async function deliver(
  host: ExtensionHost,
  session: Running,
  batch: Pick<Notes, 'notes' | 'ended'>,
) {
  const conversation = await host.harness().conversation(session.conversation, context)
  if (!conversation) return
  const notes: Notes = {
    session: session.id,
    title: session.title,
    file: session.file,
    notes: batch.notes,
    ...(batch.ended && { ended: true }),
    ...(session.url && { url: session.url }),
  }
  const content = describe(notes)
  const submission = await conversation.submit(
    { type: 'input', content, entry: { kind: NotesEntry.kind, data: notes }, whenBusy: 'steer' },
    context,
  )
  const admitted = await submission.status(context)
  await host.harness().commit(
    (tx) =>
      host.emit(tx, UserInputEvent, {
        conversation: session.conversation,
        kind: admitted.status === 'queued' ? 'steer' : 'prompt',
        ...(admitted.entry === undefined
          ? { submission: submission.id }
          : { entry: admitted.entry }),
        length: content.length,
      }),
    context,
  )
}

function finish(host: ExtensionHost, session: Running, end: Session['state'], output = '') {
  session.ended ??= (async () => {
    session.state = end
    session.endedAt = new Date().toISOString()
    if (end === 'failed' && output && !session.error)
      session.error = output.trim().split('\n').slice(-5).join('\n')
    if (end !== 'ended') session.polling?.abort()
    await session.delivering?.catch((error: unknown) => host.notice(`Lavish: ${String(error)}`))
    await session.acquiring
    const group = session.group
    if (group?.child.pid !== undefined)
      await stopGroup(group.child.pid, {
        leader: group,
        grace: 3000,
        pidFile: join(paths(host.userHome).sessions, `${session.id}.pid`),
      })
    if (session.published !== undefined)
      try {
        await host.want(CaddyApi)?.unpublish(session.published)
      } catch (error) {
        overshadowed(error)
      }
    session.freed = true
  })()
  return session.ended
}

async function artifact(file: unknown, cwd: string) {
  if (typeof file !== 'string' || !file.trim())
    throw new Error('file must be the path of an HTML file')
  const path = isAbsolute(file) ? file : resolve(cwd, file)
  if (!/\.html?$/i.test(path)) throw new Error(`${path} is not an .html file`)
  const info = await stat(path).catch(ignoring(isMissing))
  if (!info?.isFile()) throw new Error(`${path} does not exist; write the HTML artifact first`)
  return realpath(path)
}

async function reply(session: Running, text: string) {
  if (!session.key) throw new Error('The Lavish session has not started yet')
  await call(session, `/api/${session.key}/agent-reply`, { text })
}

async function start(
  host: ExtensionHost,
  conversation: ConversationId,
  cwd: string,
  input: { file?: unknown; title?: unknown; reply?: unknown },
): Promise<Session & { replied?: string }> {
  await swept(host)
  const file = await artifact(input.file, cwd)
  const answer = typeof input.reply === 'string' ? input.reply.trim() : ''
  const sessions = state(host)
  const open = [...sessions.values()].find(
    (item) => item.file === file && (item.state === 'running' || item.state === 'starting'),
  )
  if (open) {
    if (open.conversation !== conversation)
      throw new Error(
        `${file} is under review for conversation #${open.conversation}; stop that session first`,
      )
    if (answer) await reply(open, answer)
    return { ...view(open), ...(answer && { replied: answer }) }
  }
  if (answer)
    throw new Error(`No running Lavish review of ${file} to reply to; start one without reply`)
  for (const [id] of [...sessions].filter(([, item]) => item.freed).slice(0, -KEEP))
    sessions.delete(id)
  const taken = new Set(
    [...sessions.values()].filter((item) => !item.freed).map((item) => item.port),
  )
  let port: number | undefined
  for (const candidate of PORTS)
    if (!taken.has(candidate) && (await free(candidate))) {
      port = candidate
      break
    }
  if (port === undefined)
    throw new Error(
      `Ports ${PORTS.join(', ')} are taken by running Lavish sessions (this Ultimate's or another one's); stop one first.`,
    )
  const title =
    typeof input.title === 'string' && input.title.trim()
      ? input.title.trim().slice(0, 120)
      : file.split('/').at(-1)!
  const session: Running = {
    id: randomUUID(),
    conversation,
    title,
    file,
    state: 'starting',
    batches: 0,
    port,
    startedAt: new Date().toISOString(),
  }
  sessions.set(session.id, session)
  const acquired = Promise.withResolvers<void>()
  session.acquiring = acquired.promise
  try {
    const publish = PUBLISH + PORTS.indexOf(port)
    const url = await host.want(CaddyApi)?.publish(publish, `http://127.0.0.1:${port}`)
    if (url) {
      session.published = publish
      session.url = url
    }
    await serve(host, session, join(paths(host.userHome).sessions, session.id))
    const opened = await call<{ key: string; url: string }>(session, '/api/sessions', { file })
    session.key = opened.key
    session.local = `http://127.0.0.1:${port}/session/${opened.key}`
    session.url = opened.url
    if (session.ended) throw new Error('The Lavish session was stopped while it started')
    session.state = 'running'
    inProcess(
      'the watcher lives as long as the Lavish process it polls; both end with this server',
      watch(host, session).catch((error: unknown) => {
        if (isAborted(error) || session.ended) return undefined
        session.error = String(error instanceof Error ? error.message : error).slice(0, 1000)
        return finish(host, session, 'failed')
      }),
    )
  } catch (error) {
    session.error ??= String(error instanceof Error ? error.message : error).slice(0, 1000)
    acquired.resolve()
    await finish(host, session, session.ended ? session.state : 'failed')
    throw error
  } finally {
    acquired.resolve()
  }
  return view(session)
}

const view = ({
  port: _port,
  key: _key,
  group: _group,
  published: _published,
  polling: _polling,
  delivering: _delivering,
  acquiring: _acquiring,
  ended: _ended,
  freed: _freed,
  ...session
}: Running): Session => session

export const pollActions = ['overview']

export const actions: Record<string, ExtensionAction> = {
  overview: implementAction(OverviewAction, (_args, { host }): Overview => ({
    version: VERSION,
    sessions: [...state(host).values()].map(view).toReversed(),
  })),
  stop: implementAction(StopAction, async (args, { host }) => {
    const id = args && typeof args === 'object' && !Array.isArray(args) ? args.id : undefined
    const session = typeof id === 'string' ? state(host).get(id) : undefined
    if (!session) throw new Error('No such Lavish session')
    await finish(
      host,
      session,
      session.state === 'running' || session.state === 'starting' ? 'stopped' : session.state,
    )
    return { stopped: session.id }
  }),
}

export default function lavish(host: ExtensionHost) {
  rebuiltOnOpen(
    'every load sweeps sessions a previous process left behind',
    swept(host).catch((error: unknown) => host.notice(`Lavish: ${String(error)}`)),
  )
  state(host)
  host.want(CaddyApi)
  const guide = `LAVISH_AXI_TELEMETRY=0 ${process.execPath} ${CLI}`
  return defineExtension({
    name: 'lavish',
    tools: [
      defineTool({
        name: 'review_with_lavish',
        description: `Have the user review a written plan (or another HTML artifact worth reviewing visually: diagrams, options, comparisons) in Lavish, a browser editor where they annotate elements or selected text and send notes. Write the plan as one self-contained HTML file first; before writing it, read the authoring guide with \`${guide} design\` and the matching playbooks with \`${guide} playbook <id>\` (plan, diagram, comparison, …). Returns at once with the session's address; the user opens it from the card. Each batch of notes they send, and the end of the review, comes back to this conversation as their input. After acting on notes, update the file (Lavish reloads it live) and call this tool again with the same file and \`reply\` to answer in Lavish's conversation panel. Decisions still go to the user as question cards; Lavish is for reviewing the written plan.`,
        parameters: obj({
          file: str({
            description:
              'The HTML file to review (absolute, or relative to the working directory).',
          }),
          title: opt(str({ maxLength: 120 })),
          reply: opt(
            str({
              description:
                "A short answer to the user's notes, shown in Lavish; only for a review of this file that is running.",
            }),
          ),
        }),
        async execute(args, api) {
          try {
            const session = await start(
              host,
              api.conversationId,
              api.env?.cwd ?? host.projectRoot,
              args,
            )
            return { output: [{ type: 'text', text: JSON.stringify(session) }] }
          } catch (error) {
            return {
              isError: true,
              output: [
                { type: 'text', text: String(error instanceof Error ? error.message : error) },
              ],
            }
          }
        },
      }),
    ],
  })
}
