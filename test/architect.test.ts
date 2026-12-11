import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { LiveDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { DraftsStore, Index, Versions } from '../extensions/architect/server.ts'
import { context } from '../server/harness.ts'
import { git } from '../lib/git.ts'
import { fauxServer, post, removeTemp, temp, until } from './helpers.ts'

const diagram = {
  id: 'components',
  title: 'Components',
  mermaid: 'flowchart LR\n  surface[Surface]:::added --> doc[(Versions)]',
  notes: ['The surface reads the doc.'],
  parts: { surface: 'the Architecture tab', doc: 'architect.versions' },
  level: 'overview',
  code: {},
}
// The call path of one use case, grounded in the project's files: one part implemented, one only planned.
const callPath = {
  id: 'publish-path',
  title: 'Publish path',
  mermaid:
    'flowchart LR\n  publish["publish()"] e_write@-->|"append(version)"| store["VersionStore"]',
  parts: { publish: 'the tool', store: 'the store' },
  level: 'implementation',
  useCase: 'Publish a version',
  code: {
    publish: { source: { path: 'src/publish.ts', symbol: 'publish', line: 3 } },
    e_write: { source: { path: 'src/publish.ts', line: 4 }, evidence: 'runtime' },
    store: { status: 'proposed' },
  },
}

it('draws versions in one architect under the branch, and sends feedback to the coordinator', async () => {
  const home = await temp('ultimate-architect-')
  const project = join(home, 'project')
  await mkdir(join(project, '.ultimate'), { recursive: true })
  await writeFile(join(project, '.ultimate/settings.json'), '{}')
  await mkdir(join(project, 'src'))
  await writeFile(join(project, 'src/publish.ts'), 'export {}\n')
  await git(project, 'init', '-q', '-b', 'main')
  await git(project, 'add', 'src')
  await git(project, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'src')
  await mkdir(join(home, '.ultimate'), { recursive: true })
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['architect'] }, summaryModel: 'unavailable/test' }),
  )
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: project,
    userHome: home,
    home: join(home, 'state'),
    localSetup: false,
  })
  try {
    const briefs: string[] = []
    // The architect publishes on each brief; every other input gets a plain answer.
    const route: FauxResponseFactory = (transcript) => {
      server.host.faux!.appendResponses([route])
      const last = transcript.messages.at(-1)
      if (
        last?.role === 'user' &&
        typeof last.content === 'string' &&
        last.content.startsWith('Draw version')
      ) {
        briefs.push(last.content)
        return fauxAssistantMessage(
          [
            fauxToolCall('architecture_publish', {
              title: 'Architect',
              summary: 'Adds the surface.',
              diagrams: briefs.length === 1 ? [diagram] : [diagram, callPath],
            }),
          ],
          { stopReason: 'toolUse' },
        )
      }
      if (last?.role === 'user' && last.content === 'Publish a broken shape.')
        return fauxAssistantMessage(
          [
            fauxToolCall('architecture_publish', {
              title: 'x',
              summary: 'x',
              diagrams: [{ ...diagram, mermaid: 'flowchart LR\n  doc[("Versions") ]:::added' }],
            }),
          ],
          { stopReason: 'toolUse' },
        )
      if (last?.role === 'user' && last.content === 'Publish a missing source.')
        return fauxAssistantMessage(
          [
            fauxToolCall('architecture_publish', {
              title: 'x',
              summary: 'x',
              diagrams: [{ ...callPath, code: { publish: { source: { path: 'src/gone.ts' } } } }],
            }),
          ],
          { stopReason: 'toolUse' },
        )
      // In the architecture chat: propose a comment, then try to publish, which only Draw's architect may.
      if (
        transcript.messages.findLast((message) => message.role !== 'system')?.role === 'user' &&
        transcript.messages.some(
          (message) => message.role === 'user' && message.content === 'Suggest one.',
        )
      )
        return fauxAssistantMessage(
          [
            fauxToolCall('architecture_comment', {
              action: 'add',
              diagram: 'components',
              kind: 'node',
              part: 'doc',
              text: 'Split the index from the versions.',
            }),
            fauxToolCall('architecture_publish', { title: 'x', summary: 'x', diagrams: [] }),
          ],
          { stopReason: 'toolUse' },
        )
      if (last?.role === 'user' && last.content === 'Draw yourself.')
        return fauxAssistantMessage(
          [
            fauxToolCall('codemode', {
              code: `return await tools.action({ extension: 'architect', action: 'draw', args: { conversation: ${branch} } })`,
            }),
          ],
          { stopReason: 'toolUse' },
        )
      return fauxAssistantMessage('Adds the surface.')
    }
    server.host.faux!.setResponses([route])
    const branch = (await post(server, '/api/conversations', { title: 'Feature' })).data
      .id as number

    // Drawings start only on the user's request: an agent's draw is refused.
    const coordinator = (await server.harness.conversation(branch as ConversationId, context))!
    await (
      await coordinator.submit({ type: 'input', content: 'Draw yourself.' }, context)
    ).wait(context)
    expect(JSON.stringify((await coordinator.context(context)).entries)).toContain(
      "architect/draw is the user's: an agent never starts a drawing",
    )
    expect(
      (await server.harness.snapshot(Versions, branch as ConversationId, context))?.architect,
    ).toBeUndefined()
    const busy = async (id: number) =>
      (await server.harness.snapshot(LiveDoc, id as ConversationId, context))?.run !== undefined
    const draw = async () => {
      // Counted before posting: the architect may take its brief before the response returns.
      const before = briefs.length
      const response = await post(server, '/api/extensions/architect/actions/draw', {
        args: { conversation: branch },
      })
      expect(response.status).toBe(200)
      await until(
        async () => briefs.length > before && !(await busy(response.data.result.architect)),
      )
      return response.data.result as { architect: number; started: boolean }
    }

    // A standing agent has no branch to draw: Draw on @ultimate's conversation is refused and starts no architect (#7770).
    const ultimate = (
      await post(server, '/api/extensions/subagents/actions/standing', {
        args: { name: 'ultimate' },
      })
    ).data.result as number
    const refused = await post(server, '/api/extensions/architect/actions/draw', {
      args: { conversation: ultimate },
    })
    expect(JSON.stringify(refused.data)).toContain('is @ultimate, a standing agent')
    expect(
      (await server.harness.snapshot(Versions, ultimate as ConversationId, context))?.architect,
    ).toBeUndefined()
    const owned = await server.harness.commit(
      (tx) => tx.scanConversations({ ownerConversationId: ultimate as ConversationId }, 10),
      context,
    )
    expect(owned.items).toEqual([])

    const first = await draw()
    expect(first.started).toBe(true)
    const second = await draw()
    // One architect per branch, owned under it, configured from its definition.
    expect(second.architect).toBe(first.architect)
    const record = await server.harness.commit(
      (tx) => tx.conversation(first.architect as ConversationId),
      context,
    )
    expect(record?.owner?.conversationId).toBe(branch)
    const versions = (await server.harness.snapshot(Versions, branch as ConversationId, context))!
    expect(versions.versions.map((version) => version.version)).toEqual([1, 2])
    expect(versions.versions[0].diagrams).toEqual([diagram])
    // An implementation view keeps its level, use case and per-part code, defaults filled in, beside the drawing.
    expect(versions.versions[1]).toMatchObject({
      architect: first.architect,
      code: { changed: [], ref: 'main' },
    })
    expect(versions.versions[1].diagrams).toEqual([
      diagram,
      {
        ...callPath,
        notes: [],
        code: {
          publish: {
            source: { path: 'src/publish.ts', symbol: 'publish', line: 3 },
            status: 'implemented',
            evidence: 'static',
          },
          e_write: {
            source: { path: 'src/publish.ts', line: 4 },
            status: 'implemented',
            evidence: 'runtime',
          },
          store: { status: 'proposed', evidence: 'static' },
        },
      },
    ])
    // A source the checkout does not have publishes nothing and says which.
    const architect = (await server.harness.conversation(
      first.architect as ConversationId,
      context,
    ))!
    await (
      await architect.submit({ type: 'input', content: 'Publish a missing source.' }, context)
    ).wait(context)
    const failed = (await architect.context(context)).entries
      .flatMap((entry) => (entry.kind === 'pi.tool-result' ? (entry.model ?? []) : []))
      .findLast((message) => message.role === 'toolResult')
    expect(JSON.stringify(failed)).toContain('No such file committed on the branch')
    expect(JSON.stringify(failed)).toContain('src/gone.ts')
    // A source Mermaid cannot parse publishes nothing either (#22557: it showed only its parse error).
    await (
      await architect.submit({ type: 'input', content: 'Publish a broken shape.' }, context)
    ).wait(context)
    const broken = (await architect.context(context)).entries
      .flatMap((entry) => (entry.kind === 'pi.tool-result' ? (entry.model ?? []) : []))
      .findLast((message) => message.role === 'toolResult')
    expect(JSON.stringify(broken)).toContain('Mermaid cannot draw components')
    expect(
      (await server.harness.snapshot(Versions, branch as ConversationId, context))!.versions,
    ).toHaveLength(2)
    expect(
      (await server.harness.snapshot(Index, ROOT_CONVERSATION_ID, context))!.branches[
        String(branch)
      ],
    ).toMatchObject({ version: 2 })
    // The second brief carries the first version's source, so its IDs stay stable.
    expect(briefs[0]).toContain('None: this is the first.')
    expect(briefs[1]).toContain('Previous version (v1)')
    expect(briefs[1]).toContain('surface[Surface]:::added')
    // Drawing from the architect's own conversation draws its branch.
    expect(
      (
        await post(server, '/api/extensions/architect/actions/draw', {
          args: { conversation: first.architect },
        })
      ).data.result.architect,
    ).toBe(first.architect)
    await until(async () => briefs.length === 3 && !(await busy(first.architect)))

    const action = (name: string, args: unknown) =>
      post(server, `/api/extensions/architect/actions/${name}`, { args })
    const edit = (change: unknown) => action('edit', { branch, version: 3, edit: change })
    expect(
      (
        await edit({
          op: 'add',
          comment: {
            diagram: 'components',
            kind: 'node',
            part: 'surface',
            label: 'Surface',
            text: 'Why a tab?',
          },
        })
      ).status,
    ).toBe(200)
    await edit({ op: 'note', note: 'Mostly naming.' })
    expect(
      JSON.stringify(
        (
          await edit({
            op: 'add',
            comment: { diagram: 'components', kind: 'node', part: 'nope', text: 'x' },
          })
        ).data,
      ),
    ).toContain('has no part nope')

    // The architecture chat: a fork of the architect at its latest answer, under the branch, reused until a new version.
    const opened = (await action('chat', { branch })).data.result.chat as number
    expect((await action('chat', { branch: first.architect })).data.result.chat).toBe(opened)
    const chat = (await server.harness.conversation(opened as ConversationId, context))!
    const chatRecord = await server.harness.commit(
      (tx) => tx.conversation(opened as ConversationId),
      context,
    )
    expect(chatRecord?.parent?.conversationId).toBe(first.architect)
    // Ask AI: a question on a part goes to the chat as the user's input, carrying the part and its code.
    const asked = await action('ask', {
      branch,
      version: 3,
      comment: { diagram: 'publish-path', kind: 'node', part: 'publish', text: 'Why here?' },
    })
    expect(asked.data.result.chat).toBe(opened)
    await server.harness.waitForIdle(context)
    const question = (await chat.context(context)).entries.find(
      (entry) => entry.kind === 'architect.question',
    )
    expect(question?.data).toMatchObject({
      branch,
      version: 3,
      diagram: 'publish-path',
      part: 'publish',
      label: 'the tool',
      text: 'Why here?',
      code: { source: { path: 'src/publish.ts', symbol: 'publish', line: 3 } },
    })
    const asking = question?.model?.[0]
    const prompt = asking && 'content' in asking ? JSON.stringify(asking.content) : ''
    expect(prompt).toContain('node `publish` (the tool) in **Publish path**')
    expect(prompt).toContain('`src/publish.ts:3` (`publish`), implemented, static evidence')
    expect(prompt).toContain('Question:\\nWhy here?')
    await (await chat.submit({ type: 'input', content: 'Suggest one.' }, context)).wait(context)
    const chatEntries = (await chat.context(context)).entries
    // The chat proposes comments; only Draw's architect publishes.
    const published = chatEntries
      .flatMap((entry) => (entry.kind === 'pi.tool-result' ? (entry.model ?? []) : []))
      .findLast(
        (message) => message.role === 'toolResult' && message.toolName === 'architecture_publish',
      )
    expect(published).toMatchObject({ isError: true })
    const pending = (await server.harness.snapshot(DraftsStore, branch as ConversationId, context))!
      .versions['3']
    expect(pending.comments.map((comment) => [comment.part, comment.by])).toEqual([
      ['surface', undefined],
      ['doc', opened],
    ])

    const sent = await action('send', { branch, version: 3 })
    expect(sent.status).toBe(200)
    await server.harness.waitForIdle(context)
    const conversation = (await server.harness.conversation(branch as ConversationId, context))!
    const entries = (await conversation.context(context)).entries
    const feedback = entries.filter((entry) => entry.kind === 'architect.comments')
    expect(feedback).toHaveLength(1)
    const message = feedback[0].model?.[0]
    expect(message && 'content' in message ? message.content : undefined).toBe(
      [
        'Architecture feedback on v3 of #' + branch + "'s diagrams (2 comments)",
        'Mostly naming.',
        '**Components** · `surface` (node: Surface)\nWhy a tab?',
        '**Components** · `doc` (node: architect.versions)\nSplit the index from the versions.',
      ].join('\n\n'),
    )
    // Sending clears what it sent.
    expect(
      (await server.harness.snapshot(DraftsStore, branch as ConversationId, context))!.versions[
        '3'
      ],
    ).toBeUndefined()
    // A chat keeps the version it was opened at, also once a newer chat exists (the review's P1).
    await draw()
    expect((await action('chat', { branch })).data.result.chat).not.toBe(opened)
    await (await chat.submit({ type: 'input', content: 'Suggest one.' }, context)).wait(context)
    expect(
      Object.keys(
        (await server.harness.snapshot(DraftsStore, branch as ConversationId, context))!.versions,
      ),
    ).toEqual(['3'])
    // It woke the coordinator as a typed message would.
    expect(entries.at(-1)?.kind).toBe('pi.assistant')
    const unknown = await post(server, '/api/extensions/architect/actions/send', {
      args: { branch, version: 9 },
    })
    expect(JSON.stringify(unknown.data)).toContain('has no version 9')
  } finally {
    await server.close()
    await removeTemp(home)
  }
})
