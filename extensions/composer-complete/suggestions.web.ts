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
): Suggestion[] {
  return conversations
    .toSorted((a, b) => lastActive(b) - lastActive(a) || b.id - a.id)
    .slice(0, shown)
    .map((row) => ({
      value: `#${row.id}`,
      label: `${row.id}`,
      keywords: row.title ? [row.title] : [],
      name: row.title ?? row.label ?? 'conversation',
      hint: `#${row.id}`,
      description: '',
    }))
}
