// What a learner can reach in Studio without typing XML. applyThroughStudio(start, goal) takes a Mule file towards `goal`
// with the functions the screen uses: components added, removed and moved on the canvas, the fields of the Properties view
// (catalog.js, with the connector families), and the forms of the global elements. What no screen can write stays as it was
// in `start`, so whatever still differs from `goal` is what would have to be typed. Used by audit-studio-properties.js.
import { COMPONENTS } from '../src/flow/catalog.js'
import { fromXml } from '../src/flow/import.js'
import { createFlow, createNode, createRoute, walk } from '../src/flow/model.js'
import { keepGlobals, topLevelElements } from '../src/flow/preserve.js'
import { configOf, toXml } from '../src/flow/xml.js'
import { parseXml } from '../src/flow/xml-parse.js'
import { editGlobal, prefixOf, typeOfElement } from '../src/studio/editor/global-types.js'
import { deleteGlobal, globalsOf, insertGlobal, rawGlobal, replaceGlobal } from '../src/studio/editor/xml-tools.js'

export const EMPTY_FILE = '<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core"\n      xmlns:doc="http://www.mulesoft.org/schema/mule/documentation">\n\n</mule>\n'

// as the store of Studio reads a file
export function designOf(text) {
  if (/<mule[\s>/]/.test(text) && !/<(flow|sub-flow|error-handler)[\s>]/.test(text)) return { flows: [] }
  return fromXml(text, { includeErrorHandlers: true }).design
}

// the settings of the extra pages of the HTTP Listener (PropertiesView.jsx)
const LISTENER = ['mimeType', 'encoding', 'redeliveryMax', 'redeliveryUseSecureHash', 'redeliveryIdExpression', 'parseRequest', 'readTimeout', 'responseBody', 'responseHeaders', 'responseStatusCode', 'responseReasonPhrase', 'errorResponseBody', 'errorResponseHeaders', 'errorResponseStatusCode', 'errorResponseReasonPhrase']
const SLOTS = ['steps', 'otherwise', 'errorHandlers', 'onComplete']
const said = (v) => String(v ?? '')

// the node with every setting the Properties view has set as in `goal`
function set(node, goal) {
  const def = COMPONENTS[goal.type]
  const keys = [...def.fields.filter((f) => !f.show || f.show(goal.config)).map((f) => f.key), 'displayName', ...(goal.type === 'http-listener' ? LISTENER : [])]
  const patch = Object.fromEntries(keys.filter((k) => said(node.config[k]) !== said(goal.config[k])).map((k) => [k, goal.config[k] ?? '']))
  const ref = configOf(goal) && (goal.config.configRef || configOf(goal).ref)
  if (ref && ref !== (node.config.configRef || configOf(node)?.ref)) patch.configRef = ref
  if (goal.config.streamingWritten && !node.config.streamingWritten) patch.streamingStrategy = goal.config.streamingStrategy
  node.config = { ...node.config, ...patch, ...('streamingStrategy' in patch && { streamingWritten: true }) }
  // as updateConfig does: a changed setting is written, also one the file had left out (a default the goal writes can be
  // reached by changing the field and changing it back)
  const left = new Set((goal.absent ?? []).map((a) => a.attr))
  if (node.absent) node.absent = node.absent.filter((a) => !a.attr || (!(a.attr in patch) && left.has(a.attr)))
}

