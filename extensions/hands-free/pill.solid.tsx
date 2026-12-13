import { AudioLines, Headphones, SendHorizontal, SkipForward, X } from '@lucide/solid'
import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import { createEffect, createMemo, onSettled, Show, useContext } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import {
  api,
  cn,
  column,
  composerDraft,
  ComposerRedirect,
  Contribution,
  Dictation,
  fillComposer,
  holdBundleSwitch,
  provisionsOf,
  useConversation,
  useExtensions,
  useExternal,
  writingAs,
} from '@/sdk/solid'
import type { SolidComposerProps } from '@/sdk/solid'
import { base64, capture } from '../dictation/ui.solid.tsx'
import { TranscribeAction } from '../dictation/refs.ts'
import { read, speech, stop } from '../read-aloud/ui.solid.tsx'
import { createLoop } from './loop.web.ts'
import type { Answer, Loop, Phase } from './loop.web.ts'
import { HandoverAction } from './refs.ts'
import { cell } from '../../lib/cell.web.ts'
import { meansNone } from '../../lib/errors.shared.ts'
import { deadline } from '../../lib/timers.shared.ts'

function answerOf(entry: EntryRecord): Answer | undefined {
  const message = entry.model?.[0]
  if (entry.kind !== 'pi.assistant' || message?.role !== 'assistant') return undefined
  if (message.stopReason !== 'stop' || message.content.some((block) => block.type === 'toolCall'))
    return undefined
  const text = message.content
    .flatMap((block) => (block.type === 'text' && block.text.trim() ? [block.text] : []))
    .join('\n\n')
  return text ? { entry: entry.id, text } : undefined
}

const loops = new Map<ConversationId, Loop>()
const seen = new Map<ConversationId, number>()
const changed = cell(0)
const bump = () => changed.set(changed.get() + 1)

function loopFor(id: ConversationId) {
  const known = loops.get(id)
  if (known) return known
  let speaking: string | undefined
  const ours = () => speech.state.get().key === speaking
  const loop = createLoop({
    press: (sink) => capture.press(sink),
    onLevel: capture.onLevel,
    level: () => capture.levels().at(-1) ?? 0,
    now: () => performance.now(),
    transcribe: async ({ blob }) =>
      (
        await api.action(TranscribeAction, {
          audio: await base64(blob),
          mimeType: blob.type || 'audio/webm',
        })
      ).text,
    handover: async (said, latest) => (await api.action(HandoverAction, { said, latest })).send,
    submit: async (text, mode) => {
      await writingAs('person', () => api.submit(text, mode, id))
    },
    speak: async ({ entry, text }) => {
      read(id, entry, text)
      speaking = speech.state.get().key
      await speech.idle()
    },
    stopSpeaking: () => {
      if (ours()) stop()
    },
    pause: () => ours() && speech.pause(),
    resume: () => {
      if (ours()) speech.resume()
    },
    next: () => {
      if (ours()) speech.paragraph(1)
    },
    keep: (text) => {
      const draft = composerDraft(id).text.trimEnd()
      fillComposer(id, draft ? `${draft} ${text}` : text)
    },
  })
  let release: (() => void) | undefined
  loop.phase.subscribe(() => {
    if (loop.phase.get() === 'off') {
      const held = release
      release = undefined
      if (held) void loop.settled().then(held)
    } else release ??= holdBundleSwitch()
  })
  addEventListener('pagehide', () => loop.stop())
  loop.phase.subscribe(bump)
  loop.headphones.subscribe(bump)
  loop.noisy.subscribe(bump)
  loop.heard.subscribe(bump)
  loop.error.subscribe(bump)
  loops.set(id, loop)
  return loop
}

const label: Record<Phase, string> = {
  off: 'hands-free',
  listening: 'listening',
  sending: 'sending',
  waiting: 'thinking',
  speaking: 'speaking',
}

