// The guided lab p-golive-32: Suppliers, purchasing and partners. See platform-labs.js for the shape of a lab.
//
// It starts from the solved state of part 16 with the six applications of this area not deployed (golive-32/base.js). The
// learner builds each one in Studio (golive-32/projects.js), tests it, deploys it with its secrets from Key Vault, proves it
// in SAP and Partner Manager, and takes all six to Production (golive-32/steps.js).
import { addMonAlert, advance, callApi,deployApp, finishDeploys, jarsOf, mark, MINUTE, saveStudioFiles, markStudioTask } from '../platform.js'
import { commitStudio, createBranch, openPullRequest, approve, merge } from '../github.js'
import { deploySecrets } from '../brightmart-secrets.js'
import { testFunction } from '../platform-sap.js'
import { closeTicket, toReview } from '../platform-release.js'
import { APPS, B2B, CHANGE, EDI, ORDERS, OWNER, PLACEHOLDER, PO_SYS, PRC, PRD, SBX, SUP, baseState, jarOf, lighten } from './golive-32/base.js'
import { MODEL, startStudio } from './golive-32/projects.js'
import { STEPS, settleFacts } from './golive-32/steps.js'

const call = (s, env, app, clientName, method, path, body = '') => {
  const c = clientName && s.clients.find((x) => x.name === clientName)
  const r = callApi({ ...s, env }, { env, app, method, path, body, client: c?.name, clientId: c?.clientId, clientSecret: c?.clientSecret })
  return { state: settleFacts({ ...r.state, env: s.env }), response: r.response }
}

function deployOne(state, env, name) {
  const jar = jarsOf(state).find((j) => j.jar === jarOf(name))
  const want = state.g32.sheet[name][env]
  const r = deployApp({ ...state, env }, { name, ...jar, replicas: 1, vCores: 0.1, props: want.props, secrets: Object.fromEntries(want.keys.map((k) => [k, PLACEHOLDER])) })
  if (r.errors.length) throw new Error(`go-live 32, ${name} ${env}: ${r.errors.join(' ')}`)
  const s = { ...finishDeploys(r.state), env: state.env }
  return deploySecrets(s, { env, app: name }).state
}

const purchaseOrders = (s, env) => Object.keys((env === PRD ? s.sides.Production.sap : s.sap).pos ?? {})
const solveSap = (s, number) => {
  const next = JSON.parse(JSON.stringify(s))
  testFunction(next, 'BAPI_PO_GETDETAIL1', { PURCHASEORDER: number })
  return next
}

const lab = {
  id: 'p-golive-32',
  group: 'Brightmart go-live',
  title: 'Go-live part 22: suppliers, purchasing and partners',
  minutes: 240,
  scenario: `Brightmart buys its stock from suppliers and sells to wholesale customers. Six APIs do this work and none of them is built yet: ${APPS.join(', ')}. You build each one in Anypoint Studio from the specification, with its configuration, error handling, logging and an MUnit test. You deploy it to Sandbox with its secrets from Azure Key Vault, prove it in SAP and Partner Manager, and take all six to Production under an approved change. The Inbox explains what each application does and why.`,
  start() {
    return lighten(startStudio(baseState()))
  },
  steps: STEPS,
  settle: settleFacts,
  why: 'API-led layers keep each job in one place. The two System APIs own the connections to SAP and to Partner Manager, so only they hold those secrets. The Process API owns the order of the steps: create the purchase order in SAP, then send the 850, so a supplier never gets an order that SAP does not have. The Experience APIs give each partner exactly what it may see, behind a contract and a rate limit. The same jar runs in Sandbox and Production, because addresses and client credentials are properties and every secret comes from Key Vault through the pipeline. An MUnit test with the systems mocked proves the logic before any deployment, and a proof in SAP and in Partner Manager shows that the business result is real.',
  docs: 'https://docs.mulesoft.com/runtime-manager/deploying-to-cloudhub',
  solve(start) {
    let s = mark(start, 'inbox')
    const build = (name) => {
      s = commitStudio(markStudioTask(saveStudioFiles(s, name, { ...s.studio.find((p) => p.name === name).files, ...MODEL[name] }), name), name)
      s = deployOne(s, SBX, name)
    }
    const send = (env, app, client, method, path, body) => {
      const r = call(s, env, app, client, method, path, body)
      s = r.state
      return r.response
    }
    const body = (x) => JSON.stringify(x)
    const lines = (qty) => [{ sku: 'H-100', qty }]
    build(PO_SYS)
    const first = JSON.parse(send(SBX, PO_SYS, 'brightmart-process-apps', 'POST', '/purchase-orders', body({ sku: 'H-100', qty: 100 })).body).poId
    s = solveSap(mark(s, 'sap:SE37'), first)
    build(EDI)
    send(SBX, EDI, 'brightmart-process-apps', 'POST', '/documents/850', body({ poId: first, lines: lines(100) }))
    s = mark(s, 'b2b:tracking')
    build(PRC)
    const po = JSON.parse(send(SBX, PRC, 'brightmart-experience-apps', 'POST', '/purchase-orders', body({ sku: 'H-100', qty: 240 })).body).poId
    s = mark(s, `logs:${PRC}`)
    // the release of the Process API through a pull request
    const branch = `${CHANGE}-release-${PRC}`
    s = createBranch(s, PRC, branch, `${CHANGE}: release ${PRC}`)
    s = openPullRequest(s, PRC, { branch, title: `${CHANGE}: release ${PRC}`, body: 'The project and the settings, reviewed.' })
    const id = s.github.repos[PRC].prs.at(-1).id
    s = finishDeploys(merge(approve(s, PRC, id), PRC, id))
    build(SUP)
    send(SBX, SUP, 'Northwind Supplies', 'GET', `/purchase-orders/${po}`)
    send(SBX, SUP, 'Northwind Supplies', 'POST', `/purchase-orders/${po}/acknowledgement`, body({ poId: po, status: 'AC', lines: lines(240) }))
    build(B2B)
    send(SBX, B2B, 'Driftwood Cafes', 'GET', '/catalog/H-100')
    send(SBX, B2B, 'Driftwood Cafes', 'GET', '/orders/O-2001')
    build(ORDERS)
    send(SBX, ORDERS, 'Driftwood Cafes', 'GET', '/partner-orders/O-2001')
    for (const name of APPS) s = deployOne(s, PRD, name)
    const before = purchaseOrders(s, PRD)
    send(PRD, PRC, 'brightmart-experience-apps', 'POST', '/purchase-orders', body({ sku: 'H-100', qty: 480 }))
    const made = purchaseOrders(s, PRD).find((x) => !before.includes(x))
    send(PRD, SUP, 'Northwind Supplies', 'GET', `/purchase-orders/${made}`)
    send(PRD, B2B, 'Driftwood Cafes', 'GET', '/catalog/H-100')
    send(PRD, ORDERS, 'Driftwood Cafes', 'GET', '/partner-orders/O-2001')
    for (const name of [PRC, SUP]) s = { ...addMonAlert({ ...s, env: PRD }, { title: `${name} errors`, resource: 'Application', name_: name, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: OWNER }), env: s.env }
    s = advance(s, 31 * MINUTE)
    s = toReview(s, CHANGE).state
    return lighten(settleFacts(closeTicket(s, CHANGE, 'Successful', 'The six APIs of suppliers, purchasing and partners are live in Production. A purchase order reached SAP and Northwind, the partner APIs answer, alerts are in place.').state))
  },
  answers: Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask)),
}

export const LABS = [lab]