// the components of the new design, each made from the one of the old file that is most like it
function flowsThroughStudio(start, goal) {
  const nodesOf = (design) => {
    const out = []
    walk(design, (item, ctx) => !ctx.isFlow && !ctx.isRoute && out.push([item, ctx.flow.name]))
    return out
  }
  const alike = ([a, flowA], [b, flowB]) => {
    if (a.type !== b.type) return 0
    const keys = Object.keys(b.config)
    return 1 + keys.filter((k) => said(a.config[k]) === said(b.config[k])).length / (keys.length + 1) + (flowA === flowB ? 0.1 : 0)
  }
  const mine = nodesOf(start)
  const match = new Map()
  const taken = new Set()
  const pairs = nodesOf(goal).flatMap((g) => mine.map((s) => [alike(s, g), s[0], g[0]])).filter(([score]) => score > 0).sort((a, b) => b[0] - a[0])
  for (const [, s, g] of pairs) {
    if (match.has(g) || taken.has(s)) continue
    match.set(g, s)
    taken.add(s)
  }
  const build = (g) => {
    const old = match.get(g)
    const node = old ? structuredClone(old) : createNode(g.type)
    set(node, g)
    for (const slot of SLOTS) if (g[slot]) node[slot] = g[slot].map(build)
    if (g.routes) {
      node.routes = g.routes.map((r, i) => {
        const route = old?.routes?.[i] ? structuredClone(old.routes[i]) : createRoute(g.type)
        for (const f of COMPONENTS[g.type].routeFields ?? []) route.config[f.key] = r.config[f.key] ?? ''
        route.steps = r.steps.map(build)
        return route
      })
    }
    return node
  }
  return goal.flows.map((g, i) => {
    const old = start.flows.find((f) => f.name === g.name && f.kind === g.kind) ?? (start.flows[i]?.kind === g.kind && !goal.flows.some((x) => x.name === start.flows[i].name) ? start.flows[i] : null)
    const flow = old ? structuredClone(old) : createFlow(g.kind, g.name)
    flow.name = g.name
    flow.maxConcurrency = g.maxConcurrency
    if (g.handlerRef) flow.handlerRef = g.handlerRef
    else delete flow.handlerRef
    if (g.source !== undefined) flow.source = g.source ? build(g.source) : null
    for (const slot of SLOTS) if (g[slot]) flow[slot] = g[slot].map(build)
    return flow
  })
}

const GLOBAL = (name) => name !== 'flow' && name !== 'sub-flow' && name !== 'error-handler'
const squeeze = (xml) => xml.replace(/<!--[\s\S]*?-->/g, '').replace(/\sdoc:\w+="[^"]*"/g, '').replace(/\s+/g, '')

// the global elements of `text` changed towards those of `goal` with the Global Elements forms
function globalsThroughStudio(text, goal) {
  const wanted = topLevelElements(goal).filter((e) => GLOBAL(e.name))
  const mine = () => globalsOf(text).map((g, i) => ({ ...g, i })).filter((g) => GLOBAL(g.name))
  const used = new Set()
  const find = (w, list) => list.find((g) => !used.has(g.i) && g.name === w.name && (g.el?.attrs.name ?? '') === w.id) ?? list.find((g) => !used.has(g.i) && g.name === w.name && !wanted.some((x) => x.name === g.name && x.id === g.el?.attrs.name))
  for (const w of wanted) {
    const old = find(w, mine())
    const el = parseXml(w.raw)[0]
    const type = typeOfElement(el)
    if (old) used.add(old.i)
    if (old && squeeze(rawGlobal(text, old.i)) === squeeze(w.raw)) continue
    // a type with no form is edited as XML, and cannot be made in the Choose Global Type dialog
    if (!type) continue
    const values = type.read(el)
    const prefixes = [prefixOf(type.element)].filter(Boolean)
    if (old) text = replaceGlobal(text, old.i, editGlobal(type, rawGlobal(text, old.i), values), prefixes)
    else {
      text = insertGlobal(text, type.build(values), prefixes)
      used.add(globalsOf(text).findIndex((g) => g.name === w.name && (g.el?.attrs.name ?? '') === w.id))
    }
  }
  for (const g of mine().reverse()) if (!wanted.some((w) => w.name === g.name)) text = deleteGlobal(text, g.i)
  return text
}

// `others`: the other Mule files of the project
export function applyThroughStudio(start, goal, others = []) {
  const text = globalsThroughStudio(start, goal)
  const before = designOf(start)
  const after = { ...before, flows: flowsThroughStudio(before, designOf(goal)) }
  // the canvas writes the file again only when something on it changed
  if (toXml(after, { comment: false }) === toXml(before, { comment: false })) return text
  return rewrite(text, after, others)
}

