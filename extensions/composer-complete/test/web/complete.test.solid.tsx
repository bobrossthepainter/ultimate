import { button } from '@ui-sdk/core/button'
import { mount as mountPrimitive, settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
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

import { fillComposer, getDraft } from '../../../../web/src/app/drafts.ts'
import { Composer } from '../../../../web/src/app/composer.solid.tsx'
import { api, registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { registerShortcut } from '../../../../web/src/sdk/shortcuts.ts'
import { ComposerRedirect, provide } from '../../../../web/src/sdk/solid.ts'
import { CompletionTriggers } from '../../ui.solid.tsx'
import { RootsDoc } from '../../../lineage/refs.ts'
import { Unlisted } from '../../../sidebar/ui.solid.tsx'
import { StandingDoc } from '../../../subagents/ui.solid.tsx'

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
    branchOf: { conversationId: parseConversationId(1), at: parseEntryId(1) },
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

it('another extension adds its own trigger and its own / items through CompletionTriggers', async () => {
  await registry.setLoaders({
    '/extensions/composer-complete/web.solid.tsx': () => import('../../web.solid.tsx'),
    '/extensions/emoji/web.solid.tsx': async () => ({
      default: {
        provides: [
          provide(CompletionTriggers, () => () => [
            { char: ':', items: [{ value: '🎉', label: 'tada', title: ':tada:' }] },
            {
              char: '/',
              items: [{ value: '/shrug', label: 'shrug', description: 'Insert a shrug' }],
            },
          ]),
        ],
      },
    }),
  })
  const editor = await mount(44)
  await type(editor, 'nice :ta')
  expect(options()).toEqual([expect.stringContaining(':tada:')])
  await press(editor, 'Enter')
  expect(getDraft(44).get().text).toBe('nice 🎉 ')
  fillComposer(44, '')
  flush()
  await type(editor, '/shr')
  expect(options()).toEqual([expect.stringContaining('/shrug')])
  await press(editor, 'Tab')
  expect(getDraft(44).get().text).toBe('/shrug ')
  fillComposer(44, '')
  flush()
  await type(editor, '/wri')
  expect(options()).toEqual([expect.stringContaining('/skill:write-extension')])
})

it('Enter sends a /word no item matches while another extension’s / items are still loading', async () => {
  await registry.setLoaders({
    '/extensions/composer-complete/web.solid.tsx': () => import('../../web.solid.tsx'),
    '/extensions/commands/web.solid.tsx': async () => ({
      default: {
        provides: [
          provide(CompletionTriggers, () => () => [
            {
              char: '/',
              items: (query: string) =>
                'deploy'.startsWith(query) ? [{ value: '/deploy', label: 'deploy' }] : [],
            },
          ]),
        ],
      },
    }),
  })
  const editor = await mount(45)
  await type(editor, '/no-such-item')
  await press(editor, 'Enter')
  expect(harness.posts.filter(({ path }) => path.endsWith('/submit'))).toEqual([
    { path: '/api/conversations/45/submit', body: { text: '/no-such-item', images: [] } },
  ])
})

const branchOf = { conversationId: parseConversationId(1), at: parseEntryId(1) }

it('# lists only @ultimate and the branches in flight, most recent first', async () => {
  await registry.setLoaders({
    '/extensions/composer-complete/web.solid.tsx': () => import('../../web.solid.tsx'),
    '/extensions/side-chat/web.solid.tsx': async () => ({
      default: { provides: [provide(Unlisted, () => () => new Set([65]))] },
    }),
  })
  const conversation = (id: number, title: string, rest: object = {}) => ({
    id: parseConversationId(id),
    title,
    busy: false,
    inputAt: id,
    ...rest,
  })
  harness.sources[0].send('conversations', [
    conversation(1, 'root'),
    conversation(2, 'ultimate', { label: 'agent' }),
    conversation(60, 'live branch', { branchOf }),
    conversation(61, 'newer live branch', { branchOf }),
    conversation(62, 'concluded branch', { branchOf }),
    conversation(63, 'branch of a concluded branch', {
      branchOf: { conversationId: parseConversationId(62), at: parseEntryId(1) },
    }),
    conversation(64, 'worker', {
      parentConversationId: parseConversationId(61),
      ownerTaskId: 9,
      forkOf: branchOf,
    }),
    conversation(65, 'side chat', { branchOf }),
  ])
  uiState.receive({ 'ext.conversations.concluded': [62] })
  const editor = await mount(49)
  const root = harness.server!.of(1)!
  root.send('doc', { kind: RootsDoc.kind, value: { roots: [parseConversationId(1)] } })
  root.send('doc', { kind: StandingDoc.kind, value: { ultimate: parseConversationId(2) } })
  flush()
  await type(editor, '#')
  await vi.waitFor(() =>
    expect(options()).toEqual(['newer live branch#61', 'live branch#60', 'ultimate#2']),
  )
})

it('# matches conversation titles with combining marks', async () => {
  harness.sources[0].send('conversations', [
    { id: parseConversationId(46), title: 'दिल्ली trip', busy: false, branchOf },
    { id: parseConversationId(47), title: 'cafe\u0301 menu', busy: false, branchOf },
  ])
  const editor = await mount(48)
  await type(editor, '#दिल्ली')
  await vi.waitFor(() => expect(options()).toEqual([expect.stringContaining('#46')]))
  fillComposer(48, '')
  flush()
  await type(editor, '#cafe\u0301')
  await vi.waitFor(() => expect(options()).toEqual([expect.stringContaining('#47')]))
})
