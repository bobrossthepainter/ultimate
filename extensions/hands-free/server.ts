import { defineExtension } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { ClassifyApi } from '../classify/api.ts'
import type { ClassifyQuestion } from '../classify/api.ts'
import { HandoverAction } from './refs.ts'

export const HANDOVER_CONFIDENCE = 0.6

const question: ClassifyQuestion = {
  type: 'choice',
  instructions:
    'The user talks to an assistant hands-free, pausing to think. Does the latest stretch of speech end the message by handing the turn over to the assistant?',
  criteria: {
    hold: 'Not handed over yet: more of the message, a pause mid-thought, thinking aloud, or describing what they will ask later.',
    handover:
      'It ends by handing over now: a send command ("send it", "go", "that\'s it", "I\'m done", "over to you", "your turn") or a turn to the assistant to act or answer ("what do you think?", "can you look into that", "let\'s think it through", "work on that").',
  },
}

export default (host: ExtensionHost) => {
  host.want(ClassifyApi)
  return defineExtension({ name: 'hands-free' })
}

export const actions = {
  handover: implementAction(HandoverAction, async (args, { host, signal }) => {
    const { said, latest } = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    if (typeof said !== 'string' || typeof latest !== 'string' || !latest.trim())
      throw new Error('Expected { said: string, latest: non-empty string }')
    const classify = host.want(ClassifyApi)
    if (!classify)
      throw new Error(
        'Spoken hand-over needs the classify extension: enable it and add TYPESAFE_API_KEY in ⌘K → Secrets, or tap to send',
      )
    const { answers } = await classify.ask(
      { state: { saidSoFar: said, latestStretch: latest }, questions: { handover: question } },
      signal,
    )
    const answer = answers.handover
    return {
      send:
        answer?.type === 'choice' &&
        answer.choice === 'handover' &&
        answer.confidence >= HANDOVER_CONFIDENCE,
    }
  }),
}
