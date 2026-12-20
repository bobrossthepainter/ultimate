import { ArrowUp, ChevronDown, ChevronRight, Folder, Server } from '@lucide/solid'
import { For, Show, createSignal, onCleanup, onSettled } from 'solid-js'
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

function Folders(props: { id: string; initial: string; back?: () => void; close: () => void }) {
  const [selected, setSelected] = createSignal('')
  const [draft, setDraft] = createSignal<string>()
  const [result, setResult] = createSignal<string>()
  const root = () => props.initial
  const folder = () => selected() || root()
  const path = () => draft() ?? folder()
  const samples = ['', '/docs', '/services', '/services/api', '/services/web', '/tools']
  const children = () =>
    samples.map((s) => root() + s).filter((p) => p.slice(0, p.lastIndexOf('/')) === folder())
  function browse(next: string) {
    const absolute = next.startsWith('/') ? next : `${root()}/${next}`
    if (!samples.some((s) => root() + s === absolute)) {
      setResult(`Choose an existing folder in ${root()}.`)
      return
    }
    setResult(undefined)
    setDraft(undefined)
    setSelected(absolute)
  }
  return (
    <>
      <div class="space-y-1 pr-5">
        <DialogTitle class="text-base">New conversation on {props.id}</DialogTitle>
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
            disabled={folder() === root()}
            onClick={() => browse(folder().slice(0, folder().lastIndexOf('/')))}
          >
            <ArrowUp aria-hidden="true" />
          </Button>
          <Input
            aria-label="Remote folder path"
            class="h-8"
            value={path()}
            onValueChange={(value) => {
              setResult(undefined)
              setDraft(value)
            }}
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={!path() || path() === folder()}
            onClick={() => browse(path())}
          >
            Go
          </Button>
        </Form>
        <div class="max-h-[35dvh] min-h-32 overflow-y-auto rounded-md border p-1">
          <For
            each={children()}
            fallback={<p class="py-10 text-center text-xs text-muted-foreground">No subfolders</p>}
          >
            {(child) => (
              <Button
                class="w-full justify-start font-normal"
                variant="ghost"
                onClick={() => browse(child)}
              >
                <Folder class="text-muted-foreground" aria-hidden="true" />
                <span class="min-w-0 truncate">{child.slice(child.lastIndexOf('/') + 1)}</span>
                <ChevronRight class="ml-auto text-muted-foreground" aria-hidden="true" />
              </Button>
            )}
          </For>
        </div>
      </div>
      <div class="space-y-3">
        <output class="block text-xs wrap-anywhere text-muted-foreground">
          {result() ?? 'Preview · Sample folders only'}
        </output>
        <div class="flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => (props.back ? props.back() : props.close())}
          >
            {props.back ? 'Back' : 'Cancel'}
          </Button>
          <Button
            size="sm"
            disabled={path() !== folder()}
            onClick={() =>
              setResult(`Preview · A new conversation would start in ${folder()} on ${props.id}.`)
            }
          >
            Start conversation
          </Button>
        </div>
      </div>
    </>
  )
}

function Picker(props: { close: () => void }) {
  const locations = useAction(LocationsAction, null, { conversation: ROOT })
  const [choosing, setChoosing] = createSignal<Location>()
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
    <Show
      when={choosing()}
      fallback={
        <>
          <DialogTitle class="pr-6 text-base">
            {verify() ? 'Verify SSH host key' : 'New remote conversation'}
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
                    <div class="flex items-center gap-1">
                      <Button
                        class="h-auto min-w-0 flex-1 p-2 whitespace-normal motion-safe:data-pending:animate-pulse"
                        disabled={busy()}
                        onClick={(_, { source }) => open(location, source)}
                        variant="ghost"
                      >
                        <Destination location={location} />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Choose folder on ${location.id}`}
                        disabled={busy()}
                        onClick={() => {
                          setChoosing(location)
                          setFailure(undefined)
                        }}
                      >
                        <Folder aria-hidden="true" />
                        Choose folder…
                      </Button>
                    </div>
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
      }
    >
      {(item) => (
        <Folders
          id={item().id}
          initial={item().root}
          close={props.close}
          back={() => setChoosing(undefined)}
        />
      )}
    </Show>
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
                <Folders id={match()[1]} initial={match()[2]} close={() => setChoose(false)} />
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
