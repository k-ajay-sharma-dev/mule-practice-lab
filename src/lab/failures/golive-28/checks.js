// What the steps of go-live part 10 read from the state.
import { appNamed } from '../../platform.js'
import { secretRows } from '../../brightmart-secrets.js'
import { ticketOf } from '../../platform-release.js'
import { tablesOf } from '../../platform-db.js'
import { fromXml } from '../../../flow/import.js'
import { runSuites } from '../../../studio/munit.js'
import { CHANGE, ENTERPRISE, PRD, PUBLIC, QUEUE, SBX, secretKeys, sheetOf } from './base.js'
import { ORA_DB, ORDERS_TABLE } from './pkgs.js'

const designOf = (files) => (path) => {
  const text = files[path]
  if (!/<(flow|sub-flow|error-handler)[\s>]/.test(text)) return { design: { flows: [] }, error: null }
  try {
    return { design: fromXml(text, { includeErrorHandlers: true }).design, error: null }
  } catch (e) {
    return { design: null, error: e.message }
  }
}
// the tests of a project, run once for each version of its files
const RUNS = new WeakMap()
export function testsPass(files) {
  if (!RUNS.has(files)) {
    const suites = runSuites(files, designOf(files))
    const tests = suites.flatMap((x) => x.tests).filter((t) => !t.ignore)
    RUNS.set(files, tests.length > 0 && suites.every((x) => !x.error) && tests.every((t) => t.pass))
  }
  return RUNS.get(files)
}

const project = (s, name) => s.studio.find((p) => p.name === name)
export const built = (name) => (s) => {
  const p = project(s, name)
  return Boolean(p?.taskDone && p.jar && testsPass(p.files))
}

// deployed from the jar Studio built, with the sheet of the environment and the passwords as protected properties
export function deployedIn(s, name, env) {
  const a = appNamed(s, name, env)
  if (!a || a.status !== 'Running' || a.pkg !== name || a.jar !== `${name}-1.0.0-mule-application.jar`) return false
  if (Object.entries(sheetOf(name, env)).some(([k, v]) => String(a.props?.[k] ?? '').trim() !== v)) return false
  if (secretKeys(name).some((k) => !a.secrets?.[k] || a.props?.[k])) return false
  if (ENTERPRISE.includes(name) && !a.autodiscovery) return false
  return PUBLIC.includes(name) || a.publicEndpoint === false
}
export const deployed = (name, env) => (s) => deployedIn(s, name, env)

// every protected property of these apps holds the current version of its secret in Key Vault
export const fromVault = (names, env) => (s) => {
  const rows = secretRows(s, { env })
  return names.every((n) => deployedIn(s, n, env) && secretKeys(n).every((k) => rows.some((r) => r.app === n && r.key === k && r.status === 'in sync')))
}

// the app answered a request with success, by the events of the gateway
export const answered = (s, name, env, method) => (s.events ?? []).some((e) => e.k === 'in' && e.app === name && e.env === env && e.s < 300 && (!method || String(e.m ?? '').toUpperCase() === method))

export const shopOrder = (s) => (s.shop?.orders ?? []).find((o) => o.channel !== 'mobile')
export const phoneOrder = (s) => (s.shop?.orders ?? []).find((o) => o.channel === 'mobile')

export const newOrders = (s) => (tablesOf(s.databases.servers[ORA_DB])[ORDERS_TABLE]?.rows.length ?? 0) > 1
export const queued = (s) => (s.queues.find((q) => q.name === QUEUE)?.messages.length ?? 0) > 0

export const ticket = (s) => ticketOf(s, CHANGE)
export const approved = (s) => ['Implement', 'Review', 'Closed'].includes(ticket(s)?.state)
export const closed = (s) => ticket(s)?.state === 'Closed' && String(ticket(s).closeNotes ?? '').trim().length >= 60
export { PRD, SBX }
