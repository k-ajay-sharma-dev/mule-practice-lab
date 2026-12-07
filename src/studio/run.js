// Run and debug for the Studio screen. Pure functions on top of the flow simulator (src/sim/engine.js).
//
// The "application" is every Mule file of src/main/mule put together. What the outside world holds (a database, an HTTP
// service, files, queues) comes from src/test/resources/scenario.json, and the ${...} properties come from
// src/main/resources/config.yaml. A request sent from the Test Client runs the whole flow at once; the Mule Debugger then
// walks back over what the run did, stopping at the breakpoints, the way a debugger shows it.
import { evalValue } from '../sim/dw/index.js'
import { mergeScenario, simulate } from '../sim/engine.js'

export const SCENARIO_FILE = 'src/test/resources/scenario.json'
export const CONFIG_FILE = 'src/main/resources/config.yaml'

// every flow of every Mule file of src/main/mule, as one design
export function projectDesign(files, designOf) {
  const flows = []
  const shared = {}
  let defaultHandler = ''
  for (const path of Object.keys(files).sort()) {
    if (!/^src\/main\/mule\/.+\.xml$/.test(path) || path.endsWith('/model-answer.xml')) continue
    // read from the text: a global file with no flow has no design, and this is where the setting usually sits
    const declared = /<configuration\b[^>]*\sdefaultErrorHandler-ref="([^"]+)"/.exec(files[path].replace(/<!--[\s\S]*?-->/g, ''))?.[1]
    if (declared) defaultHandler = declared
    const { design } = designOf(path)
    if (!design) continue
    // Studio reads a global error handler as a block of the canvas (kind error-handler): it is a handler, not a flow, and
    // what the canvas holds wins over what the file was first read with
    flows.push(...design.flows.filter((f) => f.kind !== 'error-handler'))
    Object.assign(shared, design.sharedHandlers)
    for (const f of design.flows) if (f.kind === 'error-handler') shared[f.name] = f.errorHandlers ?? []
    defaultHandler = design.defaultHandler || defaultHandler
  }
  // a flow without a handler of its own uses the one it names (error-handler ref) or the default of the application, which
  // may be declared in another file
  return {
    flows: flows.map((f) => {
      if (f.kind === 'sub-flow' || f.errorHandlers?.length) return f
      const handlers = shared[f.handlerRef || defaultHandler]
      return handlers?.length ? { ...f, errorHandlers: handlers } : f
    }),
  }
}

