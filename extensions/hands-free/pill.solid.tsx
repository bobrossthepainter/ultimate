import { AudioLines, SendHorizontal, SkipForward, X } from '@lucide/solid'
import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import { createEffect, createMemo, onSettled, Show, useContext } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import {
  api,
  cn,
  column,
  ComposerRedirect,
  useConversation,
  useExternal,
  writingAs,
} from '@/sdk/solid'
import type { SolidComposerProps } from '@/sdk/solid'
import { base64, capture } from '../dictation/ui.solid.tsx'
import { TranscribeAction } from '../dictation/refs.ts'
import { speech, splitSentences } from '../read-aloud/ui.solid.tsx'
import { PrepareAction } from '../read-aloud/refs.ts'
import { createLoop } from './loop.web.ts'
import type { Loop, Phase } from './loop.web.ts'
import { HandoverAction } from './refs.ts'
import { cell } from '../../lib/cell.web.ts'
import { meansNone } from '../../lib/errors.shared.ts'

const KEY = 'hands-free'

function answerText(entry: EntryRecord) {
  const message = entry.model?.[0]
  if (entry.kind !== 'pi.assistant' || message?.role !== 'assistant') return undefined
  if (message.stopReason !== 'stop' || message.content.some((block) => block.type === 'toolCall'))
    return undefined
  const text = message.content
    .flatMap((block) => (block.type === 'text' && block.text.trim() ? [block.text] : []))
    .join('\n\n')
  return text || undefined
}

async function speak(text: string) {
  speech.load(KEY, [], true)
  for (let section = 0, sections = 1; section < sections; section++) {
    const prepared = await api.action(PrepareAction, { text, section })
    sections = prepared.sections
    if (speech.state.get().key !== KEY) return
    for (const sentence of splitSentences(prepared.spoken, true).sentences)
      speech.push(KEY, sentence)
  }
  speech.streaming(false)
  await speech.idle()
}

const loops = new Map<ConversationId, Loop>()
const seen = new Map<ConversationId, number>()
const changed = cell(0)
const bump = () => changed.set(changed.get() + 1)

function loopFor(id: ConversationId) {
  const known = loops.get(id)
  if (known) return known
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
    submit: async (text) => {
      await writingAs('person', () => api.submit(text, 'steer', id))
    },
    speak,
    stopSpeaking: () => {
      if (speech.state.get().key === KEY) speech.stop()
    },
  })
  loop.phase.subscribe(bump)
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
  createEffect(
    () => ({ phase: phase(), entries: conversation().entries, busy: conversation().busy }),
    ({ phase: now, entries, busy }) => {
      const shown = id()
      if (shown === undefined) return
      if (now !== 'waiting') {
        seen.set(shown, entries.at(-1)?.id ?? 0)
        return
      }
      const since = seen.get(shown) ?? 0
      const replies = entries.filter((entry) => entry.id > since && entry.kind === 'pi.assistant')
      if (busy || !replies.length) return
      seen.set(shown, entries.at(-1)!.id)
      void loop()?.answered(answerText(replies.at(-1)!))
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

  const toggle = () => {
    const current = loop()
    if (!current) return
    if (phase() !== 'off') return current.stop()
    for (const each of loops.values()) if (each !== current) each.stop()
    current.start()
  }
  return (
    <>
      <Show when={id() !== undefined}>
        <div class={cn(column(props.dock), 'pb-1.5')} data-hands-free={phase()}>
          <div
            class={cn(
              'flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-1 font-mono text-[0.6875rem] text-muted-foreground',
              phase() === 'off' ? 'border-transparent' : 'border-border/70 bg-muted/30',
            )}
          >
            <Toggle
              aria-label="Hands-free"
              class="h-7 shrink-0 gap-1.5 rounded-full px-2.5 font-mono text-[0.6875rem] font-normal text-muted-foreground hover:text-foreground data-pressed:bg-brand/15 data-pressed:text-brand pointer-coarse:h-9"
              onPressedChange={toggle}
              pressed={phase() !== 'off'}
              size={null}
              title={
                phase() === 'off'
                  ? 'Talk hands-free: pauses keep listening; say "send it" or "your turn" to send. Answers are read aloud.'
                  : 'Stop hands-free'
              }
              variant="ghost"
            >
              <AudioLines
                aria-hidden="true"
                class={cn('size-3.5', phase() === 'listening' && 'motion-safe:animate-pulse')}
              />
              {label[phase()]}
              <Show when={phase() !== 'off'}>
                <X aria-hidden="true" class="size-3" />
              </Show>
            </Toggle>
            <span
              class={cn('min-w-0 flex-1 truncate', error() && 'text-error')}
              data-hands-free-heard
              title={error() ?? heard()}
            >
              {error() ??
                (heard() ||
                  (phase() === 'listening'
                    ? 'say "send it" or "your turn" when you are done'
                    : ''))}
            </span>
            <Show when={phase() === 'listening' && heard()}>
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
            <Show when={phase() === 'speaking'}>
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
