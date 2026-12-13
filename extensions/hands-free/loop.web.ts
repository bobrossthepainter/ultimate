import { cell } from '../../lib/cell.web.ts'
import type { Recorded, Sink, Take } from '../dictation/ui.solid.tsx'

export const PAUSE_MS = 1200
export const QUIET_END_MS = 120_000
const INTERRUPT_MS = 120
const SILENT_TAKE_MS = 60_000
const QUEUE = /(?:^|[,\s]+)(?:(?:queue|cue) it|after your answer)[.!?…]*$/i
const VOICED_MS = 400
const VOICED_LEVEL = 0.12
const QUIT_LISTENING = /(?:^|,\s*|\s)(?:(?:quit|stop)\s+listening|hör\s+auf,?\s+zuzuhören)[.!?…]*$/i

export type Phase = 'off' | 'listening' | 'sending' | 'waiting' | 'speaking'

export type Answer = { entry: number; text: string }

type Ending = { ours: boolean; force: boolean; reading?: Answer }

export type LoopDeps = {
  press(sink: Sink): Take | undefined
  onLevel(listener: () => void): () => void
  level(): number
  now(): number
  transcribe(audio: Recorded): Promise<string>
  handover(said: string, latest: string): Promise<boolean>
  submit(text: string, mode: 'steer' | 'followUp'): Promise<void>
  speak(answer: Answer): Promise<void>
  stopSpeaking(): void
  pause(): boolean
  resume(): void
  next(): void
  keep(text: string): void
}

export const KEPT = 'what it heard is kept in the box'

