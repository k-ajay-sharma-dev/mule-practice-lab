// Checks the Anypoint console of the Platform Lab: its clock, schedules, gateway and alerts, and that every guided lab
// starts unsolved, gives no step away, and is solved by its own solution.
import assert from 'node:assert/strict'
import {
  addMonAlert, advance, at, callApi, cronError, cronMatches, deployApp, finishDeploys, mockCall, newApp, newPlatform, nextJob, nextRun, publish, createProject, saveProject, queryLogs, setBackend, stamp,
} from '../src/lab/platform.js'
import { GROUPS, labDone, openConsole, PLATFORM_LABS, stepDone } from '../src/lab/platform-labs.js'
import { ANY_NAME, strayApps } from '../src/lab/name-check.js'

// every failure package has its own name: the registry spreads them into one object, so a repeated name hides one
{
  const { readdirSync } = await import('node:fs')
  const { PACKAGES: MAIN } = await import('../src/lab/platform-packages.js')
  const { LED_PACKAGES } = await import('../src/lab/platform-led.js')
  const seen = Object.fromEntries([...Object.keys(MAIN).map((k) => [k, 'platform-packages.js']), ...Object.keys(LED_PACKAGES).filter((k) => !MAIN[k]).map((k) => [k, 'platform-led.js'])])
  for (const f of readdirSync(new URL('../src/lab/failures/', import.meta.url)).filter((x) => x.endsWith('.pkg.js'))) {
    const { PACKAGES } = await import(new URL('../src/lab/failures/' + f, import.meta.url))
    for (const k of Object.keys(PACKAGES)) assert.ok(!seen[k], `package ${k} is in ${seen[k]} and ${f}`), (seen[k] = f)
  }
}

// clock and cron
assert.equal(stamp(at(1, 9)), '2026-11-03 09:00:00')
assert.ok(cronMatches('0 0 2 * * ?', 'UTC', at(1, 2)))
assert.ok(!cronMatches('0 0 2 * * ?', 'UTC', at(1, 3)))
assert.ok(cronMatches('0 0 6 * * ?', 'Asia/Kolkata', at(1, 0, 30)))
assert.ok(cronMatches('0 0/15 * * * ?', 'UTC', at(1, 2, 45)))
assert.ok(cronMatches('0 0 2 ? * MON-FRI', 'UTC', at(0, 2)) && !cronMatches('0 0 2 ? * MON-FRI', 'UTC', at(5, 2)))
assert.ok(cronError('0 0 2 * *') && cronError('0 0 x * * ?') && !cronError('0 0 2 * * ?'))
assert.equal(nextRun({ type: 'cron', enabled: true, value: '0 0 2 * * ?', tz: 'UTC' }, at(1, 9)), at(2, 2))
assert.equal(nextRun({ type: 'cron', enabled: false, value: '0 0 2 * * ?', tz: 'UTC' }, at(1, 9)), null)
// 30 February never comes: the search ends
assert.equal(nextRun({ type: 'cron', enabled: true, value: '0 0 2 30 2 ?', tz: 'UTC' }, at(1, 9)), null)

// actions never change the state they were given
const before = openConsole()
const copy = structuredClone(before)
const later = advance(before, 60 * 60000)
assert.deepEqual(before, copy)
assert.ok(later.clock === before.clock + 60 * 60000 && nextJob(later) > later.clock)
assert.ok(JSON.stringify(advance(before, 5 * 24 * 3600000)).length < 450000, 'a week of the open console stays small') // Merchandise Hub and its three apps are part of it
// the morning starts healthy: no app has an error line yet
assert.equal(queryLogs(before, 'log-level: ERROR').length, 0)
// log search: a nightly job with a wrong container name fails, and the error lines are found by level and by app
{
  const failing = advance(newPlatform({ clock: at(0, 12), apps: [newApp('customer-export', { props: { 'blob.account': 'a', 'blob.container': 'wrong' } })] }), 2 * 24 * 3600000)
  assert.ok(queryLogs(failing, 'log-level: ERROR AND appId: customer-export').every((l) => l.level === 'ERROR' && l.app === 'customer-export'))
  assert.ok(queryLogs(failing, 'log-level: ERROR').length > 0)
}

