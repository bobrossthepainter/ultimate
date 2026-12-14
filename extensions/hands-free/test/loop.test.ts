import { expect, it, vi } from 'vitest'
import { until } from '../../../test/helpers.ts'
import type { Recorded, Sink, Take } from '../../dictation/ui.solid.tsx'
import { createLoop, PAUSE_MS } from '../loop.web.ts'
import type { Answer } from '../loop.web.ts'

const settled = () => new Promise<void>((resolve) => setImmediate(resolve))

function fixture(handover: (latest: string) => boolean, dictationHeardVoice = true) {
  let clock = 0
  let level = 0
  let frame: (() => void) | undefined
  const sinks: Sink[] = []
  const ends: (() => Promise<void>)[] = []
  const said: string[] = []
  const kept: string[] = []
  const deps = {
    press: (sink: Sink): Take => {
      sinks.push(sink)
      sink.recording?.()
      const recorded: Recorded = {
        blob: new Blob(),
        seconds: 2,
        spoke: dictationHeardVoice,
        envelope: [],
      }
      let done = false
      const end = () => {
        if (done) return Promise.resolve()
        done = true
        return sink.finish(recorded, false)
      }
      ends.push(end)
      return {
        active: () => !done,
        started: Promise.resolve(),
        release: end,
        cancel: async () => void (done = true),
      }
    },
    onLevel: (listener: () => void) => {
      frame = listener
      return () => (frame = undefined)
    },
    level: () => level,
    now: () => clock,
    transcribe: vi.fn<() => Promise<string>>(async () => said.shift() ?? ''),
    handover: vi.fn<(all: string, latest: string) => Promise<boolean>>(async (_all, latest) =>
      handover(latest),
    ),
    submit: vi.fn<(text: string, mode: 'steer' | 'followUp') => Promise<void>>(async () => {}),
    pause: vi.fn<() => boolean>(() => true),
    resume: vi.fn<() => void>(),
    next: vi.fn<() => void>(),
    speak: vi.fn<(answer: Answer) => Promise<void>>(async () => {}),
    stopSpeaking: vi.fn<() => void>(),
    keep: (text: string) => void kept.push(text),
  }
  const loop = createLoop(deps)
  const advance = (ms: number, loud: boolean | number) => {
    level = typeof loud === 'number' ? loud : loud ? 0.5 : 0
    for (let at = 0; at < ms; at += 100) {
      clock += 100
      frame?.()
    }
  }
  const speakThenPause = async (words: string) => {
    said.push(words)
    advance(1000, true)
    advance(PAUSE_MS + 100, false)
    await until(() => said.length === 0)
    await settled()
  }
  return { loop, deps, sinks, ends, said, kept, advance, speakThenPause }
}

it('keeps listening through pauses, sends on a spoken hand-over, reads the answer, then listens again', async () => {
  const { loop, deps, sinks, speakThenPause } = fixture((latest) => /your turn/i.test(latest))
  loop.start()
  expect(loop.phase.get()).toBe('listening')

  await speakThenPause('First I want the tests fixed')
  expect(loop.phase.get()).toBe('listening')
  expect(loop.heard.get()).toBe('First I want the tests fixed')
  expect(deps.submit).not.toHaveBeenCalled()

  await speakThenPause('and then the docs. Your turn')
  await until(() => deps.submit.mock.calls.length === 1)
  loop.update(true, [])
  expect(deps.submit).toHaveBeenCalledWith(
    'First I want the tests fixed and then the docs. Your turn',
    'steer',
  )
  expect(loop.heard.get()).toBe('')

  const recordings = sinks.length
  loop.update(false, [{ entry: 7, text: 'Done: both fixed.' }])
  await until(() => loop.phase.get() === 'listening')
  expect(deps.speak).toHaveBeenCalledWith({ entry: 7, text: 'Done: both fixed.' })
  expect(loop.phase.get()).toBe('listening')
  expect(sinks.length).toBe(recordings + 1)
})

it('cuts quiet speech at the pause even when dictation marked the take silent', async () => {
  const { loop, deps, advance, said, sinks } = fixture(() => false, false)
  loop.start()
  advance(4000, 0.01)
  expect(loop.noisy.get()).toBe(false)
  said.push('A quiet thought')
  advance(700, 0.06)
  advance(300, 0.01)
  advance(100, 0.015)
  advance(PAUSE_MS - 400, 0.01)
  await loop.settled()
  expect(sinks).toHaveLength(2)
  expect(loop.heard.get()).toBe('A quiet thought')
  expect(deps.handover).toHaveBeenCalledOnce()
})

