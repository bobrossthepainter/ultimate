import { ArrowUp, ChevronDown, ChevronRight, Folder, Server } from '@lucide/solid'
import { For, Match, Switch, Show, createSignal, onCleanup, onSettled } from 'solid-js'
import { Input } from '@/components/ui/input.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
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
  writerNow,
  writingAs,
} from '@/sdk/solid'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { LocationsAction, OpenAction, type Location, type OpenArgs, type Folders } from './refs.ts'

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

function Picker(props: { close: () => void; initial?: OpenArgs }) {
  const locations = useAction(LocationsAction, null, { conversation: ROOT })
  const [listing, setListing] = createSignal<Folders & { id: string }>()
  const [draft, setDraft] = createSignal<string>()
  const [verify, setVerify] = createSignal<OpenArgs & { fingerprint: string }>()
  const [busy, setBusy] = createSignal(false)
  const [failure, setFailure] = createSignal<string>()
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  onSettled(() => {
    if (props.initial) void open(props.initial)
  })

  async function open(args: OpenArgs) {
    if (busy()) return
    setBusy(true)
    setFailure(undefined)
    const source = writerNow()
    const close = props.close
    try {
      const result = await api.action(OpenAction, args, { signal: controller.signal })
      if ('fingerprint' in result) {
        setVerify({ ...args, fingerprint: result.fingerprint })
      } else if ('children' in result) {
        setVerify(undefined)
        setDraft(undefined)
        setListing({ id: args.id, ...result })
      } else
        writingAs(source, () => {
          close()
          switchConversation(parseConversationId(result.conversation))
          showSurface('agent')
        })
    } catch (error) {
      setVerify(undefined)
      setFailure(`${args.id}: ${errorMessage(error)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Switch
        fallback={
          <>
            <DialogTitle class="pr-6 text-base">{title}</DialogTitle>
            <Show
              when={!props.initial}
              fallback={<Show when={busy()}>Reading remote folder…</Show>}
            >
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
                    <div class="flex items-center gap-1">
                      <Button
                        class="h-auto min-w-0 flex-1 p-2 whitespace-normal motion-safe:data-pending:animate-pulse"
                        disabled={busy()}
                        onClick={() => open({ id: location.id })}
                        variant="ghost"
                      >
                        <Destination location={location} />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Choose folder on ${location.id}`}
                        disabled={busy()}
                        onClick={() => open({ id: location.id, browse: true })}
                      >
                        <Folder aria-hidden="true" />
                        Choose folder…
                      </Button>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </>
        }
      >
        <Match when={verify()}>
          {(key) => {
            let cancel: HTMLElement | undefined
            onSettled(() => cancel?.focus())
            return (
              <>
                <DialogTitle class="pr-6 text-base">Verify SSH host key</DialogTitle>
                <Show when={locations.data()?.find((item) => item.id === key().id)}>
                  {(item) => (
                    <>
                      <Destination location={item()} />
                      <DialogDescription>
                        Compare this fingerprint with the one from the machine’s console or
                        administrator. Cancel unless they match exactly.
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
                          data-agent-confirm={`Trusts the SSH host key for ${item().address}`}
                          onClick={() => open(key())}
                          variant="outline"
                        >
                          {key().browse ? 'Trust and browse' : 'Trust and open'}
                        </Button>
                      </div>
                    </>
                  )}
                </Show>
              </>
            )
          }}
        </Match>
        <Match when={listing()}>
          {(item) => {
            const folder = () => item().folder
            const path = () => draft() ?? folder()
            const browse = (next: string) => open({ id: item().id, browse: true, folder: next })
            return (
              <>
                <div class="space-y-1 pr-5">
                  <DialogTitle class="text-base">New conversation on {item().id}</DialogTitle>
                  <DialogDescription>
                    Choose a working folder. Existing conversations stay where they are.
                  </DialogDescription>
                </div>
                <div class="space-y-2">
                  <Form class="flex items-center gap-2">
                    <Button
                      size="icon-sm"
                      variant="outline"
                      aria-label="Parent folder"
                      disabled={busy() || folder() === item().root}
                      onClick={() => browse(folder().slice(0, folder().lastIndexOf('/')) || '/')}
                    >
                      <ArrowUp aria-hidden="true" />
                    </Button>
                    <Input
                      aria-label="Remote folder path"
                      disabled={busy()}
                      class="h-8"
                      value={path()}
                      onValueChange={(value) => {
                        setFailure(undefined)
                        setDraft(value)
                      }}
                    />
                    <Button
                      type="submit"
                      size="sm"
                      variant="outline"
                      disabled={busy() || !path() || path() === folder()}
                      onClick={() => browse(path())}
                    >
                      Go
                    </Button>
                  </Form>
                  <div class="max-h-[35dvh] min-h-32 overflow-y-auto rounded-md border p-1">
                    <For
                      each={item().children}
                      fallback={
                        <p class="py-10 text-center text-xs text-muted-foreground">No subfolders</p>
                      }
                    >
                      {(child) => (
                        <Button
                          class="w-full justify-start font-normal"
                          variant="ghost"
                          disabled={busy()}
                          onClick={() => browse(`${folder() === '/' ? '' : folder()}/${child}`)}
                        >
                          <Folder class="text-muted-foreground" aria-hidden="true" />
                          <span class="min-w-0 truncate">{child}</span>
                          <ChevronRight class="ml-auto text-muted-foreground" aria-hidden="true" />
                        </Button>
                      )}
                    </For>
                  </div>
                </div>
                <div class="flex items-center justify-between gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy()}
                    onClick={() => {
                      if (props.initial) return props.close()
                      setListing(undefined)
                      setFailure(undefined)
                      setDraft(undefined)
                    }}
                  >
                    {props.initial ? 'Cancel' : 'Back'}
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy() || path() !== folder()}
                    onClick={() => open({ id: item().id, folder: folder() })}
                  >
                    Start conversation
                  </Button>
                </div>
              </>
            )
          }}
        </Match>
      </Switch>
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
  const [choose, setChoose] = createSignal(false)
  const remote = useRemote()
  return (
    <Show when={remote()}>
      {(match) => (
        <>
          <Button
            size={null}
            variant="ghost"
            class="h-auto min-w-0 flex-wrap justify-start gap-x-2 gap-y-0 whitespace-normal text-left text-xs font-normal wrap-anywhere"
            aria-label={`New conversation on ${match()[1]} in another folder`}
            onClick={() => setChoose(true)}
          >
            <span class="font-semibold text-brand">SSH {match()[1]}</span>
            <span>{match()[2]}</span>
            <ChevronDown class="size-3 text-muted-foreground" aria-hidden="true" />
          </Button>
          <Dialog open={choose()} onOpenChange={setChoose}>
            <DialogContent class="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-md">
              <Show when={choose()}>
                <Picker
                  initial={{ id: match()[1], folder: match()[2], browse: true }}
                  close={() => setChoose(false)}
                />
              </Show>
            </DialogContent>
          </Dialog>
        </>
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
