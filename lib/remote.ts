import { machineHostname } from './machine.ts'
import type { JsonValue } from '@earendil-works/chord/json'
import { cloudConfig, fetchRegister } from './cloud.ts'
import type { Register } from './cloud.ts'
import { projectIdentity } from './project-identity.ts'
import { readSettings, userSettingsPath } from './settings.ts'
import type { ExtensionHost } from '../server/extensions.ts'

export const REMOTE_BYTES = 1024 * 1024

type LocalProject = {
  name: string
  root?: string
  current: boolean
  running?: { url: string }
}
export type Target =
  | { current: true }
  | { url: string; label: string; name: string; machine?: string }

type Remote = { machine: string; name: string; url: string }

const naming = (project: string) => (item: { name?: string; key?: string }) =>
  [item.name, item.key].some((value) => value?.toLowerCase() === project.toLowerCase())

const originOf = (url: string) => {
  const parsed = URL.canParse(url) ? new URL(url) : undefined
  return parsed?.protocol === 'https:' || parsed?.protocol === 'http:' ? parsed.origin : undefined
}

async function userConfiguredRemotes(host: Pick<ExtensionHost, 'userHome'>) {
  const reportedInvalidSettingsMeanUnset = () => ({})
  const settings = await readSettings(userSettingsPath(host.userHome)).catch(
    reportedInvalidSettingsMeanUnset,
  )
  const object = (value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  return Object.entries(object('remotes' in settings ? settings.remotes : undefined)).flatMap(
    ([machine, projects]) =>
      Object.entries(object(projects)).flatMap(([name, address]): Remote[] => {
        const url = typeof address === 'string' ? originOf(address) : undefined
        return url ? [{ machine, name, url }] : []
      }),
  )
}

export async function remoteMachines(host: Pick<ExtensionHost, 'userHome' | 'notice'>) {
  const self = await machineName(host)
  return Map.groupBy(
    (await userConfiguredRemotes(host)).filter((remote) => remote.machine !== self),
    (remote) => remote.machine,
  )
}

export async function machineName(host: Pick<ExtensionHost, 'userHome' | 'notice'>) {
  return (await cloudConfig(host))?.machine ?? machineHostname()
}

export async function selfAddress(host: ExtensionHost) {
  const current = (await host.projects()).find((item) => item.current)
  if (!current) throw new Error('This project is not listed among the projects')
  return { project: current.name, machine: await machineName(host) }
}

export async function reachable(host: ExtensionHost) {
  const projects = await host.projects()
  const current = projects.find((item) => item.current)
  const key = current?.root ? (await projectIdentity(current.root))?.key : undefined
  const errors: string[] = []
  const cloud = await cloudConfig(host)
  const register = cloud
    ? await fetchRegister(cloud).catch((error: unknown) => {
        errors.push(`cloud register: ${String(error)}`)
        return undefined
      })
    : undefined
  return {
    spokes: spokesOf({
      here: await machineName(host),
      self: [current?.name, key].flatMap((name) => (name ? [name] : [])),
      projects,
      remotes: await userConfiguredRemotes(host),
      register,
    }),
    errors,
  }
}

export function spokesOf(input: {
  here: string
  self: string[]
  projects: LocalProject[]
  remotes: { machine: string; name: string; url: string }[]
  register?: Register
}) {
  const { here, projects, register } = input
  const self = new Set(input.self.map((name) => name.toLowerCase()))
  const urls = new Set<string>()
  const named = new Set<string>()
  const spokes: Extract<Target, { url: string }>[] = []
  const add = (spoke: Extract<Target, { url: string }>) => {
    if (urls.has(spoke.url)) return
    urls.add(spoke.url)
    spokes.push(spoke)
  }
  for (const item of projects)
    if (!item.current && item.running)
      add({ url: item.running.url, label: `${item.name} on this machine`, name: item.name })
  for (const item of input.remotes) {
    if (item.machine === here && self.has(item.name.toLowerCase())) continue
    named.add(`${item.name.toLowerCase()}@${item.machine}`)
    add({
      url: item.url,
      label: `${item.name} on ${item.machine}`,
      name: item.name,
      machine: item.machine,
    })
  }
  if (register) {
    const projectsByHash = new Map(register.projects.map((entry) => [entry.hash, entry]))
    const addFromRegister = (hash: string, name: string, machine: string, url?: string) => {
      const key = projectsByHash.get(hash)?.key
      const alias = [name, key].some(
        (value) => value && named.has(`${value.toLowerCase()}@${machine}`),
      )
      if (!url || machine === here || alias) return
      add({ url, label: `${name} on ${machine}`, name, machine })
    }
    for (const entry of register.projects)
      addFromRegister(entry.hash, entry.name, entry.latest.machine, entry.latest.tailnet)
    for (const machine of register.machines)
      for (const [hash, project] of Object.entries(machine.projects))
        addFromRegister(hash, project.name, machine.machine, project.tailnet)
  }
  return spokes
}

function onlyOne(project: string, found: Remote[]): Target | undefined {
  if (found.length > 1)
    throw new Error(
      `${project} runs on ${found.map((item) => item.machine).join(', ')}; name the machine`,
    )
  const [remote] = found
  return (
    remote && {
      url: remote.url,
      label: `${remote.name} on ${remote.machine}`,
      name: remote.name,
      machine: remote.machine,
    }
  )
}

async function listedElsewhere(host: ExtensionHost) {
  const listed = (await host.invoke('projects', 'list', null, AbortSignal.timeout(10_000))) as {
    name: string
    url: string
    machine?: string
  }[]
  return listed.flatMap(({ machine, name, url }) => (machine ? [{ machine, name, url }] : []))
}

export async function locate(
  host: ExtensionHost,
  project: string,
  machine?: string,
): Promise<Target> {
  const named = naming(project)
  const here = machine === undefined ? undefined : machine === (await machineName(host))
  const local = await Promise.all(
    (await host.projects()).map(async (item) => ({
      ...item,
      key: project.includes('/') && item.root ? (await projectIdentity(item.root))?.key : undefined,
    })),
  )
  const matches = here === false ? [] : local.filter(named)
  if (matches.length > 1)
    throw new Error(
      `${project} names ${matches.length} projects on this machine: ${matches.map((item) => item.root).join(', ')}; use its key`,
    )
  const [found] = matches
  if (found?.current) return { current: true }
  if (found?.running)
    return { url: found.running.url, label: `${found.name} on this machine`, name: found.name }
  const machines = here ? new Map<string, Remote[]>() : await remoteMachines(host)
  const onMachine = (item: Remote) =>
    named(item) && (machine === undefined || item.machine === machine)
  const listed = onlyOne(project, [...machines.values()].flat().filter(onMachine))
  if (listed) return listed
  const elsewhere = machines.size ? await listedElsewhere(host) : []
  const discovered = onlyOne(project, elsewhere.filter(onMachine))
  if (discovered) return discovered
  if (found) throw new Error(`${found.name} is not running on this machine; start it to query it`)
  const known = [...new Set([...local, ...elsewhere].map((item) => item.name))]
  throw new Error(
    `Unknown project ${project}${here === false ? ` on ${machine}` : ''}${machines.size || here ? '' : ' (another machine is reached only through remotes in user settings)'}. Known: ${known.join(', ') || 'none'}`,
  )
}

export async function postAction(
  target: { url: string; label: string },
  extension: string,
  action: string,
  args: JsonValue,
  signal?: AbortSignal,
  options?: { source?: 'agent' | 'person' },
): Promise<unknown> {
  const admittedOrigin = new URL(target.url).origin
  const response = await fetch(`${target.url}/api/extensions/${extension}/actions/${action}`, {
    method: 'POST',
    headers: {
      Origin: admittedOrigin,
      'Content-Type': 'application/json',
      ...(options?.source ? { 'X-Ultimate-Source': options.source } : {}),
    },
    body: JSON.stringify({ args }),
    signal: AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])]),
  }).catch((error: unknown) => {
    throw new Error(`${target.label} did not answer at ${target.url}: ${String(error)}`)
  })
  const text = await response.text()
  if (Buffer.byteLength(text) > REMOTE_BYTES)
    throw new Error(`${target.label} answered more than 1 MiB; ask for a smaller limit`)
  const body = (() => {
    try {
      return JSON.parse(text) as { result?: unknown; error?: string }
    } catch {
      return { error: text.slice(0, 200) }
    }
  })()
  if (response.status === 403)
    throw new Error(
      `${target.label} refused the call (403): check the proxy origin and access rules or tailscale.allow`,
    )
  if (!response.ok) throw new Error(`${target.label}: ${body.error || `HTTP ${response.status}`}`)
  return body.result
}
