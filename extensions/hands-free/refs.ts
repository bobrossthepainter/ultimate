/** Hands-free in the browser: the action that decides whether a spoken stretch hands the turn over. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/**
 * `{ said, latest }` → `{ send }`: whether `latest`, the newest stretch of speech ending `said`, hands the message over
 * to the agent ("send it", "your turn", "what do you think?"). Fails without the classify extension or its key.
 */
export const HandoverAction = actionRef<{ said: string; latest: string }, { send: boolean }>(
  'hands-free',
  'handover',
)
