import { hash } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import { join } from 'node:path'
import { McpRefreshLockBusyError } from '@earendil-works/pi-mcp/oauth'
import type { McpOAuthServerStore, McpOAuthState } from '@earendil-works/pi-mcp/oauth'
import { ignoring, isMissing, sqliteCode } from '../../lib/errors.shared.ts'
import { writeJson } from '../../lib/json-file.ts'
import { acquireLock } from '../../lib/lock.ts'

async function read(path: string): Promise<Record<string, McpOAuthState>> {
  await using file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch(ignoring(isMissing))
  if (!file) return {}
  const stat = await file.stat()
  if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
    throw new Error('Use a private file you own: chmod 600 ~/.ultimate/mcp-auth.json')
  const text = await file.readFile('utf8')
  try {
    const states = JSON.parse(text)
    if (states && typeof states === 'object' && !Array.isArray(states)) return states
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  throw new Error(
    'Invalid MCP credentials; repair ~/.ultimate/mcp-auth.json or remove it and sign in again',
  )
}

export function credentials(
  userHome: string,
  name: string,
  serverUrl: string,
  settings: { clientId?: string; authServerMetadataUrl?: string },
): McpOAuthServerStore & { remove(): Promise<void> } {
  const directory = join(userHome, '.ultimate')
  const path = join(directory, 'mcp-auth.json')
  const { clientId, authServerMetadataUrl } = settings
  const key = hash(
    'sha256',
    JSON.stringify([name, new URL(serverUrl).href, clientId, authServerMetadataUrl]),
  )

  async function locked<T>(kind: 'write' | 'refresh', fn: () => Promise<T>) {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const lockPath = kind === 'write' ? `${path}.lock` : `${path}.${key}.lock`
    const lock = await acquireLock(lockPath, { pid: process.pid }, 25_000).catch((error) => {
      if (kind === 'refresh' && error instanceof Error && sqliteCode(error.cause) === 5)
        throw new McpRefreshLockBusyError()
      throw error
    })
    try {
      return await fn()
    } finally {
      await lock.close()
    }
  }

  const update = (state?: McpOAuthState) =>
    locked('write', async () => {
      const states = await read(path)
      if (state) states[key] = state
      else delete states[key]
      await writeJson(path, states, { mode: 0o600 })
    })

  return {
    load: async () => (await read(path))[key],
    save: update,
    remove: () => update(),
    withRefreshLock: (fn) => locked('refresh', fn),
  }
}
