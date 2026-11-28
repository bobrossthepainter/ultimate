import { defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { OPENAI_SECRET as SECRET } from '../../lib/openai.ts'
import { NO_TRANSCRIBER, transcribe, transcriber } from '../../lib/transcribe.ts'
import type { JsonObject } from '@earendil-works/pi-durable'
import { readSettings, updateSettings, userSettingsPath } from '../../lib/settings.ts'
import { Transcriber } from './api.ts'
import { SetSettingsAction, SettingsAction, StatusAction, TranscribeAction } from './refs.ts'
import type { DictationSettings } from './refs.ts'

const TIMEOUT_MS = 65_000

const action12MbAudioLimit = 8 * 1024 * 1024
export { action12MbAudioLimit as MAX_AUDIO_BYTES }

export const secrets = [
  {
    name: SECRET,
    description: 'OpenAI API key for voice input in the composer (speech to text)',
    url: 'https://platform.openai.com/api-keys',
    provider: 'openai',
  },
]

const DEFAULTS: DictationSettings = { talk: 'tap', shortcut: 'mod+shift+space', cues: true }

function dictationSettings(settings: JsonObject): DictationSettings {
  const stored = settings.dictation
  const { talk, shortcut, cues } =
    stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
  return {
    talk: talk === 'hold' || talk === 'tap' ? talk : DEFAULTS.talk,
    shortcut: typeof shortcut === 'string' && shortcut.trim() ? shortcut : DEFAULTS.shortcut,
    cues: typeof cues === 'boolean' ? cues : DEFAULTS.cues,
  }
}

type VoiceHost = Pick<ExtensionHost, 'userHome' | 'modelRuntime' | 'want'>

const provided = async (host: VoiceHost, signal: AbortSignal) => {
  const point = host.want(Transcriber)
  if (!point) return undefined
  const using = await transcriber(host, signal)
  return using && 'local' in using ? undefined : point
}

export default (host: ExtensionHost) => {
  host.want(Transcriber)
  return defineExtension({ name: 'dictation' })
}

export const actions = {
  status: implementAction(
    StatusAction,
    async (_args, { host, signal }) =>
      (await provided(host, signal))?.status(signal) ??
      ((await transcriber(host, signal))
        ? { available: true as const }
        : { available: false as const, reason: NO_TRANSCRIBER, secret: SECRET }),
  ),

  settings: implementAction(SettingsAction, async (_args, { host }) =>
    dictationSettings(await readSettings(userSettingsPath(host.userHome))),
  ),

  setSettings: implementAction(SetSettingsAction, async (args, { host }) => {
    const { talk, shortcut, cues } =
      args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    if (
      (talk !== undefined && talk !== 'hold' && talk !== 'tap') ||
      (shortcut !== undefined && (typeof shortcut !== 'string' || !shortcut.trim())) ||
      (cues !== undefined && typeof cues !== 'boolean')
    )
      throw new Error('Expected { talk?: "hold" | "tap", shortcut?: string, cues?: boolean }')
    let next = DEFAULTS
    await updateSettings(userSettingsPath(host.userHome), (settings) => {
      const stored = settings.dictation
      const dictation: JsonObject =
        stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
      if (talk !== undefined) dictation.talk = talk
      if (shortcut !== undefined) dictation.shortcut = shortcut
      if (cues !== undefined) dictation.cues = cues
      settings.dictation = dictation
      next = dictationSettings(settings)
    })
    return next
  }),

  transcribe: implementAction(TranscribeAction, async (args, { host, signal }) => {
    const { audio, mimeType } = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    if (typeof audio !== 'string' || !audio || typeof mimeType !== 'string' || !mimeType)
      throw new Error('Expected { audio: base64, mimeType }')
    const bytes = Buffer.from(audio, 'base64')
    const audioOverActionLimit = bytes.byteLength > action12MbAudioLimit
    if (audioOverActionLimit) throw new Error('The recording is too large to transcribe')
    const recording = new Blob([bytes], { type: mimeType })
    const point = await provided(host, signal)
    if (!point) return { text: await transcribe(host, recording, signal) }
    const text = await point
      .transcribe(recording, AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]))
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === 'TimeoutError')
          throw new Error('Transcription timed out: try a shorter recording')
        throw error
      })
    return { text: text.trim() }
  }),
}
