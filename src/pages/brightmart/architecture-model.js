// The read model of "How Brightmart is wired": the channels, the three API layers, the event backbone and the systems of
// record of the practice environment (Sandbox), with the live status of each box and the lines between them. Pure, so a
// check can run it in Node. It only reads the state and the definitions:
//   state.apps (env Sandbox)            status, error lines of the log, the props that name other apps and systems
//   landscape-model.js / SHOP_ROUTES    which app calls which, and the system behind each System API
//   brightmart-events.js                the topics, the event types, who publishes them and who consumes them
//   state.kafka / serviceBus / queues   record counts, consumer lag, dead letters
//
// architecture(state) -> { cols, nodes, edges, width, height, byId, adjacency, summary }
//   node = { id, kind: 'channel' | 'app' | 'topic' | 'bus' | 'system', col, x, y, label, sub, status, statusText, metrics,
//            href, target, place }
//     status: 'ok' | 'warn' | 'bad' | 'off'
//   edge = { id, from, to, kind: 'call' | 'publish' | 'consume' | 'write', bad }
// eventPath(model, type) -> { nodes: Set, edges: Set, steps: [{ text, status }] }
import { CLUSTER, EVENTS, SB_TOPIC, SUBSCRIBERS, TOPICS, backlog, subscribersOf } from '../../lab/brightmart-events.js'
import { SYSTEMS, BACKEND_SYSTEM, callsOfApp, estateApps, layerOf, systemsOfApp } from '../../lab/landscape-model.js'
import { SHOP_ROUTES } from '../../lab/platform-shop.js'
import { endOf } from '../../lab/platform-kafka.js'
import { ENV, labHref } from './live-trace.js'

// ---------- the drawing ----------

export const BOX_W = 176
export const BOX_H = 50
const GAP_X = 64
const COL_W = BOX_W + GAP_X
const ROW = 60
export const HEAD = 48 // the column headings
const PAD = 12

export const COLS = [
  { key: 'channel', title: 'Channels', note: 'Where people work' },
  { key: 'Experience', title: 'Experience APIs', note: 'One per channel' },
  { key: 'Process', title: 'Process APIs', note: 'Business processes' },
  { key: 'System', title: 'System APIs', note: 'One per system, and the jobs' },
  { key: 'backbone', title: 'Event backbone', note: 'Kafka, Service Bus, MQ' },
  { key: 'system', title: 'Systems of record', note: 'Where the data lives' },
]

// ---------- the channels ----------

// the applications of Brightmart and the API each one calls first (the first one is the one it cannot work without)
export const CHANNELS = [
  { id: 'shop', label: 'Web shop', sub: 'Customers, browser', href: '#/shop', target: 'brightmart-shop', entry: ['web-shop-exp-api'] },
  { id: 'phone', label: 'Phone app', sub: 'Customers, mobile', href: '#/phone', target: 'brightmart-phone', entry: ['mobile-app-exp-api', 'mobile-orders-eapi'] },
  { id: 'pos', label: 'Store till', sub: 'Store staff', href: '#/pos', target: 'brightmart-pos', entry: ['store-tablet-exp-api', 'pos-sys-api'] },
  { id: 'ops', label: 'Operations', sub: 'Back office staff', href: '#/signin?next=/ops', target: 'brightmart-ops', entry: ['store-ops-prc-api', 'purchasing-prc-api', 'customers-sys-api', 'inventory-sys-api', 'prices-sys-api', 'warehouse-sys-api'] },
  { id: 'partners', label: 'Partner portal', sub: 'Wholesale and suppliers', href: '#/partners', target: 'brightmart-partners', entry: ['partner-b2b-exp-api', 'supplier-exp-api', 'partner-orders-eapi'] },
  { id: 'handheld', label: 'Handheld', sub: 'Warehouse floor', href: '#/handheld', target: 'brightmart-handheld', entry: ['warehouse-sys-api'] },
]

