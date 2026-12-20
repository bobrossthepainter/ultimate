import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import {
  defineDoc,
  ROOT_CONVERSATION_ID as root,
  type ConversationId,
  type EntryId,
  type Tx,
} from '@earendil-works/pi-durable'
import {
  attachTerminal,
  closeTerminal,
  isConnectionLost,
  listTerminals,
  openTerminal,
  type RemoteExecutionEnv,
  type RemoteTerminal,
} from '@earendil-works/pi-env'
import { randomUUID } from 'node:crypto'
import { appendFileSync, renameSync, writeFileSync } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { ignoring, isMissing, rebuiltOnOpen, settled } from '../../lib/errors.shared.ts'
import { readJson } from '../../lib/json-file.ts'
import { logTail } from '../../lib/log-tail.ts'
import { pace } from '../../lib/timers.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { BackgroundEndedEntry, BackgroundGroups, BackgroundStarted } from '../coding-tools/api.ts'
import { Concluded, ConversationsApi } from '../conversations/api.ts'

type Job = {
  conversation: ConversationId
  route: string
  command: string
  server: boolean
  pgid?: number
  started?: EntryId
  closing?: boolean
}

export const RemoteJobs = defineDoc<{ scope: string; jobs: Record<string, Job> }>({
  kind: 'ssh-exec.jobs',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ scope: '', jobs: {} }),
})

async function output(log: string, signal: AbortSignal) {
  const gaps = log + '.skipped'
  let skipped = await readJson(gaps, 0)
  const existing = await stat(log).catch(ignoring(isMissing))
  let from = (existing?.size ?? 0) + skipped
  let failure = ''
  return {
    from,
    onData: (bytes: Uint8Array, offset: number) => {
      if (signal.aborted || failure) return
      try {
        if (offset > from) {
          skipped += offset - from
          writeFileSync(gaps + '.tmp', String(skipped))
          renameSync(gaps + '.tmp', gaps)
        }
        appendFileSync(log, bytes, { mode: 0o600 })
        from = offset + bytes.length
      } catch (error) {
        failure = String(error)
      }
    },
    async tail() {
      const text = stripVTControlCharacters(await logTail(log)).replaceAll(/\r\n?/g, '\n')
      const notice = failure ? `[Host log incomplete: ${failure}]\n` : ''
      return notice + (skipped ? `[PTY skipped ${skipped} bytes]\n` : '') + text
    },
  }
}

type Launch = {
  started: PromiseWithResolvers<number>
  signal?: AbortSignal
}
type Attachment = { closing?: boolean; terminal?: RemoteTerminal; launch?: Launch }

