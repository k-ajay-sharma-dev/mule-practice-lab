import { COMPONENTS, STREAM_BUFFERS } from './catalog.js'
import { absentOf, dedent, extraOf, headerRows, rawOf, typedAttributes } from './keep.js'
import { createFlow, createNode, createRoute, newId } from './model.js'
import { readAt } from './xml-put.js'
import { configOf, elementWith, nodeXml, VALIDATION_DOC_NAME } from './xml.js'
import { parseXml } from './xml-parse.js'

// Turns Mule configuration XML, such as a Studio Configuration XML tab, into a design.
//
// The element and attribute names aren't listed here. They are worked out from xml.js: each component is written with
// a marker in every field, and wherever a marker lands is where that field lives. So the two directions can't drift
// apart, and a new component imports as soon as it can export. Structure (routes, scopes, errors) is handled below.

const marker = (key) => `@@${key}@@`
const NUMBER_MARK = 987654
const isText = (field) => ['text', 'expression', 'textarea'].includes(field.type)

// Two components write this element, and this is the one a reader means.
const PREFERRED = { 'file:rename': 'file-rename', 'json:validate-schema': 'json-validate' }
// Studio writes these where the simplified export doesn't.
const STUDIO_NAMES = { 'apikit:router': { 'config-ref': 'config' }, 'http:request': { url: 'path' } }
// the Responses page of the HTTP Listener
const RESPONSES = [['http:response', 'response'], ['http:error-response', 'errorResponse']]
const DB_CONNECTIONS = {
  'db:oracle-connection': 'Oracle',
  'db:mssql-connection': 'SQL Server',
  'db:my-sql-connection': 'MySQL',
}

const written = (type, config) => {
  const node = createNode(type)
  node.config = config
  return parseXml(nodeXml(node, 0))[0]
}

// Every place a marker or a chosen option appears: { path, attr, field }. attr is null for an element's text.
function placesIn(element, marks, path = []) {
  const found = []
  const field = (value) => marks.find((m) => value === m.value || (m.partial && value.includes(m.value)))?.key
  for (const [attr, value] of Object.entries(element.attrs)) {
    const key = field(value)
    if (key) found.push({ path, attr, field: key })
  }
  if (element.text && field(element.text)) found.push({ path, attr: null, field: field(element.text) })
  for (const child of element.children) found.push(...placesIn(child, marks, [...path, child.name]))
  return found
}

function learnType(type, def, table) {
  const fields = def.fields ?? []
  const defaults = createNode(type).config
  const marked = { ...defaults }
  const marks = []
  fields.forEach((f, i) => {
    if (isText(f)) {
      marked[f.key] = marker(f.key)
      marks.push({ key: f.key, value: marked[f.key], partial: true })
    } else if (f.type === 'number') {
      marked[f.key] = NUMBER_MARK + i
      marks.push({ key: f.key, value: String(marked[f.key]) })
    }
  })

  const entryFor = (tag, main) => {
    const taken = table.get(tag)
    if (taken?.type === type) return taken
    const wins = PREFERRED[tag] ? PREFERRED[tag] === type : !taken || (main && !taken.main)
    if (!wins) return null
    const entry = { type, main, constants: {}, places: [], keepDefault: new Set() }
    table.set(tag, entry)
    return entry
  }
  const record = (element, extra, main, constants = {}) => {
    const entry = entryFor(element.name, main)
    if (!entry) return
    Object.assign(entry.constants, constants)
    for (const place of placesIn(element, [...marks, ...extra])) {
      const same = (p) => p.attr === place.attr && p.field === place.field && p.path.join() === place.path.join()
      if (!entry.places.some(same)) entry.places.push(place)
    }
  }

  const base = written(type, marked)
  if (!base) return
  record(base, [], true)

  // a field left empty, or an option chosen, can change which element is written
  for (const f of fields) {
    if (isText(f)) {
      const element = written(type, { ...marked, [f.key]: '' })
      if (element && element.name !== base.name) record(element, [], false)
    }
    for (const option of f.options ?? []) {
      const element = written(type, { ...marked, [f.key]: option })
      if (!element) continue
      const moved = element.name !== base.name
      record(element, [{ key: f.key, value: option }], !moved, moved ? { [f.key]: option } : {})
    }
  }

  // an On Error scope without a type is one for ANY
  if (def.kind === 'handler') table.get(base.name)?.keepDefault.add('type')

  // a field the export leaves out at its default value still has that value when the attribute is missing
  const plain = written(type, defaults)
  const entry = table.get(base.name)
  if (plain && entry?.type === type) {
    for (const f of fields) {
      const places = entry.places.filter((p) => p.field === f.key)
      if (isText(f) && defaults[f.key] && places.length && !read(plain, places).length) entry.keepDefault.add(f.key)
    }
  }
}