// the systems shown even with no line to them, in their first order (the layout reorders them to cut crossings)
const SYSTEM_ORDER = ['sap', 'salesforce', 'dynamics', 'psp', 'oms', 'pim', 'pricing', 'commerce', 'loyalty', 'wms', 'carriers', 'oracle', 'aws', 'sql', 'snowflake', 'azblob', 'azfiles', 'keyvault', 'sftp', 'ftp', 'b2b', 'mail', 'workday', 'servicenow', 'splunk', 'shopify', 'epic', 'hl7']
const ALWAYS = new Set(['sap', 'salesforce', 'sql', 'snowflake', 'azblob', 'sftp', 'b2b', 'oracle', 'aws', 'servicenow', 'splunk', 'workday', 'dynamics', 'psp', 'mail'])
// systems that are part of the backbone, not a system of record
const BACKBONE = { kafka: 'bus:kafka', servicebus: 'bus:servicebus', mq: 'bus:mq', activemq: 'bus:activemq' }

// ---------- places of the console ----------

const appPlace = (app) => ({ product: 'Runtime Manager', app, tab: 'Logs' })
const topicPlace = (topic) => ({ product: 'Kafka', cluster: CLUSTER, view: 'topics', topic, tab: 'Messages' })
function systemPlace(id) {
  if (id === 'sql') return { product: 'Databases', db: 'brightmart-sql' }
  if (id === 'oracle') return { product: 'Databases', db: 'brightmart-ora' }
  return { product: SYSTEMS[id]?.product ?? id }
}

// ---------- small helpers ----------

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const LAYER_BY_SUFFIX = [
  [/-(exp-api|eapi)$/, 'Experience'],
  [/-(prc-api|papi)$/, 'Process'],
]
function layerFor(app) {
  const known = layerOf(app.name) ?? app.props?.['anypoint.platform.visualizer.layer']
  if (known === 'Experience' || known === 'Process' || known === 'System') return known
  return LAYER_BY_SUFFIX.find(([re]) => re.test(app.name))?.[1] ?? 'System'
}
function appStatus(app) {
  if (!app) return ['off', 'Not deployed']
  const st = String(app.status ?? 'Unknown')
  if (st === 'Running') return ['ok', 'Running']
  if (st === 'Failed') return ['bad', 'Failed']
  if (st === 'Stopped') return ['bad', 'Stopped']
  return ['warn', st]
}
const errorsOf = (app) => (app?.logs ?? []).filter((l) => l.level === 'ERROR').length