// a steady week: a failing nightly job gives one mail per failed night, not one per minute
{
  let s = newPlatform({ clock: at(0, 12), apps: [newApp('customer-export', { props: { 'blob.account': 'a', 'blob.container': 'wrong' } })] })
  const alert = { title: 'x', resource: 'Application', name_: 'customer-export', metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, recipients: 'a@b.example' }
  const one = advance(addMonAlert(s, { ...alert, minutes: 1 }), 3 * 24 * 3600000)
  assert.equal(one.mail.length, 3)
  assert.equal(one.monAlerts[0].state, 'OK')
  assert.equal(advance(addMonAlert(s, { ...alert, minutes: 5 }), 3 * 24 * 3600000).mail.length, 0)
}

// gateway: no autodiscovery means no policies; a wrong ID or wrong credentials block the API
{
  const s = openConsole()
  const get = (state, extra = {}) => callApi(state, { env: 'Sandbox', app: 'mobile-orders-eapi', method: 'GET', path: '/my-orders/O-1001', ...extra }).response.status
  assert.equal(get(s), 401)
  assert.equal(get(s, { clientId: 'mob-71c2', clientSecret: 'mob-secret-19' }), 200)
  assert.equal(get(s, { clientId: 'mob-71c2', clientSecret: 'mob-secret-19', path: '/nothing' }), 404)
  const open = structuredClone(s)
  delete open.apps[0].autodiscovery
  assert.equal(get(open), 200)
  const wrong = structuredClone(s)
  wrong.apps[0].props['api.id'] = '1'
  assert.equal(get(wrong), 503)
}

// API-led: one correlation ID in five applications, a failure and a delay that go up, a private application
{
  const mobile = (state, extra = {}) => callApi(state, { env: 'Sandbox', app: 'mobile-orders-eapi', method: 'GET', path: '/my-orders/O-1001', client: 'Mobile App', clientId: 'mob-71c2', clientSecret: 'mob-secret-19', ...extra })
  const s = openConsole()
  const ok = mobile(s, { cid: 'check-1' })
  assert.deepEqual(JSON.parse(ok.response.body), { id: 'O-1001', status: 'PACKED', inStock: true })
  assert.equal(new Set(queryLogs(ok.state, 'check-1').map((l) => l.app)).size, 5)
  assert.equal(mobile(s, { path: '/my-orders/O-9001' }).response.status, 404)
  const order = mobile(s, { method: 'POST', path: '/my-orders' })
  assert.equal(order.response.status, 201)
  assert.equal(order.state.queues[0].messages.length, s.queues[0].messages.length + 1)
  assert.equal(advance(order.state, 60000).queues[0].messages.length, 0)
  assert.equal(mobile(setBackend(s, 'oracle', { up: false })).response.status, 502)
  assert.equal(mobile(setBackend(s, 'sftp', { ms: 8000 })).response.status, 504)
  const without = (name, patch) => {
    const n = structuredClone(s)
    Object.assign(n.apps.find((a) => a.name === name), patch)
    return mobile(n).response.status
  }
  assert.equal(without('customers-sapi', { status: 'Stopped' }), 503)
  assert.equal(without('order-fulfilment-papi', { status: 'Stopped' }), 503)
  const revoked = structuredClone(s)
  revoked.apis.find((a) => a.id === '19500302').contracts[0].status = 'revoked'
  assert.equal(mobile(revoked).response.status, 502)
  assert.equal(callApi(s, { env: 'Sandbox', app: 'customers-sapi', method: 'GET', path: '/customers/C-7' }).response.status, 0)
  assert.ok(Object.keys(s.links).includes('Sandbox|order-fulfilment-papi>customers-sapi'))
}

// deployments
{
  const s = newPlatform()
  assert.ok(deployApp(s, { name: 'x', pkg: 'shipments-eapi', replicas: 1, vCores: 0.1 }).errors.length)
  assert.ok(deployApp(s, { name: 'good-name', pkg: '', replicas: 1, vCores: 0.1 }).errors.length)
  const done = finishDeploys(deployApp(s, { name: 'good-name', pkg: 'shipments-eapi', replicas: 1, vCores: 0.1, props: {}, secrets: {} }).state)
  assert.equal(done.apps[0].status, 'Failed')
}

// publishing
{
  let s = saveProject(createProject(newPlatform(), 'A API'), 'p1', '#%RAML 1.0\ntitle: A\n/a:\n  get:\n')
  const form = { assetId: 'a-api', name: 'A API', version: '1.0.0', apiVersion: 'v1', lifecycle: 'stable' }
  const first = publish(s, 'p1', form)
  assert.deepEqual(first.errors, [])
  assert.equal(publish(first.state, 'p1', form).errors.length, 1)
  assert.equal(publish(s, 'p1', { ...form, version: '1' }).errors.length, 1)
  assert.equal(publish(saveProject(s, 'p1', '#%RAML 1.0\ntitle: A\nwrong: 1\n'), 'p1', form).errors.length, 1)
  assert.equal(mockCall('#%RAML 1.0\ntitle: A\n/a:\n  get:\n', 'POST', '/a').status, 405)
  assert.equal(mockCall('#%RAML 1.0\ntitle: A\n/a:\n  get:\n', 'GET', '/b').status, 404)
}

