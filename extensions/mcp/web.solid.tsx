import { defineWebExtension, provide } from '@/sdk/solid'
import { ExtensionDetails } from '@ultimate/extensions/manager/ui.solid.tsx'
import { LoginReturn } from './login.solid.tsx'
import { Chip, Details } from './chip.solid.tsx'

export default defineWebExtension({
  slots: { overlay: [LoginReturn], 'statusline.right': [{ component: Chip, order: -2 }] },
  provides: [provide(ExtensionDetails, Details)],
})
