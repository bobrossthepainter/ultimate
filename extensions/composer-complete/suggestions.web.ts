import { matchRanges } from '@ui-sdk/core/text-match'
import type { Accessor } from 'solid-js'
import { createMemo } from 'solid-js'
import { ROOT, useAllProvided, useConversations, useDocOf, useSystem } from '@/sdk/solid'
import type { ConversationSummary } from '@/sdk/solid'
import { hiddenConversationIds, useConcluded } from '../conversations/ui.solid.tsx'
import { useRoots } from '../lineage/ui.solid.tsx'
import { Unlisted } from '../sidebar/ui.solid.tsx'
import { StandingDoc } from '../subagents/ui.solid.tsx'
import type { CompletionItem, CompletionTrigger } from './points.web.ts'

export function skillSuggestions(
  skills: readonly { name: string; description: string; scope: string }[],
): CompletionItem[] {
  return skills.map((skill) => ({
    value: `/skill:${skill.name}`,
    label: skill.name,
    keywords: [`skill:${skill.name}`],
    hint: skill.scope,
    description: skill.description,
  }))
}

export function agentSuggestions(standing: Readonly<Record<string, number>>): CompletionItem[] {
  return Object.entries(standing).map(([name, id]) => ({
    value: `@${name}`,
    label: name,
    hint: `#${id}`,
  }))
}

const shown = 50

const lastActive = (row: ConversationSummary) => Math.max(row.inputAt ?? 0, row.answerAt ?? 0)

const idRank = (row: ConversationSummary, needle: string) =>
  String(row.id) === needle ? 2 : String(row.id).startsWith(needle) ? 1 : 0

export function conversationSuggestions(
  conversations: readonly ConversationSummary[],
  query: string,
): CompletionItem[] {
  const needle = query.toLowerCase()
  return conversations
    .filter((row) => idRank(row, needle) || (row.title ?? '').toLowerCase().includes(needle))
    .toSorted(
      (a, b) =>
        idRank(b, needle) - idRank(a, needle) || lastActive(b) - lastActive(a) || b.id - a.id,
    )
    .slice(0, shown)
    .map((row) => ({
      value: `#${row.id}`,
      label: `${row.id}`,
      title: row.title ?? row.label ?? 'conversation',
      hint: `#${row.id}`,
    }))
}

export function builtInTriggers(): Accessor<readonly CompletionTrigger[]> {
  const system = useSystem()
  const standing = useDocOf(() => ROOT, StandingDoc)
  const reachable = useReachable(() => standing()?.ultimate)
  return createMemo(() => [
    { char: '/', at: 'start', items: skillSuggestions(system()?.skills ?? []) },
    { char: '@', items: agentSuggestions(standing() ?? {}) },
    { char: '#', items: (query: string) => conversationSuggestions(reachable(), query) },
  ])
}

function useReachable(ultimate: () => number | undefined) {
  const conversations = useConversations()
  const concluded = useConcluded()
  const roots = useRoots()
  const unlisted = useAllProvided(Unlisted, ultimate)
  return createMemo(() => {
    const hidden = hiddenConversationIds(conversations(), concluded())
    const skipped = new Set([...(roots() ?? []), ...unlisted().flatMap((set) => [...set])])
    return conversations().filter(
      (row) =>
        row.id === ultimate() ||
        (row.branchOf !== undefined &&
          row.parentConversationId === undefined &&
          !hidden.has(row.id) &&
          !skipped.has(row.id)),
    )
  })
}

export function mergeTriggers(provided: readonly (readonly CompletionTrigger[])[]) {
  const byChar = new Map<string, CompletionTrigger[]>()
  for (const trigger of provided.flat())
    byChar.set(trigger.char, [...(byChar.get(trigger.char) ?? []), trigger])
  return [...byChar.values()].map((same): CompletionTrigger => {
    if (same.length === 1) return same[0]
    const lists = same.map((trigger) => trigger.items)
    return {
      char: same[0].char,
      at: same[0].at,
      items: lists.every((items) => typeof items !== 'function')
        ? lists.flat()
        : (query) =>
            lists.flatMap((items) =>
              typeof items === 'function'
                ? items(query)
                : items.filter((item) => itemMatches(item, query)),
            ),
    }
  })
}

export const itemMatches = (item: CompletionItem, query: string) =>
  !query.trim() ||
  [item.label, ...(item.keywords ?? [])].some(
    (text) => matchRanges(text, query, 'contains').length > 0,
  )