let learned
function table() {
  if (!learned) {
    learned = new Map()
    for (const [type, def] of Object.entries(COMPONENTS)) learnType(type, def, learned)
  }
  return learned
}

// the component an element name belongs to and the places of its fields: { type, places: [{ path, attr, field }] }
export const componentElement = (name) => table().get(name)

function atPath(element, path) {
  let found = [element]
  for (const name of path) found = found.flatMap((e) => e.children.filter((c) => c.name === name))
  return found
}

const read = (element, places) =>
  places.flatMap(({ path, attr }) =>
    atPath(element, path)
      .map((e) => (attr ? e.attrs[attr] : e.text))
      .filter((v) => v !== undefined && v !== ''),
  )

// A number field can hold an expression, so only real numbers become numbers.
const valueFor = (field, value) => (field?.type === 'number' && value !== '' && !isNaN(value) ? Number(value) : value)

function configure(element, entry, ctx) {
  const def = COMPONENTS[entry.type]
  const node = createNode(entry.type)
  const config = { ...node.config, ...entry.constants }
  const fields = new Map((def.fields ?? []).map((f) => [f.key, f]))

  for (const f of fields.values()) {
    if (isText(f) && !entry.keepDefault.has(f.key)) config[f.key] = ''
    const places = entry.places.filter((p) => p.field === f.key)
    const values = read(element, places)
    if (values.length) config[f.key] = valueFor(f, values.join(', '))
  }
  for (const [attr, value] of Object.entries(element.attrs)) {
    const key = STUDIO_NAMES[element.name]?.[attr] ?? attr
    if (fields.has(key) && !entry.places.some((p) => p.attr === attr && !p.path.length)) config[key] = valueFor(fields.get(key), value)
  }

  if (fields.has('postAction')) {
    const { autoDelete } = element.attrs
    config.postAction = autoDelete === 'true' ? 'delete' : config.moveTo ? 'move' : config.renameTo ? 'rename' : 'none'
  }
  if (fields.has('database')) config.database = ctx.databases.get(element.attrs['config-ref']) ?? 'Generic JDBC'
  // a streaming strategy is a child element named after the strategy
  if (fields.has('streamingStrategy')) {
    const strategy = element.children.find((c) => fields.get('streamingStrategy').options.includes(c.name))
    if (strategy) {
      config.streamingStrategy = strategy.name
      config.streamingWritten = true
      const place = element.children.indexOf(strategy)
      if (place) config.streamingAfter = element.children.slice(0, place).map((c) => c.name)
      for (const key of STREAM_BUFFERS[strategy.name] ?? []) config[key] = strategy.attrs[key] ?? ''
    }
  }
  if (fields.has('timeBetweenSizeCheck') && element.attrs.timeBetweenSizeCheckUnit) config.timeBetweenSizeCheckUnit = element.attrs.timeBetweenSizeCheckUnit
  if (entry.type === 'email-send') config.toAddresses = child(element, 'email:to-addresses')?.text || config.toAddresses
  // an address typed as url stays url
  if (entry.type === 'http-request' && element.attrs.url !== undefined) config.addressAttr = 'url'
  if (entry.type === 'http-listener') {
    for (const [name, key] of RESPONSES) {
      const response = child(element, name)
      if (!response) continue
      const { statusCode, reasonPhrase } = response.attrs
      const body = child(response, 'http:body')?.text
      const rows = headerRows(child(response, 'http:headers')?.text)
      if (statusCode) config[`${key}StatusCode`] = statusCode
      if (reasonPhrase) config[`${key}ReasonPhrase`] = reasonPhrase
      if (body) config[`${key}Body`] = body
      if (rows) config[`${key}Headers`] = JSON.stringify(rows)
    }
  }
  for (const f of fields.values()) if (f.at) config[f.key] = readAt(element, f.at)
  def.hooks?.read?.(element, config)
  node.config = config
  return node
}

