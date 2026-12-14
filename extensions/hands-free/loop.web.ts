import { cell } from '../../lib/cell.web.ts'
import type { Recorded, Sink, Take } from '../dictation/ui.solid.tsx'

export const PAUSE_MS = 1200
export const QUIET_END_MS = 120_000
const SHORT_VOICE_MS = 120
const MAX_TAKE_MS = 20_000
const QUEUE = /(?:^|[,\s]+)(?:(?:queue|cue) it|after your answer)[.!?…]*$/i
const VOICED_MS = 400
const MIC_HISS_LEVEL = 0.01
const VOICE_OVER_FLOOR = 1.25
const SPEECH_PEAK_DECAY_MS = 2000
const SPEECH_PEAK_FRACTION = 0.2
const NOISY_ROOM_LEVEL = 0.2
const FLOOR_RISE_MS = 1000
const FLOOR_FALL_MS = 100
const NOISY_HINT_MS = 3000
const QUIT_LISTENING = /(?:^|,\s*|\s)(?:(?:quit|stop)\s+listening|hör\s+auf,?\s+zuzuhören)[.!?…]*$/i

function playbackCommand(text: string) {
  const word = text.toLowerCase().replace(/[.!?…]+$/, '')
  if (word === 'next') return 'next'
  if (word === 'stop' || word === 'halt') return 'stopSpeaking'
  if (word === 'wait' || word === 'pause' || word === 'warte') return 'pause'
  if (word === 'resume' || word === 'continue' || word === 'weiter') return 'resume'
  return undefined
}

export type Phase = 'off' | 'listening' | 'sending' | 'waiting' | 'speaking'

export type Answer = { entry: number; text: string }

type Ending = { ours: boolean; force: boolean; voiced: boolean; reading?: Answer }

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
  const noisy = cell(false)
  const heard = cell('')
  const error = cell<string | undefined>(undefined)
  let generation = 0
  let current: (Take & { ending: Ending }) | undefined
  let chunks = Promise.resolve()
  let stopLevel: (() => void) | undefined
  let takeStart = 0
  let floor = MIC_HISS_LEVEL
  let speechPeak = 0
  let peak = 0
  let noisySince = 0
  let voicedMs = 0
  let lastFrame = 0
  let quietSince = 0
  let lastVoice = 0
  let submitting = false
  let released: Promise<void> = Promise.resolve()
  let processing = 0
  let busy = false
  let reading: Answer | undefined
  const answers: Answer[] = []

  const turn = (gen: number) => gen === generation && phase.get() !== 'off'
  const failed = (failure: unknown) =>
    error.set(failure instanceof Error ? failure.message : String(failure))

  function arm() {
    const gen = generation
    const ending: Ending = { force: false, ours: false, voiced: false, reading }
    const sink: Sink = {
      recording: () => {
        quietSince = takeStart = deps.now()
      },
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
    peak = voicedMs = lastFrame = 0
  }

  function cut(force: boolean) {
    const take = current
    if (!take) return
    current = undefined
    take.ending.ours = true
    take.ending.force = force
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
    let said = heard.get()
    try {
      const voiced = ending.voiced || (!ending.reading && recorded.spoke)
      const transcript = voiced ? (await deps.transcribe(recorded)).trim() : ''
      const quit = QUIT_LISTENING.exec(transcript)
      const latest = quit ? transcript.slice(0, quit.index).trimEnd() : transcript
      if (!turn(gen)) {
        if (latest) keep(latest)
        return
      }
      if (ending.reading && !quit) {
        const command = playbackCommand(latest)
        if (command) {
          if (reading === ending.reading) deps[command]()
          return
        }
      }
      if (latest) said = said ? `${said} ${latest}` : latest
      if (!ending.reading || quit) heard.set(said)
      if (quit) return stop()
      const queue = QUEUE.exec(said)
      const message = queue ? said.slice(0, queue.index).trimEnd() : said
      if (!message) return heard.set('')
      const send = ending.force || queue || (latest && (await deps.handover(message, latest)))
      if (!turn(gen)) {
        if (ending.reading && send && latest) keep(latest)
        return
      }
      if (!send) return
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
      if (turn(gen)) {
        heard.set(said)
        failed(failure)
      } else if (phase.get() === 'off')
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
    const level = deps.level()
    const smoothing = level > floor ? FLOOR_RISE_MS : FLOOR_FALL_MS
    floor += (level - floor) * Math.min(1, elapsed / smoothing)
    speechPeak *= Math.exp(-elapsed / SPEECH_PEAK_DECAY_MS)
    const gate = Math.max(
      MIC_HISS_LEVEL,
      floor * VOICE_OVER_FLOOR,
      floor + (speechPeak - floor) * SPEECH_PEAK_FRACTION,
    )
    if (level > gate) {
      if (!voicedMs) current.ending.reading = reading
      peak = Math.max(peak, level)
      voicedMs += elapsed
      if (voicedMs >= SHORT_VOICE_MS) speechPeak = Math.max(speechPeak, level)
      quietSince = lastVoice = now
    } else if (phase.get() === 'listening' && now - lastVoice >= QUIET_END_MS) return stop()
    current.ending.voiced =
      peak > gate && voicedMs >= (current.ending.reading ? SHORT_VOICE_MS : VOICED_MS)
    if (!noisySince && floor > NOISY_ROOM_LEVEL && now - quietSince >= PAUSE_MS) noisySince = now
    noisy.set(noisySince > 0 && now - noisySince < NOISY_HINT_MS && floor > NOISY_ROOM_LEVEL)
    if (now - takeStart >= MAX_TAKE_MS) {
      if (current.ending.reading && !current.ending.voiced) {
        void current.cancel()
        arm()
      } else cut(false)
    } else if (now - quietSince >= PAUSE_MS && voicedMs) {
      if (current.ending.voiced) cut(false)
      else {
        peak = voicedMs = 0
        sync()
      }
    }
  }

  function sync() {
    if (phase.get() === 'off') return
    const talking = processing || (current && voicedMs > 0)
    if (!talking && !reading && answers.length) {
      const answer = answers.shift()!
      reading = answer
      if (current) current.ending.reading = reading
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
          sync()
        })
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
    busy = false
    headphones.set(false)
    noisy.set(false)
    noisySince = speechPeak = 0
    floor = MIC_HISS_LEVEL
    const said = submitting ? '' : heard.get()
    phase.set('off')
    heard.set('')
    error.set(reason)
    if (said) keep(said)
  }

  return {
    phase,
    headphones,
    noisy,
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
