import { matchRanges } from '@ui-sdk/core/text-match'
import type { Accessor } from 'solid-js'
import { createMemo } from 'solid-js'
import { ROOT, useDocOf, useSystem } from '@/sdk/solid'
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

export function builtInTriggers(): Accessor<readonly CompletionTrigger[]> {
  const system = useSystem()
  const standing = useDocOf(() => ROOT, StandingDoc)
  return createMemo(() => [
    { char: '/', at: 'start', items: skillSuggestions(system()?.skills ?? []) },
    { char: '@', items: agentSuggestions(standing() ?? {}) },
  ])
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
