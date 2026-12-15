/** Project secret requests in the transcript and Inbox. Browser-safe; never store field values. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'

export type SecretRequest = {
  id: string
  call: string
  conversation: ConversationId
  at: number
  path: string
  machine: string
  purpose: string
  names: string[]
  describe?: Record<string, string>
}

/** A secret-request.receipt entry. Null counts mean the user cancelled. */
export type Receipt = {
  path: string
  names: string[]
  counts: { added: number; updated: number; unchanged: number } | null
}

/** The root's open cards by requesting conversation. */
export const RequestsDoc = docRef<{ open: Record<number, SecretRequest> }>('secret-request.pending')

/** `{ id, values }` on the requesting conversation; null values cancel. Returns an inline error or null. */
export const AnswerAction = actionRef<
  { id: string; values: Record<string, string> | null },
  string | null
>('secret-request', 'answer')
