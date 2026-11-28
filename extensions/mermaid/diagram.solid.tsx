import { Code, Workflow } from '@lucide/solid'
import { createEffect, createSignal, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn, errorMessage } from '@/sdk/solid'
import type { CodeBlockRenderer } from '@/sdk/solid'
import { fillsZoom, Zoomable } from './zoom.solid.tsx'

let next = 0
const theme = () => (document.documentElement.classList.contains('dark') ? 'dark' : 'light')

function useTheme() {
  const [current, setCurrent] = createSignal<'dark' | 'light'>(theme())
  onSettled(() => {
    const observer = new MutationObserver(() => setCurrent(theme()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  })
  return current
}

export const Diagram: CodeBlockRenderer = (props) => {
  const number = ++next
  const id = `mermaid-${number}`
  const current = useTheme()
  const [root, setRoot] = createSignal<SVGSVGElement>()
  const [result, setResult] = createSignal<{ svg?: string; error?: string }>()
  const [source, setSource] = createSignal(false)
  createEffect(
    () => (props.incomplete ? undefined : { code: props.code, theme: current() }),
    (input) => {
      if (!input) return undefined
      let cancelled = false
      import('./draw.web.ts')
        .then(({ draw }) => draw(id, input.code, input.theme))
        .then(
          (svg) => !cancelled && setResult({ svg }),
          (error: unknown) => !cancelled && setResult({ error: errorMessage(error) }),
        )
      return () => {
        cancelled = true
      }
    },
  )
  const error = () =>
    result()
      ?.error?.split('\n')
      .filter((line, index, lines) => index === 0 || index === lines.length - 1)
      .join(' · ')
  const svg = () => (props.incomplete || source() ? undefined : result()?.svg)
  return (
    <Show
      when={!error() || props.incomplete}
      fallback={
        <div class="space-y-1">
          {props.core}
          <p class="font-mono text-[11px] text-error">Mermaid: {error()}</p>
        </div>
      }
    >
      <Show
        when={svg()}
        fallback={
          <div class="group relative">
            {props.core}
            <Show when={!props.incomplete && result()?.svg}>
              <Toggle class="right-9" onClick={() => setSource(false)} source />
            </Show>
          </div>
        }
      >
        {(drawn) => (
          <Zoomable
            actions={
              <Button
                aria-label={`Show source of diagram ${number}`}
                class="text-muted-foreground"
                onClick={() => setSource(true)}
                size="icon-xs"
                title="Show source"
                type="button"
                variant="ghost"
              >
                <Code />
              </Button>
            }
            class="w-full rounded-md border bg-terminal"
            name={`diagram ${number}`}
            scroller="max-h-[75vh] p-3"
            svg={root()}
            title="Diagram"
          >
            <Svg markup={drawn()} onRoot={setRoot} />
          </Zoomable>
        )}
      </Show>
    </Show>
  )
}

function Svg(props: { markup: string; onRoot: (root: SVGSVGElement | undefined) => void }) {
  let box: HTMLDivElement | undefined
  createEffect(
    () => props.markup,
    (markup) => {
      if (!box) return
      box.innerHTML = markup
      props.onRoot(box.querySelector('svg') ?? undefined)
    },
  )
  return <div ref={box} class={fillsZoom} />
}

function Toggle(props: { class: string; onClick: () => void; source: boolean }) {
  const label = () => (props.source ? 'Show diagram' : 'Show source')
  return (
    <Button
      aria-label={label()}
      class={cn(
        'absolute top-1 size-7 text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
        props.class,
      )}
      onClick={() => props.onClick()}
      size="icon"
      title={label()}
      variant="ghost"
    >
      <Show when={props.source} fallback={<Code class="size-3.5" />}>
        <Workflow class="size-3.5" />
      </Show>
    </Button>
  )
}
