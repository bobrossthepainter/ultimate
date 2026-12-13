import { defineWebExtension, Dictation, provide } from '@/sdk/solid'
import { HandsFreeComposer, HandsFreeMic } from './pill.solid.tsx'

export default defineWebExtension({
  composer: HandsFreeComposer,
  provides: [provide(Dictation, HandsFreeMic)],
})
