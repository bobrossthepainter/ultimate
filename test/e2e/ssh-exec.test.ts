import { execFileSync, spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { connect, createServer } from 'node:net'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT, withAbortSignal } from '@earendil-works/chord/context'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { stopGroup } from '../../lib/process-group.ts'
import { createExec, localProtocol } from '../../extensions/exec/exec.ts'
import {
  type FauxResponseFactory,
  fauxProvider,
  fauxAssistantMessage,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import type { ConversationId } from '@earendil-works/pi-durable'
import { BackgroundEndedEntry } from '../../extensions/coding-tools/refs.ts'
import { Protocol } from '../../extensions/exec/api.ts'
import type { ExecTargets } from '../../extensions/exec/api.ts'
import { SshExecApi } from '../../extensions/ssh-exec/api.ts'
import type { SshExecService } from '../../extensions/ssh-exec/api.ts'
import sshExec from '../../extensions/ssh-exec/server.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { sshArgs, sshProtocol } from '../../extensions/ssh-exec/ssh.ts'
import { startBackground } from '../../extensions/coding-tools/background.ts'
import type { Target } from '../../extensions/ssh-exec/ssh.ts'
import { fauxServer, post, temp, until } from '../helpers.ts'

const sshd = '/usr/sbin/sshd'

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })

const listening = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect(port, '127.0.0.1')
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })

const keygen = (path: string) =>
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', path])

/** Whether a process named `marker` (`exec -a`) still runs on this machine, the sshd's target. */
const running = (marker: string) => {
  try {
    // Anchored: the remote wrapper's own command line contains the marker too.
    execFileSync('pgrep', ['-f', `^${marker} `])
    return true
  } catch {
    // pgrep exits 1 when nothing matches.
    return false
  }
}