// the apps another app names in its properties (a URL whose host starts with that app's name)
function propCalls(app, names) {
  const out = []
  for (const [k, v] of Object.entries(app.props ?? {})) {
    if (!/\.url$/.test(k) || typeof v !== 'string') continue
    const host = v.replace(/^\w+:\/\//, '')
    const hit = names.filter((n) => n !== app.name && host.startsWith(`${n}-`)).sort((a, b) => b.length - a.length)[0]
    if (hit) out.push(hit)
  }
  return out
}
// the systems an app names in its properties
function propSystems(app) {
  const p = app.props ?? {}
  const out = []
  if (p['sftp.host']) out.push(/^ftp\./.test(p['sftp.host']) ? 'ftp' : 'sftp')
  if (p['blob.account']) out.push('azblob')
  if (p['db.host']) out.push(/ora/.test(p['db.host']) ? 'oracle' : 'sql')
  return out
}
const shopCalls = (name) => [...new Set((SHOP_ROUTES[name] ?? []).flatMap((r) => (r.calls ?? []).map((c) => c[0])))]

// the app that takes the copies of a subscriber: the first of its apps deployed in the environment
const consumerOf = (apps, sub) => (sub?.apps ?? []).find((n) => apps.has(n)) ?? null

// is a system of record down? (the same signals brightmart-events.js looks at)
function systemDown(state, id) {
  const backends = Object.entries(BACKEND_SYSTEM).filter(([, sys]) => sys === id).map(([be]) => be)
  if (backends.some((be) => state.backends?.[be]?.up === false)) return 'Does not answer'
  const db = (name) => state.databases?.servers?.[name]
  if (id === 'sql' && db('brightmart-sql')?.up === false) return 'Down'
  if (id === 'oracle' && db('brightmart-ora')?.up === false) return 'Down'
  if (id === 'azblob' && state.systems?.storage?.brightmartstore?.up === false) return 'Unavailable'
  if (id === 'sftp' && state.systems?.servers?.['sftp.brightmart.lab']?.up === false) return 'Refuses connections'
  if (id === 'ftp' && state.systems?.servers?.['ftp.legacy.brightmart.lab']?.up === false) return 'Refuses connections'
  if (id === 'mail' && state.mailServer?.up === false) return 'Down'
  if (id === 'splunk' && state.observability?.splunk?.up === false) return 'HEC does not answer'
  return null
}

// ---------- the graph ----------

export function architecture(state) {
  const sandbox = (state?.apps ?? []).filter((a) => a.env === ENV)
  const appOf = new Map(sandbox.map((a) => [a.name, a]))
  const deployed = new Set(appOf.keys())
  // every app: the estate of the landscape (deployed or not) and whatever else runs in Sandbox
  const names = [...new Set([...estateApps(), ...sandbox.map((a) => a.name)])]
  const nodes = []
  const byId = new Map()
  const edges = new Map()
  const add = (n) => {
    if (byId.has(n.id)) return byId.get(n.id)
    byId.set(n.id, n)
    nodes.push(n)
    return n
  }
  const edge = (from, to, kind) => {
    if (from === to) return
    const id = `${from}>${to}`
    if (!edges.has(id)) edges.set(id, { id, from, to, kind, bad: false })
  }
  const sysNeeded = new Set(ALWAYS)
  const sysEdge = (from, sys, kind = 'write') => {
    if (BACKBONE[sys]) return edge(from, BACKBONE[sys], kind === 'write' ? 'publish' : kind)
    sysNeeded.add(sys)
    edge(from, `sys:${sys}`, kind)
  }

  // the copies each subscriber has not delivered yet
  const waiting = backlog(state)
  const waitingOfApp = {}
  for (const [sub, x] of Object.entries(waiting)) {
    const app = consumerOf(deployed, SUBSCRIBERS[sub])
    if (!app) continue
    const w = (waitingOfApp[app] ??= { open: 0, dead: 0 })
    w.open += x.waiting + x.retrying
    w.dead += x.dead
  }

  // the apps
  for (const name of names) {
    const app = appOf.get(name)
    const [status, statusText] = appStatus(app)
    const errors = errorsOf(app)
    const w = waitingOfApp[name]
    const metrics = []
    if (errors) metrics.push({ text: plural(errors, 'error'), tone: 'bad' })
    if (w?.open) metrics.push({ text: `${w.open} waiting`, tone: 'warn' })
    if (w?.dead) metrics.push({ text: `${w.dead} dead-lettered`, tone: 'bad' })
    const layer = layerFor(app ?? { name })
    add({ id: `app:${name}`, kind: 'app', app: name, layer, col: COLS.findIndex((c) => c.key === layer), label: name, sub: `${layer} API`, status, statusText, metrics, place: appPlace(name), href: labHref(appPlace(name)) })
  }
  for (const name of names) {
    const app = appOf.get(name)
    const calls = [...callsOfApp(name), ...shopCalls(name), ...(app ? propCalls(app, names) : [])]
    for (const to of new Set(calls)) if (byId.has(`app:${to}`)) edge(`app:${name}`, `app:${to}`, 'call')
    for (const sys of new Set([...systemsOfApp(name), ...(app ? propSystems(app) : [])])) sysEdge(`app:${name}`, sys)
    if (app?.props?.['queue.name']) edge('bus:mq', `app:${name}`, 'consume')
  }

  // the channels
  for (const ch of CHANNELS) {
    const entry = ch.entry.filter((n) => byId.has(`app:${n}`))
    const first = appOf.get(entry[0])
    const down = entry.filter((n) => appOf.get(n)?.status !== 'Running')
    let status = 'ok'
    let statusText = 'Up'
    if (!first || first.status !== 'Running') [status, statusText] = ['bad', `Down: ${entry[0] ?? 'no API'} ${first ? String(first.status).toLowerCase() : 'not deployed'}`]
    else if (down.length) [status, statusText] = ['warn', `Degraded: ${plural(down.length, 'API')} not running`]
    add({ id: `ch:${ch.id}`, kind: 'channel', col: 0, label: ch.label, sub: ch.sub, status, statusText, metrics: [], href: ch.href, target: ch.target })
    for (const n of entry) edge(`ch:${ch.id}`, `app:${n}`, 'call')
  }

  // the event backbone: the Kafka cluster and its topics
  const cluster = state?.kafka?.clusters?.[CLUSTER]
  const brokers = cluster?.brokers ?? []
  const up = brokers.filter((b) => b.up).length
  add({
    id: 'bus:kafka',
    kind: 'bus',
    col: 4,
    label: `Kafka ${CLUSTER}`,
    sub: 'Event streaming',
    status: !cluster ? 'off' : up === 0 ? 'bad' : up < brokers.length ? 'warn' : 'ok',
    statusText: !cluster ? 'No cluster' : `${up} of ${brokers.length} brokers up`,
    metrics: [],
    place: { product: 'Kafka', cluster: CLUSTER, view: 'topics' },
  })
  const topicNames = [...new Set([...Object.values(TOPICS), ...Object.keys(cluster?.topics ?? {}).filter((t) => !t.endsWith('.dlt'))])]
  const deadBySub = Object.fromEntries(Object.entries(waiting).map(([k, x]) => [k, x.dead]))
  for (const topic of topicNames) {
    const t = cluster?.topics?.[topic]
    let records = 0
    let lag = 0
    for (const p of t?.partitions ?? []) {
      const end = endOf(p)
      records += Math.max(0, end - (p.logStart ?? 0))
      for (const g of Object.values(cluster.groups ?? {})) {
        const committed = g.offsets?.[topic]?.[p.id]
        if (committed !== undefined) lag += Math.max(0, end - committed)
      }
    }
    const dlt = (cluster?.topics?.[`${topic}.dlt`]?.partitions ?? []).reduce((n, p) => n + Math.max(0, endOf(p) - (p.logStart ?? 0)), 0)
    const types = Object.entries(EVENTS).filter(([, d]) => d.topic === topic).map(([type]) => type)
    const dead = types.flatMap((type) => subscribersOf(type)).reduce((n, s) => n + (s.via === 'servicebus' ? 0 : (deadBySub[s.id] ?? 0)), 0)
    const metrics = []
    if (lag) metrics.push({ text: `lag ${lag}`, tone: 'warn' })
    if (dlt || dead) metrics.push({ text: `${dlt || dead} dead-lettered`, tone: 'bad' })
    add({
      id: `topic:${topic}`,
      kind: 'topic',
      col: 4,
      topic,
      label: topic,
      sub: types.length ? plural(types.length, 'event type') : 'Topic',
      status: !t ? 'off' : dlt || dead ? 'bad' : lag ? 'warn' : 'ok',
      statusText: !t ? 'Created on the first event' : plural(records, 'record'),
      metrics,
      place: topicPlace(topic),
    })
    edge('bus:kafka', `topic:${topic}`, 'call')
    // consumer groups named after an app (the order project) read the topic in that app
    for (const [g, x] of Object.entries(cluster?.groups ?? {})) if ((x.topics ?? []).includes(topic) && byId.has(`app:${g}`)) edge(`topic:${topic}`, `app:${g}`, 'consume')
  }

  // Service Bus: the topic retail-events and its subscription for the stores, and the namespace queues
  const ns = state?.serviceBus?.namespaces?.['brightmart-bus']
  const sbTopic = ns?.topics?.[SB_TOPIC]
  const subs = Object.values(sbTopic?.subscriptions ?? {})
  const sbActive = subs.reduce((n, s) => n + (s.messages?.length ?? 0), 0) + Object.values(ns?.queues ?? {}).reduce((n, q) => n + (q.messages?.length ?? 0), 0)
  const sbDead = subs.reduce((n, s) => n + (s.dlq?.length ?? 0), 0) + Object.values(ns?.queues ?? {}).reduce((n, q) => n + (q.dlq?.length ?? 0), 0)
  add({
    id: 'bus:servicebus',
    kind: 'bus',
    col: 4,
    label: `Service Bus ${SB_TOPIC}`,
    sub: subs.length ? `Subscriptions: ${subs.map((s) => s.name).join(', ')}` : 'Namespace brightmart-bus',
    status: !ns ? 'off' : sbDead ? 'bad' : 'ok',
    statusText: !ns ? 'No namespace' : `${sbActive} active messages`,
    metrics: sbDead ? [{ text: `${sbDead} dead-lettered`, tone: 'bad' }] : [],
    place: { product: 'Azure Service Bus' },
  })

  // Anypoint MQ: the queues, and their dead letter queues
  const queues = state?.queues ?? []
  const dlqNames = new Set(queues.map((q) => q.dlq).filter(Boolean))
  const mqDepth = queues.filter((q) => !dlqNames.has(q.name)).reduce((n, q) => n + (q.messages?.length ?? 0), 0)
  const mqDead = queues.filter((q) => dlqNames.has(q.name)).reduce((n, q) => n + (q.messages?.length ?? 0), 0)
  add({
    id: 'bus:mq',
    kind: 'bus',
    col: 4,
    label: 'Anypoint MQ',
    sub: queues.length ? `Queues: ${queues.filter((q) => !dlqNames.has(q.name)).map((q) => q.name).join(', ')}` : 'No queues',
    status: !queues.length ? 'off' : mqDead ? 'bad' : 'ok',
    statusText: `Queue depth ${mqDepth}`,
    metrics: mqDead ? [{ text: `${mqDead} in DLQ`, tone: 'bad' }] : [],
    place: { product: 'MQ' },
  })

  // ActiveMQ: the broker nodes
  const amq = Object.values(state?.jms?.brokers ?? {})[0]
  const amqUp = (amq?.nodes ?? []).filter((n) => n.up).length
  add({
    id: 'bus:activemq',
    kind: 'bus',
    col: 4,
    label: amq ? `ActiveMQ ${amq.name}` : 'ActiveMQ',
    sub: 'JMS queues',
    status: !amq ? 'off' : amqUp === 0 ? 'bad' : 'ok',
    statusText: !amq ? 'No broker' : `${amqUp} of ${amq.nodes?.length ?? 0} nodes up`,
    metrics: [],
    place: { product: 'ActiveMQ' },
  })

  // the event lines: who publishes each type, who consumes its copies
  for (const type of Object.keys(EVENTS)) for (const e of eventEdges(type, deployed)) {
    if (e.to.startsWith('sys:')) sysNeeded.add(e.to.slice(4))
    edge(e.from, e.to, e.kind)
  }

  // the systems of record
  const subsBySystem = {}
  for (const s of Object.values(SUBSCRIBERS)) {
    const sys = s.system === 'servicebus' ? BACKEND_SYSTEM[s.backend] : s.system
    if (sys) (subsBySystem[sys] ??= []).push(s.id)
  }
  for (const id of SYSTEM_ORDER.filter((x) => sysNeeded.has(x))) {
    const def = SYSTEMS[id]
    if (!def) continue
    const down = systemDown(state ?? {}, id)
    const open = (subsBySystem[id] ?? []).reduce((n, s) => n + (waiting[s]?.waiting ?? 0) + (waiting[s]?.retrying ?? 0), 0)
    const dead = (subsBySystem[id] ?? []).reduce((n, s) => n + (waiting[s]?.dead ?? 0), 0)
    const metrics = []
    if (open) metrics.push({ text: `${open} writes waiting`, tone: 'warn' })
    if (dead) metrics.push({ text: `${dead} dead-lettered`, tone: 'bad' })
    add({ id: `sys:${id}`, kind: 'system', col: 5, label: def.name, sub: def.product === 'Backends' ? 'Stand-in system' : def.hint, status: down || dead ? 'bad' : open ? 'warn' : 'ok', statusText: down ?? 'Up', metrics, place: systemPlace(id) })
  }
  for (const [id, e] of edges) if (!byId.has(e.from) || !byId.has(e.to)) edges.delete(id)

  // a line into a box that is down (or out of a stopped consumer) is drawn as broken
  for (const e of edges.values()) {
    const to = byId.get(e.to)
    const from = byId.get(e.from)
    e.bad = to.status === 'bad' || (from.kind === 'app' && from.status === 'bad')
  }
  for (const n of nodes) if (n.place && !n.href) n.href = labHref(n.place)

  const list = [...edges.values()]
  const layout = place(nodes, list)
  const adjacency = new Map(nodes.map((n) => [n.id, { nodes: new Set([n.id]), edges: new Set() }]))
  for (const e of list) {
    adjacency.get(e.from).nodes.add(e.to)
    adjacency.get(e.from).edges.add(e.id)
    adjacency.get(e.to).nodes.add(e.from)
    adjacency.get(e.to).edges.add(e.id)
  }
  const apps = nodes.filter((n) => n.kind === 'app' && n.status !== 'off')
  const summary = {
    running: apps.filter((n) => n.statusText === 'Running').length,
    apps: apps.length,
    notRunning: apps.filter((n) => n.statusText !== 'Running').map((n) => n.label),
    waiting: Object.values(waiting).reduce((n, x) => n + x.waiting + x.retrying, 0),
    dead: Object.values(waiting).reduce((n, x) => n + x.dead, 0),
    systemsDown: nodes.filter((n) => n.kind === 'system' && n.statusText !== 'Up').map((n) => n.label),
  }
  return { cols: COLS, nodes, edges: list, byId, adjacency, summary, ...layout }
}

// the lines one event type draws: source -> topic (or Service Bus) -> consumer app -> system of record
function eventEdges(type, deployed) {
  const def = EVENTS[type]
  const src = `app:${def.source}`
  const topic = `topic:${def.topic}`
  const out = [{ from: src, to: topic, kind: 'publish' }]
  for (const sub of subscribersOf(type)) {
    if (sub.origin) continue // written by the source system itself
    const app = consumerOf(deployed, sub)
    const target = sub.system === 'servicebus' ? BACKEND_SYSTEM[sub.backend] : sub.system
    const from = sub.via === 'servicebus' ? 'bus:servicebus' : topic
    if (sub.via === 'servicebus') out.push({ from: src, to: 'bus:servicebus', kind: 'publish' })
    if (app) {
      out.push({ from, to: `app:${app}`, kind: 'consume', sub: sub.id })
      if (target) out.push({ from: `app:${app}`, to: `sys:${target}`, kind: 'write', sub: sub.id })
    } else if (target) out.push({ from, to: `sys:${target}`, kind: 'consume', sub: sub.id })
  }
  return out
}

// the subscribers that only some events of a type reach (the filters of brightmart-events.js)
const SOME_ONLY = new Set(['store', 'edi', 'carrier', 'pod', 'notify', 'sap'])

// the boxes and lines one event type touches, with the callers that start it, and the hops as sentences
export function eventPath(model, type) {
  const def = EVENTS[type]
  const nodes = new Set()
  const edges = new Set()
  const steps = []
  if (!def) return { nodes, edges, steps }
  const deployed = new Set(model.nodes.filter((n) => n.kind === 'app' && n.status !== 'off').map((n) => n.app))
  const has = (id) => model.edges.some((e) => e.id === id)
  const take = (from, to) => {
    const id = `${from}>${to}`
    if (!has(id)) return false
    edges.add(id)
    nodes.add(from)
    nodes.add(to)
    return true
  }
  const src = `app:${def.source}`
  nodes.add(src)
  // who calls the source, up to the channels
  const callers = new Set()
  const visit = (id) => {
    for (const e of model.edges) {
      if (e.to !== id || e.kind !== 'call' || callers.has(e.from)) continue
      callers.add(e.from)
      take(e.from, id)
      visit(e.from)
    }
  }
  visit(src)
  const name = (id) => model.byId.get(id)?.label ?? id
  const state = (id) => model.byId.get(id)?.statusText ?? 'not shown'
  const srcNode = model.byId.get(src)
  const chans = [...callers].filter((id) => id.startsWith('ch:')).map(name)
  if (chans.length) steps.push({ text: `Starts in ${chans.join(', ')}`, status: 'ok' })
  steps.push({ text: `${def.source} publishes ${type} to ${def.topic}${srcNode && srcNode.status !== 'ok' ? ` (${srcNode.statusText}: the event waits)` : ''}`, status: srcNode?.status ?? 'off' })
  for (const e of eventEdges(type, deployed)) take(e.from, e.to)
  for (const sub of subscribersOf(type)) {
    if (sub.origin) {
      steps.push({ text: `${SYSTEMS[sub.system]?.name ?? sub.system} writes it itself at the source`, status: 'ok' })
      if (model.byId.has(`sys:${sub.system}`)) nodes.add(`sys:${sub.system}`)
      continue
    }
    const app = consumerOf(deployed, sub)
    const target = sub.system === 'servicebus' ? BACKEND_SYSTEM[sub.backend] : sub.system
    const how = sub.via === 'servicebus' ? `Service Bus subscription ${sub.group}` : `consumer group ${sub.group}`
    const appNode = app ? model.byId.get(`app:${app}`) : null
    const sysNode = target ? model.byId.get(`sys:${target}`) : null
    const status = [appNode?.status, sysNode?.status].includes('bad') ? 'bad' : [appNode?.status, sysNode?.status].includes('warn') ? 'warn' : 'ok'
    const by = app ? `${app} (${state(`app:${app}`)}) writes` : 'no consumer app is deployed, the lab writes'
    const sysState = sysNode && sysNode.status !== 'ok' ? ` (${sysNode.metrics.map((m) => m.text).join(', ') || sysNode.statusText})` : ''
    const some = SOME_ONLY.has(sub.id) ? ', for some events only' : ''
    steps.push({ text: `${how}: ${by} to ${sysNode?.label ?? target}${sysState}${some}`, status })
  }
  return { nodes, edges, steps }
}

// ---------- the layout ----------

// rows per column, ordered so the lines cross less (a few barycentre sweeps), each starting at the top
function place(nodes, edges) {
  const cols = COLS.map((_, i) => nodes.filter((n) => n.col === i))
  const nbr = new Map(nodes.map((n) => [n.id, []]))
  for (const e of edges) {
    nbr.get(e.from)?.push(e.to)
    nbr.get(e.to)?.push(e.from)
  }
  const pos = new Map()
  const index = () => cols.forEach((list) => list.forEach((n, i) => pos.set(n.id, list.length > 1 ? i / (list.length - 1) : 0.5)))
  index()
  const byCol = new Map(nodes.map((n) => [n.id, n.col]))
  for (let sweep = 0; sweep < 8; sweep += 1) {
    const order = sweep % 2 ? [...cols.keys()].reverse() : [...cols.keys()]
    for (const c of order) {
      // the system of record column and the channels keep their order in the first sweep, so the rest settles against them
      if (sweep === 0 && (c === 0 || c === 5)) continue
      const key = new Map(cols[c].map((n) => {
        const near = nbr.get(n.id).filter((id) => byCol.get(id) !== c)
        return [n.id, near.length ? near.reduce((s, id) => s + pos.get(id), 0) / near.length : pos.get(n.id)]
      }))
      cols[c] = cols[c].slice().sort((a, b) => key.get(a.id) - key.get(b.id))
      cols[c].forEach((n, i) => pos.set(n.id, cols[c].length > 1 ? i / (cols[c].length - 1) : 0.5))
    }
  }
  // the bus boxes stay above the topics they hold
  cols[4] = [...cols[4].filter((n) => n.id === 'bus:kafka'), ...cols[4].filter((n) => n.kind === 'topic'), ...cols[4].filter((n) => n.kind === 'bus' && n.id !== 'bus:kafka')]
  const tallest = Math.max(...cols.map((l) => l.length))
  cols.forEach((list, c) => {
    const top = HEAD + PAD // every column starts at the top, under its heading
    list.forEach((n, i) => {
      n.x = c * COL_W
      n.y = Math.round(top + i * ROW)
      n.row = i
    })
  })
  return { width: COLS.length * COL_W - GAP_X, height: HEAD + PAD * 2 + tallest * ROW - (ROW - BOX_H), colW: COL_W, order: cols.map((l) => l.map((n) => n.id)) }
}

// the SVG path of a line: right side to left side, backwards from the left side, or a loop inside one column
export function edgePath(a, b) {
  const ya = a.y + BOX_H / 2
  const yb = b.y + BOX_H / 2
  if (b.col > a.col) {
    const x1 = a.x + BOX_W
    const x2 = b.x
    const dx = Math.max(30, (x2 - x1) / 2)
    return `M${x1},${ya} C${x1 + dx},${ya} ${x2 - dx},${yb} ${x2 - 6},${yb}`
  }
  if (b.col < a.col) {
    const x1 = a.x
    const x2 = b.x + BOX_W
    const dx = Math.max(30, (x1 - x2) / 2)
    return `M${x1},${ya} C${x1 - dx},${ya} ${x2 + dx},${yb} ${x2 + 6},${yb}`
  }
  const x = a.x + BOX_W
  const bend = 26 + Math.min(18, Math.abs(yb - ya) / 20)
  return `M${x},${ya} C${x + bend},${ya} ${x + bend},${yb} ${x + 6},${yb}`
}