// ---------- Structure ----------

function skip(ctx, name) {
  ctx.skipped.set(name, (ctx.skipped.get(name) ?? 0) + 1)
}

const child = (element, name) => element.children.find((c) => c.name === name)
const descendants = (element, name) =>
  element.children.flatMap((c) => [...(c.name === name ? [c] : []), ...descendants(c, name)])

// Studio keeps the payload and variables of one Transform together. The canvas has one target each, so one node each.
function transforms(element, ctx) {
  const script = (e) => e.text || (e.attrs.resource ? `// Script kept in ${e.attrs.resource}` : '')
  const make = (config) => {
    const node = createNode('transform')
    node.config = { ...node.config, ...config }
    return node
  }
  const nodes = [
    ...descendants(element, 'ee:set-payload').map((e) => make({ target: 'payload', script: script(e) })),
    ...descendants(element, 'ee:set-variable').map((e) =>
      make({ target: 'variable', variableName: e.attrs.variableName ?? '', script: script(e) }),
    ),
  ]
  if (!nodes.length && !element.children.length) return [make({ script: '' })]
  if (!nodes.length) skip(ctx, 'ee:transform without a script')
  return nodes
}

function scheduler(element) {
  const node = createNode('scheduler')
  const strategy = child(element, 'scheduling-strategy')
  const cron = strategy && child(strategy, 'cron')
  const fixed = strategy && child(strategy, 'fixed-frequency')
  if (cron) node.config = { ...node.config, strategy: 'cron', expression: cron.attrs.expression ?? '' }
  if (fixed) {
    node.config = {
      ...node.config,
      strategy: 'fixed-frequency',
      frequency: valueFor({ type: 'number' }, fixed.attrs.frequency ?? 1000),
      timeUnit: fixed.attrs.timeUnit ?? 'MILLISECONDS',
    }
  }
  // the settings of the families
  const def = COMPONENTS.scheduler
  for (const f of def.fields) if (f.at) node.config[f.key] = readAt(element, f.at)
  def.hooks?.read?.(element, node.config)
  return node
}

// what stands inside an element that has text and no child elements, such as the ... of a part left out
const textOf = (element, ctx) =>
  element.text && !element.children.length ? dedent(ctx.xml.slice(element.openEnd, ctx.xml.lastIndexOf('</', element.end - 1)).trim(), element.column + 2) : ''

// a branch of a router, from its element: the settings, the steps and what was typed on the element
const routeOf = (router, element, config, ctx) => {
  const route = createRoute(router)
  route.config = { ...route.config, ...config }
  route.steps = stepsIn(element.children, ctx, route)
  const typed = typedAttributes(ctx.xml, element).filter(([name]) => !(name in route.config))
  if (typed.length) route.extra = { attrs: typed }
  const words = textOf(element, ctx)
  if (words) route.extra = { ...route.extra, text: words }
  ctx.handled.add(element)
  return route
}

// the components read from a list of elements; an element the canvas does not have is kept on the owner of the list
function readList(elements, ctx, owner, slot, read) {
  const nodes = []
  const waiting = []
  for (const element of elements) {
    ctx.handled.add(element)
    const found = read(element)
    if (found.length) {
      for (const k of waiting.splice(0)) k.before = found[0].id
      if (element.comment) found[0].comment = element.comment
      nodes.push(...found)
    } else if (owner) {
      const raw = (element.comment ? `${element.comment}\n` : '') + rawOf(ctx.xml, element)
      const kept = { slot, raw, after: nodes.at(-1)?.id ?? null, index: nodes.length }
      waiting.push(kept)
      ;(owner.kept ??= []).push(kept)
    }
  }
  return nodes
}

