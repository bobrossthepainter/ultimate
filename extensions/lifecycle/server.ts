import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineExtension, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { UserInputEvent } from '../../shared/events.ts'
import { implementAction } from '../../lib/actions.ts'
import { AutomationsApi } from '../automations/api.ts'
import { BackgroundGroups } from '../coding-tools/api.ts'
import { StateAction } from './refs.ts'
import type { LifecycleState } from './refs.ts'

export async function state(host: ExtensionHost, now = Date.now()): Promise<LifecycleState> {
  const harness = host.harness()
  const groups = await harness.snapshot(BackgroundGroups, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
  const wake = harness.wake()
  const automations = host.want(AutomationsApi)
  const [input] = await host.eventLog.recent({ events: [UserInputEvent], limit: 1 })
  const wakes = [
    ...(wake.at === undefined ? [] : [{ at: wake.at, reason: 'sleeping task' }]),
    ...((await automations?.wakes(now)) ?? []),
  ].toSorted((a, b) => a.at - b.at)
  return {
    now,
    active: wake.active || Boolean(groups?.finite?.length),
    busy: host
      .conversations()
      .filter((conversation) => conversation.busy)
      .map((conversation) => conversation.id),
    ...(input ? { inputAt: Date.parse(input.at) } : {}),
    ...(wakes.length ? { nextWake: wakes[0].at } : {}),
    wakes,
  }
}

export default function lifecycle(host: ExtensionHost) {
  host.want(AutomationsApi)
  return defineExtension({ name: 'lifecycle' })
}

export const actions = {
  state: implementAction(StateAction, (_args, { host }) => state(host)),
}
