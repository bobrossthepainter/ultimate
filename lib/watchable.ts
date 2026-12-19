import { realpath } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'

type ClipHost = { home: string; workHome: string }

function inside(root: string, path: string) {
  const rest = relative(root, path)
  return rest && !rest.startsWith('..') && !isAbsolute(rest)
}

export async function recordingIn({ home, workHome }: ClipHost, path: string) {
  const roots = [
    [home, 'recordings'],
    [workHome, 'attachments'],
  ]
  const root = roots.find(([base, dir]) => inside(join(base, dir), path))
  if (!isAbsolute(path) || !root)
    throw new Error(
      `Only browser recordings and composer attachments can be watched: pass the Video: path under ${join(home, 'recordings')} or an uploaded clip under ${join(workHome, 'attachments')}.`,
    )
  const real = await realpath(path)
  const [base, dir] = root
  if (!inside(join(await realpath(base), dir), real))
    throw new Error(
      `${path} links to ${real}, outside the recordings and attachments folders, so it is not uploaded. Pass the clip itself, not a link to it.`,
    )
  return real
}
