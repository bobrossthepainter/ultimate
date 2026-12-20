/** Remote SSH conversations in the browser. */
import { actionRef } from '../../shared/extension-api.ts'

/** A named machine and its remote working directory. */
export type Location = { id: string; root: string; address: string }

/** No arguments → available remote locations. */
export const LocationsAction = actionRef<null, Location[]>('ssh-exec', 'locations')

/** A checked working folder and its immediate subdirectories on the target. */
export type Folders = { root: string; folder: string; children: string[] }

/** A named target; browse lists a folder instead of creating a conversation. Only a person can supply fingerprint. */
export type OpenArgs = { id: string; folder?: string; browse?: boolean; fingerprint?: string }

/** Check the host key first, then return a folder listing or the new conversation id. */
export const OpenAction = actionRef<
  OpenArgs,
  { conversation: number } | { fingerprint: string } | Folders
>('ssh-exec', 'open')
