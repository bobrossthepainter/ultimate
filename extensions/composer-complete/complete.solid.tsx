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
import { useAllProvided } from '@/sdk/solid'
import { CompletionTriggers } from './points.web.ts'
import type { CompletionItem } from './points.web.ts'
import { mergeTriggers } from './suggestions.web.ts'

const insert = (item: { value: string }) => `${item.value} `
const slashPattern = /[\p{L}\p{N}_\-.:]/u

export function ComposerComplete(props: { editor: HTMLTextAreaElement }) {
  const provided = useAllProvided(CompletionTriggers, () => null)
  const merged = createMemo(() => mergeTriggers(provided()))
  const menu = createTriggerMenuController()
  let loaded: string | undefined
  const loaderOf = (char: string) => {
    const items = merged().find((trigger) => trigger.char === char)?.items
    return typeof items === 'function' ? items : undefined
  }
  const acceptCurrent = (event: KeyboardEvent) => {
    const match = menu.getMatch()
    const load = match && loaderOf(match.trigger)
    if (!match || !load || loaded === match.query) return
    const best = load(match.query)[0]
    if (!best) {
      menu.close()
      return
    }
    event.preventDefault()
    menu.insert(insert(best))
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
  const triggers = createMemo((): TriggerDefinition[] =>
    merged().map((trigger) => {
      const items = trigger.items
      return {
        char: trigger.char,
        boundary: trigger.at ?? 'word',
        ...(trigger.char === '/' ? { pattern: slashPattern } : {}),
        items:
          typeof items === 'function'
            ? (query: string) => {
                loaded = query
                return items(query).map(toItem)
              }
            : items.map(toItem),
        insert,
      }
    }),
  )
  return (
    <TriggerMenu
      controller={menu}
      onOpenChange={(open) => {
        if (!open) loaded = undefined
      }}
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
            <For each={state.items as CompletionItem[]}>
              {(item) => (
                <TriggerMenuItem
                  class="flex-col items-stretch gap-0.5 py-1.5 pointer-coarse:min-h-11"
                  keywords={item.keywords ? [...item.keywords] : undefined}
                  label={item.label}
                  value={item.value}
                >
                  <span class="flex min-w-0 items-center gap-2">
                    <span class="truncate text-foreground">{item.title ?? item.value}</span>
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

const toItem = (item: CompletionItem) => ({
  ...item,
  keywords: item.keywords ? [...item.keywords] : undefined,
})
