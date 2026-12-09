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
import {
  commandsAt,
  ROOT,
  useCommands,
  useConversations,
  useDocOf,
  useStore,
  useSystem,
  writingAs,
} from '@/sdk/solid'
import { StandingDoc } from '../subagents/ui.solid.tsx'
import {
  agentSuggestions,
  commandPrefix,
  commandSuggestions,
  conversationSuggestions,
  skillSuggestions,
} from './suggestions.web.ts'
import type { Suggestion } from './suggestions.web.ts'
import { slashMatch } from './suggestions.web.ts'

const insert = (item: { value: string }) => `${item.value} `

export function ComposerComplete(props: { editor: HTMLTextAreaElement }) {
  const system = useSystem()
  const commands = useCommands()
  const live = useStore((current) => current)
  const available = createMemo(
    () => {
      live()
      commands()
      return new Set(commandsAt(props.editor).commands.map((command) => command.id))
    },
    {
      equals: (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
        a.size === b.size && [...a].every((id) => b.has(id)),
    },
  )
  const conversations = useConversations()
  const standing = useDocOf(() => ROOT, StandingDoc)
  const menu = createTriggerMenuController()
  let loaded: string | undefined
  const loadConversations = (query: string) => {
    loaded = query
    return conversationSuggestions(conversations(), query)
  }
  const acceptCurrent = (event: KeyboardEvent) => {
    const match = menu.getMatch()
    if (match?.trigger !== '#' || loaded === match.query) return
    event.preventDefault()
    const best = conversationSuggestions(conversations(), match.query)[0]
    if (best) menu.insert(insert(best))
    else menu.close()
  }
  const onEditorKey = (event: KeyboardEvent) => {
    if (event.target !== props.editor || event.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape' && !menu.isOpen()) menu.close()
    const plain = !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
    const accepts = (event.key === 'Enter' || event.key === 'Tab') && plain
    if (accepts && !event.defaultPrevented && menu.isOpen()) acceptCurrent(event)
  }
  const closeForComposition = (event: CompositionEvent) => {
    if (event.target === props.editor) menu.close()
  }
  onSettled(() => {
    window.addEventListener('keydown', onEditorKey, true)
    window.addEventListener('compositionstart', closeForComposition, true)
    return () => {
      window.removeEventListener('keydown', onEditorKey, true)
      window.removeEventListener('compositionstart', closeForComposition, true)
    }
  })
  const triggers = createMemo((): TriggerDefinition[] => [
    {
      char: '/',
      boundary: 'start',
      pattern: /[\p{L}\p{N}_\-.:]/u,
      spaces: 3,
      items: [
        ...skillSuggestions(system()?.skills ?? []),
        ...commandSuggestions(commands().filter((command) => available().has(command.id))),
      ],
      filter: slashMatch(available()),
      insert,
    },
    { char: '@', items: agentSuggestions(standing() ?? {}), insert },
    { char: '#', items: loadConversations, insert },
  ])
  return (
    <TriggerMenu
      controller={menu}
      onOpenChange={(open) => {
        if (!open) loaded = undefined
      }}
      editor={textFieldAdapter(props.editor)}
      shortcut=""
      onSelect={(value, details) => {
        if (!value.startsWith(commandPrefix)) return
        const id = value.slice(commandPrefix.length)
        const here = commandsAt(props.editor)
        details.preventDefault()
        if (!here.commands.some((command) => command.id === id)) return
        details.insert('')
        writingAs(details.source, () => here.run(id))
      }}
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
                  disabled={
                    item.value.startsWith(commandPrefix) &&
                    !available().has(item.value.slice(commandPrefix.length))
                  }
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
