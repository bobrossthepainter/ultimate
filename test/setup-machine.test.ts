import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  type AgentState,
  legacyProject,
  loadAgents,
  loginPath,
  publication,
  renderAgents,
  renderServiceEnv,
  renderUnits,
  selfUnits,
  servicePorts,
} from '../scripts/setup-machine.ts'

const options = {
  clone: '/home/u/ultimate',
  project: '/home/u/work/app',
  home: '/home/u',
  node: '/opt/node/bin/node',
  path: '/home/u/app/node_modules/.bin:/home/u/.local/share/pnpm/.tools/@pnpm+exe/11.8.0/bin:/opt/mise/shims:/home/u/.local/bin:/usr/bin',
}

function brokenShell(): never {
  throw new Error('rc failed')
}

function line(content: string, key: string) {
  return content.split('\n').filter((entry) => entry.startsWith(`${key}=`))
}

it("renders the ultimate@ template, which reads each instance's project and port from its home", () => {
  const units = renderUnits(options)
  expect(units.map((unit) => unit.name)).toEqual(['ultimate@.service'])
  const ultimate = units[0].content
  expect(line(ultimate, 'WorkingDirectory')).toEqual(['WorkingDirectory=/home/u/ultimate'])
  expect(line(ultimate, 'EnvironmentFile')).toEqual([
    'EnvironmentFile=/home/u/.ultimate/projects/%i/service.env',
  ])
  expect(line(ultimate, 'ExecStart')).toEqual([
    'ExecStart=/opt/node/bin/node /home/u/ultimate/bin/ultimate.ts ${ULTIMATE_PROJECT}',
  ])
  // An instance whose project already runs (by hand) exits 3 and must not restart every 5 s forever.
  expect(line(ultimate, 'RestartPreventExitStatus')).toEqual(['RestartPreventExitStatus=3'])
  expect(line(ultimate, 'Environment')).toContain('Environment=ULTIMATE_NO_OPEN=1')
  expect(line(ultimate, 'Environment').filter((entry) => entry.includes('PATH='))).toEqual([
    'Environment=PATH=/opt/node/bin:/opt/mise/shims:/home/u/.local/bin:/usr/bin:/usr/local/bin:/bin',
  ])
  expect(line(ultimate, 'WantedBy')).toEqual(['WantedBy=default.target'])
  expect(renderServiceEnv('/home/u/work/app', 4748)).toBe(
    'ULTIMATE_PROJECT=/home/u/work/app\nULTIMATE_PORT=4748\n',
  )
  expect(legacyProject('[Service]\nWorkingDirectory=/home/u/work/app\n')).toBe('/home/u/work/app')
})

it("keeps each project's port: its service's, else the one it runs on, else the first free one", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ports-'))
  const home = (name: string, files: Record<string, string> = {}) => {
    mkdirSync(join(dir, name))
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, name, file), text)
    return join(dir, name)
  }
  const service = home('service-1', { 'service.env': 'ULTIMATE_PROJECT=/a\nULTIMATE_PORT=4800\n' })
  const running = home('running-2', { 'ultimate.lock': '{"pid":1,"port":4747}' })
  home('other-3', { 'ultimate.lock': '{"pid":1,"port":4748}' })
  const fresh = home('fresh-4')
  const second = home('fresh-5')
  // 4749 has a listener of no Ultimate project, so the fresh ones skip it.
  expect(
    await servicePorts([service, running, fresh, second], dir, async (port) => port !== 4749),
  ).toEqual([4800, 4747, 4750, 4751])
})

it('lets the supervisor stop its children before systemd force-kills the group', () => {
  const [unit] = renderUnits(options)
  expect(line(unit.content, 'KillMode')).toEqual(['KillMode=mixed'])
  expect(line(unit.content, 'KillSignal')).toEqual(['KillSignal=SIGTERM'])
  expect(line(unit.content, 'TimeoutStopSec')).toEqual(['TimeoutStopSec=30'])
})

it('delegates its cgroup, so branch work runs beside the core and an out-of-memory kill takes the work', () => {
  const [unit] = renderUnits(options)
  expect(line(unit.content, 'Delegate')).toEqual(['Delegate=yes'])
  expect(line(unit.content, 'DelegateSubgroup')).toEqual(['DelegateSubgroup=core'])
})

