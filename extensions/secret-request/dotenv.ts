import { isUtf8 } from 'node:buffer'
import { hash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { parseEnv } from 'node:util'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'

class DotenvError extends Error {}

function safeError(error: unknown) {
  return error instanceof DotenvError
    ? error
    : new Error('Cannot access the dotenv file. Check its path and permissions and retry.')
}

async function read(path: string) {
  const entry = await lstat(path).catch(ignoring(isMissing))
  if (!entry) return { text: '', sha: null }
  const regular = 'Choose a regular dotenv file, not a symlink or special file.'
  if (!entry.isFile()) throw new DotenvError(regular)
  await using file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  if (!(await file.stat()).isFile()) throw new DotenvError(regular)
  const bytes = await file.readFile()
  if (!isUtf8(bytes) || bytes.includes(0))
    throw new DotenvError('Use a UTF-8 dotenv file without NUL bytes.')
  return { text: bytes.toString(), sha: hash('sha256', bytes) }
}

function scan(text: string, names: string[]) {
  const lines = text.split(/(\r?\n)/)
  const assignments = new Map<string, { index: number; prefix: string; suffix: string }>()
  for (let index = 0; index < lines.length; index += 2) {
    const match = /^(([^#=]*)=[ \t]*)([\s\S]*)$/.exec(lines[index])
    if (!match) continue
    const [, prefix, key, raw] = match
    const name = key.trim().replace(/^export\s+/, '')
    const quoted = /^['"`]/.test(raw)
    const end = quoted ? raw.indexOf(raw[0], 1) + 1 : raw.split('#', 1)[0].trimEnd().length
    if (quoted && !end)
      throw new DotenvError('Fix multiline or unclosed quoted values in the dotenv file.')
    if (!names.includes(name)) continue
    if (assignments.has(name))
      throw new DotenvError('Remove duplicate assignments for requested names and retry.')
    const suffix = raw.slice(end)
    if (!/^[ \t]*(?:#|$)/.test(suffix))
      throw new DotenvError('Fix ambiguous quoting in the dotenv file and retry.')
    assignments.set(name, { index, prefix, suffix })
  }
  return { lines, assignments }
}

export async function preflight(path: string, names: string[]): Promise<string | null> {
  try {
    const { text, sha } = await read(path)
    scan(text, names)
    return sha
  } catch (error) {
    throw safeError(error)
  }
}

function encode(value: string) {
  if (/^[\w./:+@=-]+$/.test(value)) return value
  for (const quote of ["'", '"', '`', '']) {
    if (!quote && /^['"`]/.test(value)) continue
    const candidate = quote + value + quote
    if (parseEnv(`V=${candidate}`).V === value) return candidate
  }
  throw new DotenvError(
    'A value cannot be quoted safely in dotenv. Use a file-based credential instead.',
  )
}

function merge(text: string, values: Record<string, string>) {
  const { lines, assignments } = scan(text, Object.keys(values))
  const previous = parseEnv(text)
  const additions: string[] = []
  const counts = { added: 0, updated: 0, unchanged: 0 }
  for (const [name, value] of Object.entries(values)) {
    const line = assignments.get(name)
    if (!line) {
      additions.push(`${name}=${encode(value)}`)
      counts.added++
    } else if (previous[name] === value) {
      counts.unchanged++
    } else {
      lines[line.index] = line.prefix + encode(value) + line.suffix
      counts.updated++
    }
  }
  if (additions.length) {
    const eol = lines[1] ?? '\n'
    if (text && !text.endsWith('\n')) lines.push(eol)
    lines.push(additions.join(eol))
    if (!text || text.endsWith('\n')) lines.push(eol)
  }
  const content = lines.join('')
  const parsed = parseEnv(content)
  if (Object.entries(values).some(([name, value]) => parsed[name] !== value))
    throw new DotenvError(
      'Cannot preserve values. Check the dotenv file for invalid Node dotenv syntax.',
    )
  return { content, counts }
}

export async function writeDotenv(
  path: string,
  values: Record<string, string>,
  expected: string | null,
) {
  try {
    let current = await read(path)
    let retried = current.sha !== expected
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    for (;;) {
      const { content, counts } = merge(current.text, values)
      const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`)
      const file = await open(temporary, 'wx', 0o600)
      try {
        try {
          await file.writeFile(content)
          await file.chmod(0o600)
          await file.sync()
        } finally {
          await file.close()
        }
        const latest = await read(path)
        if (latest.sha === current.sha) {
          await rename(temporary, path)
          return counts
        }
        if (retried)
          throw new DotenvError(
            'The dotenv file changed twice. Retry the request after edits stop.',
          )
        retried = true
        current = latest
      } finally {
        await rm(temporary, { force: true })
      }
    }
  } catch (error) {
    throw safeError(error)
  }
}
