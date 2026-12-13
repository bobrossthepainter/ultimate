import { defineWebExtension } from '@/sdk/solid'
import { HandsFreeComposer } from './pill.solid.tsx'

export default defineWebExtension({ composer: HandsFreeComposer })
