import { realpath } from 'node:fs/promises'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import { obj } from '@earendil-works/pi-schema'
import type { ExecutionEnv } from '@earendil-works/pi-durable/env'
import { expect, it } from 'vitest'
import type { ExtensionHost } from '../server/extensions.ts'
import exec, { actions } from '../extensions/exec/server.ts'
import { actionExec } from '../server/actions.ts'
import type { ActionContext } from '../server/actions.ts'
import { prepareHarness } from '../server/harness.ts'
import type { Execution } from '../server/harness.ts'
import { Exec, Protocol } from '../extensions/exec/api.ts'
import { createExec, localProtocol } from '../extensions/exec/exec.ts'
import type { ExecTarget, ExecTargets } from '../extensions/exec/api.ts'
import type { Group } from '../lib/process-group.ts'
import { exec as hostExec } from '../lib/exec.ts'
import { apis, removeTemp, temp, until } from './helpers.ts'

const target = (id: string, root: string): ExecTarget => ({
  protocol: 'fake',
  id,
  root,
  files: 'shared',
  config: null,
})

/** The exec extension on a hand-built host, with the execution it hands the harness. */
function load(protocol?: ExecTargets) {
  const host = apis()
  if (protocol) host.implement(Protocol, protocol)
  let execution: Execution | undefined
  exec({
    ...host,
    resource: <T>(_key: string, create: () => T) => create(),
    execution: (next: Execution) => {
      execution = next
    },
  } as unknown as ExtensionHost)
  return {
    service: host.provided.get(Exec.name) as typeof Exec.service & object,
    build: execution!.env,
    run: execution!.run,
  }
}

it('routes a directory to the target with the longest root containing it, else runs it locally', () => {
  const targets = [
    target('outer', '/work'),
    target('inner', '/work/app'),
    target('root', '/work/a'),
  ]
  const { service } = load({ targets: () => targets } as unknown as ExecTargets)
  expect(service.resolve('/work/app/src').id).toBe('inner')
  expect(service.resolve('/work/app').id).toBe('inner')
  expect(service.resolve('/work/apple').id).toBe('outer')
  expect(service.resolve('/work').id).toBe('outer')
  expect(service.resolve('/elsewhere').protocol).toBe('local')
  expect(load().service.resolve('/work/app').protocol).toBe('local')
})

it('hands run, start, git and env under a registered root to its protocol; the rest and host-local callers run here', async () => {
  const local = await realpath(await temp('ultimate-exec-'))
  const calls: unknown[][] = []
  const group = {} as Group
  const env = {} as ExecutionEnv
  const { service, build } = load({
    targets: () => [target('box', '/box')],
    run: async (to, cwd, file, args) => {
      calls.push(['run', to.id, cwd, file, args])
      return { stdout: ' remote \n', stderr: '' }
    },
    start: (to, cwd, file, args) => {
      calls.push(['start', to.id, cwd, file, args])
      return group
    },
    env: (to, cwd) => {
      calls.push(['env', to.id, cwd])
      return env
    },
    describe: () => 'box',
  })
  expect(await service.run('/box/app', 'make', ['test'])).toEqual({
    stdout: ' remote \n',
    stderr: '',
  })
  expect(service.start('/box/app', 'pnpm', ['dev'])).toBe(group)
  expect(await service.git('/box/app', 'status')).toBe('remote')
  expect(build('/box/app')).toBe(env)
  expect(calls).toEqual([
    ['run', 'box', '/box/app', 'make', ['test']],
    ['start', 'box', '/box/app', 'pnpm', ['dev']],
    ['run', 'box', '/box/app', 'git', ['status']],
    ['env', 'box', '/box/app'],
  ])
  calls.length = 0
  expect((await service.run(local, 'pwd', [])).stdout.trim()).toBe(local)
  expect(build(local).cwd).toBe(local)
  // lib/exec.ts stays host-local: a cwd the protocol owns does not reach it.
  await expect(hostExec('pwd', [], { cwd: '/box/app' })).rejects.toThrow('ENOENT')
  expect(calls).toEqual([])
})

