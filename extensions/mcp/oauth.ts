import { McpAuthRequiredError, type McpOAuthConfig } from '@earendil-works/pi-mcp'
import {
  completeMcpSignIn,
  createMcpAuthProvider,
  listenForLoopbackSignIn,
  McpOAuthAuthorizationRequiredError,
  OAuthRegistrationError,
  responseFromRedirectUrl,
  startMcpSignIn,
  type McpAuthorizationResponse,
  type McpLoopbackCallback,
  type OAuthChallenge,
} from '@earendil-works/pi-mcp/oauth'
import { inProcess } from '../../lib/errors.shared.ts'
import { deadline } from '../../lib/timers.shared.ts'
import { credentials } from './credentials.ts'
import type { McpServerStatus } from './refs.ts'

export const needsLogin = (error: unknown) =>
  error instanceof McpOAuthAuthorizationRequiredError || error instanceof McpAuthRequiredError

const failed = 'Sign-in failed. Check the server’s OAuth settings and sign in again.'

const signInError = (error: unknown) =>
  new Error(
    error instanceof OAuthRegistrationError
      ? 'Registration failed. Try a loopback return or configure oauth.clientId.'
      : failed,
  )

type Pending = {
  state: string
  finish(url: URL): Promise<void>
  stop(): Promise<void>
}

export function oauth(
  userHome: string,
  server: Pick<McpServerStatus, 'name' | 'oauth' | 'error'>,
  serverUrl: string,
  config: McpOAuthConfig,
  reconnect: () => Promise<void>,
) {
  const store = credentials(userHome, server.name, serverUrl, config)
  const settings = {
    ...config,
    authServerMetadataUrl: config.authServerMetadataUrl
      ? new URL(config.authServerMetadataUrl)
      : undefined,
  }
  const client = { serverUrl, store, settings, clientName: 'Ultimate' }
  let challenge: OAuthChallenge | undefined
  let pending: Pending | undefined
  let starting = false
  let closed = false
  const provider = createMcpAuthProvider({
    ...client,
    settings: () => settings,
    onChallenge(value) {
      challenge = value
    },
  })

  async function start(origin?: string) {
    if (starting || closed || !server.oauth)
      throw new Error('Refresh the MCP servers and try again.')
    starting = true
    let local: McpLoopbackCallback | undefined
    try {
      await pending?.stop()
      if (!origin || settings.callbackPort || settings.callbackUrl)
        local = await listenForLoopbackSignIn(client)
      const redirectUrl = local?.redirectUrl ?? `${origin}/?mcp=oauth`
      const options = { ...client, redirectUrl, challenge }
      const authorization = await startMcpSignIn(options)
      if (closed) throw new Error('MCP reloaded')
      if (authorization.kind === 'authorized') {
        await local?.callback.close()
        await reconnect()
        return null
      }
      const previous = server.oauth
      server.oauth = 'pending'
      delete server.error
      const fail = async () => {
        if (pending !== attempt) return
        server.error = failed
        await attempt.stop()
      }
      const expire = deadline(300_000, () => inProcess('A sign-in expires with the host', fail()))
      const complete = async (response: McpAuthorizationResponse) => {
        if (pending !== attempt) return
        await attempt.stop()
        try {
          await store.withRefreshLock(() =>
            completeMcpSignIn({ ...options, authorization, response }),
          )
        } catch {
          server.error = failed
          throw new Error(failed)
        }
        await reconnect()
      }
      const attempt: Pending = {
        state: authorization.state,
        async stop() {
          pending = undefined
          expire()
          server.oauth = previous
          await local?.callback.close()
        },
        async finish(url) {
          const redirect = new URL(authorization.redirectUrl)
          const error = url.searchParams.get('error')
          if (error && url.origin === redirect.origin && url.pathname === redirect.pathname) {
            await attempt.stop()
            throw new Error(
              error === 'access_denied' ? 'Access denied. Sign in again to grant access.' : failed,
            )
          }
          let response: McpAuthorizationResponse
          try {
            response = responseFromRedirectUrl(url.href, authorization)
          } catch {
            throw new Error('Check the full return address or sign in again.')
          }
          await complete(response)
        },
      }
      pending = attempt
      if (local)
        inProcess(
          'The loopback callback belongs to this sign-in only',
          local.callback
            .waitForCallback(authorization.state, new URL(redirectUrl).pathname)
            .then(complete, fail)
            .catch(() => {
              server.error = failed
            }),
        )
      return { url: authorization.authorizationUrl, loopback: !!local }
    } catch (error) {
      await local?.callback.close()
      throw signInError(error)
    } finally {
      starting = false
    }
  }

  return {
    provider,
    start,
    get pending() {
      return pending
    },
    async logout() {
      await pending?.stop()
      await store.withRefreshLock(() => store.remove())
      await reconnect()
    },
    async close() {
      closed = true
      await pending?.stop()
      await provider.settled()
    },
  }
}
