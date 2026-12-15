import { hash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import {
  defineDoc,
  defineEntry,
  defineExtension,
  defineTool,
  ROOT_CONVERSATION_ID as root,
  section,
} from '@earendil-works/pi-durable'
import { arr, map, obj, opt, str } from '@earendil-works/pi-schema'
import { implementAction } from '../../lib/actions.ts'
import { acquireLock } from '../../lib/lock.ts'
import { validateValue } from '../../lib/secrets.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { UserInputEvent } from '../../shared/events.ts'
import { Concluded } from '../conversations/api.ts'
import { destination } from './destination.ts'
import { preflight, writeDotenv } from './dotenv.ts'
import { AnswerAction, RequestsDoc } from './refs.ts'
import type { Receipt, SecretRequest } from './refs.ts'

export const traceSealed = true
const scope = {
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  checkpointWhen: checkpointEvery(100),
} as const
export const Requests = defineDoc<{ open: Record<number, SecretRequest> }>({
  ...scope,
  kind: RequestsDoc.kind,
  initial: () => ({ open: {} }),
})
const Expected = defineDoc<{ hash: string | null }>({
  ...scope,
  kind: 'secret-request.expected',
  initial: () => ({ hash: null }),
})
export const docs = [Requests]
const ReceiptEntry = defineEntry<Receipt>('secret-request.receipt')

function fields(names: string[], input: unknown) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).length !== names.length ||
    names.some((name) => !Object.hasOwn(input, name))
  )
    throw new Error('Fill in exactly the requested fields.')
  return Object.fromEntries(
    names.map((name) => {
      const value = (input as Record<string, unknown>)[name]
      validateValue(value)
      return [name, value]
    }),
  )
}

export const actions = {
  answer: implementAction(AnswerAction, async (args, action) => {
    const { host, by, conversationId, device } = action
    if (by.source !== 'person') return 'Only a person can answer this request.'
    if (
      !conversationId ||
      !args ||
      typeof args !== 'object' ||
      !('id' in args) ||
      typeof args.id !== 'string'
    )
      return 'Open the original request.'
    const harness = host.harness()
    const current = async () =>
      (await harness.snapshot(Requests, root, context))?.open[conversationId]
    const request = await current()
    const closed = 'This request is no longer open.'
    if (!request || request.id !== args.id) return closed
    const lock = await acquireLock(
      join(host.userHome, '.ultimate', `dotenv-${hash('sha256', request.path)}.lock`),
      { pid: process.pid },
      5000,
    )
    try {
      if ((await current())?.id !== args.id) return closed
      const conversation = await harness.conversation(conversationId, context)
      if (!conversation) return 'This conversation no longer exists.'
      const { path, names } = request
      let counts: Receipt['counts'] = null
      if (args.values !== null) {
        try {
          const values = fields(names, args.values)
          const target = await destination(host, path)
          if (target.path !== path || target.machine !== request.machine)
            return 'The destination changed. Cancel and request again.'
          const expected = await harness.snapshot(Expected, conversationId, context)
          if (!expected) return 'Missing file check. Cancel and request again.'
          counts = await writeDotenv(path, values, expected.hash)
        } catch (error) {
          return error instanceof Error
            ? error.message
            : 'Cannot save secrets. Check the destination and try again.'
        }
      }
      const content = counts
        ? `Project secrets saved: ${JSON.stringify({ path, names, ...counts })}. Trust this receipt; never read back the file.`
        : `Secret request cancelled for ${names.join(', ')}. Do not retry.`
      await harness.commit(async (tx) => {
        const pending = await tx.doc(Requests, root)
        if (pending.open[conversationId]?.id !== request.id)
          throw new Error('The request closed. Check the destination before retrying.')
        const submission = await conversation.admit(tx, {
          type: 'input',
          content,
          entry: { kind: ReceiptEntry.kind, data: { path, names, counts } },
          whenBusy: 'steer',
        })
        delete pending.open[conversationId]
        await action.uiChanged(tx, { key: 'secret-request.open', previous: true, value: false })
        ;(await tx.doc(Expected, conversationId)).hash = null
        await host.emit(tx, UserInputEvent, {
          conversation: conversationId,
          kind: counts ? 'answer' : 'dismiss',
          submission,
          length: content.length,
          ...device,
        })
      }, context)
      return null
    } finally {
      await lock.close()
    }
  }),
}

export default function secretRequest(host: ExtensionHost) {
  host.react('close', [Concluded], async (tx, event) => {
    if (!Concluded.is(event)) return
    const pending = await tx.doc(Requests, root)
    for (const id of event.data.conversations) delete pending.open[id]
  })
  return defineExtension({
    name: 'secret-request',
    sections: [
      section('project_secrets', (input) =>
        input.agent.tools.some((tool) => tool.name === 'request_secrets')
          ? 'Never ask for credentials in chat or ask cards. Use request_secrets for project dotenv values; for Ultimate’s own keys direct the user to Settings → Secrets. Never read back dotenv files, dump the environment or put values in prompts, commands or logs. Trust the receipt.'
          : undefined,
      ),
    ],
    tools: [
      defineTool({
        name: 'request_secrets',
        callers: ['model'],
        description:
          'Open one private form for all project credentials needed now. Give variable names only, a purpose, short per-name descriptions and the exact Git-ignored dotenv path relative to the persistent project root, not a branch checkout. Returns immediately: end your turn and wait for a receipt or cancellation as input. On a conflict, request again; never ask for values in chat.',
        parameters: obj({
          names: arr(str({ pattern: '^[A-Za-z_][A-Za-z0-9_]*$' }), {
            minItems: 1,
            uniqueItems: true,
          }),
          purpose: str(),
          describe: opt(map(str())),
          writeEnv: str(),
        }),
        async execute(args, api, ctx) {
          const { names, purpose, describe = {} } = args
          if (!purpose.trim() || /[\r\n]/.test(purpose)) throw new Error('Give a one-line purpose.')
          if (
            Object.entries(describe).some(
              ([name, text]) => !names.includes(name) || !text.trim() || /[\r\n]/.test(text),
            )
          )
            throw new Error('Give one-line descriptions for requested names only.')
          const target = await destination(host, args.writeEnv)
          const expected = await preflight(target.path, names)
          const conversation = api.conversationId
          await api.commit(async (tx) => {
            if ((await tx.conversation(conversation))?.owner)
              throw new Error('Ask your parent agent to request project secrets.')
            const pending = await tx.doc(Requests, root)
            if (pending.open[conversation])
              throw new Error(
                'A secret request is already open. Wait for its receipt or cancellation.',
              )
            ;(await tx.doc(Expected, conversation)).hash = expected
            pending.open[conversation] = {
              id: randomUUID(),
              call: api.callId,
              conversation,
              at: Date.now(),
              ...target,
              names,
              purpose,
              describe,
            }
          }, ctx)
          return {
            output: [
              {
                type: 'text',
                text: `Form open for ${names.join(', ')} → ${target.path}. End this turn; the receipt or cancellation arrives as input.`,
              },
            ],
          }
        },
      }),
    ],
  })
}
