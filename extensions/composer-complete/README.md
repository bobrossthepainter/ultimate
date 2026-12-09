Suggests skills, commands, agents and conversations while you type in the composer: `/` at the start, `@` and `#`.

- **`/`** at the start of the message lists the skills this Ultimate discovered (`useSystem().skills`), then the ⌘K
  commands that apply where you type: the shown conversation, or a side chat's fork when you type there.
  - Choosing a skill inserts `/skill:<name> `. Sent to a conversation, the server expands it with the skills of that
    conversation's directory; a side chat sends it as written. Once the text after `/` has a space, only commands
    match, so a typed `/skill:<name> ` and its request send with Enter.
  - Choosing a command removes the `/…` text and runs it, as ⌘K does; nothing is sent to the agent.
- **`@`** lists the standing agents by their address (`@ultimate` and the others) and inserts `@<name> `.
- **`#`** lists conversations, recently active first, matched by id or title, and inserts `#<id> `.

The list opens at the caret, filters as you type, and ↑/↓ move the highlight while it is open. Enter or Tab chooses
the highlighted item, Escape closes the open list (without stopping the run; with no list showing, Escape stops the run
as always) and a tap or click chooses an item without taking focus from the box, so a phone's keyboard stays up. While
the list is closed every key keeps its usual meaning: Enter sends, ↑ recalls queued input, Tab switches side chat on and
off. An input method's composition never opens the list, and starting one closes it.

It provides the core's `ComposerCompletion` point with the UI kit's `TriggerMenu` on the composer's text box, so it
works in the main composer and in the side chat's (its first prompt too), and not in other prompt boxes (questions,
review comments). Commands come from the SDK's `commandsAt(element)`, which reads them with the scope around the box.
