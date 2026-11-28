/** Voice input in the browser: whether a transcriber (a local `dictation.command`, an extension on the `dictation.transcriber` point or an OpenAI API key) is set up, and the transcription action. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/**
 * Whether voice input works: `available`, else `reason` says what to do, and `secret` names the missing secret whose
 * row the button opens in Secrets.
 */
export type VoiceStatus =
  | { available: true }
  | { available: false; reason: string; secret?: string }

/** The page-wide dictation settings, kept under `dictation` in the user's settings for every project. */
export type DictationSettings = { talk: 'hold' | 'tap'; shortcut: string; cues: boolean }

/** No arguments → the user's dictation settings, defaults filled in. */
export const SettingsAction = actionRef<null, DictationSettings>('dictation', 'settings')
/** Some of the dictation settings → all of them, after writing the given ones to the user's settings. */
export const SetSettingsAction = actionRef<Partial<DictationSettings>, DictationSettings>(
  'dictation',
  'setSettings',
)

/** No arguments → whether a local command, the `dictation.transcriber` point or an OpenAI API key can transcribe. */
export const StatusAction = actionRef<null, VoiceStatus>('dictation', 'status')
/** `{ audio: base64, mimeType }` → the transcribed text. Fails with a message the composer shows as is. */
export const TranscribeAction = actionRef<{ audio: string; mimeType: string }, { text: string }>(
  'dictation',
  'transcribe',
)
