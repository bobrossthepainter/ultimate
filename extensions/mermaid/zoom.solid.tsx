import { Maximize2, Scan, ZoomIn, ZoomOut } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { createEffect, createMemo, createSignal, flush, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog.solid.tsx'
import { cn } from '@/sdk/solid'

const smallest = 0.25
const largest = 4
const step = 1.25

export const fillsZoom = '[&>svg]:block [&>svg]:h-auto [&>svg]:w-full [&>svg]:!max-w-none'

type Size = { width: number; height: number }
type Point = { x: number; y: number }
type Zoom = number | 'fit'
type Pan = Point & { left: number; top: number; moved: boolean }

function sizeOf(svg: SVGSVGElement): Size | undefined {
  const [, , width = 0, height = 0] = (svg.getAttribute('viewBox') ?? '')
    .split(/[\s,]+/)
    .map(Number)
  return width > 0 && height > 0 ? { width, height } : undefined
}

function scrollParent(element: HTMLElement): Element {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const overflow = getComputedStyle(parent).overflowY
    if (overflow === 'auto' || overflow === 'scroll') return parent
  }
  return document.scrollingElement ?? document.documentElement
}

export function Zoomable(props: {
  name: string
  title: string
  svg: SVGSVGElement | undefined
  class?: string
  scroller?: string
  expandedClass?: string
  actions?: JSX.Element
  children: JSX.Element
}) {
  const [open, setOpen] = createSignal(false)
  const size = createMemo(() => props.svg && sizeOf(props.svg))
  return (
    <>
      <ZoomFrame
        actions={props.actions}
        class={props.class}
        name={props.name}
        onExpand={() => setOpen(true)}
        scroller={props.scroller}
        size={size()}
      >
        {props.children}
      </ZoomFrame>
      <Dialog onOpenChange={(next) => setOpen(next)} open={open()}>
        <DialogContent class="flex h-[92vh] w-[96vw] max-w-[96vw] flex-col gap-0 overflow-hidden bg-terminal p-0 sm:max-w-[96vw]">
          <DialogTitle class="shrink-0 truncate border-b border-border/70 py-3 pr-12 pl-4 text-[13px] leading-snug font-normal text-foreground/90">
            {props.title}
          </DialogTitle>
          <ZoomFrame class="min-h-0 flex-1" fill name="the full view" scroller="p-4" size={size()}>
            <Copy class={cn(fillsZoom, props.expandedClass)} svg={props.svg} />
          </ZoomFrame>
        </DialogContent>
      </Dialog>
    </>
  )
}

function Copy(props: { svg: SVGSVGElement | undefined; class: string }) {
  let host: HTMLDivElement | undefined
  createEffect(
    () => props.svg,
    (svg) => {
      if (host && svg) host.replaceChildren(withOwnIds(svg))
    },
  )
  return <div class={props.class} data-agent-hidden ref={host} />
}