it("runs an extension action's exec where its directory lives, with the action limits", async () => {
  const calls: unknown[][] = []
  const { run } = load({
    targets: () => [target('box', '/box')],
    run: async (
      to: ExecTarget,
      cwd: string,
      file: string,
      args: readonly string[],
      options: unknown,
    ) => {
      calls.push([to.id, cwd, file, args, options])
      return { stdout: 'box-host\n', stderr: '' }
    },
  } as unknown as ExecTargets)
  const signal = new AbortController().signal
  const ctxExec = actionExec(run, '/box/app', signal)
  expect((await ctxExec('hostname', [], { timeout: 90_000 })).stdout).toBe('box-host\n')
  expect(calls).toEqual([
    [
      'box',
      '/box/app',
      'hostname',
      [],
      { signal, timeout: 30000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 },
    ],
  ])
})

it('describes where a directory runs through its protocol, and the target action answers the UI with it', () => {
  const { service } = load({
    targets: () => [target('box', '/box')],
    describe: (to: ExecTarget) => `fake ${to.id}`,
  } as unknown as ExecTargets)
  expect(service.describe('/box/app')).toEqual({
    protocol: 'fake',
    id: 'box',
    root: '/box',
    description: 'fake box',
  })
  expect(service.describe('/elsewhere')).toEqual({
    protocol: 'local',
    id: 'local',
    root: '/',
    description: 'local Node',
  })
  const host = { need: () => service } as unknown as ActionContext['host']
  expect(actions.target({ cwd: '/box' }, { host } as ActionContext)).toMatchObject({
    id: 'box',
  })
  expect(() => actions.target({ cwd: 'box' }, { host } as ActionContext)).toThrow('Expected')
})

it('routes a reconfigured root to its new target and refuses a removed one instead of running it here', () => {
  let targets = [target('box', '/box')]
  const owned = new Map<string, string>()
  const routed = () => ({ targets: () => targets }) as unknown as ExecTargets
  const service = createExec(localProtocol, routed, owned)
  expect(service.resolve('/box/app').id).toBe('box')
  targets = [target('box2', '/box')]
  expect(service.resolve('/box/app').id).toBe('box2')
  targets = []
  expect(() => service.resolve('/box/app')).toThrow(
    'Exec target box2 for /box/app (root /box) is no longer configured',
  )
  expect(() => createExec(localProtocol, () => undefined, owned).run('/box', 'true', [])).toThrow(
    'Restore the target',
  )
  expect(service.resolve('/elsewhere').protocol).toBe('local')
})

it('never gives a stale SSH route to a local, shared or broader target, even on a fresh process', () => {
  const root = '/.ultimate-ssh/box/endpoint/srv'
  const stale = '/.ultimate-ssh/box/old-endpoint/srv/project'
  expect(() => load().service.env(stale)).toThrow('restore')
  const { service } = load({
    ...localProtocol,
    targets: () => [
      target('shared', '/'),
      target('exact', stale),
      { ...target('box', root), files: 'remote' },
    ],
  })
  for (const route of [stale, `${root}-old`, `${root}/../gone`, `${root}//project`])
    expect(() => service.resolve(route)).toThrow('restore')
  expect(service.resolve(root).id).toBe('box')
  expect(service.resolve(`${root}/project`).id).toBe('box')
  expect(service.resolve('/srv/project').id).toBe('shared')
})

it("rebuilds a directory's environment when the target owning it changes", async () => {
  const home = await temp()
  const prepared = await prepareHarness({
    ultimateRoot: home,
    userHome: home,
    home,
    faux: fauxProvider(),
  })
  const seen: unknown[] = []
  prepared.registry.install(
    defineExtension({
      name: 'where',
      tools: [
        defineTool({
          name: 'where',
          description: 'Names its environment',
          parameters: obj({}),
          execute: async (_args, api) => {
            seen.push(api.env)
            return { output: [{ type: 'text', text: 'here' }] }
          },
        }),
      ],
    }),
  )
  let current = 'one'
  prepared.execution({
    where: () => current,
    env: () => ({ target: current, cleanup: async () => {} }) as unknown as ExecutionEnv,
    run: async () => ({ stdout: '', stderr: '' }),
  })
  const call = () => [
    fauxAssistantMessage([fauxToolCall('where', {})], { stopReason: 'toolUse' }),
    fauxAssistantMessage('done'),
  ]
  prepared.faux!.setResponses([...call(), ...call()])
  const f = await prepared.open()
  try {
    await f.root.submit({ type: 'input', content: 'first' }, context)
    await until(() => seen.length === 1)
    current = 'two'
    await f.root.submit({ type: 'input', content: 'second' }, context)
    await until(() => seen.length === 2)
    expect(seen).toMatchObject([{ target: 'one' }, { target: 'two' }])
  } finally {
    await f.close()
    await removeTemp(home)
  }
})
