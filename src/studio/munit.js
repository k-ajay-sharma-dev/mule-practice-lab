// MUnit for the Studio screen. A suite is a Mule XML file in src/test/munit with the MUnit elements:
//
//   <munit:test name="..." description="..." expectedErrorType="HTTP:TIMEOUT" ignore="true">
//     <munit:behavior>      <munit-tools:mock-when processor="db:select"> with-attributes, then-return (payload, attributes, error)
//     <munit:execution>     <munit:set-event> (payload, attributes, variables) and <flow-ref name="..."/>
//     <munit:validation>    assert-that, assert-equals, verify-call
//
// The test runs the flow of the project in the simulator (src/sim/engine.js). A mocked processor answers with what the
// test says; a Connector that is not mocked answers from src/test/resources/scenario.json, as Run does.
import { evalValue } from '../sim/dw/index.js'
import { simulate } from '../sim/engine.js'
import { brief, deepEqual } from '../sim/values.js'
import { parseXml } from '../flow/xml-parse.js'
import { projectDesign, scenarioOf } from './run.js'

export const MUNIT_DIR = 'src/test/munit/'
export const isSuite = (path) => path.startsWith(MUNIT_DIR) && path.endsWith('.xml')

const local = (name) => name.replace(/^.*:/, '')
const kids = (el, name) => (el?.children ?? []).filter((c) => local(c.name) === name)
const first = (el, name) => kids(el, name)[0]