function withOwnIds(svg: SVGSVGElement) {
  const copy = svg.cloneNode(true) as SVGSVGElement
  const ids = new Set<string>()
  for (const element of [copy, ...copy.querySelectorAll('[id]')]) {
    if (!element.id) continue
    ids.add(element.id)
    element.id = `full-${element.id}`
  }
  const rename = (text: string) =>
    text.replace(/#([\w-]+)/g, (match, id: string) => (ids.has(id) ? `#full-${id}` : match))
  for (const element of [copy, ...copy.querySelectorAll('*')]) {
    for (const attribute of element.attributes)
      if (attribute.name === 'aria-labelledby' || attribute.name === 'aria-describedby')
        attribute.value = attribute.value
          .split(/\s+/)
          .map((id) => (ids.has(id) ? `full-${id}` : id))
          .join(' ')
      else if (attribute.value.includes('#')) attribute.value = rename(attribute.value)
  }
  for (const style of copy.querySelectorAll('style'))
    style.textContent = rename(style.textContent ?? '')
  return copy
}

function ZoomFrame(props: {
  name: string
  size: Size | undefined
  fill?: boolean
  class?: string
  scroller?: string
  actions?: JSX.Element
  onExpand?: () => void
  children: JSX.Element
}) {
  const [zoom, setZoom] = createSignal<Zoom>('fit')
  const [room, setRoom] = createSignal<Size>()
  const [panning, setPanning] = createSignal(false)
  let scroller: HTMLDivElement | undefined
  let content: HTMLDivElement | undefined
  const fitted = () => {
    const size = props.size
    const space = room()
    if (!size || !space) return 1
    const across = space.width / size.width
    return props.fill ? Math.min(across, space.height / size.height, 2) : Math.min(across, 1)
  }
  const scale = () => {
    const current = zoom()
    return current === 'fit' ? fitted() : current
  }
  const lowest = () => Math.min(smallest, fitted())
  const vertical = (box: HTMLElement) => (props.fill ? box : scrollParent(box))
  const zoomTo = (next: Zoom, at?: Point) => {
    const box = scroller
    const inner = content
    const target = next === 'fit' ? next : Math.min(largest, Math.max(lowest(), next))
    if (!box || !inner) {
      setZoom(target)
      return
    }
    const before = scale()
    const view = box.getBoundingClientRect()
    const point = at ?? {
      x: (view.left + view.right) / 2,
      y: (Math.max(view.top, 0) + Math.min(view.bottom, window.innerHeight)) / 2,
    }
    const start = inner.getBoundingClientRect()
    const x = (point.x - start.left) / before
    const y = (point.y - start.top) / before
    setZoom(target)
    flush()
    const after = scale()
    const end = inner.getBoundingClientRect()
    box.scrollLeft += end.left + x * after - point.x
    vertical(box).scrollTop += end.top + y * after - point.y
  }
  onSettled(() => {
    const box = scroller
    if (!box) return undefined
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setRoom({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(box)
    return () => observer.disconnect()
  })
  const gestures = (box: HTMLDivElement) => {
    let pan: (Pan & { owner: Element }) | undefined
    let pinch: { distance: number; scale: number } | undefined
    let dragged = false
    const spread = (touches: TouchList) => {
      const [a, b] = [touches[0], touches[1]]
      return a && b
        ? {
            distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
            x: (a.clientX + b.clientX) / 2,
            y: (a.clientY + b.clientY) / 2,
          }
        : undefined
    }
    const release = () => {
      if (pan?.moved) dragged = true
      pan = undefined
      setPanning(false)
    }
    box.addEventListener(
      'touchstart',
      (event) => {
        const two = spread(event.touches)
        pinch = two && { distance: two.distance, scale: scale() }
      },
      { passive: true },
    )
    box.addEventListener(
      'touchmove',
      (event) => {
        const two = spread(event.touches)
        if (!pinch || !two || pinch.distance === 0) return
        event.preventDefault()
        zoomTo((pinch.scale * two.distance) / pinch.distance, two)
      },
      { passive: false },
    )
    box.addEventListener('touchend', (event) => {
      if (event.touches.length < 2) pinch = undefined
    })
    box.addEventListener(
      'wheel',
      (event) => {
        if (!event.ctrlKey && !event.metaKey) return
        event.preventDefault()
        const delta = Math.max(-50, Math.min(50, event.deltaY))
        zoomTo(scale() * Math.exp(-delta / 100), { x: event.clientX, y: event.clientY })
      },
      { passive: false },
    )
    box.addEventListener('pointerdown', (event) => {
      dragged = false
      if (event.pointerType !== 'mouse' || event.button !== 0) return
      const owner = vertical(box)
      const tall = (content?.offsetHeight ?? 0) > owner.clientHeight
      if (box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight || tall)
        pan = {
          x: event.clientX,
          y: event.clientY,
          left: box.scrollLeft,
          top: owner.scrollTop,
          owner,
          moved: false,
        }
    })
    box.addEventListener('pointermove', (event) => {
      if (!pan) return
      if ((event.buttons & 1) === 0) {
        release()
        return
      }
      const dx = event.clientX - pan.x
      const dy = event.clientY - pan.y
      if (!pan.moved && Math.hypot(dx, dy) < 4) return
      if (!pan.moved) {
        pan.moved = true
        box.setPointerCapture(event.pointerId)
        setPanning(true)
      }
      box.scrollLeft = pan.left - dx
      pan.owner.scrollTop = pan.top - dy
    })
    box.addEventListener('pointerup', release)
    box.addEventListener('pointercancel', release)
    box.addEventListener(
      'click',
      (event) => {
        if (!dragged) return
        dragged = false
        event.stopPropagation()
        event.preventDefault()
      },
      { capture: true },
    )
  }
  return (
    <div class={cn('group/zoom relative flex min-w-0 flex-col', props.class)}>
      <div
        class={cn(
          'relative flex min-h-0 flex-1 touch-pan-x touch-pan-y overscroll-x-contain',
          props.fill ? 'overflow-auto' : 'overflow-x-auto overflow-y-hidden',
          panning() && 'cursor-grabbing select-none',
          props.scroller,
          !props.fill && 'pointer-coarse:pt-9',
        )}
        data-mermaid-zoom={props.name}
        ref={(element) => {
          scroller = element
          gestures(element)
        }}
      >
        <div
          class={cn('relative m-auto shrink-0', !props.size && 'w-max')}
          ref={content}
          style={props.size ? { width: `${props.size.width * scale()}px` } : undefined}
        >
          {props.children}
        </div>
      </div>
      <div
        class={cn(
          'absolute top-1 right-1 z-10 flex items-center gap-0.5 rounded-md border border-border/70 bg-background/90 p-0.5 shadow-xs transition-opacity',
          !props.fill &&
            'opacity-0 group-hover/zoom:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100',
          props.fill && 'top-3 right-3',
        )}
      >
        <Tool
          disabled={scale() <= lowest()}
          label={`Zoom out of ${props.name}`}
          onClick={() => zoomTo(scale() / step)}
          title="Zoom out"
        >
          <ZoomOut />
        </Tool>
        <Button
          aria-label={`Show ${props.name} at actual size`}
          class="h-6 min-w-11 px-1 font-mono text-[11px] font-normal text-muted-foreground tabular-nums"
          onClick={() => zoomTo(1)}
          size={null}
          title="Actual size"
          type="button"
          variant="ghost"
        >
          {Math.round(scale() * 100)}%
        </Button>
        <Tool
          disabled={scale() >= largest}
          label={`Zoom in on ${props.name}`}
          onClick={() => zoomTo(scale() * step)}
          title="Zoom in"
        >
          <ZoomIn />
        </Tool>
        <Tool
          disabled={zoom() === 'fit'}
          label={`Fit ${props.name}`}
          onClick={() => zoomTo('fit')}
          title="Fit"
        >
          <Scan />
        </Tool>
        <Show when={props.onExpand}>
          {(expand) => (
            <Tool
              label={`Open ${props.name} in full view`}
              onClick={() => expand()()}
              title="Full view"
            >
              <Maximize2 />
            </Tool>
          )}
        </Show>
        {props.actions}
      </div>
    </div>
  )
}

function Tool(props: {
  label: string
  title: string
  disabled?: boolean
  onClick: () => void
  children: JSX.Element
}) {
  return (
    <Button
      aria-label={props.label}
      class="text-muted-foreground"
      disabled={props.disabled}
      onClick={() => props.onClick()}
      size="icon-xs"
      title={props.title}
      type="button"
      variant="ghost"
    >
      {props.children}
    </Button>
  )
}
