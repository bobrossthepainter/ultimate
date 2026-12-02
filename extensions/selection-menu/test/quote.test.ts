import { expect, it } from 'vitest'
import { quote } from '../quote.web.ts'

it('quotes prose line by line and ends with its source link', () => {
  expect(quote('  First line\n\nsecond line \n', { conversation: 123, entry: 4567 })).toBe(
    '> First line\n>\n> second line\n> — #123/4567\n\n',
  )
})

it('quotes code as a fenced block in its language', () => {
  expect(quote('const a = 1\n  b()\n', { conversation: 123, entry: 45 }, 'ts')).toBe(
    '> ```ts\n> const a = 1\n>   b()\n> ```\n> — #123/45\n\n',
  )
})