it("puts the login shell's PATH first, so a bare service PATH still finds claude, gh and pnpm", () => {
  const calls: [string, string[]][] = []
  const login =
    '/home/u/.local/share/pnpm:/home/u/.local/share/mise/shims:/home/u/.local/bin:/usr/bin'
  // An rc file that prints a greeting must not leak into PATH.
  const path = loginPath('/usr/bin:/usr/local/bin:/bin', '/bin/bash', (shell, args) => {
    calls.push([shell, args])
    return `Welcome!\n__ULTIMATE_PATH__${login}\n`
  })
  expect(calls[0][0]).toBe('/bin/bash')
  expect(calls[0][1][0]).toBe('-lic')
  const [unit] = renderUnits({ ...options, path })
  expect(line(unit.content, 'Environment').find((entry) => entry.includes('PATH='))).toBe(
    'Environment=PATH=/opt/node/bin:/home/u/.local/share/pnpm:/home/u/.local/share/mise/shims:/home/u/.local/bin:/usr/bin:/usr/local/bin:/bin',
  )
  // A failing shell keeps the script's own PATH.
  expect(loginPath('/usr/bin:/bin', '/bin/zsh', brokenShell)).toBe('/usr/bin:/bin')
})

it('drops PATH entries that are relative or that systemd would misread', () => {
  const [unit] = renderUnits({
    ...options,
    path: '/home/u/My Tools/bin:relative/bin:/home/u/$X/bin::/home/u/.local/bin',
  })
  expect(line(unit.content, 'Environment').find((entry) => entry.includes('PATH='))).toBe(
    'Environment=PATH=/opt/node/bin:/home/u/.local/bin:/usr/local/bin:/usr/bin:/bin',
  )
})

it('refuses paths systemd would read differently, naming the path', () => {
  for (const [field, path] of [
    ['clone', '/home/u/my ultimate'],
    ['project', '/home/u/work/a"pp'],
    ['project', "/home/u/work/it's"],
    ['home', '/home/u\\x'],
    ['node', '/opt/node%i/bin/node'],
    ['project', '/home/u/$HOME/app'],
    ['project', '/home/u/tab\there'],
  ] as const)
    expect(() =>
      field === 'project'
        ? renderServiceEnv(path, 4747)
        : renderUnits({ ...options, [field]: path }),
    ).toThrow(`${field} path ${JSON.stringify(path)} contains whitespace`)
  // Ordinary punctuation in paths stays allowed.
  expect(() => renderServiceEnv('/home/u/work/my-app_2.0+x@y', 4747)).not.toThrow()
})

/** The text of each top-level <key> in a rendered plist, keyed by name; the value is the raw XML after it. */
function plist(content: string) {
  const body = content.slice(content.indexOf('<dict>') + 6, content.lastIndexOf('</dict>'))
  const entries: Record<string, string> = {}
  for (const part of body.split(/\n  <key>/).slice(1)) {
    const [key, ...rest] = part.split('\n')
    entries[key.replace('</key>', '')] = rest.join('\n').trim()
  }
  return entries
}

const strings = (xml: string) =>
  [...xml.matchAll(/<string>(.*?)<\/string>/g)].map(([, value]) => value)

it('renders the darwin agent with the systemd arguments, PATH, logs and on-failure restarts', () => {
  const agents = renderAgents({ ...options, home: '/Users/u' }, 4748)
  expect(agents.map(({ name }) => name)).toEqual(['com.ultimate.app.app-9abec988.plist'])
  const app = plist(agents[0].content)
  expect(strings(app.Label)).toEqual(['com.ultimate.app.app-9abec988'])
  expect(strings(app.ProgramArguments)).toEqual([
    '/opt/node/bin/node',
    '/home/u/ultimate/bin/ultimate.ts',
  ])
  expect(strings(app.WorkingDirectory)).toEqual(['/home/u/work/app'])
  expect(app.EnvironmentVariables).toContain('<key>ULTIMATE_NO_OPEN</key>\n    <string>1</string>')
  expect(strings(app.EnvironmentVariables)[0]).toBe(
    '/opt/node/bin:/opt/mise/shims:/home/u/.local/bin:/usr/bin:/usr/local/bin:/bin',
  )
  expect(app.EnvironmentVariables).toContain('<key>ULTIMATE_PORT</key>\n    <string>4748</string>')
  expect(app.EnvironmentVariables).not.toContain('ULTIMATE_PROXY_ORIGIN')
  expect(app.RunAtLoad).toBe('<true/>')
  expect(app.KeepAlive).toContain('<key>SuccessfulExit</key>\n    <false/>')
  expect(strings(app.StandardOutPath)).toEqual([
    '/Users/u/Library/Logs/ultimate/com.ultimate.app.app-9abec988.log',
  ])
  expect(app.StandardErrorPath).toBe(app.StandardOutPath)
})

