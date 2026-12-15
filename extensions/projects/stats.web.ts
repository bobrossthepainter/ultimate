import { plural } from '../../lib/plural.web.ts'
import type { RunningProject } from './refs.ts'

export function calmLine(project: RunningProject) {
  const parts = [
    project.busy !== undefined && `${project.busy} running`,
    project.idle !== undefined && `${project.idle} idle`,
    project.waiting !== undefined && `${project.waiting} waiting`,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : undefined
}

export function problemLine(project: RunningProject) {
  const parts = [
    project.failed && `${project.failed} failed`,
    project.behind && `${project.behind} behind`,
    project.brokenExtensions && plural(project.brokenExtensions, 'broken extension'),
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : undefined
}
