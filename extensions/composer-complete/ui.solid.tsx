/** Composer completion for other extensions' browser code: the triggers the composer's suggestion list offers. */

/**
 * Triggers the composer's suggestion list offers, from every provider in discovery order: `composer-complete` provides
 * `/` skills, `@` standing agents and `#` conversations this way. A trigger opens on its `char` at the start of the
 * message (`at: 'start'`) or after a space (`'word'`, the default). Its `items` are a list the menu filters by `label`
 * and `keywords`, or a function of the text typed after `char` that returns them already filtered and ordered; keep it
 * synchronous and cheap, it runs as the user types and when Enter or Tab picks before the list caught up. Choosing an
 * item replaces the trigger and the typed text with `value` and a space. Triggers with the same `char` share one list,
 * the earlier provider's `at` deciding where it opens.
 */
export { CompletionTriggers } from './points.web.ts'
/**
 * One suggestion: `value` is the text it inserts (`@name`, `#12`, `/skill:x`), `label` what typing matches, `title`
 * what the row shows (default `value`), `hint` a short note at its end and `description` one line under it.
 */
export type { CompletionItem, CompletionTrigger } from './points.web.ts'