it('reserves ports for stopped Mac agents when adding another project and keeps them on reinstall', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mac-projects-'))
  const a = join(dir, 'app-a')
  const b = join(dir, 'app-b')
  const installed = new Map([[a, 4747]])
  const [port] = await servicePorts([b], dir, async () => true, installed)
  expect(port).toBe(4748)
  installed.set(b, port)
  expect(await servicePorts([b, a], dir, async () => true, installed)).toEqual([4748, 4747])
})

it('publishes the project through its own loopback forward with matching host settings', async () => {
  const home = mkdtempSync(join(tmpdir(), 'mac-tunnel-'))
  const project = join(home, 'ios-library')
  for (const dir of ['.ultimate', '.ssh', 'bin', 'ios-library']) mkdirSync(join(home, dir))
  writeFileSync(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({
      macTunnel: { domain: 'home.example.org', destination: 'mac-tunnel@192.0.2.10' },
    }),
  )
  writeFileSync(join(home, '.ssh/ultimate-tunnel'), '')
  writeFileSync(join(home, 'bin/autossh'), '', { mode: 0o755 })
  const mac = { ...options, home, project, path: join(home, 'bin') }
  const { tunnel, settings } = await publication(mac, '9521', 'laptop')
  const [app, ssh] = renderAgents(mac, 4748, tunnel)
  const other = renderAgents({ ...mac, project: join(home, 'other', 'ios-library') }, 4747, tunnel)
  expect(
    new Set([app, ssh, ...other].map((agent) => plist(agent.content).StandardOutPath)).size,
  ).toBe(4)
  expect(plist(app.content).EnvironmentVariables).toContain(
    '<key>ULTIMATE_PROXY_ORIGIN</key>\n    <string>https://home.example.org:9521</string>',
  )
  const job = plist(ssh.content)
  const args = strings(job.ProgramArguments)
  expect(args[0]).toBe(join(home, 'bin/autossh'))
  expect(args).toContain(join(home, '.ssh/ultimate-tunnel'))
  expect(args).toContain('StrictHostKeyChecking=yes')
  expect(args).toContain('ExitOnForwardFailure=yes')
  expect(args.slice(-3)).toEqual(['-R', '127.0.0.1:19521:127.0.0.1:4748', 'mac-tunnel@192.0.2.10'])
  expect(job.KeepAlive).toBe('<true/>')
  expect(Object.values(settings.caddy.routes)).toEqual([{ port: 9521, loopbackPort: 19521 }])
  expect(settings.remotes).toEqual({ laptop: { 'ios-library': 'https://home.example.org:9521' } })
})

it('escapes plist values instead of refusing paths', () => {
  const agents = renderAgents(
    {
      ...options,
      project: `/Users/u/R&D <"x"> it's`,
      path: '/Users/u/My Tools/bin:/opt/a&b',
    },
    4747,
  )
  const app = plist(agents[0].content)
  expect(app.WorkingDirectory).toBe(
    '<string>/Users/u/R&amp;D &lt;&quot;x&quot;&gt; it&apos;s</string>',
  )
  // Whitespace is fine in a plist, so PATH keeps that entry.
  expect(strings(app.EnvironmentVariables)[0]).toBe(
    '/opt/node/bin:/Users/u/My Tools/bin:/opt/a&amp;b:/usr/local/bin:/usr/bin:/bin',
  )
})

