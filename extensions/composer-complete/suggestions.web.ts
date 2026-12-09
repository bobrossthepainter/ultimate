import type { CommandItem, ConversationSummary } from '@/sdk/solid'

export type Suggestion = {
  value: string
  label: string
  keywords?: string[]
  name: string
  hint: string
  description: string
}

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

export const commandPrefix = 'command:'

const folded = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export function slashMatch(available: ReadonlySet<string>) {
  return (item: { value: string; label: string; keywords?: string[] }, query: string) => {
    const command = item.value.startsWith(commandPrefix)
    if (command && !available.has(item.value.slice(commandPrefix.length))) return false
    if (!command && query.includes(' ')) return false
    const needle = folded(query.trim())
    return [item.label, ...(item.keywords ?? [])].some((text) => folded(text).includes(needle))
  }
}

export function commandSuggestions(commands: readonly CommandItem[]): Suggestion[] {
  return commands.map((command) => ({
    value: `${commandPrefix}${command.id}`,
    label: command.title,
    keywords: [command.id],
    name: command.title,
    hint: command.group ?? command.extension,
    description: '',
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

const shown = 50

const lastActive = (row: ConversationSummary) => Math.max(row.inputAt ?? 0, row.answerAt ?? 0)

const idRank = (row: ConversationSummary, needle: string) =>
  String(row.id) === needle ? 2 : String(row.id).startsWith(needle) ? 1 : 0

export function conversationSuggestions(
  conversations: readonly ConversationSummary[],
  query: string,
): Suggestion[] {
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
      name: row.title ?? row.label ?? 'conversation',
      hint: `#${row.id}`,
      description: '',
    }))
}
