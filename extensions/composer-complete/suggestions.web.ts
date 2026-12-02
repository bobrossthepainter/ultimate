import type { ConversationSummary } from '@/sdk/solid'

export type Suggestion = {
  value: string
  label: string
  keywords?: string[]
  name: string
  hint: string
  description: string
}

const shown = 30

export function skillSuggestions(
  skills: readonly { name: string; description: string; scope: string }[],
): Suggestion[] {
  return skills.map((skill) => ({
    value: `/skill:${skill.name}`,
    label: skill.name,
    keywords: [`skill:${skill.name}`, skill.description],
    name: `/skill:${skill.name}`,
    hint: skill.scope,
    description: skill.description,
  }))
}

const standingName = (row: ConversationSummary) =>
  row.label === 'agent' && row.title?.startsWith('@') ? row.title.slice(1) : undefined

export function agentSuggestions(conversations: readonly ConversationSummary[]): Suggestion[] {
  return conversations.flatMap((row) => {
    const name = standingName(row)
    return name
      ? [{ value: `@${name}`, label: name, name: `@${name}`, hint: `#${row.id}`, description: '' }]
      : []
  })
}

const lastActive = (row: ConversationSummary) => Math.max(row.inputAt ?? 0, row.answerAt ?? 0)

export function conversationSuggestions(
  conversations: readonly ConversationSummary[],
  query: string,
): Suggestion[] {
  const needle = query.toLowerCase()
  return conversations
    .filter(
      (row) =>
        String(row.id).startsWith(needle) || (row.title ?? '').toLowerCase().includes(needle),
    )
    .toSorted(
      (a, b) =>
        Number(String(b.id).startsWith(needle)) - Number(String(a.id).startsWith(needle)) ||
        lastActive(b) - lastActive(a) ||
        b.id - a.id,
    )
    .slice(0, shown)
    .map((row) => ({
      value: `#${row.id}`,
      label: `${row.id}`,
      name: row.title ?? row.label ?? 'conversation',
      hint: `#${row.id}`,
      description: '',
    }))
}
