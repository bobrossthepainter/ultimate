import { cell } from '../../lib/cell.web.ts'
import type { Recorded, Sink, Take } from '../dictation/ui.solid.tsx'

export const PAUSE_MS = 1200
export const QUIET_END_MS = 120_000
const VOICED_MS = 400
const VOICED_LEVEL = 0.12

export type Phase = 'off' | 'listening' | 'sending' | 'waiting' | 'speaking'

export type Answer = { entry: number; text: string }

export type LoopDeps = {
  press(sink: Sink): Take | undefined
  onLevel(listener: () => void): () => void
  level(): number
  now(): number
  transcribe(audio: Recorded): Promise<string>
  handover(said: string, latest: string): Promise<boolean>
  submit(text: string): Promise<void>
  speak(answer: Answer): Promise<void>
  stopSpeaking(): void
}

export function createLoop(deps: LoopDeps) {
  const phase = cell<Phase>('off')
  const heard = cell('')
  const error = cell<string | undefined>(undefined)
  let generation = 0
  let current: Take | undefined
  let chunks = Promise.resolve()
  let stopLevel: (() => void) | undefined
  let voicedMs = 0
  let lastFrame = 0
  let quietSince = 0
  let lastVoice = 0

  const live = (gen: number) => gen === generation && phase.get() !== 'off'
  const turn = (gen: number) =>
    gen === generation && (phase.get() === 'listening' || phase.get() === 'sending')
  const failed = (failure: unknown) =>
    error.set(failure instanceof Error ? failure.message : String(failure))

  function arm() {
    const gen = generation
    const ending = { force: false, ours: false }
    const sink: Sink = {
      finish: (recorded) => {
        if (!ending.ours) {
          if (gen === generation) stop('The microphone stopped: start hands-free again')
          return Promise.resolve()
        }
        chunks = chunks.then(() => chunk(gen, recorded, ending.force))
        return chunks
      },
      error: (message) => {
        if (gen === generation) stop(message)
      },
    }
    const take = deps.press(sink)
    if (!take) return stop('The microphone is busy: finish the other recording first')
    current = Object.assign(take, { ending })
    voicedMs = lastFrame = 0
    quietSince = deps.now()
  }

  function cut(force: boolean) {
    const take = current as (Take & { ending: { force: boolean; ours: boolean } }) | undefined
    if (!take) return
    current = undefined
    take.ending.ours = true
    take.ending.force = force
    void take.release()
    if (force) phase.set('sending')
    else arm()
  }

  async function chunk(gen: number, recorded: Recorded, force: boolean) {
    if (!turn(gen)) return
    try {
      const latest = recorded.spoke ? (await deps.transcribe(recorded)).trim() : ''
      if (!turn(gen)) return
      if (latest) heard.set(heard.get() ? `${heard.get()} ${latest}` : latest)
      const said = heard.get()
      const send = !!said && (force || (!!latest && (await deps.handover(said, latest))))
      if (!turn(gen)) return
      if (send) await submit(gen, said)
    } catch (failure) {
      if (turn(gen)) failed(failure)
    }
    if (turn(gen) && phase.get() === 'sending') listen()
  }

  async function submit(gen: number, said: string) {
    void current?.cancel()
    current = undefined
    phase.set('sending')
    await deps.submit(said)
    if (!live(gen)) return
    heard.set('')
    error.set(undefined)
    phase.set('waiting')
  }

  function frame() {
    if (!current || phase.get() !== 'listening') return
    const now = deps.now()
    const elapsed = lastFrame ? now - lastFrame : 0
    lastFrame = now
    if (deps.level() > VOICED_LEVEL) {
      voicedMs += elapsed
      quietSince = lastVoice = now
    } else if (now - lastVoice >= QUIET_END_MS) stop()
    else if (voicedMs >= VOICED_MS && now - quietSince >= PAUSE_MS) cut(false)
  }

  function listen() {
    phase.set('listening')
    lastVoice = deps.now()
    arm()
  }

  function stop(reason?: string) {
    generation++
    void current?.cancel()
    current = undefined
    stopLevel?.()
    stopLevel = undefined
    if (phase.get() === 'speaking') deps.stopSpeaking()
    phase.set('off')
    heard.set('')
    error.set(reason)
  }

  return {
    phase,
    heard,
    error,
    start() {
      if (phase.get() !== 'off') return
      generation++
      error.set(undefined)
      heard.set('')
      stopLevel = deps.onLevel(frame)
      listen()
    },
    stop,
    send() {
      if (phase.get() === 'listening') cut(true)
    },
    skip() {
      if (phase.get() !== 'speaking') return
      deps.stopSpeaking()
      listen()
    },
    async answered(answer: Answer | undefined) {
      if (phase.get() !== 'waiting') return
      const gen = generation
      if (answer) {
        phase.set('speaking')
        await deps.speak(answer).catch((failure: unknown) => live(gen) && failed(failure))
      }
      if (live(gen) && phase.get() !== 'listening') listen()
    },
  }
}

export type Loop = ReturnType<typeof createLoop>
