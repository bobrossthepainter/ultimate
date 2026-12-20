/** Coding tools: Pi's read, write, edit and bash tools and how the transcript shows them. Core tier, no service. */
import { defineDoc } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'

import { BackgroundGroupsDoc, type BackgroundState, PendingWorkDoc } from './refs.ts'

export { BackgroundEndedEntry, BackgroundStarted, Committed } from './refs.ts'
export const tier = 'core'

/**
 * On the root: `started` lists all running bash groups by conversation; `finite` lists the names of jobs
 * that keep the instance awake. A group leaves both when it ends, its conversation or an owner concludes,
 * or the host restarts (except kept SSH groups).
 */
export const BackgroundGroups = defineDoc<BackgroundState>({
  kind: BackgroundGroupsDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ started: {} }),
})

/** On the root: test tasks that still owe a conversation an input, by conversation → task key → kind. */
export const PendingWork = defineDoc<{ pending: Record<string, Record<string, 'test'>> }>({
  kind: PendingWorkDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ pending: {} }),
})