it('reloads new and changed agents, loads unloaded unchanged ones and never restarts itself', () => {
  const agents: AgentState[] = [
    { label: 'com.ultimate.app.app-9abec988', file: '/L/app.plist', state: 'replaced' },
    { label: 'com.example.kept', file: '/L/kept.plist', state: 'unchanged' },
    { label: 'com.example.other', file: '/L/other.plist', state: 'new' },
  ]
  const plan = (env: Record<string, string>, loaded: string[] = []) => {
    const calls: string[] = []
    const log: string[] = []
    loadAgents(
      agents,
      501,
      env,
      (args) => {
        calls.push(args.join(' '))
        if (args[0] === 'print') return loaded.includes(args[1]) ? 0 : 113
        // bootout of an agent that is not loaded fails, and must not stop the plan.
        return args[0] === 'bootout' ? 3 : 0
      },
      (message) => log.push(message),
    )
    return { calls, log }
  }
  expect(plan({}).calls).toEqual([
    'bootout gui/501/com.ultimate.app.app-9abec988',
    'bootstrap gui/501 /L/app.plist',
    'print gui/501/com.example.kept',
    'bootstrap gui/501 /L/kept.plist',
    'bootout gui/501/com.example.other',
    'bootstrap gui/501 /L/other.plist',
  ])
  // A loaded unchanged agent is left running.
  expect(plan({}, ['gui/501/com.example.kept']).calls).not.toContain(
    'bootstrap gui/501 /L/kept.plist',
  )
  // Inside the changed app agent, found by the label launchd puts in XPC_SERVICE_NAME.
  const self = plan({ XPC_SERVICE_NAME: 'com.ultimate.app.app-9abec988' }, [
    'gui/501/com.example.kept',
  ])
  expect(self.calls).toEqual([
    'print gui/501/com.example.kept',
    'bootout gui/501/com.example.other',
    'bootstrap gui/501 /L/other.plist',
  ])
  expect(self.log).toEqual(['com.ultimate.app.app-9abec988 changed: restart it yourself.'])
  // Under Ultimate's supervisor the Ultimate agent is left alone; any other agent still reloads.
  const supervised = plan(
    { ULTIMATE_SUPERVISED: '1', ULTIMATE_HOME: '/Users/u/.ultimate/projects/app-9abec988' },
    ['gui/501/com.example.kept'],
  )
  expect(supervised.calls).toEqual(self.calls)
  expect(
    plan({ ULTIMATE_SUPERVISED: '1', ULTIMATE_HOME: '/Users/u/.ultimate/projects/other-29' }).calls,
  ).toEqual(plan({}).calls)
  // A failing bootstrap stops the setup.
  expect(() =>
    loadAgents(
      agents,
      501,
      {},
      () => 1,
      () => {},
    ),
  ).toThrow('launchctl bootstrap gui/501 /L/app.plist failed.')
})

it("never restarts the unit it runs inside: by InvocationID, and its own project's units when supervised", () => {
  const changed = ['ultimate.service', 'other.service']
  const ids: Record<string, string> = {
    'ultimate.service': 'aaa',
    'other.service': 'bbb',
  }
  const invocation = (name: string) => ids[name] ?? ''
  // Run by hand outside any unit: everything restarts.
  expect(selfUnits(changed, {}, invocation)).toEqual([])
  // Inside another unit, found by its InvocationID.
  expect(selfUnits(changed, { INVOCATION_ID: 'bbb' }, invocation)).toEqual(['other.service'])
  // An unknown INVOCATION_ID matches nothing; an empty one never matches a unit without an id.
  expect(selfUnits(changed, { INVOCATION_ID: 'zzz' }, invocation)).toEqual([])
  expect(selfUnits(['other.service'], { INVOCATION_ID: '' }, () => '')).toEqual([])
  // Under a project's supervisor: its instance, never another project's, and ultimate.service only when that runs
  // the same project; another project's legacy unit is stopped and migrated as usual.
  const own = '/home/u/.ultimate/projects/app-1a2b3c4d'
  const env = { ULTIMATE_SUPERVISED: '1', ULTIMATE_HOME: own }
  const units = [
    'ultimate.service',
    'ultimate@app-1a2b3c4d.service',
    'ultimate@web-9f8e7d6c.service',
  ]
  expect(selfUnits(units, env, invocation, own)).toEqual([
    'ultimate.service',
    'ultimate@app-1a2b3c4d.service',
  ])
  expect(selfUnits(units, env, invocation, '/home/u/.ultimate/projects/web-9f8e7d6c')).toEqual([
    'ultimate@app-1a2b3c4d.service',
  ])
  expect(selfUnits(units, { ULTIMATE_SUPERVISED: '1' }, invocation, own)).toEqual([])
})
