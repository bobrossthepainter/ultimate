A small menu over text you select in a message, with one item, Reply: it puts the selection into that chat's composer as a quote ending with its source, `#conversation/entry`, which renders as a link and which agents read with `ultimate.entries`.

The menu opens after a mouse or pen selection within one message, in the main transcript or a side chat, and quotes into that conversation's composer. A selection inside one code block is quoted as a fenced block in its language. Tool cards, thinking and selections across messages get no menu; touch keeps the phone's own selection menu. With the menu open, Enter replies and Escape closes it.

An `overlay` slot component (`menu.solid.tsx`); the quote format is `quote.web.ts`.