export function createLoop(deps: LoopDeps) {
  const phase = cell<Phase>('off')
  const headphones = cell(false)
  const heard = cell('')
  const error = cell<string | undefined>(undefined)
  let generation = 0
  let current: (Take & { ending: Ending }) | undefined
  let chunks = Promise.resolve()
  let stopLevel: (() => void) | undefined
  let voicedMs = 0
  let lastFrame = 0
  let quietSince = 0
  let lastVoice = 0
  let submitting = false
  let released: Promise<void> = Promise.resolve()
  let processing = 0
  let busy = false
  let reading: Answer | undefined
  let paused = false
  const answers: Answer[] = []

  const turn = (gen: number) => gen === generation && phase.get() !== 'off'
  const failed = (failure: unknown) =>
    error.set(failure instanceof Error ? failure.message : String(failure))

  function arm() {
    const gen = generation
    const ending: Ending = { force: false, ours: false }
    const sink: Sink = {
      finish: (recorded) => {
        if (!ending.ours && gen === generation)
          stop('The microphone stopped: start hands-free again')
        chunks = chunks.then(() => chunk(gen, recorded, ending))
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
    const take = current
    if (!take) return
    current = undefined
    take.ending.ours = true
    take.ending.force = force
    take.ending.reading = reading
    processing++
    released = take.release().finally(() => {
      processing--
      sync()
    })
    if (!reading || headphones.get()) arm()
  }

  function keep(text: string) {
    deps.keep(text)
    const reason = error.get()
    if (phase.get() === 'off' && !reason?.includes(KEPT))
      error.set(reason ? `${reason}; ${KEPT}` : `Hands-free stopped: ${KEPT}`)
  }

  async function chunk(gen: number, recorded: Recorded, ending: Ending) {
    try {
      const transcript = recorded.spoke ? (await deps.transcribe(recorded)).trim() : ''
      const quit = QUIT_LISTENING.exec(transcript)
      const latest = quit ? transcript.slice(0, quit.index).trimEnd() : transcript
      if (!turn(gen)) {
        if (latest) keep(latest)
        return
      }
      if (ending.reading && /^(stop|next)[.!?…]*$/i.test(latest)) {
        if (reading === ending.reading) {
          paused = false
          if (/^next/i.test(latest)) deps.next()
          else deps.stopSpeaking()
        }
        return
      }
      if (latest) heard.set(heard.get() ? `${heard.get()} ${latest}` : latest)
      if (quit) return stop()
      const said = heard.get()
      const queue = QUEUE.exec(said)
      const message = queue ? said.slice(0, queue.index).trimEnd() : said
      if (!message) return heard.set('')
      const send = ending.force || queue || (latest && (await deps.handover(message, latest)))
      if (!send || !turn(gen)) return
      submitting = true
      phase.set('sending')
      try {
        await deps.submit(message, queue ? 'followUp' : 'steer')
      } catch (failure) {
        if (turn(gen)) throw failure
        keep(message)
        return
      } finally {
        submitting = false
      }
      if (!turn(gen)) return
      if (!queue && reading) deps.stopSpeaking()
      heard.set('')
      error.set(undefined)
    } catch (failure) {
      if (turn(gen)) failed(failure)
      else if (phase.get() === 'off')
        error.set(
          `The last words were not transcribed: ${failure instanceof Error ? failure.message : String(failure)}`,
        )
    }
  }

  function frame() {
    if (!current) return
    const now = deps.now()
    const elapsed = lastFrame ? now - lastFrame : 0
    lastFrame = now
    if (deps.level() > VOICED_LEVEL) {
      voicedMs += elapsed
      quietSince = lastVoice = now
    } else if (phase.get() === 'listening' && now - lastVoice >= QUIET_END_MS) stop()
    else if (now - quietSince >= PAUSE_MS) {
      if (voicedMs >= (reading ? INTERRUPT_MS : VOICED_MS)) cut(false)
      else if (voicedMs) {
        voicedMs = 0
        sync()
      } else if (now - quietSince >= SILENT_TAKE_MS) {
        void current.cancel()
        arm()
      }
    }
    if (reading && !paused && (processing || voicedMs >= INTERRUPT_MS)) paused = deps.pause()
  }

  function sync() {
    if (phase.get() === 'off') return
    const talking = processing || (current && voicedMs > 0)
    if (!talking && !reading && answers.length) {
      const answer = answers.shift()!
      reading = answer
      if (!headphones.get()) {
        void current?.cancel()
        current = undefined
      }
      void deps
        .speak(answer)
        .catch((failure: unknown) => {
          if (reading === answer) failed(failure)
        })
        .then(() => {
          if (reading !== answer) return
          reading = undefined
          paused = false
          sync()
        })
    } else if (!talking && paused) {
      paused = false
      deps.resume()
    }
    const next = submitting ? 'sending' : reading ? 'speaking' : busy ? 'waiting' : 'listening'
    if (next === 'listening' && phase.get() !== next) lastVoice = deps.now()
    phase.set(next)
    if (!current && (!reading || headphones.get())) arm()
  }

  function stop(reason?: string) {
    generation++
    const take = current
    current = undefined
    if (take) {
      take.ending.ours = true
      released = take.release()
    }
    stopLevel?.()
    stopLevel = undefined
    if (reading) deps.stopSpeaking()
    reading = undefined
    answers.length = 0
    paused = busy = false
    headphones.set(false)
    const said = submitting ? '' : heard.get()
    phase.set('off')
    heard.set('')
    error.set(reason)
    if (said) keep(said)
  }

  return {
    phase,
    headphones,
    heard,
    error,
    start() {
      if (phase.get() !== 'off') return
      generation++
      error.set(undefined)
      heard.set('')
      stopLevel = deps.onLevel(frame)
      lastVoice = deps.now()
      phase.set('listening')
      arm()
    },
    stop,
    settled: () => Promise.all([released, chunks]).then(() => undefined),
    send() {
      if (!submitting) cut(true)
    },
    skip() {
      if (reading) deps.stopSpeaking()
    },
    setHeadphones(on: boolean) {
      headphones.set(on)
      if (!on && reading && current) cut(false)
      sync()
    },
    update(working: boolean, replies: Answer[]) {
      if (phase.get() === 'off') return
      busy = working
      answers.push(...replies)
      sync()
    },
  }
}

export type Loop = ReturnType<typeof createLoop>
