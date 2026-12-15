import { Check, CircleSlash, KeyRound } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { SecretInput } from '@/components/ui/input.solid.tsx'
import {
  api,
  Card,
  defineWebExtension,
  errorMessage,
  provide,
  ROOT,
  useConversationId,
  useDocOf,
  type SolidToolProps,
  type SolidEntryProps,
} from '@/sdk/solid'
import { InboxItems } from '../inbox/ui.solid.tsx'
import { AnswerAction, RequestsDoc } from './refs.ts'
import type { Receipt, SecretRequest } from './refs.ts'

function RequestCard(props: { request: SecretRequest }) {
  const [values, setValues] = createSignal<Record<string, string>>({})
  const [error, setError] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)
  const ready = () =>
    window.isSecureContext &&
    props.request.names.every((name) => Object.hasOwn(values(), name) && !!values()[name])
  async function answer(cancel: boolean) {
    if (busy() || (!cancel && !ready())) return
    setBusy(true)
    setError(undefined)
    try {
      const problem = await api.action(
        AnswerAction,
        { id: props.request.id, values: cancel ? null : values() },
        { conversationId: props.request.conversation },
      )
      if (problem) setError(problem)
      else setValues({})
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card data-secret-request={props.request.id}>
      <header class="flex items-center gap-2 border-b border-border/60 px-3 py-2 font-mono text-[0.6875rem]">
        <KeyRound class="size-3.5 text-brand" /> Project secrets
      </header>
      <div class="flex flex-col gap-3 p-3 text-[0.8125rem]">
        <div>
          <p class="break-words">{props.request.purpose}</p>
          <p class="mt-1 font-mono text-[0.6875rem] break-all text-muted-foreground">
            {props.request.machine} · {props.request.path}
          </p>
        </div>
        <Show
          when={window.isSecureContext}
          fallback={
            <p class="text-error">Open Ultimate over HTTPS or localhost to enter secrets.</p>
          }
        >
          <For each={props.request.names}>
            {(name) => (
              <div class="flex flex-col gap-1" data-agent-secret>
                <span class="font-mono text-xs break-all">{name}</span>
                <Show when={props.request.describe && Object.hasOwn(props.request.describe, name)}>
                  <span class="text-xs break-words text-muted-foreground">
                    {props.request.describe?.[name]}
                  </span>
                </Show>
                <SecretInput
                  aria-label={`Value for ${name}`}
                  disabled={busy()}
                  required
                  ref={(field: HTMLElement) =>
                    field.addEventListener('paste', (event) => {
                      if (/[\r\n\0]/.test(event.clipboardData?.getData('text') ?? '')) {
                        event.preventDefault()
                        setError('Paste a single line without a trailing newline.')
                      }
                    })
                  }
                  value={Object.hasOwn(values(), name) ? values()[name] : ''}
                  onValueChange={(value) => {
                    setError(undefined)
                    setValues((current) => ({ ...current, [name]: value }))
                  }}
                />
              </div>
            )}
          </For>
          <p class="text-xs text-muted-foreground">
            Only names, path and change counts go to the agent. Values are saved in the project
            file, not in chat.
          </p>
        </Show>
        <Show when={error()}>
          <p role="alert" class="text-xs text-error">
            {error()}
          </p>
        </Show>
        <div class="flex items-center gap-2">
          <Button
            size="sm"
            disabled={busy() || !ready()}
            data-agent-confirm="Saves project credentials"
            onClick={() => answer(false)}
          >
            Save secrets
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy()}
            data-agent-confirm="Cancels the secret request"
            onClick={() => answer(true)}
          >
            Cancel
          </Button>
        </div>
      </div>
    </Card>
  )
}

function RequestCall(props: SolidToolProps) {
  const conversation = useConversationId()
  const pending = useDocOf(() => ROOT, RequestsDoc)
  const current = () => {
    const id = conversation()
    const request = id && pending()?.open[id]
    return request && request.call === props.call.id ? request : undefined
  }
  return (
    <Show
      when={current()}
      fallback={
        props.call.status === 'done' ? (
          <span class="flex items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
            <KeyRound class="size-3.5" />
            Requested project secrets ·{' '}
            {typeof props.call.args.writeEnv === 'string' && props.call.args.writeEnv}
          </span>
        ) : (
          props.core
        )
      }
    >
      {(request) => <RequestCard request={request()} />}
    </Show>
  )
}

function ReceiptCard(props: SolidEntryProps) {
  const receipt = () => props.entry.data as Receipt
  return (
    <Card>
      <div class="flex flex-col gap-1 px-3 py-2 font-mono text-[0.6875rem] break-all text-muted-foreground">
        <Show
          when={receipt().counts}
          fallback={
            <span class="flex items-center gap-2">
              <CircleSlash class="size-3.5" />
              Secret request cancelled
            </span>
          }
        >
          {(counts) => (
            <>
              <span class="flex items-center gap-2 text-foreground">
                <Check class="size-3.5 text-success" />
                Project secrets saved
              </span>
              <span>
                {counts().added} added · {counts().updated} updated · {counts().unchanged} unchanged
              </span>
            </>
          )}
        </Show>
        <span>
          {receipt().names.join(', ')} → {receipt().path}
        </span>
      </div>
    </Card>
  )
}

export default defineWebExtension({
  tools: { request_secrets: RequestCall },
  compact: { tools: [(call) => call.name === 'request_secrets'] },
  entries: { 'secret-request.receipt': ReceiptCard },
  provides: [
    provide(InboxItems, () => {
      const pending = useDocOf(() => ROOT, RequestsDoc)
      return createMemo(() =>
        Object.values(pending()?.open ?? {}).map((request) => ({
          key: `secret-request:${request.id}`,
          at: request.at,
          conversation: request.conversation,
          tag: 'secrets',
          title: 'Add project secrets',
          gist: request.names.join(', '),
          pane: <RequestCard request={request} />,
        })),
      )
    }),
  ],
})
