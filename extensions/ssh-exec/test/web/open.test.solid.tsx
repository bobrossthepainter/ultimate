import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { writerNow } from '../../../../web/src/sdk/writer.ts'
import { OpenAction } from '../../refs.ts'
import { RemoteDialog } from '../../web.solid.tsx'

const open = vi.fn<(ref: unknown, args: unknown, writer: string) => Promise<unknown>>()
const switched = vi.fn<(id: number, writer: string) => void>()
vi.mock('@/sdk/solid', async (original) => ({
  ...(await original<typeof import('@/sdk/solid')>()),
  useDialog: () => [() => true, () => {}],
  useAction: () => ({ data: () => [{ id: 'build', root: '/srv/app', address: 'dev@host:22' }] }),
  api: { action: (ref: unknown, args: unknown) => open(ref, args, writerNow()) },
  switchConversation: (id: number) => switched(id, writerNow()),
  showSurface: () => {},
}))

const agent = createAgent()
const press = (label: string) => {
  const { ref } = agent.snapshot().find((item) => !item.offPage && item.label === label)!
  return agent.act({ steps: [{ ref, action: 'press' }] })
}

it('only resends a host fingerprint after a person confirms it, keeping a failed attempt visible', async () => {
  const fingerprint = 'SHA256:example'
  open
    .mockResolvedValueOnce({ fingerprint })
    .mockRejectedValueOnce(new Error('Host key changed'))
    .mockResolvedValueOnce({ conversation: 7 })
  const view = renderSolid(() => <RemoteDialog />)
  await settle()
  expect(await press('build /srv/app dev@host:22')).toMatchObject({ ok: true })
  expect(view.textContent).toContain(fingerprint)
  expect(await press('Trust and open')).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining('Needs a person') },
  })
  expect(open).toHaveBeenCalledExactlyOnceWith(OpenAction, { id: 'build' }, 'agent')
  const trust = view.querySelector<HTMLButtonElement>('[data-agent-confirm]')!
  trust.click()
  await settle()
  expect(open).toHaveBeenLastCalledWith(OpenAction, { id: 'build', fingerprint }, 'person')
  expect(view.querySelector('[role=alert]')?.textContent).toBe('build: Host key changed')
  expect(switched).not.toHaveBeenCalled()
  expect(trust.isConnected).toBe(false)
  expect(await press('build /srv/app dev@host:22')).toMatchObject({ ok: true })
  expect(open).toHaveBeenLastCalledWith(OpenAction, { id: 'build' }, 'agent')
  expect(switched).toHaveBeenCalledExactlyOnceWith(7, 'agent')
})

it('browses as the caller and opens only the last checked path, retaining it after a failed open', async () => {
  const root = '/srv/app'
  const folder = root + '/api'
  open
    .mockResolvedValueOnce({ root, folder: root, children: ['api'] })
    .mockResolvedValueOnce({ root, folder, children: [] })
    .mockRejectedValueOnce(new Error('Permission denied'))
    .mockResolvedValueOnce({ conversation: 8 })
  const view = renderSolid(() => <RemoteDialog />)
  await settle()
  await press('Choose folder on build')
  expect(open).toHaveBeenLastCalledWith(OpenAction, { id: 'build', browse: true }, 'agent')
  await press('api')
  expect(open).toHaveBeenLastCalledWith(OpenAction, { id: 'build', browse: true, folder }, 'agent')
  await press('Start conversation')
  expect(view.querySelector('[role=alert]')?.textContent).toContain('Permission denied')
  expect(view.querySelector('input')?.value).toBe(folder)
  expect(switched).not.toHaveBeenCalled()
  const start = [...view.querySelectorAll('button')].find(
    (button) => button.textContent === 'Start conversation',
  )!
  start.click()
  await settle()
  expect(open).toHaveBeenLastCalledWith(OpenAction, { id: 'build', folder }, 'person')
  expect(switched).toHaveBeenCalledExactlyOnceWith(8, 'person')
})
