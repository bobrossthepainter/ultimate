import { definePoint } from '../../web/src/sdk/types.ts'

export type CompletionItem = {
  value: string
  label: string
  title?: string
  hint?: string
  description?: string
  keywords?: readonly string[]
}

export type CompletionTrigger = {
  char: string
  at?: 'start' | 'word'
  items: readonly CompletionItem[] | ((query: string) => readonly CompletionItem[])
}

export const CompletionTriggers = definePoint<null, readonly CompletionTrigger[]>(
  'composer-complete.triggers',
)
