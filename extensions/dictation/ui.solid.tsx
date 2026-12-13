/** Dictation's page-wide microphone, for hands-free's voice loop. */

export { base64, capture } from './capture.web.ts'
/** A finished microphone take. */
export type { Recorded } from './capture.web.ts'
/** Receives a take; `finish` is told when the same sink already owns a retake. */
export type { Sink } from './capture.web.ts'
/** One press of the microphone: `started` once it records, then `release` sends it or `cancel` discards it. */
export type { Take } from './capture.web.ts'