export function remoteJobs(
  host: ExtensionHost,
  resolve: (route: string) => RemoteExecutionEnv | undefined,
) {
  const directory = join(host.home, 'ssh-background')
  const logOf = (name: string) => join(directory, name + '.log')
  const stopped = 'The conversation concluded or the background command was cancelled.'
  const attachments = new Map<string, Attachment>()
  const launches = host.resource('ssh-exec.launches', () => new Map<string, Promise<void>>())
  let opened: AbortSignal | undefined

  async function concluded(tx: Tx, conversation: ConversationId) {
    const ended = await host.need(ConversationsApi).concludedIn(tx)
    for (let id: ConversationId | undefined = conversation; id !== undefined;) {
      if (ended.has(id)) return true
      id = (await tx.conversation(id))?.owner?.conversationId
    }
    return false
  }

  async function closing(tx: Tx, name: string, job: Job) {
    job.closing = true
    const groups = await tx.doc(BackgroundGroups, root)
    const remaining = groups.started[job.conversation]?.filter((other) => other !== name)
    if (remaining?.length) groups.started[job.conversation] = remaining
    else delete groups.started[job.conversation]
    if (groups.finite) groups.finite = groups.finite.filter((other) => other !== name)
  }

  host.react(
    'stop-jobs',
    [Concluded],
    async (tx, event) => {
      if (!Concluded.is(event)) return
      const { jobs } = await tx.doc(RemoteJobs, root)
      for (const [name, job] of Object.entries(jobs))
        if ((job.started ?? 0) < event.id && event.data.conversations.includes(job.conversation))
          await closing(tx, name, job)
    },
    { from: 'now' },
  )

  async function follow(
    signal: AbortSignal,
    scope: string,
    name: string,
    job: Job,
    env: RemoteExecutionEnv,
    active: Attachment,
  ) {
    const harness = host.harness()
    const { connection } = env
    const { conversation, command } = job
    const log = logOf(name)
    const remove = () =>
      harness.commit(async (tx) => {
        signal.throwIfAborted()
        delete (await tx.doc(RemoteJobs, root)).jobs[name]
      }, context)
    const report = async (exitCode: number | null, tail: string) => {
      const handle = await harness.conversation(conversation, context)
      await harness.commit(async (tx) => {
        signal.throwIfAborted()
        const current = (await tx.doc(RemoteJobs, root)).jobs[name]
        if (!current || current.closing) return
        const pgid = current.pgid ?? 0
        if (handle && !(await concluded(tx, conversation))) {
          const how =
            exitCode === null
              ? 'is missing; its exit status is unknown. Check the remote state before rerunning'
              : `exited with code ${exitCode}`
          await handle.admit(tx, {
            type: 'input',
            requestId: `background-ended:${name}`,
            whenBusy: 'steer',
            entry: {
              kind: BackgroundEndedEntry.kind,
              data: {
                command,
                pgid,
                exitCode,
                signal: exitCode === null ? 'unknown' : null,
                log,
                tail,
              },
            },
            content: `Remote background process group ${pgid || '(unknown)'} ${how}: ${command}\nLog (Ultimate host only): ${log}\n${tail ? `Last lines:\n${tail}` : '(no output)'}`,
          })
        }
        await closing(tx, name, current)
      }, context)
      active.closing = true
    }
    const record = (pgid: number) =>
      harness.commit(async (tx) => {
        signal.throwIfAborted()
        const current = (await tx.doc(RemoteJobs, root)).jobs[name]
        if (!current || current.closing) return false
        if (active.launch?.signal?.aborted || (await concluded(tx, conversation))) {
          await closing(tx, name, current)
          return false
        }
        if (!current.started) {
          const groups = await tx.doc(BackgroundGroups, root)
          groups.started[conversation] = [...(groups.started[conversation] ?? []), name]
          if (!job.server) groups.finite = [...(groups.finite ?? []), name]
          current.pgid = pgid
          current.started = (await host.emit(tx, BackgroundStarted, { conversation, name })).id
        }
        return true
      }, context)
    const find = async () => {
      await launches.get(name)
      signal.throwIfAborted()
      const list = await listTerminals(connection, scope)
      signal.throwIfAborted()
      return list.find((item) => item.tag === name)
    }
    let retry = 1000
    while (!signal.aborted) {
      try {
        if (active.closing) {
          active.launch?.started.reject(new Error(stopped))
          const found = await find()
          if (found) await closeTerminal(connection, scope, found.id).catch(ignoring(isMissing))
          await remove()
          return
        }
        const stream = await output(log, signal)
        signal.throwIfAborted()
        if (active.closing) continue
        let terminal: RemoteTerminal
        if (active.launch) {
          try {
            active.launch.signal?.throwIfAborted()
            const opening = openTerminal(connection, {
              keep: { scope, tag: name },
              cwd: env.cwd,
              argv: ['bash', '-c', `exec </dev/null\n${command}`],
              env: { TERM: 'dumb' },
              cols: 120,
              rows: 40,
              onData: stream.onData,
            })
            launches.set(name, settled(opening))
            terminal = await opening
          } catch (error) {
            if (isConnectionLost(error)) throw error
            active.launch.started.reject(error)
            await remove()
            return
          } finally {
            launches.delete(name)
          }
        } else {
          const found = await find()
          if (!found) {
            await report(null, await stream.tail())
            await remove()
            return
          }
          terminal = await attachTerminal(connection, {
            scope,
            id: found.id,
            from: stream.from,
            onData: stream.onData,
          })
        }
        active.terminal = terminal
        signal.throwIfAborted()
        if (!(await record(terminal.pid))) active.closing = true
        if (active.closing) continue
        active.launch?.started.resolve(terminal.pid)
        active.launch = undefined
        retry = 1000
        const code = await terminal.exited
        if (!active.closing && !signal.aborted) await report(code, await stream.tail())
      } catch (error) {
        if (signal.aborted) return
        if (active.closing && active.terminal) continue
        if (active.launch) {
          active.launch.started.reject(
            new Error(
              `SSH background start is uncertain: ${String(error)}. Do not retry; Ultimate will check the remote job.`,
            ),
          )
          active.launch = undefined
        }
        if (retry === 1000)
          host.notice(
            `Reconnecting SSH background job ${name} for #${conversation}: ${String(error)}`,
          )
        await pace(retry, signal)
        retry = Math.min(30000, retry * 2)
      } finally {
        active.terminal?.detach()
        active.terminal = undefined
      }
    }
  }

  function track(
    signal: AbortSignal,
    scope: string,
    name: string,
    job: Job,
    env: RemoteExecutionEnv,
    launch?: Launch,
  ) {
    const active: Attachment = { closing: job.closing, launch }
    attachments.set(name, active)
    rebuiltOnOpen(
      'every open finds outstanding SSH terminals by their recorded scope and tag',
      follow(signal, scope, name, job, env, active)
        .catch((error: unknown) => {
          active.launch?.started.reject(error)
          if (!signal.aborted)
            host.notice(`Reopen SSH target ${job.route} to recover ${name}: ${String(error)}`)
        })
        .finally(() => {
          if (attachments.get(name) === active) attachments.delete(name)
        }),
    )
  }

  host.onOpen(async (lifetime) => {
    const controller = new AbortController()
    const harness = host.harness()
    await harness.commit((tx) => tx.doc(RemoteJobs, root), context)
    const watch = (await harness.watchDoc(RemoteJobs, root, context))!
    lifetime.defer(async () => {
      opened = undefined
      controller.abort()
      for (const active of attachments.values()) {
        active.launch?.started.reject(
          new Error('SSH connection reloading. Check the remote job before rerunning.'),
        )
        active.terminal?.detach()
      }
      attachments.clear()
      await watch.stop()
    })
    opened = controller.signal
    for (const [name, job] of Object.entries(watch.value.jobs)) {
      const env = resolve(job.route)
      if (env) track(opened, watch.value.scope, name, job, env)
      else
        host.notice(
          `Restore SSH target ${job.route} to reconnect or close background job ${name} for #${job.conversation}.`,
        )
    }
    watch.start(async (call) => {
      if (call.kind !== 'value') return
      for (const [name, active] of attachments) {
        if (!call.value.jobs[name]?.closing) continue
        active.closing = true
        active.terminal?.detach()
      }
    })
  })

  async function start(
    env: RemoteExecutionEnv,
    conversation: ConversationId,
    command: string,
    server: boolean,
    signal?: AbortSignal,
  ) {
    const life = opened
    if (!life || !resolve(env.id))
      throw new Error('Restore the SSH target before starting a background command.')
    await env.connection.info(signal)
    await mkdir(directory, { recursive: true })
    const name = `ssh-${randomUUID()}`
    const job = { route: env.id, conversation, command, server }
    writeFileSync(logOf(name), '', { flag: 'wx', mode: 0o600 })
    const scope = await host.harness().commit(async (tx) => {
      life.throwIfAborted()
      signal?.throwIfAborted()
      if (await concluded(tx, conversation)) throw new Error(stopped)
      const state = await tx.doc(RemoteJobs, root)
      state.scope ||= randomUUID()
      state.jobs[name] = job
      return state.scope
    }, context)
    life.throwIfAborted()
    const started = Promise.withResolvers<number>()
    track(life, scope, name, job, env, { started, signal })
    const pgid = await started.promise
    return `Started in the background as remote process group ${pgid}.\nOutput (Ultimate host only): ${logOf(name)}\nStop it on the remote machine with: kill -- -${pgid}\nDo not poll it: end your turn, its exit wakes you.`
  }
  return { start }
}
