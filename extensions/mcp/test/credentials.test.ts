import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { temp } from '../../../test/helpers.ts'
import { credentials } from '../credentials.ts'

it('persists private MCP grants only for the same account, URL and OAuth settings', async () => {
  const home = await temp()
  const url = 'https://example.com/mcp?team=one'
  const settings = { clientId: 'app', authServerMetadataUrl: 'https://example.com/metadata' }
  const state = { serverUrl: url, tokens: { access_token: 'first', token_type: 'Bearer' } }
  await credentials(home, 'work', url, settings).save(state)
  expect((await stat(join(home, '.ultimate/mcp-auth.json'))).mode & 0o777).toBe(0o600)

  const work = credentials(home, 'work', 'https://EXAMPLE.com:443/mcp?team=one', settings)
  expect(await work.load()).toEqual(state)
  const other = credentials(home, 'personal', url, settings)
  expect(await other.load()).toBeUndefined()
  expect(await credentials(home, 'work', url + '2', settings).load()).toBeUndefined()
  expect(
    await credentials(home, 'work', url, { ...settings, clientId: 'other' }).load(),
  ).toBeUndefined()
  expect(await credentials(home, 'work', url, { clientId: 'app' }).load()).toBeUndefined()

  const second = { serverUrl: url, tokens: { access_token: 'second', token_type: 'Bearer' } }
  await other.save(second)
  await work.withRefreshLock(() => work.remove())
  expect(await work.load()).toBeUndefined()
  expect(await other.load()).toEqual(second)
})
