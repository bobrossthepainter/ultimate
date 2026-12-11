/** The Diff tab for other extensions' browser code. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { openPanel, setUiState } from '@/sdk/solid'

/** Opens the Diff tab on `conversation`'s branch with `path` unfolded and scrolled into view. */
export function revealInDiff(conversation: ConversationId, path: string) {
  setUiState('ext.diff.focus', { conversation, path })
  openPanel('diff')
}
