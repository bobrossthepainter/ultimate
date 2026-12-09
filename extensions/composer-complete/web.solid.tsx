import { ComposerCompletion, defineWebExtension, provide } from '@/sdk/solid'
import { ComposerComplete } from './complete.solid.tsx'
import { CompletionTriggers } from './points.web.ts'
import { builtInTriggers } from './suggestions.web.ts'

export default defineWebExtension({
  provides: [
    provide(ComposerCompletion, ComposerComplete),
    provide(CompletionTriggers, builtInTriggers),
  ],
})
