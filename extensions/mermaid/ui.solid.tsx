/**
 * Mermaid for other extensions' browser code: `draw` renders a diagram to an SVG string at its natural size in the
 * theme's colours, one at a time through Mermaid's single global renderer (`id` becomes the SVG's id and its elements'
 * id prefix, so it must be unique on the page), and `token` reads a theme token as `#rrggbb` for a diagram's own styles.
 * Importing this loads Mermaid (several MB): import it only from a lazily loaded module.
 *
 * `Zoomable` frames a drawn diagram with zoom controls (out, actual size, in, fit, full view), ctrl or ⌘ + wheel and
 * pinch zoom, and drag to pan; it sizes its children to the zoomed width of `svg`'s viewBox, so put `fillsZoom` on the
 * element holding the SVG. Its full view shows a copy of `svg` with `expandedClass`. `name` must be unique on the page:
 * it names the controls.
 */
export { draw, token } from './draw.web.ts'
export { fillsZoom, Zoomable } from './zoom.solid.tsx'
