import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { expect, it } from 'vitest'
import { expectDistinctAgentNames } from '../../../../test/web/agent-names.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { Zoomable } from '../../zoom.solid.tsx'

const agent = createAgent()

function wideSvg() {
  const host = document.createElement('div')
  host.innerHTML = '<svg viewBox="0 0 2000 100" width="2000"><rect width="10" height="10"/></svg>'
  return host.firstElementChild as SVGSVGElement
}

const percent = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (button) => button.getAttribute('aria-label') === `Show ${name} at actual size`,
  )?.textContent

async function press(label: string) {
  const ref = agent.snapshot().find((entry) => entry.label === label && !entry.offPage)?.ref
  expect(ref).toBeDefined()
  const result = await agent.act({ steps: [{ ref: ref!, action: 'press' }] })
  expect(result.ok).toBe(true)
  flush()
}

it('zooms by step from fit, back to fit, and opens a full view with its own zoom', async () => {
  const svg = wideSvg()
  renderSolid(() => (
    <Zoomable name="diagram 7" svg={svg} title="Wide diagram">
      <div />
    </Zoomable>
  ))
  const content = document.querySelector<HTMLElement>('[data-mermaid-zoom="diagram 7"] > div')!
  expect(content.style.width).toBe('2000px')
  expect(percent('diagram 7')).toBe('100%')

  await press('Zoom in on diagram 7')
  expect(percent('diagram 7')).toBe('125%')
  expect(content.style.width).toBe('2500px')
  await press('Zoom out of diagram 7')
  await press('Zoom out of diagram 7')
  expect(percent('diagram 7')).toBe('80%')
  await press('Fit diagram 7')
  expect(percent('diagram 7')).toBe('100%')

  await press('Open diagram 7 in full view')
  const copy = document.querySelector('[data-mermaid-zoom="the full view"] svg')
  expect(copy).not.toBeNull()
  expect(copy).not.toBe(svg)
  await press('Zoom in on the full view')
  expect(percent('the full view')).toBe('125%')
  expect(percent('diagram 7')).toBe('100%')
  await expectDistinctAgentNames(agent)
})
