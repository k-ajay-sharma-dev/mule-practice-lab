import { COMPONENTS, defaultsFor } from './catalog.js'

// A design is { flows: [Flow] }.
//   Flow  = { id, kind: 'flow' | 'sub-flow' | 'error-handler', name, source: Node | null, steps: [Node], errorHandlers: [Node] }
//   Node  = { id, type, config, steps?, routes?, otherwise?, errorHandlers?, onComplete? }
//   Route = { id, config, steps }
// Lists of steps are addressed by a container key "<ownerId>:<slot>", e.g. "f1:steps", "n4:otherwise".

const SLOTS = ['steps', 'otherwise', 'errorHandlers', 'onComplete']

let counter = 0
export const newId = (prefix = 'n') => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`

export function createNode(type) {
  const def = COMPONENTS[type]
  if (!def) throw new Error(`Unknown component: ${type}`)
  const node = { id: newId(), type, config: defaultsFor(def.fields) }
  if (def.kind === 'scope' || def.kind === 'handler') node.steps = []
  if (def.kind === 'router') {
    node.routes = Array.from({ length: def.defaultRoutes ?? 2 }, () => createRoute(type))
  }
  if (def.otherwise) node.otherwise = []
  if (def.errorHandlers) node.errorHandlers = []
  if (def.onComplete) node.onComplete = []
  return node
}

export function createRoute(routerType) {
  return { id: newId('r'), config: defaultsFor(COMPONENTS[routerType].routeFields), steps: [] }
}

export function createFlow(kind = 'flow', name = kind === 'flow' ? 'main-flow' : kind === 'error-handler' ? 'Error_Handler' : 'sub-flow') {
  if (kind === 'flow') return { id: newId('f'), kind, name, source: null, steps: [], errorHandlers: [] }
  if (kind === 'error-handler') return { id: newId('f'), kind, name, steps: [], errorHandlers: [] }
  return { id: newId('f'), kind, name, steps: [] }
}

export const emptyDesign = () => ({ flows: [createFlow('flow')] })

// A saved design may predate a catalog change: drop components that no longer exist (with what they contain)
// so the problem still opens. Anything that isn't a design at all starts over.
export function restoreDesign(saved) {
  if (!saved || !Array.isArray(saved.flows) || !saved.flows.length) return emptyDesign()
  const known = (n) => n && typeof n === 'object' && COMPONENTS[n.type]
  const list = (l) => (Array.isArray(l) ? l.filter(known).map(node) : [])
  function node(n) {
    const out = { ...n, config: n.config && typeof n.config === 'object' ? n.config : {} }
    for (const slot of SLOTS) if (n[slot] !== undefined) out[slot] = list(n[slot])
    if (n.routes !== undefined)
      out.routes = (Array.isArray(n.routes) ? n.routes : [])
        .filter((r) => r && typeof r === 'object')
        .map((r) => ({ ...r, config: r.config ?? {}, steps: list(r.steps) }))
    return out
  }
  const flows = saved.flows
    .filter((f) => f && typeof f === 'object' && typeof f.id === 'string')
    .map((f) => ({
      ...f,
      source: known(f.source) ? node(f.source) : f.kind === 'flow' ? null : undefined,
      steps: list(f.steps),
      ...(f.errorHandlers !== undefined && { errorHandlers: list(f.errorHandlers) }),
    }))
  return flows.length ? { ...saved, flows } : emptyDesign()
}

// ---------- Traversal ----------

// Calls visit(item, ctx) for every flow, node and route, depth first in document order.
export function walk(design, visit) {
  const visitList = (list, ctx) => list.forEach((n) => visitNode(n, ctx))
  // Order as it reads on the canvas: a scope's steps, then its routes, then the otherwise branch, On Complete
  // and error handlers. Design checks that compare order depend on this. `slots` is every slot on the way down.
  const into = (ctx, slot) => ({ ...ctx, slot, slots: [...(ctx.slots ?? []), slot] })
  function visitNode(node, ctx) {
    visit(node, ctx)
    const inner = { ...ctx, ancestors: [...ctx.ancestors, node] }
    if (node.steps) visitList(node.steps, into(inner, 'steps'))
    node.routes?.forEach((route) => {
      visit(route, { ...inner, isRoute: true, parent: node })
      visitList(route.steps, into({ ...inner, ancestors: [...inner.ancestors, route] }, 'steps'))
    })
    for (const slot of SLOTS) if (slot !== 'steps' && node[slot]) visitList(node[slot], into(inner, slot))
  }
  for (const flow of design.flows) {
    visit(flow, { flow, ancestors: [], isFlow: true })
    const ctx = { flow, ancestors: [], slots: [] }
    if (flow.source) visitNode(flow.source, into(ctx, 'source'))
    visitList(flow.steps, into(ctx, 'steps'))
    if (flow.errorHandlers) visitList(flow.errorHandlers, into(ctx, 'errorHandlers'))
  }
}

export function findItem(design, id) {
  let found = null
  walk(design, (item, ctx) => {
    if (!found && item.id === id) found = { item, ctx }
  })
  return found
}

function ownerById(design, ownerId) {
  return design.flows.find((f) => f.id === ownerId) ?? findItem(design, ownerId)?.item
}

export function getContainer(design, key) {
  const [ownerId, slot] = key.split(':')
  return ownerById(design, ownerId)?.[slot] ?? null
}

// Which component kinds a container accepts.
export function acceptsKind(key, kind) {
  const slot = key.split(':')[1]
  if (slot === 'source') return kind === 'source'
  if (slot === 'errorHandlers') return kind === 'handler'
  return kind === 'processor' || kind === 'scope' || kind === 'router'
}

function locate(design, nodeId) {
  for (const flow of design.flows) {
    if (flow.source?.id === nodeId) return { flow, isSource: true }
  }
  let result = null
  walk(design, (item) => {
    if (result) return
    for (const slot of SLOTS) {
      const i = item[slot]?.findIndex?.((n) => n.id === nodeId) ?? -1
      if (i >= 0) result = { list: item[slot], index: i }
    }
  })
  return result
}

function subtreeIds(node) {
  const ids = new Set()
  walk({ flows: [{ id: '_', steps: [node] }] }, (item) => ids.add(item.id))
  ids.delete('_')
  return ids
}

// ---------- Mutations (all return a new design) ----------

const clone = (design) => structuredClone(design)

export function insertNode(design, key, index, node) {
  const next = clone(design)
  const [ownerId, slot] = key.split(':')
  if (slot === 'source') {
    next.flows.find((f) => f.id === ownerId).source = node
    return next
  }
  getContainer(next, key)?.splice(index, 0, node)
  return next
}

export function removeNode(design, nodeId) {
  const next = clone(design)
  const loc = locate(next, nodeId)
  if (!loc) return design
  if (loc.isSource) loc.flow.source = null
  else loc.list.splice(loc.index, 1)
  return next
}

export function moveNode(design, nodeId, key, index) {
  const found = findItem(design, nodeId)
  if (!found) return design
  const node = found.item
  const [ownerId] = key.split(':')
  if (subtreeIds(node).has(ownerId)) return design // can't drop a node inside itself

  // Adjust the index when moving down within the same list.
  const loc = locate(design, nodeId)
  const sameList = loc && !loc.isSource && loc.list === getContainer(design, key)
  const target = sameList && loc.index < index ? index - 1 : index
  return insertNode(removeNode(design, nodeId), key, target, node)
}

function freshIds(node) {
  node.id = newId()
  for (const slot of SLOTS) node[slot]?.forEach(freshIds)
  node.routes?.forEach((route) => {
    route.id = newId('r')
    route.steps.forEach(freshIds)
  })
  return node
}

// Copies a component, with everything inside it, to just after the original. A flow has one source, so sources stay single.
export function duplicateNode(design, nodeId) {
  const next = clone(design)
  const loc = locate(next, nodeId)
  if (!loc || loc.isSource) return { design, id: null }
  const copy = freshIds(structuredClone(loc.list[loc.index]))
  loc.list.splice(loc.index + 1, 0, copy)
  return { design: next, id: copy.id }
}

export function shiftNode(design, nodeId, delta) {
  const next = clone(design)
  const loc = locate(next, nodeId)
  if (!loc || loc.isSource) return design
  const to = loc.index + delta
  if (to < 0 || to >= loc.list.length) return design
  const [node] = loc.list.splice(loc.index, 1)
  loc.list.splice(to, 0, node)
  return next
}

export function updateConfig(design, id, patch) {
  const next = clone(design)
  const found = findItem(next, id)
  if (!found) return design
  if (found.ctx.isFlow) Object.assign(found.item, patch)
  // a streaming strategy that was chosen is written in the XML, even when it is the default
  else {
    found.item.config = { ...found.item.config, ...patch, ...('streamingStrategy' in patch && { streamingWritten: true }) }
    // the same for any other setting that was changed and that the file had left out
    if (found.item.absent) found.item.absent = found.item.absent.filter((a) => !(a.attr in patch))
  }
  return next
}

export function addRoute(design, routerId) {
  const next = clone(design)
  const router = findItem(next, routerId)?.item
  router?.routes.push(createRoute(router.type))
  return next
}

// A new step at the end of a Batch Job, with a name no other step of the job has.
export function addBatchStep(design, jobId) {
  const next = addRoute(design, jobId)
  const routes = findItem(next, jobId)?.item.routes
  if (!routes) return { design, id: null }
  const taken = new Set(routes.slice(0, -1).map((r) => r.config.name))
  let n = routes.length
  while (taken.has(`step-${n}`)) n++
  routes.at(-1).config.name = `step-${n}`
  return { design: next, id: routes.at(-1).id }
}

// The Batch Job a drop on this place belongs to: the one around it, else the one beside it, else the last one in the flow.
export function batchJobFor(design, key, index = 0) {
  const [ownerId] = key.split(':')
  const found = findItem(design, ownerId)
  if (found && !found.ctx.isFlow) {
    const around = [found.item, ...[...found.ctx.ancestors].reverse()].find((n) => n.type === 'batch-job')
    if (around) return around
  }
  const list = getContainer(design, key) ?? []
  const beside = [list[index], list[index - 1]].find((n) => n?.type === 'batch-job')
  if (beside) return beside
  const flowId = found?.ctx.flow.id ?? ownerId
  let last = null
  walk(design, (item, ctx) => {
    if (item.type === 'batch-job' && ctx.flow?.id === flowId) last = item
  })
  return last
}

export function removeRoute(design, routeId) {
  const next = clone(design)
  walk(next, (item) => {
    if (item.routes && item.routes.length > 1) item.routes = item.routes.filter((r) => r.id !== routeId)
  })
  return next
}

export function addFlow(design, kind) {
  const taken = new Set(design.flows.map((f) => f.name))
  let n = 1
  const base = kind === 'flow' ? 'flow' : kind === 'error-handler' ? 'Error_Handler' : 'sub-flow'
  while (taken.has(`${base}-${n}`)) n++
  return { ...design, flows: [...design.flows, createFlow(kind, `${base}-${n}`)] }
}

// Puts a flow before the flow now at that index (or last). Only the order on the canvas and in the XML changes.
export function placeFlow(design, flowId, index) {
  const from = design.flows.findIndex((f) => f.id === flowId)
  const to = from < index ? index - 1 : index
  if (from < 0 || to < 0 || to >= design.flows.length || to === from) return design
  const flows = [...design.flows]
  flows.splice(to, 0, ...flows.splice(from, 1))
  return { ...design, flows }
}

// One place up (-1) or down (1).
export function shiftFlow(design, flowId, delta) {
  const at = design.flows.findIndex((f) => f.id === flowId)
  return at < 0 ? design : placeFlow(design, flowId, at + (delta > 0 ? 2 : -1))
}

export function removeFlow(design, flowId) {
  if (design.flows.length <= 1) return design
  return { ...design, flows: design.flows.filter((f) => f.id !== flowId) }
}

export function countComponents(design) {
  let n = 0
  walk(design, (item, ctx) => {
    if (!ctx.isFlow && !ctx.isRoute) n++
  })
  return n
}
