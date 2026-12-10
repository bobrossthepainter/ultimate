Suggests skills, agents and conversations while you type in the composer: `/` at the start, `@` and `#`.

- **`/`** at the start of the message lists the skills this Ultimate discovered (`useSystem().skills`) and inserts
  `/skill:<name> `. Sent to a conversation, the server expands it with the skills of that conversation's directory;
  a side chat sends it as written.
- **`@`** lists the standing agents by their address (`@ultimate` and the others) and inserts `@<name> `.
- **`#`** lists @ultimate's conversation and the branches still in flight (not concluded; no roots, subagents or side
  chats), recently active first, matched by id or title, and inserts `#<id> `.

The list opens at the caret, filters as you type, and ↑/↓ move the highlight while it is open. Enter or Tab inserts
the highlighted item, Escape closes the open list (without stopping the run; with no list showing, Escape stops the run as always) and a tap or click chooses an item without
taking focus from the box, so a phone's keyboard stays up. While the list is closed every key keeps its usual meaning:
Enter sends, ↑ recalls queued input, Tab switches side chat on and off. An input method's composition never opens the list, and
starting one closes it.

It provides the core's `ComposerCompletion` point with the UI kit's `TriggerMenu` on the composer's text box, so it
works in the main composer and in the side chat's (its first prompt too), and not in other prompt boxes (questions, review comments).

## Adding your own triggers

Other extensions add triggers, or items to an existing one, through the `CompletionTriggers` point from
`extensions/composer-complete/ui.solid.tsx`. They share the one list, with its keys, Escape and IME handling:

```tsx
import { defineWebExtension, provide } from '@/sdk/solid'
import { CompletionTriggers } from '../composer-complete/ui.solid.tsx'

export default defineWebExtension({
  provides: [
    provide(CompletionTriggers, () => () => [
      { char: ':', items: [{ value: '🎉', label: 'tada', title: ':tada:' }] },
      { char: '/', at: 'start', items: (query) => myCommands(query) },
    ]),
  ],
})
```

Triggers with the same `char` share one list: a list of items is filtered by `label` and `keywords`, and a function of
the typed text returns its items already filtered and ordered. Choosing an item replaces the trigger and what was typed
after it with its `value` and a space. An extension that offers completion as an optional extra declares
`export const wants = ['composer-complete']` in its `api.ts`; one that cannot work without it declares
`export const requires = ['composer-complete']`.
