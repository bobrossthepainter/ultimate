import { sshRoot } from '../../lib/ssh-route.shared.ts'
import { BACKGROUND_CONTEXT, withAbortSignal } from '@earendil-works/chord/context'
import {
  acceptHostKey,
  detectPlatform,
  HostKeyChangedError,
  HostKeyUnknownError,
  RemoteExecutionEnv,
  scanHostKey,
  sshConnection,
  type SshTarget,
} from '@earendil-works/pi-env'
import { hash, randomUUID } from 'node:crypto'
import { link, lstat, rm } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'
import type { ExecTarget, ExecTargets } from '../exec/api.ts'
import type { Location } from './refs.ts'
import { address, type RemoteTarget } from './ssh.ts'

const digest = (...parts: (string | number)[]) => hash('sha256', JSON.stringify(parts)).slice(0, 32)

const under = (path: string, root: string) =>
  path === root || path.startsWith(posix.join(root, '/'))

async function verify(ssh: SshTarget, signal: AbortSignal | undefined, trust?: string) {
  const { knownHostsFile, host } = ssh
  const pinned = await lstat(knownHostsFile).catch(ignoring(isMissing))
  signal?.throwIfAborted()
  if (pinned) {
    try {
      await detectPlatform(ssh, signal)
    } catch (error) {
      if (!(error instanceof HostKeyChangedError || error instanceof HostKeyUnknownError))
        throw error
      throw new Error(
        `Host key changed or invalid for ${host}. Verify the machine and its pin in ${knownHostsFile} before reconnecting.`,
        { cause: error },
      )
    }
    return undefined
  }
  const { lines, fingerprints } = await scanHostKey({ ...ssh, identityFile: 'none' }).catch(
    (error: Error) => {
      throw new Error(
        `${error.message}. Check that SSH is reachable at ${host}:${ssh.port} and ssh-keygen is installed.`,
        { cause: error },
      )
    },
  )
  signal?.throwIfAborted()
  const fingerprint = fingerprints[0]?.split(/\s+/)[1]
  if (lines.length !== 1 || fingerprints.length !== 1 || !fingerprint?.startsWith('SHA256:'))
    throw new Error(
      `Could not verify a single SHA256 host key for ${host}. Check ssh-keygen and the server's host key.`,
    )
  if (trust === undefined) return { fingerprint }
  if (trust !== fingerprint)
    throw new Error(`Host key changed for ${host}. Verify the fingerprint before reconnecting.`)

  const temporary = `${knownHostsFile}.${randomUUID()}`
  try {
    await acceptHostKey({ ...ssh, knownHostsFile: temporary }, lines)
    signal?.throwIfAborted()
    await link(temporary, knownHostsFile)
  } finally {
    await rm(temporary, { force: true })
  }
  return undefined
}

function refuse(): never {
  throw new Error(
    'This command requires a shared filesystem; use remote bash in the SSH conversation instead.',
  )
}

export function remoteLocations(userHome: string, targets: RemoteTarget[]) {
  const install = randomUUID()
  const entries = targets.map((target) => {
    const { id, root, user, host, port, identityFile } = target
    const machine = digest(host.toLowerCase(), port)
    const prefix = `${sshRoot}/${id}/${digest(user, host, port, root)}`
    const route = prefix + root
    const ssh: SshTarget = {
      host,
      user,
      port,
      identityFile,
      configFile: '/dev/null',
      identityAgent: 'none',
      hostKeyAlias: `ultimate-${machine}`,
      knownHostsFile: join(userHome, '.ultimate/ssh', `${machine}.known_hosts`),
    }
    const { connection } = sshConnection(ssh)
    const env = new RemoteExecutionEnv({ id: route, cwd: root, connection })
    const location: Location = { id, root, address: address(target) }
    const routed: ExecTarget = {
      id,
      root: route,
      files: 'remote',
      protocol: 'ssh',
      config: { install },
    }
    return { env, location, routed, ssh, prefix }
  })
  function byRoute(route: string) {
    return entries.find(
      ({ routed }) =>
        route === routed.root ||
        (under(route, routed.root) && posix.resolve(route) === route && !/\p{Cc}/u.test(route)),
    )
  }
  function resolve(route: string) {
    const entry = byRoute(route)
    if (!entry || entry.env.id === route) return entry?.env
    return new RemoteExecutionEnv({
      id: route,
      cwd: route.slice(entry.prefix.length),
      connection: entry.env.connection,
    })
  }
  const routed = entries.map((entry) => entry.routed)
  const protocol: ExecTargets = {
    targets: () => routed,
    run: async () => refuse(),
    start: refuse,
    env: (_target, cwd) => resolve(cwd)!,
    describe: (target) => byRoute(target.root)!.location.address,
  }
  return {
    protocol,
    locations: entries.map((entry) => entry.location),
    resolve,
    async open(
      location: string,
      signal: AbortSignal | undefined,
      trust?: string,
      folder?: string,
    ): Promise<{ route: string } | { fingerprint: string }> {
      const entry = byRoute(location) ?? entries.find((item) => item.location.id === location)
      if (!entry)
        throw new Error(
          'Choose a configured SSH location or restore it in ~/.ultimate/settings.json.',
        )
      const { env, ssh, prefix } = entry
      const root = entry.location.root
      const requested =
        folder ?? (location === entry.location.id ? root : location.slice(prefix.length))
      const cwd = posix.resolve(root, requested)
      const outside = () => new Error(`Choose a folder inside ${root} without control characters.`)
      if (/\p{Cc}/u.test(requested) || !under(cwd, root)) throw outside()
      const confirmation = await verify(ssh, signal, trust)
      if (confirmation) return confirmation
      const context = signal ? withAbortSignal(signal, BACKGROUND_CONTEXT) : BACKGROUND_CONTEXT
      const failed = (reason: string) =>
        new Error(
          `Cannot open ${cwd} on ${entry.location.address}: ${reason}. Check SSH access and choose an existing readable directory.`,
        )
      const canonical = async (path: string) => {
        const result = await env.canonicalPath(path, context)
        signal?.throwIfAborted()
        if (!result.ok) throw failed(result.error.message)
        if (/\p{Cc}/u.test(result.value)) throw outside()
        return result.value
      }
      const realRoot = await canonical(root)
      if (cwd !== root && !under(await canonical(cwd), realRoot)) throw outside()
      const check = await env.exec(['sh', '-c', 'test -r . && test -x .'], { cwd }, context)
      signal?.throwIfAborted()
      if (!check.ok || check.value.exitCode !== 0)
        throw failed(check.ok ? 'permission denied' : check.error.message)
      return { route: prefix + cwd }
    },
    async close() {
      await Promise.all(entries.map(({ env }) => env.connection.close()))
    },
  }
}