function errorHandlers(element, ctx, owner) {
  return element.children
    .filter((c) => c.name === 'error-handler')
    .flatMap((handler) => {
      ctx.handled.add(handler)
      // an error-handler ref="name" points at a shared handler: the flow keeps the name (flow.handlerRef) and the project
      // run resolves it across the files
      const typed = typedAttributes(ctx.xml, handler).filter(([name]) => name !== 'ref' && name !== 'name')
      if (typed.length && owner) owner.handlerAttrs = typed
      return readList(handler.children, ctx, owner, 'errorHandlers', (c) => {
        if (c.name === 'on-error-propagate' || c.name === 'on-error-continue') return nodesFrom(c, ctx)
        skip(ctx, c.name)
        return []
      })
    })
}

const stepsIn = (elements, ctx, owner, slot = 'steps') => readList(elements.filter((e) => e.name !== 'error-handler'), ctx, owner, slot, (e) => nodesFrom(e, ctx))

// the component with nothing inside it, to compare what the canvas writes for it with what was typed
const shellOf = (n) => ({
  ...n,
  ...(n.steps && { steps: [] }),
  ...(n.otherwise && { otherwise: [] }),
  ...(n.errorHandlers && { errorHandlers: [] }),
  ...(n.onComplete && { onComplete: [] }),
  ...(n.routes && { routes: n.routes.map((r) => ({ ...r, steps: [], kept: undefined })) }),
  kept: undefined,
  comment: undefined,
})

// keeps with the components what their element says and the canvas would not write
function keepTyped(element, nodes, ctx) {
  if (!nodes.length) return
  const raw = rawOf(ctx.xml, element)
  const gens = nodes.map((n) => elementWith(n, 0))
  if (gens.join('\n') === raw) return
  if (nodes.length > 1) {
    const id = newId('j')
    for (const n of nodes) n.joined = { id, size: nodes.length, gens, raw }
    return
  }
  const [n] = nodes
  const inside = n.steps || n.routes
  const gen = inside ? elementWith(shellOf(n), 0) : gens[0]
  const written = parseXml(gen)[0]
  let extra = extraOf(ctx.xml, element, written, ctx.handled)
  const words = inside && textOf(element, ctx)
  if (words) extra = { ...extra, text: words }
  if (extra) n.extra = extra
  const absent = absentOf(element, gen, written)
  if (absent.length) n.absent = absent
  if (!inside) n.verbatim = { gen: gens[0], raw }
}

// Kafka listeners keep topic and group on a global consumer config, APIkit keeps the API spec on its config
function settingsFromGlobals(node, element, ctx) {
  const ref = element.attrs['config-ref']
  if (node.type === 'kafka-listener' || node.type === 'kafka-batch-listener') {
    const global = ctx.globals.get(`kafka:${ref}`)
    if (global) {
      node.config.groupId = global.attrs.groupId ?? ''
      const pattern = descendants(global, 'kafka:topic-pattern')[0]
      node.config.topic = pattern?.attrs.value ?? ''
    }
  } else if (node.type === 'apikit-router') {
    const global = ctx.globals.get(`apikit:${ref}`)
    if (global) node.config.api = global.attrs.api ?? ''
  }
}

// The Validate component set to JSON schema is written as the JSON module's element, marked by doc:name
function validationFrom(element) {
  const node = createNode('validation')
  node.config = { ...node.config, check: 'json-schema', expression: element.attrs.schema ?? '', message: element.attrs['doc:description'] ?? '' }
  return node
}

function nodesFrom(element, ctx) {
  const nodes = readElement(element, ctx)
  const name = element.attrs['doc:name']
  if (name && name !== VALIDATION_DOC_NAME) {
    for (const n of nodes) if (name !== COMPONENTS[n.type].label) n.config.displayName = name
  }
  // a configuration with a name of its own stays referred to by that name
  const ref = element.attrs['config-ref']
  if (ref && element.name !== 'apikit:router') {
    for (const n of nodes) if (configOf(n) && configOf(n).ref !== ref) n.config.configRef = ref
  }
  keepTyped(element, nodes, ctx)
  return nodes
}

