import { isSshRoute } from '../../lib/ssh-route.shared.ts'
import {
  AgentDoc,
  configure,
  defineExtension,
  defineTool,
  section,
} from '@earendil-works/pi-durable'
import { getOrThrow } from '@earendil-works/pi-durable/env'
import { obj, opt, str } from '@earendil-works/pi-schema'
import { BACKGROUND_CONTEXT as context, withAbortSignal } from '@earendil-works/chord/context'
import { hostDefault } from '../../lib/agents.ts'
import { implementAction } from '../../lib/actions.ts'
import { readOnly } from '../../lib/replay.ts'
import { RemoteJobs, remoteJobs } from './jobs.ts'
import { remoteLocations } from './remote.ts'
import { LocationsAction, OpenAction } from './refs.ts'
import { inProcess, overshadowed, rebuiltOnOpen, retriedLater } from '../../lib/errors.shared.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Exec, Protocol, RemoteSessions } from '../exec/api.ts'
import type { ExecTarget } from '../exec/api.ts'
import { SshExecApi } from './api.ts'
import type { TargetStatus } from './api.ts'
import { address, probe, release, sshProtocol, targetsOf } from './ssh.ts'
import type { Target } from './ssh.ts'

export const reloadOnSettings = true

const socketsKey = Symbol.for('ultimate.ssh-exec.sockets')

function socketsDir() {
  const state = globalThis as unknown as Record<symbol, string | undefined>
  if (!state[socketsKey]) {
    const dir = mkdtempSync('/tmp/ultimate-ssh-')
    process.once('exit', () => rmSync(dir, { recursive: true, force: true }))
    state[socketsKey] = dir
  }
  return state[socketsKey]
}

export default async function sshExec(host: ExtensionHost) {
  const all = targetsOf((await readSettings(userSettingsPath(host.userHome)))['ssh-exec'])
  const targets = all.filter((target) => target.files === 'shared')
  const remote = remoteLocations(
    host.userHome,
    all.filter((target) => target.files === 'remote'),
  )
  const jobs = remoteJobs(host, remote.resolve)
  host.onClose(() => remote.close())
  const sockets = socketsDir()
  const statuses = new Map<string, TargetStatus>(
    targets.map((target) => [
      target.id,
      { id: target.id, root: target.root, address: address(target), state: 'unchecked' },
    ]),
  )
  const checking = new Map<string, Promise<string | undefined>>()
  const check = (target: Target) => {
    const running = checking.get(target.id)
    if (running) return running
    const next = probe(target, sockets).then((error) => {
      statuses.set(target.id, {
        ...statuses.get(target.id)!,
        state: error ? 'unreachable' : 'ready',
        ...(error ? { error } : {}),
      })
      checking.delete(target.id)
      return error
    })
    checking.set(target.id, next)
    return next
  }
  const ready = (target: Target) => {
    const { error: _, ...status } = statuses.get(target.id)!
    statuses.set(target.id, { ...status, state: 'ready' })
  }
  const protocol = sshProtocol(sockets, (target, code) => {
    if (code === 255)
      inProcess(
        'a reachability check only updates this process status',
        check(target).catch(retriedLater),
      )
    else if (code !== null) ready(target)
  })
  const routed: ExecTarget[] = targets.map((target) => ({
    protocol: 'ssh',
    id: target.id,
    root: target.root,
    files: 'shared',
    config: target,
  }))
  host.implement(Protocol, {
    targets: () => [...routed, ...remote.protocol.targets()],
    describe: (target) => (target.files === 'remote' ? remote.protocol : protocol).describe(target),
    start: (target, ...rest) =>
      (target.files === 'remote' ? remote.protocol : protocol).start(target, ...rest),
    env: (target, cwd) => (target.files === 'remote' ? remote.protocol : protocol).env(target, cwd),
    run: async (target, ...rest) => {
      if (target.files === 'remote') return remote.protocol.run(target, ...rest)
      try {
        return await protocol.run(target, ...rest)
      } catch (error) {
        if ((error as { code?: unknown }).code !== 255) throw error
        const config = target.config as Target
        const reason = await check(config)
        if (!reason) throw error
        throw Object.assign(
          new Error(`ssh-exec target ${config.id} (${address(config)}) is unreachable: ${reason}`, {
            cause: error,
          }),
          {
            code: 255,
            stdout: (error as { stdout?: string }).stdout,
            stderr: (error as { stderr?: string }).stderr,
          },
        )
      }
    },
  })
  host.implement(SshExecApi, {
    status: () => [...statuses.values()],
    locations: () => remote.locations,
    open: (...args) => remote.open(...args),
  })
  for (const target of targets)
    rebuiltOnOpen('every load checks each target again', check(target).catch(retriedLater))
  host.onClose(async () => {
    await Promise.all(targets.map((target) => release(target, sockets).catch(overshadowed)))
  })
  host.implement(RemoteSessions, {
    async select(location, child, signal) {
      const separator = isSshRoute(location) ? -1 : location.indexOf(':')
      const id = separator < 0 ? location : location.slice(0, separator)
      const folder = separator < 0 ? undefined : location.slice(separator + 1)
      if (folder === '')
        throw new Error('Name the SSH folder after the colon or use just the location id.')
      const result = await remote.open(id, signal, undefined, folder)
      if ('fingerprint' in result)
        throw new Error(
          `The person must verify this host first. Ask them to choose ${id} in New remote conversation and verify its SSH fingerprint, then retry.`,
        )
      return remoteAgent(result.route, child)
    },
    async start(route, conversation, command, server, signal) {
      const env = remote.resolve(route)
      if (!env)
        throw new Error(
          'This SSH location has changed. Restore it in user settings before starting a job.',
        )
      return jobs.start(env, conversation, command, server, signal)
    },
  })
  return defineExtension({
    name: 'ssh-exec',
    tools: [
      defineTool({
        name: 'listFiles',
        deferred: true,
        description:
          'List files recursively on the SSH target, respecting gitignore. Defaults to the working folder.',
        parameters: obj({ path: opt(str()) }),
        ...readOnly,
        async execute({ path }, api, ctx) {
          if (!api.env?.listFiles || !isSshRoute(api.env.id))
            throw new Error('Use listFiles in an SSH conversation, or run find in bash.')
          const { entries, truncated } = getOrThrow(
            await api.env.listFiles(path ?? '.', { maxEntries: 1000, maxBytes: 32000 }, ctx),
          )
          const lines = entries.map((entry) => entry.path + (entry.kind === 'directory' ? '/' : ''))
          if (truncated) lines.push('Listing truncated. List a subdirectory for more.')
          return { output: [{ type: 'text', text: lines.join('\n') || '(empty)' }] }
        },
      }),
    ],
    sections: [
      section('remote', async ({ agent, env }, ctx) => {
        const has = (name: string) => agent.tools.some((tool) => tool.name === name)
        if (env && isSshRoute(env.id)) {
          const instructions = await env.readTextFile('AGENTS.md', ctx)
          if (!instructions.ok && instructions.error.code !== 'not_found') throw instructions.error
          return [
            `You are Ultimate working on SSH ${env.id.split('/')[2]}, folder ${env.cwd}. All file tools and bash operate there, directly, without a separate checkout. The conversation and model credentials stay on the host.`,
            'Use bash for Git, builds and tests (pass testReason for tests), and curl on the target for its localhost. Background bash uses a kept terminal: it survives SSH and Ultimate restarts, merges streams and sends completion here. Use server:true only for services. Never restart a job just because SSH disconnected. No workspace isolation, Diff, landing, previews, local browser, live reviews, secret transfer or host attachments. Use a local conversation for those.',
            has('subagent')
              ? 'Omit remote to have a subagent inherit this exact folder. Give each a self-contained task. Do not have two agents edit the same files.'
              : '',
            instructions.ok
              ? `<project_instructions path="AGENTS.md">\n${instructions.value}\n</project_instructions>`
              : '',
          ]
            .filter(Boolean)
            .join('\n')
        }
        if (!remote.locations.length || (!has('branch') && !has('subagent'))) return undefined
        return `SSH locations (id, folder): ${remote.locations.map((item) => item.id + ' ' + item.root).join(', ')}. When the request names one or clearly requires it, use ${has('branch') ? 'branch' : 'subagent start'} with remote set to its id. For a requested subfolder use remote "id:folder" (e.g. "${remote.locations[0].id}:services/api"); paths start at the configured root. Do not run local commands for remote work. If the location is unclear, ask. A remote assignment edits directly; no worktree or landing. Never approve a host key yourself.`
      }),
    ],
  })
}

