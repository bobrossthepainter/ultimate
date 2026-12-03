import type { ConversationId } from '@earendil-works/pi-durable'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Tx } from '@earendil-works/pi-durable'
import { randomUUID } from 'node:crypto'
import { appendFileSync, writeFileSync } from 'node:fs'
import { lstat, mkdir, open, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { isMissing, inProcess } from '../../lib/errors.shared.ts'
import { within } from '../../lib/timers.shared.ts'
import { readPidFile, stopGroup, sweepPidFiles } from '../../lib/process-group.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { ExecService, ExecTarget } from '../exec/api.ts'
import { BackgroundGroups } from './api.ts'

export type Started = { conversation: ConversationId; name: string }

const groups = (home: string) => join(home, 'background')
const conversationGroups = (home: string, id: string) => join(groups(home), id)
export const startedByThisProcess = (name: string) => name.startsWith(`${process.pid}-`)
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`
export const dropHostNodeEnv = 'unset NODE_ENV'

const sameTarget = (a: ExecTarget, b: ExecTarget) => a.protocol === b.protocol && a.id === b.id
const pgidLine = /^ultimate-pgid:([1-9]\d{0,9})\n/m

export async function startBackground(
  host: Pick<ExtensionHost, 'home' | 'workHome' | 'notice'>,
  exec: Pick<ExecService, 'start' | 'resolve'>,
  conversation: ConversationId,
  cwd: string,
  command: string,
  signal?: AbortSignal,
) {
  const directory = conversationGroups(host.home, String(conversation))
  const logs = conversationGroups(host.workHome, String(conversation))
  const target = exec.resolve(cwd)
  const local = target.protocol === 'local'
  if (!local && !sameTarget(exec.resolve(logs), target))
    throw new Error(
      `Background commands on ${target.protocol} target ${target.id} log to ${logs}, which that target cannot see. Set ULTIMATE_WORK_HOME to a folder under ${target.root} and restart Ultimate, or run the command in the foreground.`,
    )
  await mkdir(directory, { recursive: true })
  await mkdir(logs, { recursive: true })
  signal?.throwIfAborted()
  const name = `${process.pid}-${randomUUID()}`
  const pidFile = join(directory, `${name}.pid`)
  const log = join(logs, `${name}.log`)
  writeFileSync(log, '')
  const commandFile = join(directory, `${name}.cmd`)
  writeFileSync(commandFile, command)
  let group: ReturnType<ExecService['start']>
  try {
    group = exec.start(
      cwd,
      'bash',
      [
        '-c',
        `${local ? '' : 'echo ultimate-pgid:$$\n'}exec </dev/null >>${quoted(log)} 2>&1\n${dropHostNodeEnv}\n${command}`,
      ],
      { pidFile },
    )
    if (group.child.pid === undefined) throw new Error('The background command did not start')
  } catch (error) {
    await rm(commandFile, { force: true })
    throw error
  }
  const pid = group.child.pid
  const stop = async () => {
    await stopGroup(pid, { pidFile, leader: group })
    await rm(commandFile, { force: true })
  }
  let logFailed = false
  group.child.stderr.on('data', (data: Buffer) => {
    if (logFailed) return
    try {
      appendFileSync(log, data)
    } catch (error) {
      logFailed = true
      host.notice(`Background group ${pid}: ${String(error)}`)
    }
  })
  const pgid = local
    ? pid
    : await targetGroup(group.child.stdout, log, signal).catch(async (error: unknown) => {
        await stop()
        throw error
      })
  group.child.stdout.resume()
  inProcess(
    'this process owns the group until it exits; a restart sweeps what it recorded',
    group.ended
      .then(() => stopGroup(pid, { pidFile, leader: group }))
      .catch((error: unknown) => host.notice(`Background group ${pid}: ${String(error)}`)),
  )
  return {
    pgid,
    log,
    started: { conversation, name },
    stop,
    exited: group.ended.then(() => ({
      exitCode: group.child.exitCode,
      signal: group.child.signalCode,
    })),
  }
}

function targetGroup(stdout: Readable, log: string, signal?: AbortSignal) {
  let read = ''
  let data = (_chunk: Buffer) => {}
  const found = new Promise<number>((resolve, reject) => {
    data = (chunk: Buffer) => {
      read = (read + chunk.toString()).slice(-4096)
      const line = pgidLine.exec(read)
      if (line && Number(line[1]) > 1) resolve(Number(line[1]))
    }
    stdout
      .on('data', data)
      .once('end', () =>
        reject(new Error(`The background command did not start; its output is in ${log}`)),
      )
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  return within(
    30_000,
    found,
    () =>
      new Error(
        `The background command did not report its process group within 30 s; its output is in ${log}`,
      ),
  ).finally(() => stdout.off('data', data))
}

export async function logTail(path: string, lines = 20, chars = 4000) {
  let file
  try {
    file = await open(path)
  } catch (error) {
    if (isMissing(error)) return ''
    throw error
  }
  try {
    const { size } = await file.stat()
    const start = Math.max(0, size - chars * 4)
    const { buffer, bytesRead } = await file.read(
      Buffer.alloc(size - start),
      0,
      size - start,
      start,
    )
    const kept = buffer.subarray(0, bytesRead).toString('utf8').trimEnd().split('\n')
    if (start > 0 && kept.length > 1) kept.shift()
    return kept.slice(-lines).join('\n').slice(-chars)
  } finally {
    await file.close()
  }
}

export async function recordStarted(tx: Tx, { conversation, name }: Started) {
  const { started } = await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)
  started[conversation] = [...(started[conversation] ?? []), name]
}

export async function forgetStarted(tx: Tx, keep: (name: string) => boolean) {
  const { started } = await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)
  for (const [conversation, names] of Object.entries(started)) {
    const kept = names.filter(keep)
    if (kept.length) started[conversation] = kept
    else delete started[conversation]
  }
}

export async function takeStarted(tx: Tx, conversations: ConversationId[]) {
  const { started } = await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)
  const taken: Started[] = []
  for (const conversation of conversations) {
    for (const name of started[conversation] ?? []) taken.push({ conversation, name })
    delete started[conversation]
  }
  return taken
}

export async function stopStarted(home: string, workHome: string, taken: Started[]) {
  for (const { conversation, name } of taken) {
    const pidFile = join(conversationGroups(home, String(conversation)), `${name}.pid`)
    const pid = await readPidFile(pidFile)
    if (pid) await stopGroup(pid, { pidFile })
    await rm(join(conversationGroups(home, String(conversation)), `${name}.cmd`), { force: true })
    await rm(logOf(workHome, conversation, name), { force: true })
  }
}

const groupLog = /^\d+-[0-9a-f-]{36}\.log$/
const logOf = (workHome: string, conversation: ConversationId | string, name: string) =>
  join(conversationGroups(workHome, String(conversation)), `${name}.log`)

async function directoriesIn(directory: string) {
  try {
    if (!(await lstat(directory)).isDirectory()) return []
    return (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

async function filesIn(directory: string) {
  try {
    return await readdir(directory)
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

export type Swept = {
  conversation: ConversationId
  name: string
  pgid: number | null
  command: string
  log: string
}

async function unannounced(home: string, workHome: string, keep: (name: string) => boolean) {
  const found: Swept[] = []
  for (const id of await filesIn(groups(home))) {
    const directory = conversationGroups(home, id)
    for (const file of await filesIn(directory)) {
      if (!file.endsWith('.cmd') || keep(file)) continue
      const name = file.slice(0, -'.cmd'.length)
      found.push({
        conversation: Number(id) as ConversationId,
        name,
        pgid: (await readPidFile(join(directory, `${name}.pid`))) ?? null,
        command: await readFile(join(directory, file), 'utf8'),
        log: logOf(workHome, id, name),
      })
    }
  }
  return found
}

export async function sweepEarlierProcesses(
  home: string,
  workHome: string,
  keep = startedByThisProcess,
  announce: (swept: Swept) => Promise<void> = async () => {},
) {
  const swept = await unannounced(home, workHome, keep)
  const owed = new Set(swept.flatMap(({ name }) => [`${name}.cmd`, `${name}.log`]))
  for (const id of await filesIn(groups(home))) {
    const directory = conversationGroups(home, id)
    await sweepPidFiles(directory, keep)
    for (const file of await filesIn(directory))
      if (!keep(file) && !owed.has(file)) await rm(join(directory, file), { force: true })
  }
  if (workHome !== home)
    for (const id of await directoriesIn(groups(workHome)))
      for (const file of await filesIn(conversationGroups(workHome, id)))
        if (groupLog.test(file) && !keep(file) && !owed.has(file))
          await rm(logOf(workHome, id, file.slice(0, -'.log'.length)), { force: true })
  for (const group of swept) {
    await announce(group)
    await rm(join(conversationGroups(home, String(group.conversation)), `${group.name}.cmd`), {
      force: true,
    })
  }
}

export const forgetCommand = (home: string, { conversation, name }: Started) =>
  rm(join(conversationGroups(home, String(conversation)), `${name}.cmd`), { force: true })
