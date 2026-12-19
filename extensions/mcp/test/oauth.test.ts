import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { expect, it } from 'vitest'
import { apis, createTestExtensionHost, removeTemp, temp, until } from '../../../test/helpers.ts'
import { writeSecret } from '../../secrets/store.ts'
import type { McpServerStatus } from '../refs.ts'
import mcp, { actions } from '../server.ts'

it('signs in through Pi, refreshes a grant, asks again after revocation and signs out', async ({
  onTestFinished,
}) => {
  const root = await temp()
  let token = ''
  let revoked = false
  let verifier = ''
  let registered = ''
  const remote = createServer(async (req, res) => {
    const json = (body: object, status = 200) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    let body = ''
    for await (const part of req) body += part
    if (req.url?.startsWith('/.well-known/oauth-protected-resource'))
      return json({ resource: url, authorization_servers: [base] })
    if (req.url === '/.well-known/oauth-authorization-server')
      return json({
        issuer: base,
        authorization_endpoint: base + '/authorize',
        token_endpoint: base + '/token',
        registration_endpoint: base + '/register',
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
      })
    if (req.url === '/register') {
      const client = JSON.parse(body)
      registered = client.redirect_uris[0]
      return json({ ...client, client_id: 'dynamic' }, 201)
    }
    if (req.url === '/token') {
      const form = new URLSearchParams(body)
      if (form.has('code')) {
        verifier = form.get('code_verifier')!
        token = 'first'
      } else {
        if (revoked || form.get('refresh_token') !== 'renew')
          return json({ error: 'invalid_grant' }, 400)
        token = 'renewed'
      }
      return json({ access_token: token, refresh_token: 'renew', token_type: 'Bearer' })
    }
    if (req.url !== '/mcp' || req.method !== 'POST') return res.writeHead(405).end()
    if (!token || req.headers.authorization !== `Bearer ${token}`)
      return res
        .writeHead(401, {
          'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource", scope="read"`,
        })
        .end()
    const { id, method } = JSON.parse(body)
    if (id === undefined) return res.writeHead(202).end()
    const result =
      method === 'initialize'
        ? {
            protocolVersion: '2025-11-25',
            capabilities: { tools: {} },
            serverInfo: { name: 'example', version: '1' },
          }
        : method === 'tools/list'
          ? { tools: [{ name: 'read', inputSchema: { type: 'object' } }] }
          : { content: [{ type: 'text', text: 'done' }] }
    return json({ jsonrpc: '2.0', id, result })
  })
  await new Promise<void>((resolve) => remote.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(remote.address() as { port: number }).port}`
  const url = `${base}/mcp`
  const origin = 'https://app.example.org:9443'
  const name = 'example'
  const closers: (() => Promise<void>)[] = []
  onTestFinished(async () => {
    for (const close of closers) await close()
    remote.closeAllConnections()
    remote.close()
    await removeTemp(root)
  })
  await writeSecret(root, 'CLIENT_SECRET', 'private')
  const host = createTestExtensionHost({
    ...apis(),
    userHome: root,
    projectRoot: root,
    system: () => ({ access: { origins: [origin] } }),
    projectSettings: async () => ({
      mcpServers: {
        example: { url },
        fixed: { url, oauth: { clientId: 'fixed', clientSecret: '${CLIENT_SECRET}' } },
      },
    }),
    onOpen: (open: () => Promise<void>) => void open(),
    onClose: (close: () => Promise<void>) => closers.push(close),
  })
  const [tool] = (await mcp(host)).tools!
  const ctx = { host } as never
  const status = () => (actions.status(null, ctx) as unknown as McpServerStatus[])[0]
  const login = async (server = name) => {
    const step = (await actions.login({ name: server, origin }, ctx)) as { url: string }
    return new URL(step.url).searchParams
  }
  await until(() => status().oauth === 'required')
  expect(status().retryAt).toBeUndefined()
  await expect(actions.login({ name, origin: 'https://other.example.org' }, ctx)).rejects.toThrow(
    'registered HTTPS',
  )
  const denied = await login()
  await expect(
    actions.finish({ url: `${registered}&state=${denied.get('state')}&error=access_denied` }, ctx),
  ).rejects.toThrow('Access denied')
  expect(status().oauth).toBe('required')
  const params = await login()
  expect(params.get('scope')).toBe('read')
  expect(registered).toBe(`${origin}/?mcp=oauth`)
  const callback = `${registered}&code=returned&state=${params.get('state')}`
  await expect(
    actions.finish({ url: callback.replace(origin, 'https://other.example.org') }, ctx),
  ).rejects.toThrow('return address')
  expect(status().oauth).toBe('pending')
  await actions.finish({ url: callback }, ctx)
  expect(createHash('sha256').update(verifier).digest('base64url')).toBe(
    params.get('code_challenge'),
  )
  expect(status()).toMatchObject({ state: 'connected', oauth: 'signed-in', tools: 1 })
  const call = () => tool.execute({ server: name, tool: 'read' }, {} as never, {} as never)
  token = ''
  expect(await call()).toMatchObject({ isError: false })
  expect(token).toBe('renewed')
  token = ''
  revoked = true
  expect(await call()).toMatchObject({ isError: true })
  expect(status().oauth).toBe('again')
  const step = (await actions.login({ name }, ctx)) as { url: string }
  const local = new URL(step.url).searchParams
  await fetch(`${local.get('redirect_uri')}?state=${local.get('state')}&code=local`)
  await until(() => status().state === 'connected')
  await actions.logout({ name }, ctx)
  expect(status().oauth).toBe('required')
  expect((await login('fixed')).get('client_id')).toBe('fixed')
  expect(JSON.stringify(actions.status(null, ctx))).not.toContain('private')
})