function readElement(element, ctx) {
  if (element.name === 'ee:transform') return transforms(element, ctx)
  if (element.name === 'scheduler') return [scheduler(element)]
  if (element.name === 'json:validate-schema' && element.attrs['doc:name'] === VALIDATION_DOC_NAME) return [validationFrom(element)]

  const entry = table().get(element.name)
  if (!entry) {
    skip(ctx, element.name)
    return []
  }
  const node = configure(element, entry, ctx)
  const { kind } = COMPONENTS[entry.type]
  settingsFromGlobals(node, element, ctx)

  if (entry.type === 'choice') {
    node.routes = element.children
      .filter((c) => c.name === 'when')
      .map((c) => routeOf('choice', c, { expression: c.attrs.expression ?? '' }, ctx))
    const otherwise = child(element, 'otherwise')
    node.otherwise = otherwise ? stepsIn(otherwise.children, ctx, node, 'otherwise') : []
    // a Default route with something in it is read as components, so it is not also kept as text
    if (otherwise?.children.length) ctx.handled.add(otherwise)
  } else if (entry.type === 'batch-job') {
    const records = child(element, 'batch:process-records')
    node.routes = (records?.children ?? [])
      .filter((c) => c.name === 'batch:step')
      .map((c) =>
        routeOf(
          'batch-job',
          c,
          {
            name: c.attrs.name ?? '',
            ...(c.attrs.acceptPolicy && { acceptPolicy: c.attrs.acceptPolicy }),
            ...(c.attrs.acceptExpression && { acceptExpression: c.attrs.acceptExpression }),
          },
          ctx,
        ),
      )
    const complete = child(element, 'batch:on-complete')
    node.onComplete = complete ? stepsIn(complete.children, ctx, node, 'onComplete') : []
    if (complete?.children.length) ctx.handled.add(complete)
  } else if (kind === 'router') {
    node.routes = element.children.filter((c) => c.name === 'route').map((c) => routeOf(entry.type, c, {}, ctx))
  } else if (kind === 'scope' || kind === 'handler') {
    node.steps = stepsIn(element.children, ctx, node)
    if (node.errorHandlers) node.errorHandlers = errorHandlers(element, ctx, node)
  }
  return [node]
}

const isSourceElement = (e) => e.name === 'scheduler' || COMPONENTS[table().get(e.name)?.type]?.kind === 'source'

function fillFlow(flow, elements, element, ctx) {
  const nodes = stepsIn(elements, ctx, flow)
  const isSource = (n) => COMPONENTS[n.type].kind === 'source'
  if (flow.kind === 'flow') {
    flow.source = nodes.find(isSource) ?? null
    flow.errorHandlers = errorHandlers(element, ctx, flow)
    // the source is written first, so the places of what is kept count the steps after it. A source that stands lower
    // in the file (a fragment that shows two apps together) keeps its place.
    if (flow.source) {
      const before = nodes.indexOf(flow.source)
      const at = elements.filter((e) => e.name !== 'error-handler').findIndex(isSourceElement)
      if (at > 0) flow.sourceAt = at
      for (const k of flow.kept ?? []) {
        if (k.slot !== 'steps') continue
        if (k.after === flow.source.id) k.after = nodes[before - 1]?.id ?? null
        if (k.index > before) k.index -= 1
      }
    }
    const ref = element.children.find((c) => c.name === 'error-handler' && c.attrs.ref)?.attrs.ref
    if (ref) flow.handlerRef = ref
  }
  flow.steps = nodes.filter((n) => !isSource(n))
  if (element.attrs) keepFlowAttributes(flow, element, ctx)
  return flow
}

function keepFlowAttributes(flow, element, ctx) {
  // Max concurrency is a setting of the flow in the Properties view
  const setting = flow.kind === 'flow' && element.attrs.maxConcurrency !== undefined
  if (setting) flow.maxConcurrency = element.attrs.maxConcurrency
  const typed = typedAttributes(ctx.xml, element).filter(([name]) => name !== 'name' && !(setting && name === 'maxConcurrency'))
  if (typed.length) flow.extra = { attrs: typed }
  if (element.comment) flow.comment = dedent(element.comment, element.column)
}

