import { ExternalLink, NotebookPen } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolOutput,
  ToolSection,
} from '@/components/ai/tool.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  cn,
  defineWebExtension,
  Fold,
  keepLast,
  useAction,
  type SolidEntryProps,
  type SolidToolProps,
} from '@/sdk/solid'
import { OverviewAction, StopAction } from './refs.ts'
import type { Note, Notes, Session } from './refs.ts'

const parse = (output: string): (Session & { replied?: string }) | undefined => {
  try {
    return JSON.parse(output) as Session & { replied?: string }
  } catch {
    return undefined
  }
}

const tone: Record<Session['state'], string> = {
  starting: 'text-muted-foreground',
  running: 'text-brand',
  ended: 'text-success',
  failed: 'text-error',
  stopped: 'text-muted-foreground',
}
const words: Record<Session['state'], string> = {
  starting: 'starting',
  running: 'waiting for you',
  ended: 'review ended',
  failed: 'failed',
  stopped: 'stopped',
}

function useSession(started: () => Session) {
  const find = (sessions: readonly Session[] | undefined) =>
    sessions?.find((item) => item.id === started().id)
  const { data } = useAction(OverviewAction, null, {
    onError: keepLast,
    every: (overview) =>
      (find(overview?.sessions) ?? started()).state === 'running' ? 3000 : undefined,
  })
  return createMemo(() => {
    const overview = data()
    if (!overview) return started()
    return find(overview.sessions) ?? { ...started(), state: 'stopped' as const }
  })
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

function SessionCard(props: {
  call: SolidToolProps['call']
  started: Session & { replied?: string }
}) {
  const session = useSession(() => props.started)
  const open = () => session().state === 'running'
  return (
    <Tool>
      <ToolHeader
        action={
          open() && (
            <div class="flex items-center gap-1">
              <Button
                aria-label={`Open Lavish review #${props.call.id}`}
                class="h-6 px-2 font-mono text-[11px]"
                render={(link) => (
                  <a {...link} href={session().url} rel="noreferrer" target="_blank">
                    Open <ExternalLink class="size-3" />
                  </a>
                )}
                size="xs"
              />
              <Button
                aria-label={`Stop Lavish review #${props.call.id}`}
                class="h-6 px-2 font-mono text-[11px]"
                onClick={() => api.action(StopAction, { id: session().id })}
                size="xs"
                variant="ghost"
              >
                Stop
              </Button>
            </div>
          )
        }
        aria-label={`Lavish review #${props.call.id}`}
        icon={NotebookPen}
        meta={
          <span class={tone[session().state]}>
            {props.started.replied ? 'replied' : words[session().state]}
            {!props.started.replied &&
              session().batches > 0 &&
              ` · ${plural(session().batches, 'batch')} of notes`}
          </span>
        }
        name="Lavish"
        state={props.call.status}
        title={session().title}
      />
      <ToolContent>
        <ToolSection label="Plan">
          <span class="break-all text-foreground/90">{session().file}</span>
        </ToolSection>
        <Show when={props.started.replied}>
          {(reply) => (
            <ToolSection label="Reply">
              <span class="whitespace-pre-wrap text-foreground/90">{reply()}</span>
            </ToolSection>
          )}
        </Show>
        <Show when={!props.started.replied && session().url}>
          {(url) => (
            <ToolSection label="Address">
              <span class={cn('break-all', open() ? 'text-brand' : 'text-muted-foreground')}>
                {url()}
              </span>
            </ToolSection>
          )}
        </Show>
        <Show when={session().error}>{(error) => <ToolOutput isError output={error()} />}</Show>
      </ToolContent>
    </Tool>
  )
}

function ReviewCall(props: SolidToolProps) {
  const started = createMemo(() =>
    props.call.status === 'done' ? parse(props.call.output) : undefined,
  )
  return (
    <Show when={started()} fallback={props.core}>
      {(session) => <SessionCard call={props.call} started={session()} />}
    </Show>
  )
}

function Summary(props: Notes) {
  return (
    <>
      <NotebookPen class="size-3 shrink-0 text-brand" />
      Lavish ·{' '}
      {props.notes.length
        ? `${plural(props.notes.length, 'note')}${props.ended ? ', review ended' : ''}`
        : 'review ended'}{' '}
      on <span class="text-foreground/85">{props.title}</span>
    </>
  )
}

function NoteItem(props: { note: Note; index: number }) {
  return (
    <li class="flex min-w-0 gap-2.5 px-3 py-2">
      <span class="mt-px shrink-0 font-mono text-[11px] text-muted-foreground">
        {props.index + 1}
      </span>
      <div class="min-w-0 flex-1 space-y-1">
        <Show when={props.note.excerpt || props.note.tag}>
          <div class="flex min-w-0 items-baseline gap-1.5 font-mono text-[11px] text-muted-foreground">
            <Show when={props.note.tag}>
              {(tag) => <span class="shrink-0">&lt;{tag()}&gt;</span>}
            </Show>
            <Show when={props.note.excerpt}>
              {(excerpt) => (
                <span class="min-w-0 truncate border-l-2 border-brand/40 pl-1.5 italic">
                  {excerpt()}
                </span>
              )}
            </Show>
          </div>
        </Show>
        <p class="text-[13.5px] whitespace-pre-wrap text-foreground">{props.note.text}</p>
        <Show when={props.note.images?.length}>
          <p class="font-mono text-[11px] text-muted-foreground">
            {plural(props.note.images!.length, 'image')} attached
          </p>
        </Show>
      </div>
    </li>
  )
}

function NotesCard(props: SolidEntryProps) {
  const notes = () => props.entry.data as Notes
  return (
    <div class="mt-3 flex justify-end first:mt-0">
      <Fold
        card={props.entry.id}
        keep
        label={`Toggle Lavish notes #${props.entry.id}`}
        summary={<Summary {...notes()} />}
      >
        <section class="w-full max-w-2xl min-w-0 overflow-hidden rounded-lg border border-border/70 border-l-2 border-l-brand/50 bg-secondary/40">
          <header class="flex items-center gap-2 border-b border-border/60 px-3 py-2 font-mono text-[11px] text-muted-foreground">
            <Summary {...notes()} />
          </header>
          <Show
            when={notes().notes.length}
            fallback={
              <p class="px-3 py-2 text-[13.5px] text-muted-foreground">
                The review ended without further notes.
              </p>
            }
          >
            <ol class="divide-y divide-border/50">
              <For each={notes().notes}>
                {(note, index) => <NoteItem index={index()} note={note} />}
              </For>
            </ol>
          </Show>
        </section>
      </Fold>
    </div>
  )
}

export default defineWebExtension({
  tools: { review_with_lavish: ReviewCall },
  entries: { 'lavish.notes': NotesCard },
})