// An sshd of the current user on a loopback port stands in for the toolchain container.
describe.skipIf(!existsSync(sshd))('ssh-exec against a local sshd', () => {
  let dir: string
  let daemon: ChildProcess
  let target: Target
  let sockets: string
  let exec: ReturnType<typeof createExec>
  const exits: (number | null)[] = []

  beforeAll(async () => {
    dir = await temp('ultimate-ssh-exec-')
    // Short, as the extension keeps them: the lander's TMPDIR is too deep for a control socket (#7522).
    sockets = await mkdtemp('/tmp/ultimate-ssh-test-')
    await mkdir(join(dir, 'root'))
    keygen(join(dir, 'host'))
    keygen(join(dir, 'client'))
    await writeFile(join(dir, 'authorized'), await readFile(join(dir, 'client.pub')))
    const port = await freePort()
    const config = join(dir, 'sshd_config')
    await writeFile(
      config,
      [
        `ListenAddress 127.0.0.1:${port}`,
        `HostKey ${join(dir, 'host')}`,
        `AuthorizedKeysFile ${join(dir, 'authorized')}`,
        'PidFile none',
        'UsePAM no',
        'PasswordAuthentication no',
        'KbdInteractiveAuthentication no',
        // The temp directory's modes are not sshd's business here.
        'StrictModes no',
        '',
      ].join('\n'),
    )
    const hostKey = (await readFile(join(dir, 'host.pub'), 'utf8')).split(' ').slice(0, 2).join(' ')
    await writeFile(join(dir, 'known_hosts'), `[127.0.0.1]:${port} ${hostKey}\n`)
    daemon = spawn(sshd, ['-D', '-e', '-f', config], { stdio: 'ignore' })
    target = {
      id: 'toolchain',
      root: join(dir, 'root'),
      files: 'shared',
      host: '127.0.0.1',
      port,
      user: execFileSync('id', ['-un'], { encoding: 'utf8' }).trim(),
      identityFile: join(dir, 'client'),
      knownHostsFile: join(dir, 'known_hosts'),
    }
    const protocol = sshProtocol(sockets, (_target, code) => exits.push(code))
    const routed: ExecTargets = {
      ...protocol,
      targets: () => [
        { protocol: 'ssh', id: target.id, root: target.root, files: 'shared', config: target },
      ],
    }
    exec = createExec(localProtocol, () => routed)
    // sshd listens a moment after it starts; then the first run must work, or fail with ssh's reason.
    await until(() => listening(port))
    await exec.run(target.root, 'true', [])
  })

  afterAll(async () => {
    daemon?.kill()
    if (target)
      try {
        execFileSync('ssh', [...sshArgs(target, sockets).slice(0, -2), '-O', 'exit', '--', 'x'], {
          stdio: 'ignore',
        })
      } catch {
        // No shared connection left.
      }
    await rm(sockets, { recursive: true, force: true })
    // The extension's own directory goes at process exit, which a test worker never reaches.
    const loaded = (globalThis as Record<symbol, string | undefined>)[
      Symbol.for('ultimate.ssh-exec.sockets')
    ]
    if (loaded) await rm(loaded, { recursive: true, force: true })
  })

  it('runs a cwd under the root over SSH and one outside it here, with cwd, arguments and variables intact', async () => {
    const under = join(target.root, "it's here")
    await mkdir(under)
    const script = 'printf "%s|" "$PWD" "${SSH_CONNECTION:+ssh}" "$EXTRA" "$@"'
    const args = ['a b', "c'd", '$(id)', '*', '']
    const env = { ...process.env, EXTRA: 'x "y" $z' }
    const remote = await exec.run(under, 'sh', ['-c', script, 'sh', ...args], { env })
    expect(remote.stdout).toBe(`${under}|ssh|x "y" $z|a b|c'd|$(id)|*||`)
    const local = await exec.run(dir, 'sh', ['-c', script, 'sh', 'x'], { env })
    expect(local.stdout).toBe(`${dir}||x "y" $z|x|`)
  })

  it('reports exit codes and output like execFile', async () => {
    const failure = (await exec
      .run(target.root, 'sh', ['-c', 'echo out; echo err >&2; exit 7'])
      .catch((error: unknown) => error)) as { code: number; stdout: string; stderr: string }
    expect(failure).toMatchObject({ code: 7, stdout: 'out\n', stderr: 'err\n' })
  })

  it('kills the remote process group when a run is aborted or times out', async () => {
    const abort = new AbortController()
    const marker = `ssh-exec-abort-${process.pid}`
    const run = exec
      .run(
        target.root,
        'bash',
        ['-c', `(exec -a ${marker}-child sleep 300) & exec -a ${marker} sleep 301`],
        {
          signal: abort.signal,
        },
      )
      .catch((error: unknown) => error)
    await until(() => running(marker))
    abort.abort()
    expect(await run).toMatchObject({ name: 'AbortError' })
    // The background child is in the same remote group, so it goes too.
    await until(() => !running(marker) && !running(`${marker}-child`))

    const timed = `ssh-exec-timeout-${process.pid}`
    const failure = await exec
      .run(target.root, 'bash', ['-c', `exec -a ${timed} sleep 302`], { timeout: 500 })
      .catch((error: unknown) => error)
    expect(failure).toMatchObject({ killed: true })
    await until(() => !running(timed))
  })

  it('streams a started group and stops it, with a child that ignores TERM, before the stop returns', async () => {
    const marker = `ssh-exec-start-${process.pid}`
    const group = exec.start(target.root, 'bash', [
      '-c',
      `echo started; (trap '' TERM; exec -a ${marker} sleep 303) & wait`,
    ])
    let output = ''
    group.child.stdout.setEncoding('utf8').on('data', (text: string) => (output += text))
    await until(() => output === 'started\n' && running(marker))
    await stopGroup(group.child.pid!, { leader: group })
    // The lander removes its checkout once the stop returns: nothing of the remote group may still run then.
    expect(running(marker)).toBe(false)
    expect(await group.ended).toBe(true)
  })

  it('logs a background command in the work home under the root and names the pgid a kill on the target stops', async () => {
    const marker = `ssh-exec-background-${process.pid}`
    const host = { home: join(dir, 'home'), workHome: join(target.root, 'work'), notice: () => {} }
    const started = await startBackground(
      host,
      exec,
      7 as never,
      target.root,
      `echo ready; exec -a ${marker} sleep 304`,
      'owner',
    )
    expect(started.log.startsWith(join(target.root, 'work', 'background', '7') + '/')).toBe(true)
    await until(async () => (await readFile(started.log, 'utf8')) === 'ready\n' && running(marker))
    const remoteGroup = execFileSync('sh', ['-c', `ps -o pgid= -p $(pgrep -f '^${marker} ')`])
    // The sshd runs on this machine too: only the group itself tells the target's pgid from the local ssh's.
    expect(Number(String(remoteGroup).trim())).toBe(started.pgid)
    await exec.run(target.root, 'kill', ['--', `-${started.pgid}`])
    expect(await started.exited).toMatchObject({ exitCode: 143 })
    expect(running(marker)).toBe(false)
    await expect(
      startBackground(
        { ...host, workHome: join(dir, 'outside') },
        exec,
        7 as never,
        target.root,
        'true',
        'owner',
      ),
    ).rejects.toThrow('ULTIMATE_WORK_HOME')
  })

  it("passes git's numbered config whole when the caller extends this process's", async () => {
    // The agent's bash appends its commit hooks after the ones this process inherited (#7522).
    vi.stubEnv('GIT_CONFIG_COUNT', '1')
    vi.stubEnv('GIT_CONFIG_KEY_0', 'ssh-exec.inherited')
    vi.stubEnv('GIT_CONFIG_VALUE_0', 'a')
    try {
      const { stdout } = await exec.run(
        target.root,
        'git',
        ['config', '--get-regexp', '^ssh-exec'],
        {
          env: {
            ...process.env,
            GIT_CONFIG_COUNT: '2',
            GIT_CONFIG_KEY_1: 'ssh-exec.added',
            GIT_CONFIG_VALUE_1: 'b',
          },
        },
      )
      expect(stdout).toBe('ssh-exec.inherited a\nssh-exec.added b\n')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('sets variables for the command only, even a PATH without the tools the target needs', async () => {
    const { stdout } = await exec.run(target.root, '/usr/bin/printenv', ['PATH'], {
      env: { ...process.env, PATH: '/nonexistent' },
    })
    expect(stdout).toBe('/nonexistent\n')
  })

  it("runs the agent's shell over SSH and kills its children on abort", async () => {
    const env = exec.env(target.root)
    let output = ''
    const done = await env.exec(
      'echo "${SSH_CONNECTION:+ssh}:$PWD"',
      { onOutput: (text) => (output += text) },
      BACKGROUND_CONTEXT,
    )
    expect(done).toMatchObject({ ok: true, value: { exitCode: 0 } })
    expect(output).toBe(`ssh:${target.root}\n`)

    const marker = `ssh-exec-env-${process.pid}`
    const abort = new AbortController()
    const call = env.exec(
      `(exec -a ${marker} sleep 304) & wait`,
      undefined,
      withAbortSignal(abort.signal, BACKGROUND_CONTEXT),
    )
    await until(() => running(marker))
    abort.abort()
    expect(await call).toMatchObject({ ok: false, error: { code: 'aborted' } })
    await until(() => !running(marker))
  })

  it('keeps an env built before a facet reload running over SSH', async () => {
    // The harness keeps the env it built for a directory across facet reloads, such as a settings change; the first
    // facet's close deleted the control socket directory under it (ultimate-k8s #1662).
    const home = join(dir, 'home')
    await mkdir(join(home, '.ultimate'), { recursive: true })
    await writeFile(
      join(home, '.ultimate/settings.json'),
      JSON.stringify({ 'ssh-exec': { targets: [{ ...target, id: 'reloaded' }] } }),
    )
    const load = async () => {
      const apis = new Map<unknown, unknown>()
      const cleanups: (() => Promise<void>)[] = []
      await sshExec({
        home,
        userHome: home,
        resource: (_key: string, create: () => unknown) => create(),
        onOpen: () => {},
        react: () => {},
        implement: (api: unknown, value: unknown) => apis.set(api, value),
        onClose: (cleanup: () => Promise<void>) => cleanups.push(cleanup),
      } as unknown as ExtensionHost)
      // Its first connection, so the command below neither races it nor runs before the release.
      const ssh = apis.get(SshExecApi) as SshExecService
      await until(() => ssh.status()[0]?.state === 'ready')
      const protocol = apis.get(Protocol) as ExecTargets
      return { protocol, close: () => Promise.all(cleanups.map((cleanup) => cleanup())) }
    }
    const first = await load()
    const env = first.protocol.env(first.protocol.targets()[0], target.root)
    await first.close()
    const second = await load()
    try {
      let output = ''
      const done = await env.exec(
        'echo "${SSH_CONNECTION:+ssh}"',
        { onOutput: (text) => (output += text) },
        BACKGROUND_CONTEXT,
      )
      expect({ done, output }).toMatchObject({ done: { ok: true }, output: 'ssh\n' })
    } finally {
      await second.close()
    }
  })

  it('refuses a host whose key is unknown or changed', async () => {
    const empty = join(dir, 'empty_known_hosts')
    await writeFile(empty, '')
    const other = join(dir, 'other')
    keygen(other)
    const changed = join(dir, 'changed_known_hosts')
    const otherKey = (await readFile(`${other}.pub`, 'utf8')).split(' ').slice(0, 2).join(' ')
    await writeFile(changed, `[127.0.0.1]:${target.port} ${otherKey}\n`)
    for (const knownHostsFile of [empty, changed]) {
      // Another id, so it opens its own connection instead of reusing the pinned one.
      const config = { ...target, id: `pinned-${knownHostsFile.length}`, knownHostsFile }
      const failure = (await sshProtocol(sockets, () => {})
        .run(
          { protocol: 'ssh', id: config.id, root: config.root, files: 'shared', config },
          target.root,
          'true',
          [],
        )
        .catch((error: unknown) => error)) as { code: number; stderr: string }
      expect(failure.code).toBe(255)
      expect(failure.stderr).toContain('Host key verification failed')
    }
    // Nothing was learned on first use.
    expect(await readFile(empty, 'utf8')).toBe('')
  })

  it('uses the pinned SSH folder for the conversation and reconnects its kept jobs exactly once', async () => {
    const userHome = join(dir, 'remote-user')
    const home = join(dir, 'remote-home')
    const base = join(dir, 'remote-only')
    const root = join(base, 'my app')
    const settings = join(userHome, '.ultimate/settings.json')
    const { user, port, host, identityFile } = target
    const box = { id: 'build-box', user, host, port, identityFile, files: 'remote', root: base }
    await mkdir(join(userHome, '.ultimate'), { recursive: true })
    await writeFile(
      settings,
      JSON.stringify({
        extensions: { enable: ['ssh-exec', 'lifecycle'] },
        'ssh-exec': { targets: [box] },
      }),
    )
    const remote = async (command: string) =>
      (
        await exec.run(target.root, 'bash', ['-ec', `mkdir -p '${root}'; cd '${root}'; ${command}`])
      ).stdout.trim()
    await remote('echo remote-policy >AGENTS.md; ln -s / ../outside')
    const faux = fauxProvider()
    let prompt = ''
    const respond: FauxResponseFactory = (transcript) => {
      faux.appendResponses([respond])
      const last = transcript.messages.at(-1)
      if (
        last?.role === 'user' &&
        typeof last.content === 'string' &&
        last.content.startsWith('run:')
      ) {
        prompt = JSON.stringify(transcript.messages)
        const { name, args } = JSON.parse(last.content.slice(4))
        return fauxAssistantMessage(fauxToolCall(name, args), { stopReason: 'toolUse' })
      }
      return fauxAssistantMessage('Done')
    }
    faux.setResponses([respond])
    const boot = () => fauxServer({ home, userHome, ultimateRoot: process.cwd(), faux })
    let server = await boot()
    try {
      const open = async (args: { folder?: string; fingerprint?: string; browse?: boolean }) =>
        (
          await post(server, '/api/extensions/ssh-exec/actions/open', {
            args: { id: box.id, ...args },
          })
        ).data
      const { result: first } = await open({ browse: true })
      expect(first.fingerprint).toMatch(/^SHA256:/)
      const listing = await open({ browse: true, fingerprint: first.fingerprint })
      expect(listing.result).toMatchObject({
        root: base,
        folder: base,
        children: expect.arrayContaining(['my app']),
      })
      expect((await open({ folder: 'outside' })).error).toContain('inside')
      const opened = await open({ folder: 'my app' })
      expect(opened.result).toHaveProperty('conversation')
      const id = opened.result.conversation as ConversationId
      const handle = async () => (await server.harness.conversation(id, BACKGROUND_CONTEXT))!
      const entries = async () => (await (await handle()).context(BACKGROUND_CONTEXT)).entries
      const ended = async () =>
        (await entries()).filter((e) => BackgroundEndedEntry.is(e)).map((entry) => entry.data)
      const call = async (name: string, args: Record<string, unknown>) => {
        const agent = await handle()
        const content = 'run:' + JSON.stringify({ name, args })
        const submission = await agent.submit({ type: 'input', content }, BACKGROUND_CONTEXT)
        const result = await submission.wait(BACKGROUND_CONTEXT)
        const entry = (await entries()).filter((e) => e.kind === 'pi.tool-result').at(-1)
        return JSON.stringify(entry?.model ?? result)
      }
      const bash = (command: string, flags = {}) => call('bash', { command, ...flags })
      expect(await bash('printf "%s:%s" "$PWD" "${SSH_CONNECTION:+ssh}"')).toContain(root + ':ssh')
      expect(prompt).toContain('remote-policy')
      expect(prompt).not.toContain('The code base is the example every agent copies')
      expect(await call('write', { path: 'note', content: 'original' })).toContain('note')
      await call('edit', { path: 'note', edits: [{ oldText: 'original', newText: 'edited' }] })
      expect(await call('read', { path: 'note' })).toContain('edited')
      expect(await call('listFiles', {})).toContain('note')
      expect(await remote('cat note')).toBe('edited')
      expect(await call('test', { command: 'node --test' })).toContain('testReason')
      const lifecycle = async () =>
        (await post(server, '/api/extensions/lifecycle/actions/state', { args: {} })).data.result
      const portHttp = await freePort()
      const service = await bash(
        `exec timeout 90 python3 -m http.server ${portHttp} --bind 127.0.0.1`,
        {
          background: true,
          server: true,
        },
      )
      expect(service).toContain('remote process group')
      const pgid = Number(/process group (\d+)/.exec(service)![1])
      await until(() => listening(portHttp))
      await until(async () => !(await lifecycle()).active)
      expect(await bash(`curl -fsS http://127.0.0.1:${portHttp}/note`)).toContain('edited')
      await remote(`kill -- -${pgid}`)
      await until(async () => (await ended()).length === 1)
      await until(async () => !(await lifecycle()).active)
      const build = await bash(
        'mkfifo next; echo started; read -r < next; echo reconnected; read -r < next; echo built',
        { background: true },
      )
      expect(build).toContain('remote process group')
      const log = /host only\): ([^\\]+)/.exec(build)![1]
      await until(async () => (await readFile(log, 'utf8')).includes('started'))
      expect((await open({})).result.conversation).not.toBe(id)
      expect(await bash('pwd')).toContain(root)
      const dataLink = execFileSync('ps', ['-o', 'pid=,args=', '--ppid', String(process.pid)], {
        encoding: 'utf8',
      })
        .split('\n')
        .find((line) => line.includes(identityFile) && line.includes('pi-env'))!
      process.kill(Number(dataLink.trim().split(/\s/)[0]), 'SIGKILL')
      await remote('echo resume > next')
      await until(async () => (await readFile(log, 'utf8')).includes('reconnected'))
      expect(
        await bash('mkfifo offline; echo waiting; read -r < offline; echo offline; exit 7', {
          background: true,
        }),
      ).toContain('remote process group')
      await until(async () => (await remote('test -p offline && echo ready || true')) === 'ready')
      await until(() => !server.harness.wake().active)
      expect((await lifecycle()).active).toBe(true)
      await server.close()
      await remote('echo finish > offline')
      server = await boot()
      await until(async () => (await ended()).length === 2)
      expect((await ended())[1]).toMatchObject({ exitCode: 7, tail: 'waiting\noffline' })
      await remote('echo finish > next')
      await until(async () => !(await lifecycle()).active)
      expect((await ended())[2]).toMatchObject({ exitCode: 0, tail: 'started\nreconnected\nbuilt' })
      await server.close()
      await writeFile(settings, JSON.stringify({ extensions: { enable: ['ssh-exec'] } }))
      server = await boot()
      expect(await ended()).toHaveLength(3)
      const agent = await (await handle()).agent(BACKGROUND_CONTEXT)
      expect(() => server.host.run(agent.cwd!, 'true', [])).toThrow('restore')
    } finally {
      await server.close()
    }
  })
})