export const docs = [RemoteJobs]

function remoteAgent(cwd: string, child: boolean) {
  return {
    cwd,
    extensions: ['coding-tools', 'tester', 'messages', 'conversations', 'subagents', 'ssh-exec'],
    tools: ['read', 'write', 'edit', 'bash', 'listFiles', 'test', ...(child ? [] : ['subagent'])],
    modelTools: { add: ['listFiles'] },
  }
}

export const actions = {
  locations: implementAction(LocationsAction, (_args, { host }) =>
    host.need(SshExecApi).locations(),
  ),
  open: implementAction(OpenAction, async (args, action) => {
    const { host, by, signal } = action
    if (!args || typeof args !== 'object' || Array.isArray(args) || typeof args.id !== 'string')
      throw new Error('Choose a configured SSH location.')
    const { id, folder, browse, fingerprint } = args
    if (folder !== undefined && (typeof folder !== 'string' || !folder))
      throw new Error('Choose an existing folder on the SSH target.')
    if (browse !== undefined && typeof browse !== 'boolean')
      throw new Error('Set browse to true to list a remote folder.')
    if (fingerprint !== undefined && (typeof fingerprint !== 'string' || by.source !== 'person'))
      throw new Error('Only a person can trust an SSH fingerprint.')
    const ssh = host.need(SshExecApi)
    const target = ssh.locations().find((item) => item.id === id)
    if (!target) throw new Error('Choose a configured SSH location.')
    const result = await ssh.open(id, signal, fingerprint, folder)
    if ('fingerprint' in result) return result
    if (browse) {
      const env = host.need(Exec).env(result.route)
      const entries = getOrThrow(await env.listDir('.', withAbortSignal(signal, context)))
      const children = entries
        .filter((entry) => entry.kind === 'directory' && !/\p{Cc}/u.test(entry.name))
        .map((entry) => entry.name)
        .toSorted()
      return { root: target.root, folder: env.cwd, children }
    }
    const agent = await hostDefault(host)
    signal.throwIfAborted()
    const conversation = await host.harness().commit(async (tx) => {
      const created = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      await configure(tx, created.id, agent)
      Object.assign(await tx.doc(AgentDoc, created.id), remoteAgent(result.route, false))
      ;(await tx.doc(host.metadata, created.id)).title = `SSH · ${id}`
      await action.uiChanged(tx, { key: 'ssh-exec.open', value: created.id })
      return created.id
    }, context)
    host.harness().resume()
    return { conversation }
  }),
}
