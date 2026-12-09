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
  ran: [] as string[],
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

import { fillComposer, getDraft } from '../../../../web/src/app/drafts.ts'
import { Composer } from '../../../../web/src/app/composer.solid.tsx'
import { api, registry, store } from '../../../../web/src/sdk/client.ts'
import { registerShortcut } from '../../../../web/src/sdk/shortcuts.ts'
import {
  ComposerRedirect,
  getConversation,
  ScopedConversation,
} from '../../../../web/src/sdk/solid.ts'
import type { UltimateContext } from '../../../../web/src/sdk/solid.ts'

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
  harness.ran.length = 0
  await registry.setLoaders({
    '/extensions/composer-complete/web.solid.tsx': () => import('../../web.solid.tsx'),
    '/extensions/agent/web.solid.tsx': () => import('../../../agent/web.solid.tsx'),
    '/extensions/demo/web.solid.tsx': async () => ({
      default: {
        commands: [
          {
            id: 'demo.compact',
            title: 'Tidy the notes',
            run: () => harness.ran.push('tidy'),
          },
          {
            id: 'demo.tidy-all',
            title: 'Tidy the notes everywhere',
            run: () => harness.ran.push('tidy all'),
          },
          {
            id: 'demo.stop',
            title: 'Halt the demo here',
            when: (context: UltimateContext) => getConversation(context.conversationId).busy,
            run: (context: UltimateContext) => harness.ran.push(`stop ${context.conversationId}`),
          },
        ],
      },
    }),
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

const disabledOptions = () =>
  [...document.querySelectorAll<HTMLElement>('[data-ui="composer-complete"] [role="option"]')]
    .filter((option) => !option.hidden && option.hasAttribute('data-disabled'))
    .map((option) => option.textContent)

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

it('Escape closes the suggestions without stopping the run, and ↑ recalls queued input once they are closed', async ({
  onTestFinished,
}) => {
  onTestFinished(
    registerShortcut('escape', () => void api.abort(parseConversationId(32)), {
      allowInInput: true,
    }),
  )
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

it('Escape stops the run when a typed /word matches no skill and no list shows', async ({
  onTestFinished,
}) => {
  onTestFinished(
    registerShortcut('escape', () => void api.abort(parseConversationId(33)), {
      allowInInput: true,
    }),
  )
  const editor = await mount(33, { 'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } } })
  await type(editor, '/zzz')
  expect(options()).toEqual([])
  await press(editor, 'Escape')
  expect(harness.posts.at(-1)?.path).toBe('/api/conversations/33/abort')
})

it('# inserts what the current text matches, also before the list catches up, and ranks a typed id first', async () => {
  const conversations = Array.from({ length: 80 }, (_, at) => ({
    id: parseConversationId(at === 0 ? 1 : 100 + at),
    title: `task ${at}`,
    busy: false,
    inputAt: at,
  }))
  harness.sources[0].send('conversations', conversations)
  const editor = await mount(34)
  await type(editor, '#17')
  await vi.waitFor(() => expect(options()[0]).toContain('#179'))
  await type(editor, '0')
  expect(options()[0]).toContain('#179')
  await press(editor, 'Tab')
  expect(getDraft(34).get().text).toBe('#170 ')
  await type(editor, '#1')
  await vi.waitFor(() => expect(options()[0]).toBe('task 0#1'))
  await press(editor, 'Enter')
  expect(getDraft(34).get().text).toBe('#170 #1 ')
  await type(editor, '#1')
  await press(editor, 'Tab')
  expect(getDraft(34).get().text).toBe('#170 #1 #1 ')
  await type(editor, '#1')
  await press(editor, 'Shift+Enter')
  expect(getDraft(34).get().text).toBe('#170 #1 #1 #1')
})

it('offers suggestions in a composer that writes a new conversation’s first prompt', async () => {
  await mount(35)
  const container = renderSolid(() => (
    <ComposerRedirect
      value={() => ({ placeholder: '', draft: 'side-first', send: async () => {} })}
    >
      <Composer dock />
    </ComposerRedirect>
  ))
  await settle()
  flush()
  const editor = container.querySelector<HTMLTextAreaElement>('#composer-input-side-first')!
  await type(editor, '/ver')
  await press(editor, 'Enter')
  expect(getDraft('side-first').get().text).toBe('/skill:verify-ui ')
})

it('/ lists the commands that apply next to skills and runs the chosen one without sending', async () => {
  const editor = await mount(36)
  await type(editor, '/tidy the notes ')
  expect(options()).toEqual([
    expect.stringContaining('Tidy the notes'),
    expect.stringContaining('Tidy the notes everywhere'),
  ])
  await press(editor, 'ArrowDown')
  await press(editor, 'ArrowUp')
  await press(editor, 'Enter')
  expect(harness.ran).toEqual(['tidy'])
  expect(getDraft(36).get().text).toBe('')
  expect(harness.posts.filter(({ path }) => path.endsWith('/submit'))).toEqual([])
})

it('/ shows a command only while its when holds, also while the list stays open', async () => {
  const editor = await mount(37)
  await type(editor, '/')
  expect(options().some((option) => option?.includes('Halt the demo here'))).toBe(false)
  fillComposer(37, '')
  flush()
  await type(editor, '/halt the')
  expect(options()).toEqual([])
  await press(editor, 'Escape')
  fillComposer(37, '')
  flush()
  harness.server!.of(37)!.send('view', {
    conversation: { id: parseConversationId(37) },
    entries: [],
    docs: {
      'pi.agent': { model: { provider: 'faux', modelId: 'faux-1' } },
      'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    },
  })
  await settle()
  flush()
  await type(editor, '/halt the')
  expect(options()).toEqual([expect.stringContaining('Halt the demo here')])
  harness.server!.of(37)!.send('view', {
    conversation: { id: parseConversationId(37) },
    entries: [],
    docs: { 'pi.agent': { model: { provider: 'faux', modelId: 'faux-1' } } },
  })
  await settle()
  flush()
  expect(disabledOptions()).toEqual([expect.stringContaining('Halt the demo here')])
  await press(editor, 'Enter')
  expect(harness.ran).toEqual([])
})

it('/ runs a command for the conversation the box writes for, not the shown one', async () => {
  await mount(38)
  const fork = parseConversationId(39)
  const container = renderSolid(() => (
    <ScopedConversation id={fork}>
      <Composer dock />
    </ScopedConversation>
  ))
  await settle()
  harness.server!.of(39)!.send('view', {
    conversation: { id: fork },
    entries: [],
    docs: {
      'pi.agent': { model: { provider: 'faux', modelId: 'faux-1' } },
      'pi.live': { run: { taskId: 3, inputs: [], turns: 0 } },
    },
  })
  await settle()
  flush()
  const editor = container.querySelector<HTMLTextAreaElement>('#composer-input-39')!
  await type(editor, '/halt the')
  expect(options()).toEqual([expect.stringContaining('Halt the demo here')])
  await press(editor, 'Enter')
  await settle()
  expect(harness.ran).toEqual(['stop 39'])
})

it('a typed /skill: with a space sends with Enter instead of reopening the skill', async () => {
  const editor = await mount(40)
  await type(editor, '/skill:verify-ui ')
  await press(editor, 'Enter')
  expect(harness.posts.filter(({ path }) => path.endsWith('/submit'))).toEqual([
    { path: '/api/conversations/40/submit', body: { text: '/skill:verify-ui', images: [] } },
  ])
})

it('/ compacts the side chat’s conversation, not the shown one', async () => {
  await mount(41)
  const fork = parseConversationId(42)
  const container = renderSolid(() => (
    <ScopedConversation id={fork}>
      <Composer dock />
    </ScopedConversation>
  ))
  await settle()
  harness.server!.of(42)!.send('view', {
    conversation: { id: fork },
    entries: [],
    docs: { 'pi.agent': { model: { provider: 'faux', modelId: 'faux-1' } } },
  })
  await settle()
  flush()
  const editor = container.querySelector<HTMLTextAreaElement>('#composer-input-42')!
  await type(editor, '/compact the context')
  await press(editor, 'Enter')
  await vi.waitFor(() =>
    expect(harness.posts.map(({ path }) => path)).toContain('/api/conversations/42/compact'),
  )
  expect(harness.posts.some(({ path }) => path === '/api/conversations/41/compact')).toBe(false)
})

it('/ keeps the highlighted command when unrelated state changes while the list is open', async () => {
  const editor = await mount(43)
  await type(editor, '/tidy the')
  await press(editor, 'ArrowDown')
  harness.server!.of(43)!.send('view', {
    conversation: { id: parseConversationId(43) },
    entries: [],
    docs: {
      'pi.agent': { model: { provider: 'faux', modelId: 'faux-1', thinkingLevel: 'high' } },
    },
  })
  await settle()
  flush()
  await press(editor, 'Enter')
  expect(harness.ran).toEqual(['tidy all'])
})
