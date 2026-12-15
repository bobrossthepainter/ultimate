import { lstat } from 'node:fs/promises'
import { hostname } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { ignoring, isExitCode, isMissing } from '../../lib/errors.shared.ts'
import { inWorkTree } from '../../lib/git.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Exec } from '../exec/api.ts'

export async function destination(host: ExtensionHost, writeEnv: string) {
  const root = host.projectRoot
  const path = resolve(root, writeEnv)
  const parts = relative(root, path).split(sep)
  if (
    !/^\.env(?:\.[\w.-]+)?$/.test(basename(path)) ||
    parts.includes('..') ||
    parts.includes('.git') ||
    /[\0\r\n]/.test(path)
  )
    throw new Error('Choose a project .env file, for example .env.local.')
  const exec = host.need(Exec)
  const directory = dirname(path)
  if (exec.resolve(directory).files !== 'shared')
    throw new Error('Choose a local or shared-files project for this request.')
  let cwd = root
  for (const segment of parts.slice(0, -1)) {
    const next = join(cwd, segment)
    const info = await lstat(next).catch(ignoring(isMissing))
    if (!info) break
    if (!info.isDirectory()) throw new Error('Choose a project directory without symlinks.')
    cwd = next
  }
  if (await inWorkTree(cwd)) {
    try {
      await exec.git(cwd, 'check-ignore', '--quiet', '--', relative(cwd, path))
    } catch (error) {
      if (!isExitCode(1)(error)) throw error
      throw new Error(
        'Choose an untracked dotenv file covered by .gitignore before requesting secrets.',
        { cause: error },
      )
    }
  }
  const target = exec.describe(directory)
  return {
    path,
    machine: target.protocol === 'local' ? hostname() : `${target.id} · ${target.description}`,
  }
}
