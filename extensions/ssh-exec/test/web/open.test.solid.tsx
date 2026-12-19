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

it('only resends a host fingerprint after a person confirms it, keeping a failed attempt visible', async () => {
  const fingerprint = 'SHA256:example'
  open
    .mockResolvedValueOnce({ fingerprint })
    .mockRejectedValueOnce(new Error('Host key changed'))
    .mockResolvedValueOnce({ conversation: 7 })
  const agent = createAgent()
  const view = renderSolid(() => <RemoteDialog />)
  const press = (label: string) => {
    const { ref } = agent.snapshot().find((item) => !item.offPage && item.label === label)!
    return agent.act({ steps: [{ ref, action: 'press' }] })
  }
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
