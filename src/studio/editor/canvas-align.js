// As in Studio, the components and arrows of a flow sit on one horizontal line, however tall a router or scope in the row is.
// The line of a component or router is the middle of its icon, of a scope the line of the steps inside it. That depends on
// what is nested, so it is measured: inner rows first, then the rows around them.
import { useLayoutEffect } from 'react'

const TILE_LINE = 29 // the middle of a component icon below the top of its tile
const ARROW_LINE = 29 // where the arrow of a spot is below the top of the spot

const shift = (el, y) => {
  const v = y > 0.25 ? `${Math.round(y * 2) / 2}px` : ''
  if (el.style.marginTop !== v) el.style.marginTop = v
}

// how far below its own top the line of a component, router or scope is
function lineOf(node, scale) {
  const top = node.getBoundingClientRect().top
  const middle = (el) => {
    const r = el.getBoundingClientRect()
    return (r.top + r.height / 2 - top) / scale
  }
  if (node.classList.contains('st-cv-tile')) return TILE_LINE
  if (node.classList.contains('st-cv-router')) return middle(node.querySelector(':scope > .st-cv-router-head > .st-cv-icon'))
  const row = node.querySelector(':scope > .st-cv-steps, :scope > .st-cv-batch .st-cv-steps')
  if (!row) return middle(node) // a collapsed scope
  return (row.getBoundingClientRect().top - top) / scale + row.stLine
}

function align(sheet) {
  const width = sheet.offsetWidth
  if (!width) return
  const scale = sheet.getBoundingClientRect().width / width // the zoom of the canvas
  // document order backwards: a row inside a scope or router comes before the row that holds it
  for (const row of [...sheet.querySelectorAll('.st-cv-steps:not(.st-vertical)')].reverse()) {
    const nodes = [...row.querySelectorAll(':scope > .st-cv-cell > :last-child')].map((el) => [el, lineOf(el, scale)])
    const line = Math.max(TILE_LINE, ...nodes.map(([, y]) => y))
    row.stLine = line
    for (const [el, y] of nodes) shift(el, line - y)
    for (const spot of row.querySelectorAll(':scope > .st-cv-spot, :scope > .st-cv-cell > .st-cv-spot')) shift(spot, line - ARROW_LINE)
    const hint = row.querySelector(':scope > .st-cv-hint')
    if (hint) shift(hint, line - hint.offsetHeight / 2)
  }
  // the source of a flow is on the line of its first row
  for (const body of sheet.querySelectorAll('.st-cv-flow-body')) {
    const source = body.querySelector(':scope > .st-cv-source > *')
    const row = body.querySelector(':scope > .st-cv-process > .st-cv-steps')
    if (!source || !row) continue
    const own = source.classList.contains('st-cv-tile') ? TILE_LINE : source.offsetHeight / 2
    shift(source, row.stLine - own)
  }
}

export function useFlowLine(ref) {
  useLayoutEffect(() => {
    const sheet = ref.current
    if (!sheet) return undefined
    const run = () => align(sheet)
    run()
    // scopes, flows and error handling fold on their own, so watch the canvas itself
    const changes = new MutationObserver(run)
    changes.observe(sheet, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] })
    const sizes = new ResizeObserver(run)
    sizes.observe(sheet)
    return () => {
      changes.disconnect()
      sizes.disconnect()
    }
  }, [ref])
}
