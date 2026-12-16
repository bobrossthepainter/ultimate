/** MCP in the browser: each configured server's connection state, and the action that connects one again. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** One server from `mcpServers` in user or project settings, as the `mcp` tool sees it now. */
export type McpServerStatus = {
  name: string
  /** Which settings file it comes from; a project entry replaces a user one of the same name. */
  source: 'user' | 'project'
  transport: 'stdio' | 'http'
  state: 'connecting' | 'connected' | 'failed'
  /** How many tools it offers, once connected. */
  tools?: number
  oauth?: 'required' | 'again' | 'pending' | 'signed-in'
  error?: string
  /** The `${NAME}` secret its last connect could not find, until it connects again. */
  missing?: string
  /** When the next attempt runs (ms), while it is failed. */
  retryAt?: number
}

/** No arguments → every configured server's state, in settings order. */
export const StatusAction = actionRef<null, McpServerStatus[]>('mcp', 'status')
/** `{ name }` → connects that server again now, and returns every server's state once it is connected or failed. */
export const ReconnectAction = actionRef<{ name: string }, McpServerStatus[]>('mcp', 'reconnect')

/** Start sign-in on an allowed HTTPS origin, or use Pi's loopback callback. Null means already refreshed. */
export const LoginAction = actionRef<
  { name: string; origin?: string },
  { url: string; loopback: boolean } | null
>('mcp', 'login')
/** The entire browser return URL, received automatically or pasted for the named server. */
export const FinishAction = actionRef<{ url: string; name?: string }, string>('mcp', 'finish')
/** Forget this server's grant and client registration, then reconnect. */
export const LogoutAction = actionRef<{ name: string }, null>('mcp', 'logout')
