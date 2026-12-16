import { ExternalLink, KeyRound } from '@lucide/solid'
import { createSignal, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { SecretInput } from '@/components/ui/input.solid.tsx'
import { api, errorMessage, ROOT, writingAs } from '@/sdk/solid'
import { FinishAction, LoginAction, LogoutAction, type McpServerStatus } from './refs.ts'

const small = 'h-6 gap-1 px-2 font-mono text-[0.6875rem] font-normal'
const options = { conversationId: ROOT }

export function SignIn(props: { server: McpServerStatus; refresh: () => void }) {
  const [step, setStep] = createSignal<{ url: string; loopback: boolean } | null>(null)
  const [address, setAddress] = createSignal('')
  const [error, setError] = createSignal<string>()
  const origin = location.protocol === 'https:' ? location.origin : undefined
  const name = () => props.server.name
  const signedIn = () => props.server.oauth === 'signed-in'
  const pending = () => props.server.oauth === 'pending' && step()
  async function run(action: Promise<unknown>) {
    setError(undefined)
    try {
      await action
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      props.refresh()
    }
  }
  const start = (returnOrigin?: string) => {
    setAddress('')
    return run(
      api.action(LoginAction, { name: name(), origin: returnOrigin }, options).then(setStep),
    )
  }
  return (
    <div class="mt-1 ml-3.5 flex flex-col gap-1.5 text-[0.6875rem] text-muted-foreground">
      <div class="flex flex-wrap items-center gap-1">
        <Show
          when={signedIn()}
          fallback={
            <Show
              when={pending()}
              fallback={
                <Button
                  size="sm"
                  variant="outline"
                  class={small}
                  aria-label={`Sign in to ${name()}`}
                  onClick={() => start(origin)}
                >
                  <KeyRound class="size-3" />{' '}
                  {props.server.oauth === 'again'
                    ? 'Sign in again'
                    : props.server.oauth === 'pending'
                      ? 'Start over'
                      : 'Sign in'}
                </Button>
              }
            >
              {(auth) => (
                <Button
                  size="sm"
                  class={small}
                  onClick={() => {
                    window.open(auth().url, '_blank', 'noopener,noreferrer')
                  }}
                >
                  Continue in browser <ExternalLink class="size-3" />
                </Button>
              )}
            </Show>
          }
        >
          <Button
            size="sm"
            variant="ghost"
            class={small}
            aria-label={`Sign out of ${name()}`}
            onClick={() => run(api.action(LogoutAction, { name: name() }, options))}
          >
            Sign out
          </Button>
        </Show>
        <Show when={origin && !signedIn() && (error() || pending()) && !step()?.loopback}>
          <Button size="sm" class={small} variant="ghost" onClick={() => start()}>
            Use loopback
          </Button>
        </Show>
      </div>
      <Show when={pending()}>
        {(auth) => (
          <div class="rounded-md border border-border/70 bg-muted/30 p-2 leading-snug">
            Approve access on{' '}
            <span class="break-all text-foreground">{new URL(auth().url).hostname}</span>.
            <Show when={auth().loopback} fallback=" You’ll return to Ultimate automatically.">
              {' '}
              If the browser can’t reach this machine, paste the full return address here.
              <Form class="mt-2 flex items-center gap-1">
                <div class="min-w-0 flex-1" data-agent-secret>
                  <SecretInput
                    aria-label="MCP return address"
                    placeholder="Return address"
                    value={address()}
                    onValueChange={setAddress}
                  />
                </div>
                <Button
                  class={small}
                  size="sm"
                  type="submit"
                  disabled={!address().trim()}
                  onClick={() =>
                    run(api.action(FinishAction, { name: name(), url: address().trim() }, options))
                  }
                >
                  Finish
                </Button>
              </Form>
            </Show>
          </div>
        )}
      </Show>
      <Show when={error()}>
        <p class="text-error">{error()}</p>
      </Show>
    </div>
  )
}

export function LoginReturn() {
  const [message, setMessage] = createSignal<string>()
  onSettled(() => {
    const url = new URL(location.href)
    if (url.searchParams.get('mcp') !== 'oauth') return
    history.replaceState(history.state, '', '/')
    setMessage('Finishing sign-in…')
    void writingAs('app', () => api.action(FinishAction, { url: url.href }, options)).then(
      (name) => setMessage(`Signed in to ${name}. You can close this tab.`),
      (error: unknown) => setMessage(errorMessage(error)),
    )
  })
  return (
    <Dialog
      open={!!message()}
      onOpenChange={(open) => {
        if (!open) setMessage(undefined)
      }}
    >
      <DialogContent class="gap-2 sm:max-w-sm">
        <DialogTitle>MCP sign-in</DialogTitle>
        <DialogDescription class="break-words">{message()}</DialogDescription>
      </DialogContent>
    </Dialog>
  )
}
