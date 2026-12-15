import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { machineHostname } from '../../../lib/machine.ts'
import { reachable, remoteMachines } from '../../../lib/remote.ts'
import { list } from '../server.ts'
import { temp, createTestExtensionHost } from '../../../test/helpers.ts'

it('lists running projects with each one’s stats from its status, this one’s too, and one that fails without them', async () => {
  const asked: unknown[] = []
  const other = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk))
    request.on('end', () => {
      asked.push(JSON.parse(body))
      response.setHeader('Content-Type', 'application/json')
      response.end(
        JSON.stringify({
          result: {
            busy: 2,
            idle: 4,
            waiting: 1,
            failures: [{}],
            head: { behind: 3 },
            extensions: [{ name: 'x' }, { name: 'y', error: 'SyntaxError' }],
          },
        }),
      )
    })
  })
  await new Promise<void>((done) => other.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(other.address() as AddressInfo).port}`
  const userHome = await temp('ultimate-projects-')
  const invoked: unknown[] = []
  const host = createTestExtensionHost({
    userHome,
    projects: async () => [
      { name: 'down', current: false, running: { pid: 1, url: 'http://127.0.0.1:1' } },
      { name: 'stopped', current: false },
      { name: 'here', current: true },
      { name: 'other', current: false, running: { pid: 3, url } },
    ],
    system: () => ({ process: { url: 'http://127.0.0.1:4747' } }),
    invoke: async (...call: unknown[]) => {
      invoked.push(call.slice(0, 3))
      return { busy: 1, idle: 0, waiting: 3, extensions: [] }
    },
    want: () => undefined,
  })
  try {
    // Without a Tailscale registry nothing is on the tailnet.
    expect(await list(host, new AbortController().signal)).toEqual([
      { name: 'down', url: 'http://127.0.0.1:1', current: false },
      {
        name: 'here',
        url: 'http://127.0.0.1:4747',
        current: true,
        busy: 1,
        idle: 0,
        waiting: 3,
        brokenExtensions: 0,
      },
      {
        name: 'other',
        url,
        current: false,
        busy: 2,
        idle: 4,
        waiting: 1,
        failed: 1,
        behind: 3,
        brokenExtensions: 1,
      },
    ])
    // Failures count only from the last hour.
    const since = (asked[0] as { args: { since: number } }).args.since
    expect(Date.now() - since).toBeGreaterThanOrEqual(60 * 60_000)
    expect(Date.now() - since).toBeLessThan(2 * 60 * 60_000)
    expect(invoked).toEqual([['status', 'status', { since: expect.any(Number) }]])
  } finally {
    other.close()
  }
})

it('names the Tailscale port of each project the registry knows, for pages opened over the tailnet', async () => {
  const userHome = await temp('ultimate-projects-')
  await mkdir(join(userHome, '.ultimate'))
  await writeFile(
    join(userHome, '.ultimate/tailscale.json'),
    JSON.stringify({ ports: { '/work/here': { port: 4752 }, '/work/other': { port: 'x' } } }),
  )
  const host = createTestExtensionHost({
    userHome,
    projects: async () => [
      { name: 'here', root: '/work/here', current: true },
      {
        name: 'other',
        root: '/work/other',
        current: false,
        running: { pid: 2, url: 'http://127.0.0.1:1' },
      },
      {
        name: 'unpublished',
        root: '/work/unpublished',
        current: false,
        running: { pid: 3, url: 'http://127.0.0.1:2' },
      },
    ],
    system: () => ({ process: { url: 'http://127.0.0.1:4747' } }),
    invoke: async () => ({ busy: 0, waiting: 0 }),
    want: () => undefined,
  })
  const projects = await list(host, new AbortController().signal)
  // Only a numeric port counts; a project the registry does not hold, or holds without one, has none.
  expect(projects.map(({ name, tailnetPort }) => [name, tailnetPort])).toEqual([
    ['here', 4752],
    ['other', undefined],
    ['unpublished', undefined],
  ])
})

it('adds each machine in remotes with its own running projects, and lists one that does not answer as offline', async () => {
  const asked: unknown[] = []
  const laptop = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk))
    request.on('end', () => {
      asked.push([request.url, JSON.parse(body)])
      response.setHeader('Content-Type', 'application/json')
      response.end(
        JSON.stringify({
          result: [
            {
              name: 'my-app',
              url: 'http://127.0.0.1:4747',
              current: true,
              tailnetPort: 4747,
              busy: 1,
              waiting: 0,
              idle: 2,
              behind: 'x',
              failed: -1,
            },
            { name: 'scratch', url: 'http://127.0.0.1:4748', current: false },
            { name: 'looped', url: 'https://x', current: false, tailnetPort: 1, machine: 'other' },
            { name: 'unnamed', url: 'https://y', current: false, tailnetPort: 2, machine: '' },
            { name: 'badport', url: 'http://127.0.0.1:1', current: false, tailnetPort: 65_536 },
          ],
        }),
      )
    })
  })
  await new Promise<void>((done) => laptop.listen(0, '127.0.0.1', done))
  const port = (laptop.address() as AddressInfo).port
  const stalled = createServer(() => {})
  await new Promise<void>((done) => stalled.listen(0, '127.0.0.1', done))
  const stalledPort = (stalled.address() as AddressInfo).port
  const userHome = await temp('ultimate-projects-')
  await mkdir(join(userHome, '.ultimate'))
  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify({
      remotes: {
        [machineHostname()]: { here: 'http://127.0.0.1:9' },
        broken: { bad: 'laptop' },
        laptop: {
          stalled: `http://127.0.0.1:${stalledPort}`,
          'my-app': `http://127.0.0.1:${port}/`,
        },
        tower: { game: 'http://127.0.0.1:9/' },
      },
    }),
  )
  const host = createTestExtensionHost({
    userHome,
    projects: async () => [{ name: 'here', current: true }],
    system: () => ({ process: { url: 'http://127.0.0.1:4747' } }),
    invoke: async () => ({ busy: 0, waiting: 0 }),
    want: () => undefined,
  })
  try {
    const signal = new AbortController().signal
    // A machine answers through any of its entries, even with a stalled one listed first; only its own projects
    // published on its tailnet are listed, over HTTPS on the host it was reached on. Rows it got from other machines,
    // this machine's own remotes entry and an address that is no URL are left out.
    expect(await list(host, signal)).toEqual([
      { name: 'here', url: 'http://127.0.0.1:4747', current: true, busy: 0, waiting: 0 },
      {
        name: 'my-app',
        url: 'https://127.0.0.1:4747',
        current: false,
        machine: 'laptop',
        busy: 1,
        waiting: 0,
        idle: 2,
      },
      { name: 'game', url: 'http://127.0.0.1:9', current: false, machine: 'tower', offline: true },
    ])
    expect(asked).toEqual([['/api/extensions/projects/actions/list', { args: { local: true } }]])
    expect(await list(host, signal, { local: true })).toEqual([
      { name: 'here', url: 'http://127.0.0.1:4747', current: true, busy: 0, waiting: 0 },
    ])
  } finally {
    laptop.close()
    stalled.closeAllConnections()
    stalled.close()
  }
})