it('does not cut or send for a short click in a quiet room', async () => {
  const { loop, deps, advance, sinks, said } = fixture(() => true)
  loop.start()
  advance(1000, 0.01)
  said.push('Send it')
  advance(100, 0.9)
  advance(PAUSE_MS + 100, 0.01)
  await loop.settled()
  expect(sinks).toHaveLength(1)
  expect(deps.submit).not.toHaveBeenCalled()
})

it('finds a pause back at the room level after loud speech over a loud fan', async () => {
  const { loop, deps, advance, said, sinks } = fixture(() => false)
  loop.start()
  advance(4000, 0.25)
  expect(loop.noisy.get()).toBe(true)
  expect(sinks).toHaveLength(1)
  said.push('I can talk over this fan')
  advance(700, 0.65)
  advance(PAUSE_MS + 100, 0.25)
  await loop.settled()
  expect(loop.heard.get()).toBe('I can talk over this fan')
  expect(deps.handover).toHaveBeenCalledOnce()
  expect(sinks).toHaveLength(2)
})

it('cuts continuous loud audio every 20 seconds and checks the words in order without waiting to record', async () => {
  const { loop, deps, advance, said, sinks } = fixture(() => false)
  loop.start()
  said.push('Part one', 'and part two')
  advance(19_900, 0.5)
  expect(sinks).toHaveLength(1)
  advance(100, 0.5)
  expect(sinks).toHaveLength(2)
  advance(20_000, 0.5)
  expect(sinks).toHaveLength(3)
  await loop.settled()
  expect(deps.handover.mock.calls).toEqual([
    ['Part one', 'Part one'],
    ['Part one and part two', 'and part two'],
  ])
  expect(loop.heard.get()).toBe('Part one and part two')
  expect(deps.submit).not.toHaveBeenCalled()
})

it('a tap sends what was heard without asking for a hand-over', async () => {
  const { loop, deps, speakThenPause } = fixture(() => false)
  loop.start()
  await speakThenPause('Look at the failing build')
  loop.send()
  await until(() => deps.submit.mock.calls.length === 1)
  loop.update(true, [])
  expect(deps.submit).toHaveBeenCalledWith('Look at the failing build', 'steer')
})

it('a failed hand-over check keeps the words and keeps listening', async () => {
  const { loop, deps, speakThenPause } = fixture(() => {
    throw new Error('Spoken hand-over needs the classify extension')
  })
  loop.start()
  await speakThenPause('Check the lander')
  expect(loop.phase.get()).toBe('listening')
  expect(loop.heard.get()).toBe('Check the lander')
  expect(loop.error.get()).toContain('classify')
  expect(deps.submit).not.toHaveBeenCalled()
})

it('a failed send keeps the words and listens again', async () => {
  const { loop, deps, speakThenPause } = fixture(() => true)
  deps.submit.mockRejectedValueOnce(new Error('Conversation #7 is concluded'))
  loop.start()
  await speakThenPause('Ship it. Your turn')
  await until(() => loop.error.get() !== undefined)
  expect(loop.phase.get()).toBe('listening')
  expect(loop.heard.get()).toBe('Ship it. Your turn')
  expect(loop.error.get()).toBe('Conversation #7 is concluded')
})

it('quit listening stops before hand-over and keeps only the preceding words, unsent', async () => {
  const { loop, deps, kept, speakThenPause } = fixture(() => true)
  loop.start()
  await speakThenPause('Keep this draft. Quit listening!')
  await loop.settled()
  expect(loop.phase.get()).toBe('off')
  expect(deps.handover).not.toHaveBeenCalled()
  expect(deps.submit).not.toHaveBeenCalled()
  expect(kept).toEqual(['Keep this draft.'])
  expect(loop.error.get()).toBe('Hands-free stopped: what it heard is kept in the box')
})

it('a stop keeps what was heard and the cut recording in the box, unsent', async () => {
  const { loop, deps, said, kept, advance, speakThenPause } = fixture(() => false)
  loop.start()
  await speakThenPause('Move the button next to the mic')
  said.push('and keep the pill to one line')
  advance(1000, true)
  loop.stop()
  await loop.settled()
  expect(kept).toEqual(['Move the button next to the mic', 'and keep the pill to one line'])
  expect(loop.error.get()).toBe('Hands-free stopped: what it heard is kept in the box')
  expect(deps.submit).not.toHaveBeenCalled()
})

it('a microphone that ends on its own still transcribes the take and keeps everything', async () => {
  const { loop, ends, said, kept, advance, speakThenPause } = fixture(() => false)
  loop.start()
  await speakThenPause('First part')
  said.push('second part')
  advance(500, true)
  await ends.at(-1)!()
  expect(kept).toEqual(['First part', 'second part'])
  expect(loop.phase.get()).toBe('off')
  expect(loop.error.get()).toBe(
    'The microphone stopped: start hands-free again; what it heard is kept in the box',
  )
})

