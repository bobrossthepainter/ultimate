import { defineWebExtension } from '@/sdk/solid'
import { SelectionMenu } from './menu.solid.tsx'

export default defineWebExtension({ slots: { overlay: SelectionMenu } })
