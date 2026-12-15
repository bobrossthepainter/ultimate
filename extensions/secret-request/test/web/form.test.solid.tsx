import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { capturePlace } from '../../../../web/src/sdk/resume-place.ts'
import { AnswerAction } from '../../refs.ts'
import extension from '../../web.solid.tsx'

const answer = vi.hoisted(() => vi.fn<typeof import('@/sdk/solid').api.action>())
vi.mock('@/sdk/solid', async (original) => ({
  ...(await original<typeof import('@/sdk/solid')>()),
  useConversationId: () => () => 12,
  useDocOf: () => () => ({
    open: {
      12: {
        id: 'req',
        call: 'call',
        conversation: 12,
        names: ['DEMO'],
        path: '/project/.env',
        purpose: 'Send mail',
        machine: 'dev',
      },
    },
  }),
  api: { action: answer },
}))

it('keeps values out of the agent and reload state and allows a person to retry a refused save', async ({
  onTestFinished,
}) => {
  vi.stubGlobal('isSecureContext', true)
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const Call = extension.tools!.request_secrets
  const card = renderSolid(() => (
    <Call
      call={{
        id: 'call',
        name: 'request_secrets',
        args: {},
        status: 'done',
        output: '',
        images: [],
        diagnostics: [],
      }}
      core={null}
    />
  ))
  const input = card.querySelector('input')!
  expect(input.type).toBe('password')
  const sentinel = 'private-draft'
  input.value = sentinel
  input.dispatchEvent(new InputEvent('input', { bubbles: true }))
  flush()
  await settle()
  const agent = createAgent()
  const snapshot = agent.snapshot()
  expect(JSON.stringify([snapshot, capturePlace({}), card.outerHTML])).not.toContain(sentinel)
  const save = snapshot.find((control) => control.label === 'Save secrets')!
  expect((await agent.act({ steps: [{ ref: save.ref, action: 'press' }] })).ok).toBe(false)
  expect(answer).not.toHaveBeenCalled()
  answer.mockResolvedValueOnce('File changed twice. Retry.').mockResolvedValueOnce(null)
  const button = card.querySelector<HTMLButtonElement>('button[data-agent-confirm]')!
  button.click()
  await settle()
  flush()
  expect(card.textContent).toContain('File changed twice')
  expect(input.value).toBe(sentinel)
  expect(input.disabled).toBe(false)
  button.click()
  await settle()
  flush()
  expect(answer).toHaveBeenLastCalledWith(
    AnswerAction,
    { id: 'req', values: { DEMO: sentinel } },
    { conversationId: 12 },
  )
  expect(input.value).toBe('')
})