it('takes a steer and a queued follow-up while working, and reads both answers in order', async () => {
  const { loop, deps, speakThenPause } = fixture((latest) => latest.endsWith('your turn'))
  const first = Promise.withResolvers<void>()
  deps.speak.mockReturnValueOnce(first.promise)
  loop.start()
  loop.update(true, [])
  await speakThenPause('Use pnpm, your turn')
  await speakThenPause('Then check the docs')
  await speakThenPause('Queue it.')
  expect(deps.submit.mock.calls).toEqual([
    ['Use pnpm, your turn', 'steer'],
    ['Then check the docs', 'followUp'],
  ])
  expect(loop.phase.get()).toBe('waiting')
  loop.update(true, [{ entry: 1, text: 'Tests pass.' }])
  loop.update(false, [{ entry: 2, text: 'Docs are fine.' }])
  expect(deps.speak).toHaveBeenCalledTimes(1)
  first.resolve()
  await until(() => loop.phase.get() === 'listening')
  expect(deps.speak.mock.calls.map(([answer]) => answer.entry)).toEqual([1, 2])
})

function readingFixture() {
  const test = fixture((latest) => latest.endsWith('your turn'))
  const { loop, deps } = test
  const reading = Promise.withResolvers<void>()
  deps.speak.mockReturnValueOnce(reading.promise)
  deps.stopSpeaking.mockImplementation(() => reading.resolve())
  loop.start()
  loop.update(false, [{ entry: 1, text: 'First.\n\nSecond.' }])
  loop.setHeadphones(true)
  return test
}

it('keeps reading through clatter and unrelated speech, and discards a spike even at the take limit', async () => {
  const { loop, deps, advance, speakThenPause } = readingFixture()
  advance(19_900, false)
  advance(100, 1)
  await loop.settled()
  expect(deps.transcribe).not.toHaveBeenCalled()
  await speakThenPause('')
  await speakThenPause('Where are the plates?')
  expect(loop.heard.get()).toBe('')
  expect(deps.pause).not.toHaveBeenCalled()
  expect(deps.stopSpeaking).not.toHaveBeenCalled()
  expect(deps.submit).not.toHaveBeenCalled()
  expect(loop.phase.get()).toBe('speaking')
})

it('acts on next and stop only after transcription, without asking for a hand-over', async () => {
  const { loop, deps, advance, said, speakThenPause } = readingFixture()
  await speakThenPause('Next!')
  expect(deps.next).toHaveBeenCalledOnce()
  said.push('Stop.')
  advance(300, true)
  expect(deps.pause).not.toHaveBeenCalled()
  expect(deps.stopSpeaking).not.toHaveBeenCalled()
  advance(PAUSE_MS + 100, false)
  await loop.settled()
  expect(deps.stopSpeaking).toHaveBeenCalledOnce()
  expect(loop.phase.get()).toBe('listening')
  expect(deps.handover).not.toHaveBeenCalled()
  expect(loop.heard.get()).toBe('')
})

it('wait pauses the reading until resume, not just until the next quiet frame', async () => {
  const { deps, speakThenPause } = readingFixture()
  await speakThenPause('Wait!')
  expect(deps.pause).toHaveBeenCalledOnce()
  await speakThenPause('')
  expect(deps.resume).not.toHaveBeenCalled()
  await speakThenPause('Resume.')
  expect(deps.resume).toHaveBeenCalledOnce()
  expect(deps.handover).not.toHaveBeenCalled()
})

it('waits for speech already in progress, continues after queueing, and stops reading on a steer', async () => {
  const { loop, deps, advance, speakThenPause } = fixture(() => true)
  const reading = Promise.withResolvers<void>()
  deps.speak.mockReturnValueOnce(reading.promise)
  deps.stopSpeaking.mockImplementation(() => reading.resolve())
  loop.start()
  loop.setHeadphones(true)
  advance(600, true)
  loop.update(false, [{ entry: 1, text: 'Here is my answer.' }])
  expect(deps.speak).not.toHaveBeenCalled()
  await speakThenPause('Check the docs. Cue it.')
  expect(deps.submit).toHaveBeenLastCalledWith('Check the docs.', 'followUp')
  expect(deps.speak).toHaveBeenCalledOnce()
  await speakThenPause('Run tests after your answer.')
  expect(deps.submit).toHaveBeenLastCalledWith('Run tests', 'followUp')
  expect(deps.pause).not.toHaveBeenCalled()
  expect(deps.stopSpeaking).not.toHaveBeenCalled()
  await speakThenPause('Actually, stop the tests. Your turn')
  expect(deps.submit).toHaveBeenLastCalledWith('Actually, stop the tests. Your turn', 'steer')
  expect(deps.stopSpeaking).toHaveBeenCalledOnce()
  expect(loop.phase.get()).toBe('listening')
})