const expr = (text) => (/^\s*#\[/.test(text) ? text : `#[${text}]`)
const inner = (text) => String(text).replace(/^\s*#\[/, '').replace(/\]\s*$/, '')

function message(ev, properties) {
  return { payload: ev?.payload, attributes: ev?.attributes ?? {}, vars: ev?.vars ?? {}, properties, now: Date.now(), flowName: 'munit' }
}
const calc = (text, ev, properties) => evalValue(expr(text), message(ev, properties))

// ---------- matchers: is="#[MunitTools::equalTo(2)]" ----------
const num = (v) => (typeof v === 'number' ? v : Number(v))
const sizeOf = (v) => (Array.isArray(v) || typeof v === 'string' ? v.length : v && typeof v === 'object' ? Object.keys(v).length : 0)
const MATCHERS = {
  equalTo: (got, [want]) => deepEqual(got, want),
  notNullValue: (got) => got !== null && got !== undefined,
  nullValue: (got) => got === null || got === undefined,
  greaterThan: (got, [want]) => num(got) > num(want),
  greaterThanOrEqualTo: (got, [want]) => num(got) >= num(want),
  lessThan: (got, [want]) => num(got) < num(want),
  lessThanOrEqualTo: (got, [want]) => num(got) <= num(want),
  containsString: (got, [want]) => String(got ?? '').includes(String(want)),
  startsWith: (got, [want]) => String(got ?? '').startsWith(String(want)),
  endsWith: (got, [want]) => String(got ?? '').endsWith(String(want)),
  hasSize: (got, [want]) => sizeOf(got) === num(want),
  isEmptyString: (got) => got === '',
  not: (got, [want]) => !deepEqual(got, want),
}

// the matcher and its arguments from the text of "is": 'MunitTools::equalTo(2)' -> { name: 'equalTo', args: '2' }
function matcherOf(text) {
  const m = /MunitTools::(\w+)\s*\(([\s\S]*)\)\s*\]?\s*$/.exec(String(text))
  return m ? { name: m[1], args: m[2].trim() } : null
}

function assertThat(el, ev, properties) {
  const expression = el.attrs.expression ?? el.attrs.actual ?? 'payload'
  const is = el.attrs.is
  const m = matcherOf(is)
  const label = `${inner(expression)} ${m ? `${m.name}(${m.args})` : inner(is ?? '')}`
  if (!m) return { ok: false, text: `Assert ${label}: the matcher is not one that Studio knows. Use MunitTools::equalTo, notNullValue, nullValue, greaterThan, lessThan, containsString, hasSize.` }
  const fn = MATCHERS[m.name]
  if (!fn) return { ok: false, text: `Assert ${label}: the matcher ${m.name} is not one that Studio knows.` }
  let got
  let args
  try {
    got = calc(expression, ev, properties)
    args = m.args ? [calc(m.args, ev, properties)] : []
  } catch (e) {
    return { ok: false, text: `Assert ${label}: the expression fails: ${e.message}` }
  }
  const ok = fn(got, args)
  return { ok, text: ok ? `Assert ${label}` : `Assert ${label}${el.attrs.message ? ` (${el.attrs.message})` : ''}: it was ${brief(got)}` }
}

function assertEquals(el, ev, properties) {
  const label = `${inner(el.attrs.actual ?? '')} equals ${inner(el.attrs.expected ?? '')}`
  try {
    const got = calc(el.attrs.actual, ev, properties)
    const want = calc(el.attrs.expected, ev, properties)
    const ok = deepEqual(got, want)
    return { ok, text: ok ? `Assert ${label}` : `Assert ${label}: expected ${brief(want)} but it was ${brief(got)}` }
  } catch (e) {
    return { ok: false, text: `Assert ${label}: the expression fails: ${e.message}` }
  }
}

function verifyCall(el, result) {
  const tag = el.attrs.processor
  const wanted = Object.fromEntries(kids(first(el, 'with-attributes'), 'with-attribute').map((a) => [a.attrs.attributeName, a.attrs.whereValue]))
  const n = result.calls.filter((c) => c.tag === tag && Object.entries(wanted).every(([k, v]) => c.attrs[k] === v)).length
  const { times, atLeast, atMost } = el.attrs
  const where = Object.keys(wanted).length ? ` with ${brief(wanted)}` : ''
  if (times !== undefined) return { ok: n === Number(times), text: `${tag}${where} is called ${times} time(s)${n === Number(times) ? '' : `: it was called ${n}`}` }
  if (atMost !== undefined) return { ok: n <= Number(atMost), text: `${tag}${where} is called at most ${atMost} time(s)${n <= Number(atMost) ? '' : `: it was called ${n}`}` }
  const min = Number(atLeast ?? 1)
  return { ok: n >= min, text: `${tag}${where} is called at least ${min} time(s)${n >= min ? '' : `: it was called ${n}`}` }
}

// ---------- reading a test ----------
function mocksOf(behavior) {
  return kids(behavior, 'mock-when').map((m) => {
    const out = { tag: m.attrs.processor, attrs: {}, hasPayload: false, hasAttributes: false }
    for (const a of kids(first(m, 'with-attributes'), 'with-attribute')) out.attrs[a.attrs.attributeName] = a.attrs.whereValue
    const ret = first(m, 'then-return')
    const payload = first(ret, 'payload')
    if (payload) Object.assign(out, { hasPayload: true, payload: payload.attrs.value })
    const attributes = first(ret, 'attributes')
    if (attributes) Object.assign(out, { hasAttributes: true, attributes: attributes.attrs.value })
    const error = first(ret, 'error')
    if (error) out.error = { type: error.attrs.typeId, description: error.attrs.description }
    return out
  })
}

function eventOf(execution, ev, properties) {
  const set = first(execution, 'set-event')
  const out = { payload: null, attributes: {}, vars: {} }
  if (!set) return out
  const val = (el) => calc(el.attrs.value, ev, properties)
  const payload = first(set, 'payload')
  if (payload) out.payload = val(payload)
  const attributes = first(set, 'attributes')
  if (attributes) out.attributes = val(attributes)
  for (const v of kids(first(set, 'variables'), 'variable')) out.vars[v.attrs.key] = val(v)
  return out
}

// the tests of a suite file: [{ name, description, ignore, expectedErrorType, el }]
export function testsOf(text) {
  const root = parseXml(text)[0]
  return kids(root, 'test').map((el) => ({ name: el.attrs.name, description: el.attrs.description ?? '', ignore: el.attrs.ignore === 'true', expectedErrorType: el.attrs.expectedErrorType, el }))
}

export function runTestCase(test, design, scenario) {
  const el = test.el
  const properties = scenario.properties ?? {}
  const lines = []
  try {
    const call = first(first(el, 'execution'), 'flow-ref')
    if (!call) return { pass: false, lines: [{ ok: false, text: 'The test has no <flow-ref> in its execution, so it calls nothing.' }] }
    const start = eventOf(first(el, 'execution'), {}, properties)
    const result = simulate(design, scenario, {
      name: test.name,
      munit: true,
      mocks: mocksOf(first(el, 'behavior')),
      trigger: { flowRef: { name: call.attrs.name, ...start } },
    })
    if (result.missing) return { pass: false, lines: [{ ok: false, text: result.missing }], result }
    if (result.limit) return { pass: false, lines: [{ ok: false, text: result.limit }], result }
    if (test.expectedErrorType) {
      const ok = result.error?.type === test.expectedErrorType || (test.expectedErrorType === 'ANY' && !!result.error)
      lines.push({ ok, text: `The flow ends with ${test.expectedErrorType}${ok ? '' : `: ${result.error ? `it ended with ${result.error.type}` : 'it ended without an error'}`}` })
      return { pass: ok, lines, result }
    }
    if (result.error) {
      lines.push({ ok: false, text: `The flow ended with ${result.error.type}: ${result.error.description}. If a test expects this, set expectedErrorType on munit:test.` })
      return { pass: false, lines, result }
    }
    for (const a of first(el, 'validation')?.children ?? []) {
      const kind = local(a.name)
      if (kind === 'assert-that') lines.push(assertThat(a, result.event, properties))
      else if (kind === 'assert-equals') lines.push(assertEquals(a, result.event, properties))
      else if (kind === 'verify-call') lines.push(verifyCall(a, result))
      else if (kind === 'assert') for (const t of kids(a, 'that')) lines.push(assertThat(t, result.event, properties))
      else lines.push({ ok: false, text: `The validation <${a.name}> is not one that Studio knows.` })
    }
    if (!lines.length) lines.push({ ok: false, text: 'The test checks nothing: add an assert-that to munit:validation.' })
    return { pass: lines.every((l) => l.ok), lines, result }
  } catch (e) {
    return { pass: false, lines: [{ ok: false, text: `The test could not run: ${e.message}` }] }
  }
}

// the ids of the components a test run went through
const hitsOf = (r) => [...new Set((r.result?.trace ?? []).filter((e) => e.id && (e.kind === 'step' || e.kind === 'route' || e.kind === 'error')).map((e) => e.id))]

// every suite of the project: [{ path, error, tests: [{ name, description, ignore, pass, lines, hits, ms }] }]
// `only` (optional) is a list of "path:testName" ids: the other tests are left out.
export function runSuites(files, designOf, only) {
  const design = projectDesign(files, designOf)
  const scenario = scenarioOf(files)
  return Object.keys(files)
    .filter(isSuite)
    .sort()
    .map((path) => {
      let tests
      try {
        tests = testsOf(files[path])
      } catch (e) {
        return { path, error: e.message, tests: [] }
      }
      if (only) tests = tests.filter((t) => only.includes(`${path}:${t.name}`))
      return {
        path,
        error: null,
        tests: tests.map((t) => {
          if (t.ignore) return { name: t.name, description: t.description, ignore: true, pass: null, lines: [], hits: [] }
          const r = runTestCase(t, design, scenario)
          const trace = r.result?.trace ?? []
          return { name: t.name, description: t.description, ignore: false, pass: r.pass, lines: r.lines, hits: hitsOf(r), ms: trace.length ? Math.max(...trace.map((e) => e.t ?? 0)) : 0 }
        }),
      }
    })
}

// ---------- coverage: components hit by the tests / components of the flow ----------
function componentIds(node, out) {
  if (Array.isArray(node)) node.forEach((n) => componentIds(n, out))
  else if (node && typeof node === 'object') {
    if (typeof node.id !== 'undefined' && typeof node.type === 'string' && !/^on-error/.test(node.type)) out.add(String(node.id))
    for (const k of ['steps', 'routes', 'otherwise', 'onComplete']) if (node[k]) componentIds(node[k], out)
  }
}

// [{ flow, hit, total, percent }] for every flow of the project, from the tests of a run
export function coverageOf(files, designOf, suites) {
  const design = projectDesign(files, designOf)
  const hit = new Set(suites.flatMap((s) => s.tests.flatMap((t) => t.hits ?? [])))
  return design.flows.map((flow) => {
    const ids = new Set()
    componentIds(flow.steps ?? flow.processors ?? [], ids)
    const total = ids.size
    const n = [...ids].filter((id) => hit.has(id)).length
    return { flow: flow.name, hit: n, total, percent: total ? Math.round((n / total) * 100) : 0 }
  })
}

// ---------- a basic test for a flow ----------
const slug = (s) => String(s).replace(/[^\w-]+/g, '-')
export function testTemplate(flowName, body = true) {
  return `  <munit:test name="${slug(flowName)}-runs" description="The flow ${flowName} ends without an error">
    <munit:execution>${body ? `
      <munit:set-event>
        <munit:payload value="#[{}]"/>
      </munit:set-event>` : ''}
      <flow-ref name="${flowName}"/>
    </munit:execution>
    <munit:validation>
      <munit-tools:assert-that expression="#[payload]" is="#[MunitTools::notNullValue()]"/>
    </munit:validation>
  </munit:test>
`
}
const SUITE_HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="http://www.mulesoft.org/schema/mule/core"
      xmlns:munit="http://www.mulesoft.org/schema/mule/munit"
      xmlns:munit-tools="http://www.mulesoft.org/schema/mule/munit-tools">
`

// { path, text } of the suite with a basic test of the flow: the suite file of the flow is created, or the test is added to it
export function addTestFor(files, flowName) {
  const path = `${MUNIT_DIR}${slug(flowName)}-test-suite.xml`
  const test = testTemplate(flowName)
  const old = files[path]
  if (old === undefined) return { path, text: `${SUITE_HEAD}\n  <munit:config name="${slug(flowName)}-test-suite.xml"/>\n\n${test}\n</mule>\n` }
  let name = `${slug(flowName)}-runs`
  let n = 2
  while (old.includes(`name="${name}"`)) name = `${slug(flowName)}-runs-${n++}`
  return { path, text: old.replace(/<\/mule>\s*$/, `${test.replace(`${slug(flowName)}-runs`, name)}\n</mule>\n`) }
}