// the file as the canvas writes it after a change
export const rewrite = (text, design = designOf(text), others = []) => {
  const { sharedHandlers: _onCanvas, ...rest } = design
  return keepGlobals(toXml(rest, { comment: false }), text, others)
}

// ---------- what still differs ----------

const own = ([k]) => !k.startsWith('doc:') && !k.startsWith('xmlns') && !k.startsWith('xsi:')
const flat = (t) => String(t).replace(/\s+/g, '')
const likeness = (a, b) => (a.name !== b.name ? 0 : 1 + Object.entries(b.attrs).filter(([k, v]) => a.attrs[k] === v).length + (flat(a.text) === flat(b.text) ? 1 : 0))
// elements that belong to the component or configuration around them
const PART = /^(reconnection|reconnect|reconnect-forever|redelivery-policy|scheduling-strategy|fixed-frequency|cron|expiration-policy|pooling-profile|(non-)?repeatable-[\w-]+)$/

// -> [{ kind, el, owner, attr? }]: where `result` is not `goal`. 'attr', 'text' and 'missing' are what the goal says and the
// screens did not write; 'adds', 'stays' and 'order' are what the canvas writes its own way, or keeps.
export function differences(result, goal) {
  const out = []
  const compare = (have, want, owner) => {
    const name = want.name
    const of = name.includes(':') || !PART.test(name) ? name : owner
    for (const [k, v] of Object.entries(want.attrs).filter(own)) if (flat(have.attrs[k] ?? '\u0000') !== flat(v)) out.push({ kind: 'attr', el: name, owner: of, attr: k })
    for (const k of Object.keys(Object.fromEntries(Object.entries(have.attrs).filter(own)))) if (!(k in want.attrs)) out.push({ kind: 'adds', el: name, owner: of, attr: k })
    if (flat(have.text) !== flat(want.text)) out.push({ kind: 'text', el: name, owner: of })
    const pairs = want.children.flatMap((w, i) => have.children.map((h, j) => [likeness(h, w), i, j])).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0])
    const match = new Map()
    const taken = new Set()
    for (const [, i, j] of pairs) {
      if (match.has(i) || taken.has(j)) continue
      match.set(i, j)
      taken.add(j)
    }
    const part = (c) => (c.name.includes(':') || !PART.test(c.name) ? c.name : of)
    let last = -1
    want.children.forEach((w, i) => {
      if (!match.has(i)) return void out.push({ kind: 'missing', el: w.name, owner: part(w) })
      const j = match.get(i)
      if (j < last && name !== 'mule') out.push({ kind: 'order', el: w.name, owner: part(w) })
      last = j
      compare(have.children[j], w, of)
    })
    have.children.forEach((h, j) => !taken.has(j) && out.push({ kind: 'stays', el: h.name, owner: part(h) }))
  }
  const root = (text) => parseXml(text).find((e) => e.name === 'mule')
  compare(root(result), root(goal), 'mule')
  return out
}

const FAMILY = {
  web: ['http', 'apikit', 'oauth', 'tls', 'wsc', 'api-gateway'],
  database: ['db'],
  files: ['file', 'ftp', 'sftp', 'azure-storage', 's3'],
  messaging: ['jms', 'kafka', 'anypoint-mq', 'servicebus', 'azure-service-bus-messaging', 'vm', 'sqs', 'sns', 'amqp'],
  core: ['ee', 'batch', 'os', 'validation', 'validations', 'json', 'xml-module', 'scripting', 'crypto', 'compression', 'aggregators', 'secure-properties', 'logging', 'tracing'],
}
// the family file of src/flow/families an element belongs to
export function familyOf(element) {
  const prefix = element.includes(':') ? element.split(':')[0] : null
  if (!prefix) return 'core'
  return Object.keys(FAMILY).find((f) => FAMILY[f].includes(prefix)) ?? 'systems'
}
