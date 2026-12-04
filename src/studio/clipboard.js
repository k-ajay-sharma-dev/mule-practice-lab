// The clipboard of the components of the canvas, shared by the canvas and the Edit menu.
//   copy(design, id)                          keeps a copy of the component; returns true when something was copied
//   paste(design, { nodeId, flowId })         { design, newId, flowId } or { design: null, error }
//   hasClip()                                 true when a component was copied
import { COMPONENTS } from '../flow/catalog.js'
import { acceptsKind, findItem, getContainer, insertNode, newId } from '../flow/model.js'

let clip = null

function fresh(node) {
  node.id = newId()
  for (const slot of ['steps', 'otherwise', 'errorHandlers', 'onComplete']) node[slot]?.forEach(fresh)
  node.routes?.forEach((r) => {
    r.id = newId('r')
    r.steps.forEach(fresh)
  })
  return node
}

// where a component sits: the container key and its index
function placeOf(design, id) {
  const f = findItem(design, id)
  if (!f || f.ctx.isFlow || f.ctx.isRoute) return null
  const owner = f.ctx.ancestors.at(-1) ?? f.ctx.flow
  const key = `${owner.id}:${f.ctx.slot}`
  const list = getContainer(design, key)
  return Array.isArray(list) ? { key, index: list.findIndex((n) => n.id === id) } : null
}

export const hasClip = () => clip !== null

export function copy(design, id) {
  const item = design && id ? findItem(design, id)?.item : null
  if (item && COMPONENTS[item.type]) {
    clip = structuredClone(item)
    return true
  }
  return false
}

export function paste(design, at = {}) {
  if (!clip || !design?.flows?.length) return { design: null, error: 'There is nothing to paste.' }
  const kind = COMPONENTS[clip.type]?.kind
  const node = fresh(structuredClone(clip))
  const flow = design.flows.find((f) => f.id === at.flowId) ?? design.flows[0]
  const p = at.nodeId ? placeOf(design, at.nodeId) : null
  let key
  let index
  if (p && acceptsKind(p.key, kind)) {
    key = p.key
    index = p.index + 1
  } else if (kind === 'source' && flow.source === null) {
    key = `${flow.id}:source`
    index = 0
  } else if (kind === 'handler' && flow.errorHandlers) {
    key = `${flow.id}:errorHandlers`
    index = flow.errorHandlers.length
  } else if (kind !== 'source' && kind !== 'handler') {
    key = `${flow.id}:steps`
    index = flow.steps.length
  } else {
    return { design: null, error: 'There is no place to paste this component.' }
  }
  return { design: insertNode(design, key, index, node), newId: node.id, flowId: flow.id }
}