it.each(['old-box', 'proxy'])(
  'lists configured remotes with their own status when %s offers no tailnet projects',
  async (machine) => {
    const other = createServer((request, response) => {
      response.setHeader('Content-Type', 'application/json')
      if (request.url?.endsWith('/projects/actions/list')) {
        if (machine === 'old-box') {
          response.statusCode = 404
          response.end(JSON.stringify({ error: 'Unknown extension action' }))
        } else {
          response.end(
            JSON.stringify({
              result: [{ name: 'bot', current: true, url: 'http://127.0.0.1:4747' }],
            }),
          )
        }
      } else response.end(JSON.stringify({ result: { busy: 1, waiting: 2 } }))
    })
    await new Promise<void>((done) => other.listen(0, '127.0.0.1', done))
    const url = `http://127.0.0.1:${(other.address() as AddressInfo).port}`
    const userHome = await temp('ultimate-projects-')
    await mkdir(join(userHome, '.ultimate'))
    await writeFile(
      join(userHome, '.ultimate/settings.json'),
      JSON.stringify({ remotes: { [machine]: { bot: `${url}/` } } }),
    )
    const host = createTestExtensionHost({
      userHome,
      projects: async () => [],
      system: () => ({ process: { url: 'http://127.0.0.1:4747' } }),
      invoke: async () => ({ busy: 0, waiting: 0 }),
      want: () => undefined,
    })
    try {
      expect(await list(host, new AbortController().signal)).toEqual([
        { name: 'bot', url, current: false, machine, busy: 1, waiting: 2 },
      ])
    } finally {
      other.close()
    }
  },
)

it('reads each direct link only through its own summary, never through discovery, redirects or usage', async ({
  onTestFinished,
}) => {
  const answers = new Map([
    ['pending', Response.json({ waiting: 1 })],
    ['active', Response.json({ busy: 1 })],
    ['empty', Response.json({})],
    ['invalid', Response.json({ waiting: 1, busy: -1 })],
    ['extra', Response.json({ busy: 1, extensions: [] })],
    ['redirect', Response.redirect('https://redirect.example/wake')],
    ['unavailable', Response.json({ busy: 1 }, { status: 503 })],
    ['failed', undefined],
  ])
  const direct = [...answers.keys()].map((name) => ({
    name,
    group: 'hosted',
    origin: `https://${name}.example`,
  }))
  const requests: Request[] = []
  const stub = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init)
    requests.push(request)
    const response = answers.get(new URL(request.url).hostname.split('.')[0])
    if (!response) throw new Error('offline')
    return response
  })
  onTestFinished(() => stub.mockRestore())
  const userHome = await temp('ultimate-projects-')
  await mkdir(join(userHome, '.ultimate'))
  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify({ projects: { direct } }),
  )
  const host = createTestExtensionHost({
    userHome,
    projects: async () => [],
    want: () => undefined,
  })
  const signal = new AbortController().signal
  expect(await remoteMachines(host)).toEqual(new Map())
  expect((await reachable(host)).spokes).toEqual([])
  expect(await list(host, signal)).toEqual([])
  expect(await list(host, signal, { local: true, rail: true })).toEqual([])
  expect(requests).toEqual([])

  const rows = direct.map(({ name, group, origin }) => ({
    name,
    machine: group,
    url: origin,
    current: false,
  }))
  const result = await list(host, signal, { rail: true })
  expect(result).toStrictEqual([
    { ...rows[0], waiting: 1 },
    { ...rows[1], busy: 1 },
    ...rows.slice(2),
  ])
  expect(await list(host, signal, { rail: true })).toEqual(result)
  expect(
    requests.map(({ method, url, headers, body, redirect }) => ({
      method,
      url,
      headers: Object.fromEntries(headers),
      body,
      redirect,
    })),
  ).toEqual(
    direct.map(({ origin }) => ({
      method: 'GET',
      url: `${origin}/_ultimate/rail`,
      headers: { origin },
      body: null,
      redirect: 'error',
    })),
  )
})
