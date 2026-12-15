import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import { expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { fauxServer, linkDependencies, temp } from '../../../test/helpers.ts'
import { Requests } from '../server.ts'

it('takes values from the person only and wakes the requester with a sealed, metadata-only receipt', async ({
  onTestFinished,
}) => {
  const ultimateRoot = await temp()
  await linkDependencies(ultimateRoot)
  await mkdir(join(ultimateRoot, 'web'))
  await mkdir(join(ultimateRoot, 'extensions'))
  await writeFile(
    join(ultimateRoot, 'vite.config.ts'),
    "export default { root: 'web', optimizeDeps: { noDiscovery: true }, server: { watch: { useFsEvents: false, usePolling: false } } }",
  )
  for (const name of ['exec', 'secret-request'])
    await symlink(resolve('extensions', name), join(ultimateRoot, 'extensions', name))
  const projectRoot = await temp()
  const server = await fauxServer({
    ultimateRoot,
    projectRoot,
    userHome: await temp(),
    home: await temp(),
  })
  onTestFinished(() => server.close())
  const { harness, root } = server
  const requester = await harness.createConversation(
    {
      ownership: { kind: 'ownerless' },
      agent: { cwd: await temp(), model: { provider: 'faux', modelId: 'faux-1' } },
    },
    context,
  )
  server.host.faux!.setResponses([
    fauxAssistantMessage(
      fauxToolCall('request_secrets', {
        names: ['DEMO'],
        purpose: 'Send mail',
        writeEnv: '.env.local',
      }),
      { stopReason: 'toolUse' },
    ),
    fauxAssistantMessage('Waiting.'),
    fauxAssistantMessage('Received.'),
  ])
  await requester.submit({ type: 'input', content: 'Set up email' }, context)
  await harness.waitForIdle(context)
  const pending = async () =>
    (await harness.snapshot(Requests, root.id, context))?.open[requester.id]
  const request = await pending()
  const path = join(projectRoot, '.env.local')
  expect(request).toMatchObject({ path, names: ['DEMO'] })
  const sentinel = 'never-stored-in-ultimate'
  const answer = (values: Record<string, string> | null, caller = 'ui') =>
    server.extensions.invoke(
      'secret-request',
      'answer',
      { id: request!.id, values },
      new AbortController().signal,
      requester.id,
      caller,
    )
  expect(await answer({ DEMO: sentinel }, 'agent')).toMatch(/person/)
  expect(await answer({ DEMO: sentinel, extra: 'unrequested' })).toMatch(/exactly/)
  expect(await pending()).toEqual(request)
  await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await answer({ DEMO: sentinel })).toBeNull()
  await harness.waitForIdle(context)
  expect(await answer(null)).toMatch(/no longer open/)
  expect(await pending()).toBeUndefined()
  expect(await readFile(path, 'utf8')).toBe(`DEMO=${sentinel}\n`)
  const entries = (await requester.context(context)).entries
  expect(
    entries.filter((entry) => entry.kind === 'secret-request.receipt').map((entry) => entry.data),
  ).toEqual([{ path, names: ['DEMO'], counts: { added: 1, updated: 0, unchanged: 0 } }])
  expect(JSON.stringify(entries)).toContain('Received.')
  const trace = server.extensions.trace.query()
  expect(trace.some((row) => row.name === 'secret-request/answer')).toBe(true)
  expect(JSON.stringify([trace, entries, request])).not.toContain(sentinel)
})
