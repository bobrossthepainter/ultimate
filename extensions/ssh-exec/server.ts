import { inProcess, overshadowed, rebuiltOnOpen, retriedLater } from '../../lib/errors.shared.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Protocol, RemoteSessions } from '../exec/api.ts'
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
  const targets = targetsOf(
    (await readSettings(userSettingsPath(host.userHome)))['ssh-exec'],
  ).filter((target) => target.files === 'shared')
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
    ...protocol,
    targets: () => routed,
    run: async (target, ...rest) => {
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
  host.implement(SshExecApi, { status: () => [...statuses.values()] })
  for (const target of targets)
    rebuiltOnOpen('every load checks each target again', check(target).catch(retriedLater))
  host.onClose(async () => {
    await Promise.all(targets.map((target) => release(target, sockets).catch(overshadowed)))
  })
  host.implement(RemoteSessions, {
    select: async (location, child) => previewAgent(location, child),
  })
  return defineExtension({
    name: 'ssh-exec',
    sections: [
      section('remote', ({ agent }) => {
        const here = sample.find((item) => agent.cwd === route(item))
        const has = (name: string) => agent.tools.some((tool) => tool.name === name)
        if (here)
          return `UI preview only: you are assigned to SSH ${here.id} ${here.root}. No real files, commands or SSH connection exist yet. Report your assignment, never invent a result. ${has('subagent') ? 'Delegate via subagent start with remote set to the location id if requested.' : ''}`
        if (!has('branch') && !has('subagent')) return undefined
        return `SSH locations (id, folder): ${sample.map((item) => item.id + ' ' + item.root).join(', ')}. UI preview only; no real commands. When the request names one or clearly requires it, use ${has('branch') ? 'branch with remote set to the location id' : 'subagent start with remote set to the location id'}; do not run local commands for remote work. If the location is unclear, ask. A remote assignment edits directly; no worktree.`
      }),
    ],
  })
}

import { AgentDoc, configure, defineExtension, section } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import type { ActionContext } from '../../server/actions.ts'
import { hostDefault } from '../../lib/agents.ts'

const sample = [
  { id: 'build-box', root: '/srv/app', address: 'dev@build.example.org:22' },
  { id: 'dev-container', root: '/workspace', address: 'dev@localhost:2222' },
  { id: 'staging', root: '/srv/app', address: 'dev@staging.example.org:22' },
]
const route = (item: (typeof sample)[number]) => `/.ultimate-ssh/${item.id}/preview${item.root}`
function previewAgent(location: string, child: boolean) {
  const item = sample.find((row) => row.id === location || route(row) === location)
  if (!item) throw new Error('Choose a configured location')
  return {
    cwd: route(item),
    extensions: ['messages', 'conversations', 'subagents', 'ssh-exec'],
    tools: child ? [] : ['subagent'],
  }
}
export const actions = {
  locations: () => sample,
  async open(args: unknown, { host }: ActionContext) {
    const { id, fingerprint } = args as { id: string; fingerprint?: string }
    const item = sample.find((entry) => entry.id === id)
    if (!item) throw new Error('Choose a location')
    if (id === 'staging') throw new Error('Host key changed. Verify the key before reconnecting.')
    if (id === 'build-box' && !fingerprint)
      return { fingerprint: 'SHA256:PzX7cB93L/bKLznOD3SwCay6XIDa3kAqCFm2n09RMOs' }
    const agent = await hostDefault(host)
    const conversation = await host.harness().commit(async (tx) => {
      const created = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      await configure(tx, created.id, agent)
      Object.assign(await tx.doc(AgentDoc, created.id), previewAgent(id, false))
      ;(await tx.doc(host.metadata, created.id)).title = `${id} · Preview only`
      return created.id
    }, context)
    host.harness().resume()
    return { conversation }
  },
}
