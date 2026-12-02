import {
  TriggerMenuContent as TriggerMenuContentRoot,
  TriggerMenuEmpty,
  TriggerMenuItem as TriggerMenuItemRoot,
  TriggerMenuList,
  TriggerMenu,
  TriggerMenuStatus,
  textFieldAdapter,
} from '@ui-sdk/solid/trigger-menu'
import type { TriggerDefinition, TriggerMenuDataItem } from '@ui-sdk/solid/trigger-menu'
import { cn } from 'cn'
import { merge, omit } from 'solid-js'
import type { ComponentProps } from 'solid-js'
import { menuStyles } from './menu-styles.ts'

function TriggerMenuContent(
  props: ComponentProps<typeof TriggerMenuContentRoot> & { class?: string },
) {
  const rest = omit(merge({ sideOffset: 6, collisionPadding: 8 }, props), 'class')
  return (
    <TriggerMenuContentRoot
      {...rest}
      class={cn(menuStyles.content, menuStyles.contentSolid, props.class)}
    />
  )
}

function TriggerMenuItem<T>(
  props: ComponentProps<typeof TriggerMenuItemRoot<T>> & { class?: string },
) {
  const rest = omit(props, 'class')
  return (
    <TriggerMenuItemRoot<T>
      {...rest}
      class={cn(menuStyles.item, menuStyles.itemSolid, props.class)}
    />
  )
}

export {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuEmpty,
  TriggerMenuItem,
  TriggerMenuList,
  TriggerMenuStatus,
  textFieldAdapter,
}
export type { TriggerDefinition, TriggerMenuDataItem }
