import type { ConversationSummary } from '@/sdk/solid'

export type Suggestion = {
  value: string
  label: string
  keywords?: string[]
  name: string
  hint: string
  description: string
}

const shown = 50

export function skillSuggestions(
  skills: readonly { name: string; description: string; scope: string }[],
): Suggestion[] {
  return skills.map((skill) => ({
    value: `/skill:${skill.name}`,
    label: skill.name,
    keywords: [`skill:${skill.name}`],
    name: `/skill:${skill.name}`,
    hint: skill.scope,
    description: skill.description,
  }))
}

export function agentSuggestions(standing: Readonly<Record<string, number>>): Suggestion[] {
  return Object.entries(standing).map(([name, id]) => ({
    value: `@${name}`,
    label: name,
    name: `@${name}`,
    hint: `#${id}`,
    description: '',
  }))
}

const lastActive = (row: ConversationSummary) => Math.max(row.inputAt ?? 0, row.answerAt ?? 0)

export function conversationSuggestions(
  conversations: readonly ConversationSummary[],
  query: string,
): Suggestion[] {
  const needle = query.toLowerCase()
  const exact = (row: ConversationSummary) => Number(String(row.id).startsWith(needle))
  return conversations
    .filter(
      (row) =>
        String(row.id).startsWith(needle) || (row.title ?? '').toLowerCase().includes(needle),
    )
    .toSorted((a, b) => exact(b) - exact(a) || lastActive(b) - lastActive(a) || b.id - a.id)
    .slice(0, shown)
    .map((row) => ({
      value: `#${row.id}`,
      label: `${row.id}`,
      name: row.title ?? row.label ?? 'conversation',
      hint: `#${row.id}`,
      description: '',
    }))
}
