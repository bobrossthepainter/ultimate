import { hash } from 'node:crypto'
import { chmod, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parseEnv } from 'node:util'
import { afterEach, expect, it } from 'vitest'
import { removeTemps, temp } from '../../../test/helpers.ts'
import { preflight, writeDotenv } from '../dotenv.ts'

afterEach(removeTemps)

it('merges just the requested assignments, retaining comments, formatting and semantic matches', async () => {
  const path = join(await temp(), '.env')
  const before =
    '# config\r\n  export API_KEY = "old#value"  # keep\r\nOTHER=1\r\n\r\nID=\'same\'\r\n'
  await writeFile(path, before)
  const values = { API_KEY: 'new', ID: 'same', TOKEN: 'added' }
  const expected = await preflight(path, Object.keys(values))
  expect(expected).toBe(hash('sha256', before))
  expect(await writeDotenv(path, values, expected)).toEqual({ added: 1, updated: 1, unchanged: 1 })
  expect(await readFile(path, 'utf8')).toBe(
    before.replace('"old#value"', 'new') + 'TOKEN=added\r\n',
  )
})

it('creates private parents and a Node-readable file, tightening permissions even on unchanged values', async () => {
  const path = join(await temp(), 'private', '.env')
  const values = { KEY: '  #abc=1  ', TOKEN: `it's "quoted"`, PATH_KEY: 'literal\\n\\path' }
  expect(await preflight(path, Object.keys(values))).toBeNull()
  await writeDotenv(path, values, null)
  expect((await stat(dirname(path))).mode & 0o777).toBe(0o700)
  expect((await stat(path)).mode & 0o777).toBe(0o600)
  const text = await readFile(path, 'utf8')
  expect(parseEnv(text)).toEqual(values)
  await chmod(path, 0o644)
  expect(await writeDotenv(path, values, hash('sha256', text))).toEqual({
    added: 0,
    updated: 0,
    unchanged: 3,
  })
  expect((await stat(path)).mode & 0o777).toBe(0o600)
  expect(await readdir(dirname(path))).toEqual(['.env'])
})

it('refuses symlinks and non-regular entries before reading or writing', async () => {
  const dir = await temp()
  const path = join(dir, '.env')
  const target = join(dir, 'target')
  await writeFile(target, 'KEEP=true')
  await symlink(target, path)
  for (const unsafe of [dir, path]) {
    await expect(preflight(unsafe, ['KEY'])).rejects.toThrow('regular dotenv file')
    await expect(writeDotenv(unsafe, { KEY: 'new' }, null)).rejects.toThrow('regular dotenv file')
  }
  expect(await readFile(target, 'utf8')).toBe('KEEP=true')
})

it('rejects duplicate requested names, multiline assignments and unrepresentable values without exposing them', async () => {
  const path = join(await temp(), '.env')
  const text = 'KEY=original\nexport KEY = private'
  await writeFile(path, text)
  await expect(preflight(path, ['KEY'])).rejects.toThrow(/duplicate assignments/)
  const expected = await preflight(path, ['OTHER'])
  await expect(writeDotenv(path, { OTHER: `private#\`'"` }, expected)).rejects.toThrow(
    /^A value cannot be quoted safely in dotenv\. Use a file-based credential instead\.$/,
  )
  expect(await readFile(path, 'utf8')).toBe(text)
  await writeFile(path, 'UNRELATED="private\nvalue"\n')
  await expect(preflight(path, ['OTHER'])).rejects.toThrow(/multiline/)
  await expect(writeDotenv(path, { OTHER: 'new' }, expected)).rejects.toThrow(/multiline/)
})

it('merges against edits made while the form was open, preserving new lines and counting against the latest file', async () => {
  const path = join(await temp(), '.env')
  await writeFile(path, 'KEY=before')
  const expected = await preflight(path, ['KEY', 'ID'])
  await writeFile(path, 'OTHER=added\nKEY=after # note\nID=existing')
  const counts = await writeDotenv(path, { KEY: 'after', ID: 'new' }, expected)
  expect(counts).toEqual({ added: 0, updated: 1, unchanged: 1 })
  expect(await readFile(path, 'utf8')).toBe('OTHER=added\nKEY=after # note\nID=new')
})
