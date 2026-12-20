import { isSshRoute, sshRoot } from '../../lib/ssh-route.shared.ts'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import type { ExecutionEnv } from '@earendil-works/pi-durable/env'
import { posix } from 'node:path'
import { workSpawn } from '../../lib/cgroup.ts'
import { gitWith } from '../../lib/git.ts'
import { spawnGroup } from '../../lib/process-group.ts'
import { execFile, spawn } from '../../lib/spawn.ts'
import type { ExecProtocol, ExecService, ExecTarget, ExecTargets } from './api.ts'

export const localTarget: ExecTarget = {
  protocol: 'local',
  id: 'local',
  root: '/',
  files: 'shared',
  config: null,
}

const under = (cwd: string, root: string) =>
  cwd === root || cwd.startsWith(root.endsWith('/') ? root : `${root}/`)

export const localProtocol: ExecProtocol = {
  run: (_target, cwd, file, args, options) => execFile(file, args, { ...options, cwd }),
  start: (_target, cwd, file, args, options = {}) => spawnGroup(file, args, { ...options, cwd }),
  env: (_target, cwd): ExecutionEnv => new NodeExecutionEnv({ cwd, spawn: workSpawn(spawn) }),
  describe: () => 'local Node',
}

export function createExec(
  local: ExecProtocol,
  routed: () => ExecTargets | undefined,
  owned = new Map<string, string>(),
): ExecService {
  const resolve = (cwd: string) => {
    const targets = routed()?.targets() ?? []
    for (const target of targets) owned.set(target.root, target.id)
    if (under(cwd, sshRoot) || under(posix.normalize(cwd), sshRoot)) {
      const remote = targets.find(
        ({ files, root }) => files === 'remote' && isSshRoute(root) && under(cwd, root),
      )
      if (remote && (cwd === remote.root || (posix.resolve(cwd) === cwd && !/\p{Cc}/u.test(cwd))))
        return remote
      throw new Error(
        `Remote SSH location ${cwd} is unavailable. Enable ssh-exec and restore the original target in ~/.ultimate/settings.json.`,
      )
    }
    const root = [...owned.keys()]
      .filter((owner) => under(cwd, owner))
      .reduce<string | undefined>(
        (best, owner) => (best && best.length >= owner.length ? best : owner),
        undefined,
      )
    if (root === undefined) return localTarget
    const found = targets.find((target) => target.root === root)
    if (found) return found
    throw new Error(
      `Exec target ${owned.get(root)} for ${cwd} (root ${root}) is no longer configured, and its directories never fall back to this machine. Restore the target in ~/.ultimate/settings.json, or restart Ultimate to run ${root} here.`,
    )
  }
  const route = (cwd: string): [ExecProtocol, ExecTarget] => {
    const target = resolve(cwd)
    return [target === localTarget ? local : routed()!, target]
  }
  const run: ExecService['run'] = (cwd, file, args, options) => {
    const [protocol, target] = route(cwd)
    return protocol.run(target, cwd, file, args, options)
  }
  return {
    resolve,
    run,
    start(cwd, file, args, options) {
      const [protocol, target] = route(cwd)
      return protocol.start(target, cwd, file, args, options)
    },
    git: gitWith((file, args, { cwd, ...options }) => run(cwd, file, args, options)),
    env(cwd) {
      const [protocol, target] = route(cwd)
      return protocol.env(target, cwd)
    },
    describe(cwd) {
      const [protocol, target] = route(cwd)
      const { id, root } = target
      return { protocol: target.protocol, id, root, description: protocol.describe(target) }
    },
  }
}
