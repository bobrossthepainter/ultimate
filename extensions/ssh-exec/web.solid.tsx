import { ChevronRight, Server } from '@lucide/solid'
import { For, Show, createSignal, onCleanup, onSettled } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import {
  EmptyTranscript,
  ROOT,
  api,
  defineWebExtension,
  errorMessage,
  provide,
  showSurface,
  switchConversation,
  useAction,
  useConversation,
  useDialog,
  writingAs,
} from '@/sdk/solid'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { LocationsAction, OpenAction, type Location } from './refs.ts'

const dialog = 'ssh-exec.new'
const title = 'New remote conversation'

function NewRemote() {
  const locations = useAction(LocationsAction, null, { conversation: ROOT, focus: true })
  const [, setOpen] = useDialog(dialog)
  return (
    <Show when={locations.data()?.length}>
      <Button
        class="mx-2 mb-1 justify-start text-xs font-normal text-muted-foreground"
        onClick={() => setOpen(true)}
        size="sm"
        variant="ghost"
      >
        <Server aria-hidden="true" class="size-3.5" />
        {title}
      </Button>
    </Show>
  )
}

function Destination(props: { location: Location }) {
  return (
    <span class="min-w-0 flex-1 text-left wrap-anywhere">
      <span class="font-semibold">{props.location.id}</span>{' '}
      <code class="ml-1 text-xs">{props.location.root}</code>{' '}
      <span class="block font-mono text-xs font-normal text-muted-foreground">
        {props.location.address}
      </span>
    </span>
  )
}

function Picker(props: { close: () => void }) {
  const locations = useAction(LocationsAction, null, { conversation: ROOT })
  const [verify, setVerify] = createSignal<{ location: Location; fingerprint: string }>()
  const [busy, setBusy] = createSignal(false)
  const [failure, setFailure] = createSignal<string>()
  const controller = new AbortController()
  onCleanup(() => controller.abort())

  async function open(location: Location, source: string, fingerprint?: string) {
    setBusy(true)
    setFailure(undefined)
    const close = props.close
    try {
      const result = await api.action(
        OpenAction,
        { id: location.id, fingerprint },
        { signal: controller.signal },
      )
      if ('fingerprint' in result) setVerify({ location, fingerprint: result.fingerprint })
      else
        writingAs(source, () => {
          close()
          switchConversation(parseConversationId(result.conversation))
          showSurface('agent')
        })
    } catch (error) {
      setVerify(undefined)
      setFailure(`${location.id}: ${errorMessage(error)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <DialogTitle class="pr-6 text-base">
        {verify() ? 'Verify SSH host key' : 'Choose a remote folder'}
      </DialogTitle>
      <Show
        when={verify()}
        fallback={
          <div class="-mx-2">
            <For
              each={locations.data()}
              fallback={
                <p class="px-2 text-muted-foreground">
                  {locations.error()?.message ??
                    (locations.loading()
                      ? 'Loading locations…'
                      : 'No remote locations configured.')}
                </p>
              }
            >
              {(location) => (
                <Button
                  class="h-auto w-full p-2 whitespace-normal motion-safe:data-pending:animate-pulse"
                  disabled={busy()}
                  onClick={(_, { source }) => open(location, source)}
                  variant="ghost"
                >
                  <Destination location={location} />
                  <ChevronRight class="text-muted-foreground" aria-hidden="true" />
                </Button>
              )}
            </For>
          </div>
        }
      >
        {(key) => {
          let cancel: HTMLElement | undefined
          onSettled(() => cancel?.focus())
          return (
            <>
              <Destination location={key().location} />
              <DialogDescription>
                Compare this fingerprint with the one from the machine’s console or administrator.
                Cancel unless they match exactly.
              </DialogDescription>
              <code class="rounded-md bg-muted p-3 text-xs break-all select-all">
                {key().fingerprint}
              </code>
              <div class="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  onClick={props.close}
                  ref={(button) => {
                    cancel = button
                  }}
                >
                  Cancel
                </Button>
                <Button
                  data-agent-confirm={`Trusts the SSH host key for ${key().location.address}`}
                  onClick={(_, { source }) => open(key().location, source, key().fingerprint)}
                  variant="outline"
                >
                  Trust and open
                </Button>
              </div>
            </>
          )
        }}
      </Show>
      <Show when={failure()}>
        <p role="alert" class="text-error wrap-anywhere">
          {failure()}
        </p>
      </Show>
    </>
  )
}

export function RemoteDialog() {
  const [open, setOpen] = useDialog(dialog)
  return (
    <Dialog open={open()} onOpenChange={setOpen}>
      <DialogContent class="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-md">
        <Show when={open()}>
          <Picker close={() => setOpen(false)} />
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function useRemote() {
  const conversation = useConversation()
  return () => conversation().agent.cwd?.match(/^\/\.ultimate-ssh\/([^/]+)\/[^/]+(\/.*)$/)
}

function RemoteLabel() {
  const remote = useRemote()
  return (
    <Show when={remote()}>
      {(match) => (
        <div class="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs wrap-anywhere">
          <span class="font-semibold text-brand">SSH {match()[1]}</span>
          <span>{match()[2]}</span>
        </div>
      )}
    </Show>
  )
}

export default defineWebExtension({
  provides: [
    provide(EmptyTranscript, (props) => {
      const remote = useRemote()
      return (
        <Show when={remote()} fallback={props.core}>
          {(match) => (
            <div
              class="flex min-h-[55vh] flex-col items-center justify-center gap-2 p-6 text-center wrap-anywhere"
              data-ui="empty-state"
            >
              <Server aria-hidden="true" class="size-5 text-brand" />
              <div class="text-base font-semibold">{match()[1]}</div>
              <code class="text-sm">{match()[2]}</code>
              <p class="mt-2 max-w-xs text-[0.8125rem] leading-relaxed text-muted-foreground">
                Commands run here. Edits go straight into this folder without a separate branch. The
                conversation stays on Ultimate.
              </p>
            </div>
          )}
        </Show>
      )
    }),
  ],
  slots: { 'sidebar.top': [NewRemote], overlay: [RemoteDialog], 'composer.top': [RemoteLabel] },
  commands: [{ id: dialog, title, opens: true, run: (context) => context.open(dialog) }],
})
