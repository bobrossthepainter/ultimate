import { Maximize2, Scan, ZoomIn, ZoomOut } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { createEffect, createMemo, createSignal, flush, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog.solid.tsx'
import { cn } from '@/sdk/solid'

const smallest = 0.25
const largest = 4
const step = 1.25

export const fillsZoom = '[&_svg]:block [&_svg]:h-auto [&_svg]:w-full [&_svg]:!max-w-none'

type Size = { width: number; height: number }
type Point = { x: number; y: number }
type Zoom = number | 'fit'

function sizeOf(svg: SVGSVGElement): Size | undefined {
  const [, , width = 0, height = 0] = (svg.getAttribute('viewBox') ?? '')
    .split(/[\s,]+/)
    .map(Number)
  return width > 0 && height > 0 ? { width, height } : undefined
}

const clamp = (scale: number) => Math.min(largest, Math.max(smallest, scale))

export function Zoomable(props: {
  name: string
  title: string
  svg: SVGSVGElement | undefined
  class?: string
  scroller?: string
  expandedClass?: string
  initial?: Zoom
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
        initial={props.initial}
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
      if (host && svg) host.replaceChildren(svg.cloneNode(true))
    },
  )
  return <div class={props.class} data-agent-hidden ref={host} />
}

function ZoomFrame(props: {
  name: string
  size: Size | undefined
  fill?: boolean
  initial?: Zoom
  class?: string
  scroller?: string
  actions?: JSX.Element
  onExpand?: () => void
  children: JSX.Element
}) {
  const [chosen, setZoom] = createSignal<Zoom>()
  const zoom = () => chosen() ?? props.initial ?? 'fit'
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
  const zoomTo = (next: Zoom, at?: Point) => {
    const box = scroller
    const inner = content
    const target = next === 'fit' ? next : clamp(next)
    if (!box || !inner) {
      setZoom(target)
      return
    }
    const before = scale()
    const rect = box.getBoundingClientRect()
    const x = at ? at.x - rect.left : box.clientWidth / 2
    const y = at ? at.y - rect.top : box.clientHeight / 2
    const left = (box.scrollLeft + x - inner.offsetLeft) / before
    const top = (box.scrollTop + y - inner.offsetTop) / before
    setZoom(target)
    flush()
    const after = scale()
    box.scrollLeft = left * after + inner.offsetLeft - x
    box.scrollTop = top * after + inner.offsetTop - y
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
    let pan: (Point & { left: number; top: number; moved: boolean }) | undefined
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
      if (box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight)
        pan = {
          x: event.clientX,
          y: event.clientY,
          left: box.scrollLeft,
          top: box.scrollTop,
          moved: false,
        }
    })
    box.addEventListener('pointermove', (event) => {
      if (!pan) return
      const dx = event.clientX - pan.x
      const dy = event.clientY - pan.y
      if (!pan.moved && Math.hypot(dx, dy) < 4) return
      if (!pan.moved) {
        pan.moved = true
        box.setPointerCapture(event.pointerId)
        setPanning(true)
      }
      box.scrollLeft = pan.left - dx
      box.scrollTop = pan.top - dy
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
          'relative flex min-h-0 flex-1 touch-pan-x touch-pan-y overflow-auto overscroll-x-contain',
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
          disabled={scale() <= smallest}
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