// the properties of a yaml file as dotted keys: { 'http.port': '8081', 'orders.region': 'EU' } (two space indents)
export function yamlProperties(text = '') {
  const out = {}
  const stack = []
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    const indent = raw.match(/^ */)[0].length
    const m = raw.trim().match(/^([\w.-]+):\s*(.*)$/)
    if (!m) continue
    while (stack.length && stack.at(-1).indent >= indent) stack.pop()
    const path = [...stack.map((s) => s.key), m[1]].join('.')
    const value = m[2].replace(/^["']|["']$/g, '')
    if (value === '') stack.push({ key: m[1], indent })
    else out[path] = value
  }
  return out
}

// The outside world of a run: the scenario of the lab task (`base`, its backend), then src/test/resources/scenario.json of the
// project on top of it, then `patch` (the failure case chosen in the Test Client). The properties of config.yaml come under
// the properties of the scenario.
export function scenarioOf(files, base = null, patch = null) {
  let scenario = {}
  try {
    scenario = JSON.parse(files[SCENARIO_FILE] ?? '{}')
  } catch {
    scenario = {}
  }
  let merged = base ? mergeScenario(base, scenario) : scenario
  if (patch) merged = mergeScenario(merged, patch)
  return { ...merged, properties: { ...(base?.properties ?? {}), ...yamlProperties(files[CONFIG_FILE]), ...(merged.properties ?? {}) } }
}

// what a person can send to the running application: one entry for each source of a flow
export function triggersOf(design) {
  const out = []
  for (const flow of design.flows) {
    const s = flow.source
    if (!s) continue
    const c = s.config ?? {}
    if (s.type === 'http-listener') {
      const methods = String(c.allowedMethods || 'GET').split(',').map((m) => m.trim().toUpperCase()).filter(Boolean)
      out.push({ flow: flow.name, kind: 'http', path: c.path || '/', methods, nodeId: s.id })
    } else if (s.type === 'scheduler') out.push({ flow: flow.name, kind: 'schedule', nodeId: s.id })
    else if (/^(file|sftp|ftp)-listener$/.test(s.type)) out.push({ flow: flow.name, kind: 'file', directory: c.directory ?? '/', nodeId: s.id })
    else if (/^(mq-subscriber|jms-listener|vm-listener|sqs-receive|kafka-listener)$/.test(s.type)) out.push({ flow: flow.name, kind: 'message', source: s.type, destination: c.destination || c.queue || c.topic || '', nodeId: s.id })
    else out.push({ flow: flow.name, kind: 'source', source: s.type, nodeId: s.id })
  }
  return out
}

// one send: trigger is { http: { method, path, query, headers, body } } | { schedule: { flow } } | { file: { path, content } } |
// { message: { kind, destination, payload } } | { source, payload, attributes }. Returns the simulator result.
export function execute(design, scenario, trigger) {
  return simulate(design, scenario, { name: 'Test Client', trigger })
}

// ---------- the debugger ----------
// A run is a list of trace entries. Those that belong to a component of the canvas carry its id, and a component is where
// a breakpoint can stop.
const atComponent = (e) => (e.kind === 'step' || e.kind === 'error' || e.kind === 'route') && e.id

// the indexes of the trace where the debugger can stop: every component, in order
export const stopsOf = (result) => result.trace.map((e, i) => (atComponent(e) ? i : -1)).filter((i) => i >= 0)

// the first stop at or after `from` on a component with a breakpoint, or -1
export function nextBreak(result, breakpoints, from = 0) {
  for (const i of stopsOf(result)) if (i >= from && breakpoints[result.trace[i].id]) return i
  return -1
}

// the next stop after `index` (step over), or -1 when the run is over
export function nextStop(result, index) {
  return stopsOf(result).find((i) => i > index) ?? -1
}

// the message as it is when the debugger stops BEFORE the component at `index` runs: the snapshot of the closest earlier entry
export function messageBefore(result, index) {
  for (let i = index - 1; i >= 0; i--) {
    const e = result.trace[i]
    if ('vars' in e || 'attributes' in e) return { payload: e.payload, mime: e.mime, attributes: e.attributes ?? {}, vars: e.vars ?? {} }
  }
  return { payload: undefined, mime: undefined, attributes: {}, vars: {} }
}

// the message after the component at `index` ran (what the entry itself holds), or the message before when it kept none
export function messageAfter(result, index) {
  const e = result.trace[index]
  if (e && ('vars' in e || 'attributes' in e)) return { payload: e.payload, mime: e.mime, attributes: e.attributes ?? {}, vars: e.vars ?? {} }
  return messageBefore(result, index)
}

// evaluate a DataWeave or Mule expression against a message, for the "Evaluate Mule Expression" box. Returns { ok, value|error }.
export function evaluate(text, message, properties = {}) {
  try {
    const expr = /^\s*#\[/.test(text) ? text : `#[${text}]`
    return { ok: true, value: evalValue(expr, { payload: message.payload, attributes: message.attributes, vars: message.vars, properties, now: Date.now(), flowName: 'debug' }) }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

const pad = (n, w = 2) => String(n).padStart(w, '0')
const stamp = (ms) => {
  const d = new Date(Date.UTC(2026, 10, 13, 10, 0, 0) + ms)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())},${pad(d.getUTCMilliseconds(), 3)}`
}

// a log line as the Studio console prints it
export function consoleLine(entry, n = 0) {
  const src = entry.source === 'logger' ? 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor' : `org.mule.runtime.core.internal.${entry.source}`
  return `${stamp(entry.t)} [[MuleRuntime].cpuLight.${pad(n % 8)}: [app].${entry.flow}.CPU_LITE @${(0x1a2b + n * 37).toString(16)}] ${src}: ${entry.message}`
}

// the lines of the run that were written up to (and not after) the trace entry at `index`
export function logsUpTo(result, index) {
  const limit = index < 0 ? Infinity : result.trace[index]?.t ?? Infinity
  return result.logs.filter((l) => l.t <= limit)
}

// ---------- build tasks ----------
// A task is a flow problem of the Flow Design section (src/content/flows): a description, checks on the design, and a
// simulation with test cases. Studio opens it as an empty project; the checks run on what you build.
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const EMPTY_MULE = '<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core">\n</mule>\n'

export function taskProject(problem) {
  const name = slug(problem.title).slice(0, 40) || problem.id
  const props = problem.simulation?.properties ?? {}
  const yaml = Object.entries(props).map(([k, v]) => `${k}: "${v}"`).join('\n')
  const open = `src/main/mule/${name}.xml`
  return {
    open,
    project: {
      name,
      files: {
        [open]: EMPTY_MULE,
        'src/main/resources/config.yaml': yaml ? `${yaml}\n` : '',
        'pom.xml': `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>1.0.0-SNAPSHOT</version>\n  <packaging>mule-application</packaging>\n</project>\n`,
        'mule-artifact.json': '{\n  "minMuleVersion": "4.6.0"\n}\n',
      },
    },
  }
}

// the outside world of a task: what the problem says, with the yaml properties of the project under it
export function taskScenario(problem, files) {
  const sim = problem.simulation ?? {}
  return { ...sim, tests: undefined, properties: { ...yamlProperties(files[CONFIG_FILE]), ...(sim.properties ?? {}) } }
}
