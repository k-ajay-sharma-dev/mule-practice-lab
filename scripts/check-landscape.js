// The Landscape screen traces business events through the real state of the lab: every scenario of the solved landscape
// reaches the systems it should, and a stopped app or a stopped system makes exactly the expected hops fail.
import assert from 'node:assert/strict'
import { PLATFORM_LABS } from '../src/lab/platform-labs.js'
import { finishDeploys, setBackend, startApp, stopApp } from '../src/lab/platform.js'
import { channelsOf, downstreamSystems, INTEGRATIONS, upstreamApps } from '../src/lab/landscape-model.js'
import { runScenario, SCENARIOS, scenariosUsing } from '../src/lab/landscape-run.js'
import { OBJECTS } from '../src/lab/landscape-objects.js'
import { backwardOf, changeRecord, forwardOf } from '../src/lab/landscape-lineage.js'

const lab = PLATFORM_LABS.find((l) => l.id === 'p-golive-17')
assert.ok(lab, 'the lab p-golive-17 is registered')
const start = lab.start()
assert.equal(start.env, 'Production')
const trace = (s, id) => runScenario(s, id).trace
const failedApps = (t) => t.failed.map((f) => f.app)
const systemsOf = (t) => new Set(t.steps.flatMap((st) => st.landed.map((r) => r.system)))

// 1. every scenario works in the solved landscape, in both environments, and leaves records
const WANT = {
  'web-checkout': ['sap', 'mail', 'kafka'], 'mobile-loyalty': ['salesforce'], 'tablet-return': ['mail'], 'b2b-edi': ['b2b', 'sap'], 'supplier-po': ['b2b'], 'supplier-stock-file': ['sftp'],
  'store-sales-files': ['ftp', 'azfiles'], 'patient-adt': ['hl7'], 'new-worker': ['azblob'], 'warehouse-alert': ['servicenow', 'dynamics'], 'shopify-order': ['shopify'], 'carrier-events': ['oracle'], 'order-mail': ['mail'], 'mobile-tracking': ['aws'],
}
for (const env of ['Production', 'Sandbox']) {
  let s = { ...start, env }
  for (const sc of SCENARIOS) {
    const r = runScenario(s, sc.id)
    s = r.state
    assert.equal(r.trace.ok, true, `${sc.id} in ${env} fails at ${JSON.stringify(r.trace.failed)}`)
    for (const id of WANT[sc.id] ?? []) assert.ok(systemsOf(r.trace).has(id), `${sc.id} in ${env} leaves no record in ${id}`)
  }
}

// 2. the trace is a tree with the answer of each hop
const t = trace(start, 'web-checkout')
const root = t.steps[0].root
assert.deepEqual([root.app, root.children[0].app], ['web-shop-exp-api', 'orders-prc-api'])
assert.equal(root.children[0].children.length, 7, 'orders-prc-api calls seven System APIs')
assert.ok(t.steps[0].cid && root.children[0].children.every((c) => c.status < 300))

// 3. a stopped System API fails exactly where it stands, shows what was not reached, and spares the other scenarios
let s = stopApp(start, 'payments-sys-api')
const down = trace(s, 'web-checkout')
assert.deepEqual(failedApps(down), ['payments-sys-api'])
assert.deepEqual(down.steps[0].root.children[0].skipped.map((x) => x.app), ['inventory-sys-api', 'orders-sys-api', 'warehouse-sys-api', 'carriers-sys-api', 'notifications-sys-api'])
assert.equal(trace(s, 'web-browse').ok, true)
assert.deepEqual(scenariosUsing('app', 'payments-sys-api').map((x) => x.id).sort(), ['b2b-rest', 'tablet-return', 'web-checkout'])
s = finishDeploys(startApp(s, 'payments-sys-api'))
assert.equal(trace(s, 'web-checkout').ok, true)

// 4. a partial success: the mail fails after SAP holds the order
const partial = trace(stopApp(start, 'notifications-sys-api'), 'web-checkout')
assert.deepEqual(failedApps(partial), ['notifications-sys-api'])
assert.ok(systemsOf(partial).has('sap'), 'the sales order exists although the mail failed')

// 5. a stopped system, not an app: the System API above it fails with the connector error
const sap = trace(setBackend(start, 'erp', { up: false }), 'web-checkout')
assert.ok(failedApps(sap).includes('inventory-sys-api'))

// 6. an event-driven System API that is stopped breaks its step only
const noEvents = trace(stopApp(start, 'order-events-sys-api'), 'web-checkout')
assert.deepEqual(failedApps(noEvents), ['order-events-sys-api'])
assert.equal(noEvents.steps[0].ok, true)

// 7. the model: layers above and the systems below
assert.ok(upstreamApps('payments-sys-api').has('web-shop-exp-api'))
assert.ok(channelsOf('payments-sys-api').some((c) => c.id === 'web'))
assert.ok(downstreamSystems('orders-prc-api').includes('sap'))
assert.equal(Object.keys(INTEGRATIONS).length, 24)

// 8. lineage: every object follows in both environments, a stopped carrier leaves a stale copy with its app, and a restart catches up
assert.ok(OBJECTS.length >= 14)
for (const env of ['Production', 'Sandbox']) {
  let x = { ...start, env }
  for (const o of OBJECTS) {
    const r = changeRecord(x, o.id)
    x = r.state
    const bad = r.lineage.copies.filter((cp) => cp.status === 'stale')
    assert.deepEqual(bad.map((cp) => cp.id), [], `${o.id} in ${env}: stale ${JSON.stringify(bad.map((cp) => [cp.id, cp.reason]))}`)
    assert.ok(o.copies.some((cp) => cp.role === 'record') && forwardOf(o).length && backwardOf(o, o.copies.at(-1).id).length > 2)
  }
}
const lost = changeRecord(stopApp(start, 'dynamics-customers-sys-api'), 'customer').lineage
const dv = lost.copies.find((cp) => cp.id === 'dv')
assert.equal(dv.status, 'stale')
assert.equal(dv.by, 'dynamics-customers-sys-api')
assert.ok(lost.copies.filter((cp) => cp.id !== 'dv').every((cp) => cp.status !== 'stale'), 'only the copy behind the stopped app is stale')
const edited = changeRecord(stopApp(start, 'loyalty-crm-sys-api'), 'loyalty-tier').lineage.copies.find((cp) => cp.id === 'sf')
assert.equal(edited.status, 'stale')
const fixed = changeRecord(finishDeploys(startApp(stopApp(start, 'loyalty-crm-sys-api'), 'loyalty-crm-sys-api')), 'loyalty-tier').lineage.copies.find((cp) => cp.id === 'sf')
assert.equal(fixed.status, 'updated')
const noSap = changeRecord(setBackend(start, 'erp', { up: false }), 'stock-sap').lineage.copies.find((cp) => cp.id === 'inv')
assert.equal(noSap.status, 'stale')

console.log(`Landscape: ${SCENARIOS.length} scenarios trace in both environments, ${OBJECTS.length} objects keep their lineage, the stopped app and system cases fail where expected.`)
