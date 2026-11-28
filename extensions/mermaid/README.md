Draws `mermaid` code blocks in messages as their diagrams, in Ultimate's theme colours.

A `codeBlocks` renderer for the `mermaid` language. While the fence still streams it shows the highlighted source;
once complete it draws the diagram with [Mermaid](https://mermaid.js.org) (`securityLevel: 'strict'`), which
`diagram.solid.tsx` loads with the first diagram shown, not with the app. Colours and font come from the theme tokens
(`--card`, `--brand`, `--foreground`, `--muted-foreground`, `--border`, `--terminal`), converted to hex because
Mermaid computes shades from them; a theme switch redraws.

A diagram starts fitted to the message width (never above its natural size). Its toolbar (on hover; always on touch
screens) zooms out and in by 25 % steps between 25 % and 400 %, shows the zoom (pressing it sets 100 %), fits again,
opens a full view and switches to the source. Ctrl or ⌘ + wheel and a pinch zoom around the pointer; once the diagram
overflows, dragging pans it. The full view is a dialog over the page that fits the diagram to the screen, with the
same zoom. The frame is `Zoomable` in `ui.solid.tsx`, which the Architecture surface uses for its canvases too.
A diagram Mermaid cannot parse shows its source with the parse error's first line under it.
