import { Reply } from '@lucide/solid'
import { onSettled } from 'solid-js'
import {
  createDropdownMenuController,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu.solid.tsx'
import { focusComposer, insertIntoComposer } from '@/sdk/solid'
import { nextTurn } from '../../lib/timers.shared.ts'
import { quote } from './quote.web.ts'

type Selected = { text: string; conversation: number; entry: number; language?: string }

const outside = '[data-tool-call-id], .not-prose, [data-message-actions], .code-block-header'

function readSelection(): { range: Range; picked: Selected } | undefined {
  const selection = getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return undefined
  const range = selection.getRangeAt(0)
  const node = range.commonAncestorContainer
  const within = node instanceof Element ? node : node.parentElement
  const message = within?.closest('[data-from], [data-message-body]')
  const row = message?.closest<HTMLElement>('[data-entry-id]')
  const transcript = row?.closest<HTMLElement>('[data-conversation-id]')
  const text = selection.toString()
  if (!row || !transcript || !text.trim() || within?.closest(outside)) return undefined
  const code = within?.closest<HTMLElement>('.code-block')
  return {
    range: range.cloneRange(),
    picked: {
      text,
      conversation: Number(transcript.dataset.conversationId),
      entry: Number(row.dataset.entryId),
      language: code ? (code.dataset.language ?? '') : undefined,
    },
  }
}

function reply(picked: Selected) {
  const editor = document.querySelector<HTMLTextAreaElement>(
    `textarea[data-conversation="${picked.conversation}"]`,
  )
  if (editor) editor.focus()
  else focusComposer()
  const draft = editor?.value ?? ''
  insertIntoComposer(
    picked.conversation,
    `${draft.trim() ? '\n\n' : ''}${quote(picked.text, picked, picked.language)}`,
  )
}

export function SelectionMenu() {
  const menu = createDropdownMenuController<Selected>()
  onSettled(() => {
    let cancel: (() => void) | undefined
    const released = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || event.button !== 0) return
      if (event.target instanceof Element && event.target.closest('[role="menu"]')) return
      cancel?.()
      cancel = nextTurn(() => {
        const found = readSelection()
        if (found) void menu.open({ payload: found.picked, anchor: found.range })
      })
    }
    document.addEventListener('pointerup', released)
    return () => {
      cancel?.()
      document.removeEventListener('pointerup', released)
    }
  })
  return (
    <DropdownMenu
      controller={menu}
      modal={false}
      onAction={() => {
        const payload = menu.getPayload()
        if (payload) reply(payload)
      }}
    >
      <DropdownMenuContent finalFocus="none" side="top">
        <DropdownMenuItem value="reply">
          <Reply />
          Reply
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
