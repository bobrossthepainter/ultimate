/** Lavish sessions in the browser: what runs, and the actions that stop them. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'

export type Session = {
  id: string
  /** Who receives the notes: the conversation that started the review. */
  conversation: ConversationId
  title: string
  /** The HTML artifact under review. */
  file: string
  state: 'starting' | 'running' | 'ended' | 'failed' | 'stopped'
  /** Batches of notes the user sent so far. */
  batches: number
  /** The address to open: the Caddy address, else the loopback one. */
  url?: string
  /** The loopback address, for this machine. */
  local?: string
  startedAt: string
  endedAt?: string
  error?: string
}

/** One note the user sent: their text, and what they pointed at in the artifact when they annotated an element or a selection. */
export type Note = {
  text: string
  /** The element's tag, e.g. `p`. */
  tag?: string
  /** The CSS selector of the element. */
  selector?: string
  /** The annotated element's text, or the selected text. */
  excerpt?: string
  /** Images the user attached, as paths on this machine. */
  images?: string[]
}

/** The data of a `lavish.notes` entry: one batch of notes, or the end of the session (with its last notes, if any). */
export type Notes = {
  session: string
  title: string
  file: string
  notes: Note[]
  ended?: boolean
  url?: string
}

export type Overview = { version: string; sessions: Session[] }

/** No arguments → the pinned Lavish version and the sessions of this server. */
export const OverviewAction = actionRef<null, Overview>('lavish', 'overview')
/** `{ id }` → stops a running session; nothing comes back to the conversation. */
export const StopAction = actionRef<{ id: string }, { stopped: string }>('lavish', 'stop')
