import { ComposerCompletion, defineWebExtension, provide } from '@/sdk/solid'
import { ComposerComplete } from './complete.solid.tsx'

export default defineWebExtension({
  provides: [provide(ComposerCompletion, ComposerComplete)],
})
