/** Remote SSH conversations in the browser. */
import { actionRef } from '../../shared/extension-api.ts'

/** A named machine and its remote working directory. */
export type Location = { id: string; root: string; address: string }

/** No arguments → available remote locations. */
export const LocationsAction = actionRef<null, Location[]>('ssh-exec', 'locations')

/** `{ id, fingerprint? }` → a new conversation id, or the host key fingerprint to verify before retrying. */
export const OpenAction = actionRef<
  { id: string; fingerprint?: string },
  { conversation: number } | { fingerprint: string }
>('ssh-exec', 'open')
