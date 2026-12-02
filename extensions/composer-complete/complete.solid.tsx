import { createMemo, For, onSettled } from 'solid-js'
import {
  createTriggerMenuController,
  textFieldAdapter,
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuItem,
  TriggerMenuList,
  TriggerMenuStatus,
} from '@/components/ui/trigger-menu.solid.tsx'
import type { TriggerDefinition } from '@/components/ui/trigger-menu.solid.tsx'
import { ROOT, useConversations, useDocOf, useSystem } from '@/sdk/solid'
import { StandingDoc } from '../subagents/ui.solid.tsx'
import { agentSuggestions, conversationSuggestions, skillSuggestions } from './suggestions.web.ts'
import type { Suggestion } from './suggestions.web.ts'

const insert = (item: { value: string }) => `${item.value} `

export function ComposerComplete(props: { editor: HTMLTextAreaElement }) {
  const system = useSystem()
  const conversations = useConversations()
  const standing = useDocOf(() => ROOT, StandingDoc)
  const menu = createTriggerMenuController()
  const escapeReachesShortcuts = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && event.target === props.editor && !menu.isOpen()) menu.close()
  }
  const closeForComposition = (event: CompositionEvent) => {
    if (event.target === props.editor) menu.close()
  }
  onSettled(() => {
    window.addEventListener('keydown', escapeReachesShortcuts, true)
    window.addEventListener('compositionstart', closeForComposition, true)
    return () => {
      window.removeEventListener('keydown', escapeReachesShortcuts, true)
      window.removeEventListener('compositionstart', closeForComposition, true)
    }
  })
  const triggers = createMemo((): TriggerDefinition[] => [
    {
      char: '/',
      boundary: 'start',
      pattern: /[\p{L}\p{N}_\-.:]/u,
      items: skillSuggestions(system()?.skills ?? []),
      insert,
    },
    { char: '@', items: agentSuggestions(standing() ?? {}), insert },
    { char: '#', items: (query) => conversationSuggestions(conversations(), query), insert },
  ])
  return (
    <TriggerMenu
      controller={menu}
      editor={textFieldAdapter(props.editor)}
      shortcut=""
      triggers={triggers()}
    >
      <TriggerMenuContent
        align="start"
        class="max-h-[min(18rem,var(--available-height))] w-[min(26rem,calc(100vw-1rem))] font-mono text-[12px]"
        data-ui="composer-complete"
        side="top"
      >
        <TriggerMenuStatus class="sr-only" />
        <TriggerMenuList>
          {(state) => (
            <For each={state.items as Suggestion[]}>
              {(item) => (
                <TriggerMenuItem
                  class="flex-col items-stretch gap-0.5 py-1.5 pointer-coarse:min-h-11"
                  keywords={item.keywords}
                  label={item.label}
                  value={item.value}
                >
                  <span class="flex min-w-0 items-center gap-2">
                    <span class="truncate text-foreground">{item.name}</span>
                    <span class="ml-auto shrink-0 text-[11px] text-muted-foreground/60">
                      {item.hint}
                    </span>
                  </span>
                  <span class="line-clamp-1 font-sans text-[11.5px] leading-snug text-muted-foreground empty:hidden">
                    {item.description}
                  </span>
                </TriggerMenuItem>
              )}
            </For>
          )}
        </TriggerMenuList>
      </TriggerMenuContent>
    </TriggerMenu>
  )
}