// labs
const ids = new Set()
// LABS=p-e2e-sftp,p-e2e-ftp checks only those labs, so parallel work can test its own labs
const only = process.env.LABS ? new Set(process.env.LABS.split(',')) : null
for (const lab of PLATFORM_LABS.filter((l) => !only || only.has(l.id))) {
  assert.ok(!ids.has(lab.id) && GROUPS.includes(lab.group), lab.id)
  ids.add(lab.id)
  const start = JSON.parse(JSON.stringify(lab.start())) // as it is after being saved
  const answers = lab.answers ?? {}
  const given = lab.steps.filter((step, i) => !step.ask && stepDone(step, i, start, {})).map((x) => x.title)
  // a lab may start with something worth keeping already true, but the first and the last step are the learner's
  assert.ok(!stepDone(lab.steps[0], 0, start, {}), `${lab.id}: the first step is done at the start`)
  assert.ok(!stepDone(lab.steps.at(-1), lab.steps.length - 1, start, {}), `${lab.id}: the last step is done at the start`)
  if (given.length) console.log(`  ${lab.id}: met from the start: ${given.join(', ')}`)
  const end = lab.solve(start)
  lab.steps.forEach((step, i) => assert.ok(stepDone(step, i, end, answers), `${lab.id}: step ${i + 1} "${step.title}" is not met by the solution`))
  assert.ok(labDone(lab, end, answers) && !labDone(lab, end, {}) === lab.steps.some((x) => x.ask))
  for (const step of lab.steps) {
    const text = [step.title, step.how, step.ask, step.reason, ...(step.options ?? []), lab.scenario, lab.why].filter(Boolean).join(' ')
    assert.ok(!/[—–]| - /.test(text) && !/\b(simply|just|easy|easily|easier|simpler)\b/i.test(text), `${lab.id}: style in "${step.title}"`)
  }
  const size = JSON.stringify(end).length
  // One lab is saved at a time (PlatformLab.jsx, pl.lab.console), well inside the 5 MB the browser gives the site. The
  // last parts of the go-live hold the whole landscape in two environments, with a day of logs of about 100 apps.
  assert.ok(size < 800000, `${lab.id} is ${size} characters when saved`)
  checkNames(lab, start, end, answers)
}

// The apps the learner deploys get other names everywhere a name is used. A lab in ANY_NAME must still pass, and any
// other lab must not, so the guide's note about a name the lab does not use is right. No note shows on the solution.
function checkNames(lab, start, end, answers) {
  assert.deepEqual(strayApps(lab, start, PLATFORM_LABS), [], `${lab.id}: a name note at the start`)
  assert.deepEqual(strayApps(lab, end, PLATFORM_LABS), [], `${lab.id}: a name note on the solution`)
  const had = new Set(start.apps.map((a) => a.name))
  const mine = [...new Set(end.apps.map((a) => a.name).filter((n) => !had.has(n)))]
  if (!mine.length) return
  const renamed = renameApps(end, mine)
  const passes = lab.steps.every((step, i) => {
    try {
      return stepDone(step, i, renamed, answers)
    } catch {
      return false
    }
  })
  if (ANY_NAME.has(lab.id)) assert.ok(passes, `${lab.id}: is in ANY_NAME but a step needs the app names`)
  else assert.ok(!passes, `${lab.id}: any app name works, add it to ANY_NAME in src/lab/name-check.js`)
}
function renameApps(state, names) {
  const KEEP = new Set(['pkg', 'jar', 'jars', 'assetId', 'asset', 'artifactId', 'groupId', 'project', 'file'])
  const res = names.map((n) => [new RegExp(`(?<![\\w-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'g'), `${n}-v9`])
  const walk = (v, key) => {
    if (typeof v === 'string') return KEEP.has(key) ? v : res.reduce((s, [re, to]) => s.replace(re, to), v)
    if (Array.isArray(v)) return v.map((x) => walk(x, key))
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [walk(k, ''), walk(x, k)]))
    return v
  }
  return walk(state, '')
}

console.log(`Platform console: ${PLATFORM_LABS.length} labs, ${PLATFORM_LABS.reduce((n, l) => n + l.steps.length, 0)} steps. All checks passed.`)