function databasesIn(elements) {
  const found = new Map()
  for (const config of elements.filter((e) => e.name === 'db:config')) {
    const connection = config.children[0]
    const postgres = connection?.attrs.url?.startsWith('jdbc:postgresql')
    const name = postgres ? 'PostgreSQL' : DB_CONNECTIONS[connection?.name]
    if (name) found.set(config.attrs.name, name)
  }
  return found
}

const count = (nodes) =>
  nodes.reduce(
    (sum, n) =>
      sum +
      1 +
      count(n.steps ?? []) +
      count(n.otherwise ?? []) +
      count(n.errorHandlers ?? []) +
      count(n.onComplete ?? []) +
      (n.routes ?? []).reduce((inner, r) => inner + count(r.steps), 0),
    0,
  )

export const looksLikeMuleXml = (text) => /<(mule|flow|sub-flow|error-handler)[\s>]/.test(text)

// Returns { design, flows, components, skipped: [{ name, count }] }. Throws an Error with a readable message.
export function fromXml(text, { includeErrorHandlers = false } = {}) {
  const xml = text.replace(/^\uFEFF/, '')
  const parsed = parseXml(xml)
  const none = 'No flows found. Paste the XML that contains your <flow> elements.'
  if (!parsed.length) throw new Error(none)
  const wrapped = parsed.length === 1 && parsed[0].name === 'mule'
  const top = wrapped ? parsed[0].children : parsed
  const globals = new Map()
  for (const e of top) {
    if (e.name === 'kafka:consumer-config') globals.set(`kafka:${e.attrs.name}`, e)
    if (e.name === 'apikit:config') globals.set(`apikit:${e.attrs.name}`, e)
  }
  const ctx = { skipped: new Map(), databases: databasesIn(top), globals, xml, handled: new Set() }

  const flows = top
    .filter((e) => e.name === 'flow' || e.name === 'sub-flow' || (includeErrorHandlers && e.name === 'error-handler'))
    .map((e, i) => {
      if (e.name === 'error-handler') {
        const eh = createFlow('error-handler', e.attrs.name || `Error_Handler-${i + 1}`)
        eh.errorHandlers = errorHandlers({ children: [e] }, ctx, eh)
        delete eh.handlerAttrs
        if (!e.attrs.name) eh.unnamed = eh.name
        keepFlowAttributes(eh, e, ctx)
        return eh
      }
      return fillFlow(createFlow(e.name, e.attrs.name || `${e.name}-${i + 1}`), e.children, e, ctx)
    })

  // a piece copied from inside a flow has no flow around it
  const piece = !flows.length && !wrapped
  if (piece) flows.push(fillFlow(createFlow('flow'), parsed, { children: parsed }, ctx))
  if (!flows.length) throw new Error(none)
  // the shared (global) error handlers of the file and the one the application uses when a flow has none
  const sharedHandlers = {}
  let defaultHandler = ''
  for (const e of top) {
    if (e.name === 'error-handler' && e.attrs.name) sharedHandlers[e.attrs.name] = errorHandlers({ children: [e] }, ctx)
    else if (e.name === 'error-handler' && !includeErrorHandlers) skip(ctx, 'shared error-handler')
    if (e.name === 'configuration' && e.attrs['defaultErrorHandler-ref']) defaultHandler = e.attrs['defaultErrorHandler-ref']
  }

  const components = flows.reduce((sum, f) => sum + count([...(f.source ? [f.source] : []), ...f.steps, ...(f.errorHandlers ?? [])]), 0)
  if (piece && !components) throw new Error(none)
  return { design: { flows, ...(Object.keys(sharedHandlers).length && { sharedHandlers }), ...(defaultHandler && { defaultHandler }) }, flows: flows.length, components, skipped: [...ctx.skipped].map(([name, n]) => ({ name, count: n })) }
}
