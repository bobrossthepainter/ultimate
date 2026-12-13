import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { promptTokens } from '../../lib/context-usage.shared.ts'

export interface CacheBust {
  written: number
  read: number
  before: number
  gap: number
  cause: 'system' | 'model' | 'expired' | 'prefix'
  system?: number
}

const minimumFreshTokensForCacheBust = 5000

export function cacheBusts(entries: readonly EntryRecord[]): Map<number, CacheBust> {
  const known = cacheBustsByTranscript.get(entries)
  if (known) return known
  const busts = new Map<number, CacheBust>()
  let previous: AssistantMessage | undefined
  let system: number | undefined
  for (const entry of entries) {
    const rebuildsOnPurpose = entry.kind === 'pi.compaction' || entry.kind === 'pi.reset'
    if (rebuildsOnPurpose) previous = undefined
    if (entry.kind === 'pi.system') system = entry.id
    const message = entry.model?.[0]
    if (entry.kind !== 'pi.assistant' || message?.role !== 'assistant') continue
    const { usage } = message
    if (promptTokens(usage) === 0) continue
    if (previous) {
      const before = promptTokens(previous.usage)
      const written = usage.input + usage.cacheWrite
      if (usage.cacheRead < before / 2 && written >= minimumFreshTokensForCacheBust) {
        const gapMs = message.timestamp - previous.timestamp
        const oneHourCacheMs = 3600_000
        const defaultProviderCacheMs = 300_000
        const cacheTtlMs =
          (previous.usage.cacheWrite1h ?? 0) > 0 ? oneHourCacheMs : defaultProviderCacheMs
        const cause =
          system !== undefined
            ? 'system'
            : `${previous.provider}/${previous.model}` !== `${message.provider}/${message.model}`
              ? 'model'
              : gapMs > cacheTtlMs
                ? 'expired'
                : 'prefix'
        busts.set(entry.id, {
          written,
          read: usage.cacheRead,
          before,
          gap: gapMs,
          cause,
          ...(system !== undefined && { system }),
        })
      }
    }
    previous = message
    system = undefined
  }
  cacheBustsByTranscript.set(entries, busts)
  return busts
}

const cacheBustsByTranscript = new WeakMap<readonly EntryRecord[], Map<number, CacheBust>>()
