import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { expectDistinctAgentNames } from '../../../../test/web/agent-names.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { Diagram } from '../../diagram.solid.tsx'
import { Zoomable } from '../../zoom.solid.tsx'

vi.mock('mermaid', () => ({
  default: {
    initialize: () => undefined,
    render: async (id: string) => ({ svg: `<svg id="${id}" viewBox="0 0 400 100"></svg>` }),
  },
}))

const agent = createAgent()

function wideSvg() {
  const host = document.createElement('div')
  host.innerHTML =
    '<svg id="wide" viewBox="0 0 2000 100" width="2000" aria-labelledby="outside wide-node"><style>#wide .node{fill:red}</style><defs><marker id="arrow"/></defs><rect id="wide-node" width="10" height="10"/><path marker-end="url(#arrow)"/><text>#arrow</text></svg>'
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
  const copy = document.querySelector('[data-mermaid-zoom="the full view"] svg')!
  expect(copy.id).toBe('full-wide')
  expect(copy.querySelector('rect')!.id).toBe('full-wide-node')
  expect(copy.querySelector('marker')!.id).toBe('full-arrow')
  expect(copy.querySelector('path')!.getAttribute('marker-end')).toBe('url(#full-arrow)')
  expect(copy.querySelector('style')!.textContent).toBe('#full-wide .node{fill:red}')
  expect(copy.querySelector('text')!.textContent).toBe('#arrow')
  expect(copy.getAttribute('aria-labelledby')).toBe('outside full-wide-node')
  expect(svg.querySelector('marker')!.id).toBe('arrow')
  await press('Zoom in on the full view')
  expect(percent('the full view')).toBe('125%')
  expect(percent('diagram 7')).toBe('100%')
  await expectDistinctAgentNames(agent)
})

it('names each diagram source toggle apart', async () => {
  renderSolid(() => (
    <>
      <Diagram code="flowchart LR\n A --> B" core={<pre />} incomplete={false} language="mermaid" />
      <Diagram code="flowchart LR\n C --> D" core={<pre />} incomplete={false} language="mermaid" />
    </>
  ))
  await vi.waitFor(() =>
    expect(document.querySelectorAll('[data-mermaid-zoom] svg')).toHaveLength(2),
  )
  const sources = agent
    .snapshot()
    .filter((entry) => !entry.offPage && entry.label?.startsWith('Show source of diagram'))
  expect(sources).toHaveLength(2)
  for (const { ref } of sources)
    expect((await agent.act({ steps: [{ ref, action: 'press' }] })).ok).toBe(true)
  flush()
  await expectDistinctAgentNames(agent)
})
