import { button } from '@ui-sdk/core/button'
import { mount as mountPrimitive, settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import type { SystemInfo } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  posts: [] as { path: string; body: unknown }[],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const subscriptions = (harness.server = fakeSubscriptions(harness.sources))
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    const answered = subscriptions.handle(path, init)
    if (answered) return answered
    if (path === '/api/models')
      return Response.json({
        providers: [],
        models: [{ provider: 'faux', id: 'faux-1', available: true }],
      })
    harness.posts.push({ path, body: init?.body ? JSON.parse(init.body as string) : undefined })
    return Response.json({ ok: true, submissionId: 1 })
  }
  const store = createStore({
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})

import { getDraft } from '../../../../web/src/app/drafts.ts'
import { Composer } from '../../../../web/src/app/composer.solid.tsx'
import { registry, store } from '../../../../web/src/sdk/client.ts'

beforeEach(async ({ onTestFinished }) => {
  harness.sources.length = 0
  harness.posts.length = 0
  localStorage.clear()
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  store.start()
  onTestFinished(() => store.stop())
  harness.sources[0].open()
  harness.sources[0].send('system', {
    process: { pid: 1, generation: 1, booted: 0 },
    skills: [
      { name: 'verify-ui', description: 'Check a UI change', scope: 'clone', overrides: [] },
      { name: 'write-extension', description: 'Build an extension', scope: 'clone', overrides: [] },
    ],
  } as unknown as SystemInfo)
  await registry.setLoaders({
    '/extensions/composer-complete/web.solid.tsx': () => import('../../web.solid.tsx'),
  })
})
afterEach(async () => {
  await registry.setLoaders({})
  vi.unstubAllGlobals()
})

async function mount(id: number, docs: Record<string, unknown> = {}) {
  const conversation = parseConversationId(id)
  store.show(conversation)
  await settle()
  harness.server!.of(id)!.send('view', {
    conversation: { id: conversation },
    entries: [],
    docs: { 'pi.agent': { model: { provider: 'faux', modelId: 'faux-1' } }, ...docs },
  })
  await store.refreshModels()
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  return container.querySelector<HTMLTextAreaElement>('#composer-input')!
}

const person = mountPrimitive(button, {}, '<root></root>')

async function type(editor: HTMLTextAreaElement, text: string) {
  editor.focus()
  await person.type(text)
  flush()
}

async function press(editor: HTMLTextAreaElement, key: string) {
  editor.focus()
  await person.keys(key)
  flush()
}

const options = () =>
  [...document.querySelectorAll<HTMLElement>('[data-ui="composer-complete"] [role="option"]')]
    .filter((option) => !option.hidden)
    .map((option) => option.textContent)

it('offers skills after a leading / and inserts the chosen one on Enter without sending', async () => {
  const editor = await mount(31)
  await type(editor, '/wri')
  expect(options()).toEqual([expect.stringContaining('/skill:write-extension')])
  await press(editor, 'Enter')
  expect(getDraft(31).get().text).toBe('/skill:write-extension ')
  expect(document.querySelector('[data-ui="composer-complete"]')).toBeNull()
  expect(harness.posts.filter(({ path }) => path.endsWith('/submit'))).toEqual([])
  await press(editor, 'Enter')
  expect(harness.posts.filter(({ path }) => path.endsWith('/submit'))).toEqual([
    { path: '/api/conversations/31/submit', body: { text: '/skill:write-extension', images: [] } },
  ])
})

it('Escape closes the suggestions without stopping the run, and ↑ recalls queued input once they are closed', async () => {
  const editor = await mount(32, {
    'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    'pi.inbox': { items: [{ id: 320, mode: 'followUp', content: 'queued later' }] },
  })
  await type(editor, '/')
  await press(editor, 'ArrowUp')
  expect(harness.posts.some(({ path }) => path.includes('/inbox/'))).toBe(false)
  await press(editor, 'Escape')
  expect(document.querySelector('[data-ui="composer-complete"]')).toBeNull()
  expect(harness.posts.some(({ path }) => path.endsWith('/abort'))).toBe(false)
  await press(editor, 'ArrowUp')
  expect(harness.posts.at(-1)?.path).toBe('/api/conversations/32/inbox/320/cancel')
})
