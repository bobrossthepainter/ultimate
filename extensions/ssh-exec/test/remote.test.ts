import { RemoteExecutionEnv } from '@earendil-works/pi-env'
import { expect, it } from 'vitest'
import { createExec, localProtocol } from '../../exec/exec.ts'
import { remoteLocations } from '../remote.ts'
import { targetsOf, type RemoteTarget } from '../ssh.ts'

const box: RemoteTarget = {
  files: 'remote',
  id: 'build-box',
  root: '/srv/my app',
  user: 'dev',
  host: 'build.example.org',
  port: 22,
  identityFile: '/keys/build',
}

it('takes only named remote locations, not SSH options or a caller-supplied trust store', () => {
  const shared = { ...box, id: 'toolchain', files: 'shared', knownHostsFile: '/keys/hosts' }
  expect(
    targetsOf({ targets: [shared, { ...box, port: undefined, root: `${box.root}/` }] }),
  ).toEqual([shared, box])
  expect(() => targetsOf({ targets: [shared, { ...box, id: shared.id }] })).toThrow('unique')
  for (const [field, value] of Object.entries({
    id: '../box',
    root: '/work/../project',
    host: 'dev@host',
    user: 'dev -A',
    identityFile: 'relative',
    knownHostsFile: '/keys/hosts',
    ssh: '/custom/ssh',
    controlPath: '/socket',
  })) {
    expect(() => targetsOf({ targets: [{ ...box, [field]: value }] })).toThrow(`.${field}`)
  }
})

it('routes only the synthetic conversation cwd to the remote environment, never the real path', async () => {
  const remote = remoteLocations('/home/user', [box])
  const exec = createExec(localProtocol, () => remote.protocol)
  const route = remote.protocol.targets()[0].root
  expect(route).toMatch(/^\/\.ultimate-ssh\/build-box\/[^/]+\/srv\/my app$/)
  const env = exec.env(route)
  expect(env).toBeInstanceOf(RemoteExecutionEnv)
  expect(env).toMatchObject({ id: route, cwd: box.root })
  expect(remote.resolve(route)).toBe(env)
  expect(remote.resolve(box.root)).toBeUndefined()
  expect(exec.resolve(box.root).protocol).toBe('local')
  expect(remote.locations).toEqual([
    { id: box.id, root: box.root, address: 'dev@build.example.org:22' },
  ])
  await expect(exec.run(route, 'pwd', [])).rejects.toThrow('use remote bash')
  expect(() => exec.start(route, 'pwd', [])).toThrow('use remote bash')
  await remote.close()
})

it('renews the harness cache key on reload but preserves the route only for the same endpoint', async () => {
  const before = remoteLocations('/home/user', [box])
  const target = before.protocol.targets()[0]
  const route = `${target.root}/packages/web app`
  await before.close()
  const after = remoteLocations('/home/user', [box])
  const exec = createExec(localProtocol, () => after.protocol)
  const root = after.resolve(target.root)!
  expect(root.cwd).toBe(box.root)
  for (const env of [after.resolve(route), exec.env(route)]) {
    expect(env).toMatchObject({ id: route, cwd: `${box.root}/packages/web app` })
    expect((env as RemoteExecutionEnv).connection).toBe(root.connection)
  }
  expect(JSON.stringify(after.protocol.targets()[0])).not.toEqual(JSON.stringify(target))
  await after.close()
  for (const change of [{ user: 'other' }, { host: 'other' }, { port: 2222 }, { root: '/srv' }]) {
    const changed = remoteLocations('/home/user', [{ ...box, ...change }])
    const fresh = createExec(localProtocol, () => changed.protocol)
    for (const stale of [target.root, route]) {
      expect(changed.resolve(stale)).toBeUndefined()
      expect(() => fresh.env(stale)).toThrow('restore')
      await expect(changed.open(stale, undefined)).rejects.toThrow('restore')
    }
    await changed.close()
  }
})