let wakeLock: WakeLockSentinel | undefined
async function holdScreen(on: boolean) {
  if (!on) {
    await wakeLock?.release()
    wakeLock = undefined
    return
  }
  if (wakeLock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return
  wakeLock = await navigator.wakeLock.request('screen').catch(meansNone)
}

export function HandsFreeComposer(props: SolidComposerProps) {
  const conversation = useConversation()
  const redirected = useContext(ComposerRedirect)
  const id = () => (redirected() ? undefined : conversation().id)
  const loop = createMemo(() => {
    const shown = id()
    return shown === undefined ? undefined : loopFor(shown)
  })
  const version = useExternal(changed.get, changed.subscribe)
  const phase = (): Phase => (version(), loop()?.phase.get() ?? 'off')
  const heard = () => (version(), loop()?.heard.get() ?? '')
  const error = () => (version(), loop()?.error.get())
  const headphones = () => (version(), loop()?.headphones.get() ?? false)
  const listening = () => phase() !== 'speaking' || headphones()
  const noisy = () => listening() && loop()?.noisy.get()
  const hint = () => {
    if (phase() === 'waiting') return 'listening · “queue it” for a follow-up'
    if (phase() === 'speaking') return headphones() ? 'listening · “stop” or “next”' : ''
    return 'say “send it” or “your turn”'
  }
  createEffect(
    () => ({
      shown: conversation().loading ? undefined : id(),
      on: phase() !== 'off',
      entries: conversation().entries,
      busy: conversation().busy,
    }),
    ({ shown, on, entries, busy }) => {
      if (shown === undefined) return
      const last = entries.at(-1)?.id ?? 0
      const since = seen.get(shown) ?? last
      seen.set(shown, last)
      if (!on) return
      const first = entries.findLastIndex((entry) => entry.id <= since) + 1
      const replies = entries.slice(first).flatMap((entry) => answerOf(entry) ?? [])
      loopFor(shown).update(busy, replies)
    },
  )
  createEffect(
    () => phase() !== 'off',
    (on) => void holdScreen(on),
  )
  const visible = () => {
    if (document.visibilityState === 'visible' && phase() !== 'off') void holdScreen(true)
  }
  onSettled(() => {
    document.addEventListener('visibilitychange', visible)
    return () => document.removeEventListener('visibilitychange', visible)
  })

  return (
    <>
      <Show when={id() !== undefined && phase() !== 'off'}>
        <div class={cn(column(props.dock), 'pb-1.5')} data-hands-free={phase()}>
          <div class="flex min-w-0 items-center gap-2 rounded-lg border border-border/70 bg-muted/30 px-2.5 py-1 font-mono text-[0.6875rem] text-muted-foreground">
            <Button
              aria-label="Stop hands-free"
              class="h-7 shrink-0 gap-1.5 rounded-full bg-brand/15 px-2.5 font-mono text-[0.6875rem] font-normal text-brand hover:bg-brand/25 hover:text-brand pointer-coarse:h-9"
              onClick={() => loop()?.stop()}
              size={null}
              title="Stop hands-free"
              variant="ghost"
            >
              <AudioLines
                aria-hidden="true"
                class={cn('size-3.5', listening() && 'motion-safe:animate-pulse')}
              />
              {label[phase()]}
              <X aria-hidden="true" class="size-3" />
            </Button>
            <span
              class={cn('min-w-0 flex-1 truncate', error() && 'text-error')}
              data-hands-free-heard
              title={error() ?? heard()}
            >
              {error() ?? `${noisy() ? 'noisy room · ' : ''}${heard() || hint()}`}
            </span>
            <Toggle
              aria-label="Headphones: listen during playback"
              class="h-7 shrink-0 gap-1 rounded-full px-2 font-mono text-[0.6875rem] font-normal data-pressed:bg-brand/15 data-pressed:text-brand pointer-coarse:h-9"
              onPressedChange={(on) => loop()?.setHeadphones(on)}
              pressed={headphones()}
              size={null}
              title="Listen during playback for this session. Use headphones to avoid sending the speaker’s voice."
            >
              <Headphones aria-hidden="true" class="size-3.5" />
              <span class="hidden sm:inline">headphones</span>
            </Toggle>
            <Show when={listening() && phase() !== 'sending' && heard()}>
              <Button
                aria-label="Send what hands-free heard"
                class="h-7 shrink-0 gap-1 rounded-full px-2.5 font-mono text-[0.6875rem] font-normal pointer-coarse:h-9"
                onClick={() => loop()?.send()}
                size={null}
                title="Send now"
                variant="secondary"
              >
                <SendHorizontal aria-hidden="true" class="size-3" />
                send
              </Button>
            </Show>
            <Show when={phase() === 'speaking' && !headphones()}>
              <Button
                aria-label="Skip the answer and listen"
                class="h-7 shrink-0 gap-1 rounded-full px-2.5 font-mono text-[0.6875rem] font-normal pointer-coarse:h-9"
                onClick={() => loop()?.skip()}
                size={null}
                title="Stop reading and listen"
                variant="secondary"
              >
                <SkipForward aria-hidden="true" class="size-3" />
                talk
              </Button>
            </Show>
          </div>
        </div>
      </Show>
      {props.core}
    </>
  )
}

type DictationProps = NonNullable<typeof Dictation.input>

export function HandsFreeMic(props: DictationProps) {
  const extensions = useExtensions()
  const redirected = useContext(ComposerRedirect)
  const mic = createMemo(() =>
    provisionsOf(extensions(), Dictation.point)
      .filter((provision) => provision.extension !== 'hands-free')
      .at(-1),
  )
  const id = () =>
    redirected() || props.sink || props.conversation === undefined ? undefined : props.conversation
  const version = useExternal(changed.get, changed.subscribe)
  const shownLoop = () => {
    version()
    const shown = id()
    return shown === undefined ? undefined : loops.get(shown)
  }
  const running = () => (shownLoop()?.phase.get() ?? 'off') !== 'off'
  const kept = () => {
    const loop = shownLoop()
    return loop?.phase.get() === 'off' ? loop.error.get() : undefined
  }
  createEffect(kept, (message) =>
    message ? deadline(8000, () => shownLoop()?.error.set(undefined)) : undefined,
  )
  const start = () => {
    const shown = id()
    if (shown === undefined) return
    const current = loopFor(shown)
    for (const each of loops.values()) if (each !== current) each.stop()
    current.start()
  }
  return (
    <>
      <Show when={id() !== undefined}>
        <Show when={kept()}>
          {(message) => (
            <span
              class="line-clamp-2 min-w-0 font-mono text-[0.6875rem] leading-tight text-muted-foreground"
              data-hands-free-kept
              title={message()}
            >
              {message()}
            </span>
          )}
        </Show>
        <Toggle
          aria-label={running() ? 'Hands-free is on' : 'Start hands-free'}
          class="size-6 shrink-0 rounded-md text-muted-foreground data-pressed:bg-brand/15 data-pressed:text-brand pointer-coarse:size-9"
          onPointerDown={(event: PointerEvent) => event.preventDefault()}
          onPressedChange={(pressed) => (pressed ? start() : shownLoop()?.stop())}
          pressed={running()}
          size={null}
          title={
            running()
              ? 'Hands-free is on: tap to stop'
              : 'Start hands-free: pauses keep listening; say "send it" or "your turn" to send. Answers are read aloud.'
          }
          variant="ghost"
        >
          <AudioLines aria-hidden="true" class="size-3.5" />
        </Toggle>
      </Show>
      <Show when={mic()} keyed>
        {(provision) => (
          <Contribution
            fallback={(extension, error) => (
              <span class="font-mono text-[0.6875rem] text-error" role="alert">
                {extension}: {String(error)}
              </span>
            )}
            item={{
              extension: provision.extension,
              version: provision.version,
              component: provision.use,
            }}
            props={props}
          />
        )}
      </Show>
    </>
  )
}
