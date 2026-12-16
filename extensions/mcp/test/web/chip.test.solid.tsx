import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { McpServerStatus } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  requests: [] as string[],
  returned: vi.fn<(url: string, source: string | null) => void>(),
  servers: [] as McpServerStatus[],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const subscriptions = fakeSubscriptions(harness.sources)
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const match = /^\/api\/extensions\/mcp\/actions\/(\w+)$/.exec(input as string)
    if (!match) return subscriptions.handle(input as string, init) ?? Response.json({ ok: true })
    harness.requests.push(match[1])
    if (match[1] === 'finish') {
      harness.returned(
        JSON.parse(init!.body as string).args.url,
        new Headers(init?.headers).get('x-ultimate-source'),
      )
      return Response.json({ result: 'calendar' })
    }
    return Response.json({ result: harness.servers })
  }
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const pageFetch = answerReadsWith(fetch)
  const store = createStore({
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
    },
    fetch: pageFetch,
  })
  const api = createApi(store, { fetch: pageFetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})

import { ROOT } from '../../../../web/src/sdk/api.ts'
import { reads, store } from '../../../../web/src/sdk/client.ts'
import { Chip } from '../../chip.solid.tsx'
import { LoginReturn } from '../../login.solid.tsx'
import { StatusAction } from '../../refs.ts'

beforeEach(() => {
  harness.sources.length = 0
  harness.requests.length = 0
})

it('polls every 2 s while a server connects, then every minute', async ({ onTestFinished }) => {
  vi.useFakeTimers()
  onTestFinished(() => {
    store.stop()
    vi.useRealTimers()
  })
  harness.servers = [{ name: 'example', source: 'user', state: 'connecting', transport: 'stdio' }]
  store.start()
  harness.sources[0].open()
  await reads.get(StatusAction.extension, StatusAction.name, null, ROOT).refetch()
  renderSolid(() => <Chip />)
  const polls = () => harness.requests.filter((name) => name === 'status').length
  await vi.advanceTimersByTimeAsync(2_100)
  flush()
  const connecting = polls()
  await vi.advanceTimersByTimeAsync(4_000)
  flush()
  expect(polls()).toBe(connecting + 2)

  harness.servers = [{ ...harness.servers[0], state: 'connected', tools: 1 }]
  await vi.advanceTimersByTimeAsync(2_100)
  flush()
  const settled = polls()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(polls()).toBe(settled)
  await vi.advanceTimersByTimeAsync(30_100)
  expect(polls()).toBe(settled + 1)
})

it('clears the OAuth response from the address bar and finishes sign-in as the app', async () => {
  history.replaceState(null, '', '/?mcp=oauth&state=nonce&code=returned')
  const url = location.href
  renderSolid(() => <LoginReturn />)
  await settle()
  flush()
  expect(location.search).toBe('')
  expect(harness.returned).toHaveBeenCalledWith(url, 'app')
  expect(document.body.textContent).toContain('Signed in to calendar')
})
