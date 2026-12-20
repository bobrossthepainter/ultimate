import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import {
  closeTerminal,
  Connection,
  listTerminals,
  localDaemon,
  RemoteExecutionEnv,
} from '@earendil-works/pi-env'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  apis,
  createTestExtensionHost,
  eventHost,
  openers,
  temp,
  until,
} from '../../../../test/helpers.ts'
import { BackgroundEndedEntry, BackgroundGroups } from '../../../coding-tools/api.ts'
import { concludedIn } from '../../../conversations/projection.ts'
import { RemoteJobs, remoteJobs } from '../../jobs.ts'

it('replays a kept PTY from the host log offset and reports only the bytes the ring lost', async () => {
  const home = await temp('ultimate-kept-')
  const models = createModels()
  const faux = fauxProvider()
  models.setProvider(faux.provider)
  const harness = await Harness.open(
    new MemoryStorage(),
    { models, registry: createRegistry() },
    context,
  )
  const owner = await harness.root(context, {
    agent: { model: { provider: 'faux', modelId: 'faux-1' } },
  })
  const { open, close, onOpen } = openers()
  const host = createTestExtensionHost({
    home,
    harness: () => harness,
    onOpen,
    resource: (_key, make) => make(),
    ...eventHost(() => harness, 'ssh-exec'),
    ...apis(new Map([['conversations', { concludedIn }]])),
    notice: console.warn,
  })
  const connection = new Connection({ command: ['env', 'TMPDIR=/tmp', localDaemon()] })
  const env = new RemoteExecutionEnv({ connection, id: 'test', cwd: home })
  const jobs = remoteJobs(host, () => env)
  const state = async () => (await harness.snapshot(RemoteJobs, owner.id, context))!
  try {
    await open()
    harness.resume()
    const last = '\u001b[31mfailed\u001b[0m\r\n'
    const command = `mkfifo go; echo started; read -r < go; head -c 4194304 /dev/zero; printf '\\n\\033[31mfailed\\033[0m\\n'; exit 3`
    await jobs.start(env, owner.id, command, false)
    const { scope } = await state()
    const [name] = (await harness.snapshot(BackgroundGroups, owner.id, context))!.finite!
    const log = join(home, 'ssh-background', name + '.log')
    await until(async () => (await readFile(log, 'utf8')) === 'started\r\n')
    await close()
    await writeFile(join(home, 'go'), '\n')
    await until(async () => (await listTerminals(connection, scope))[0].exitCode === 3)
    faux.setResponses([fauxAssistantMessage('Done')])
    await open()
    await until(async () => Object.keys((await state()).jobs).length === 0)
    expect(await listTerminals(connection, scope)).toEqual([])
    expect((await harness.snapshot(BackgroundGroups, owner.id, context))!.finite).toEqual([])
    const ended = (await owner.context(context)).entries.filter((entry) =>
      BackgroundEndedEntry.is(entry),
    )
    expect(ended).toHaveLength(1)
    expect(ended[0].data).toMatchObject({
      exitCode: 3,
      tail: `[PTY skipped ${last.length + 2} bytes]\nfailed`,
    })
  } finally {
    await close()
    const scope = (await state()).scope
    if (scope)
      for (const { id } of await listTerminals(connection, scope))
        await closeTerminal(connection, scope, id)
    await connection.close()
    await harness.close(context)
  }
})
