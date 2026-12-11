// The steps of go-live part 14 and what each of them reads from the state.
import { appNamed, mark, MINUTE } from '../../platform.js'
import { secretRows } from '../../brightmart-secrets.js'
import { ticketOf } from '../../platform-release.js'
import { ask } from '../../platform-kit.js'
import { fromXml } from '../../../flow/import.js'
import { runSuites } from '../../../studio/munit.js'
import { APPS, B2B, CHANGE, EDI, ORDERS, OWNER, PLACEHOLDER, PO_SYS, PRC, PRD, SBX, SUP, jarOf } from './base.js'

const projectOf = (s, name) => s.studio?.find((p) => p.name === name)

// the MUnit suites of a project, run the way Run As > MUnit Test runs them (kept for the same files)
const RUNS = new WeakMap()
// the design of a file as Studio reads it: a file with no flow (global.xml with only configurations) has an empty design
export const designOf = (files) => (path) => {
  const text = files[path]
  try {
    return /<(flow|sub-flow|error-handler)[\s>]/.test(text) ? fromXml(text, { includeErrorHandlers: true }) : { design: { flows: [] } }
  } catch {
    return { design: null }
  }
}
export function testsPass(files) {
  if (!files) return false
  if (!RUNS.has(files)) {
    let ok = false
    try {
      const suites = runSuites(files, designOf(files))
      const tests = suites.flatMap((x) => x.tests)
      ok = !suites.some((x) => x.error) && tests.some((t) => t.pass === true) && tests.every((t) => t.pass !== false)
    } catch {
      ok = false
    }
    RUNS.set(files, ok)
  }
  return RUNS.get(files)
}

export function deployed(s, env, name) {
  const a = appNamed(s, name, env)
  const want = s.g32?.sheet?.[name]?.[env]
  if (!a || !want || a.status !== 'Running' || a.updateFailed || a.jar !== jarOf(name)) return false
  if (!Object.entries(want.props).every(([k, v]) => String(a.props?.[k] ?? '').trim() === v)) return false
  const rows = secretRows(s, { env, app: name })
  return want.keys.every((k) => rows.some((r) => r.key === k && r.status === 'in sync'))
}

// ---------- what the API client saw, kept as facts (it holds the last 30 calls) ----------
const PO = /^\/purchase-orders\/45\d{8}$/
const answered = (s, env, app, status, method, path) => (s.lastCalls ?? []).some((c) => c.env === env && c.app === app && c.status === status && c.method === method && path.test(c.path))
const FACTS = {
  posys: (s) => answered(s, SBX, PO_SYS, 201, 'POST', /^\/purchase-orders$/),
  edi: (s) => answered(s, SBX, EDI, 201, 'POST', /^\/documents\/850$/),
  prc: (s) => answered(s, SBX, PRC, 201, 'POST', /^\/purchase-orders$/),
  supGet: (s) => answered(s, SBX, SUP, 200, 'GET', PO),
  supAck: (s) => answered(s, SBX, SUP, 201, 'POST', /^\/purchase-orders\/45\d{8}\/acknowledgement$/),
  b2bCatalog: (s) => answered(s, SBX, B2B, 200, 'GET', /^\/catalog\//),
  b2bOrder: (s) => answered(s, SBX, B2B, 200, 'GET', /^\/orders\//),
  orders: (s) => answered(s, SBX, ORDERS, 200, 'GET', /^\/partner-orders\//),
  prdPrc: (s) => answered(s, PRD, PRC, 201, 'POST', /^\/purchase-orders$/),
  prdSup: (s) => answered(s, PRD, SUP, 200, 'GET', PO),
  prdB2b: (s) => answered(s, PRD, B2B, 200, 'GET', /^\/catalog\//),
  prdOrders: (s) => answered(s, PRD, ORDERS, 200, 'GET', /^\/partner-orders\//),
}
const factKey = (k) => `fact:g32:${k}`
const got = (s, k) => Boolean(s.seen?.[factKey(k)]) || FACTS[k](s)
export const settleFacts = (s) => Object.keys(FACTS).reduce((x, k) => (!x.seen[factKey(k)] && FACTS[k](x) ? mark(x, factKey(k)) : x), s)

// ---------- what the systems hold ----------
const side = (s, env, key) => (env === PRD && s.sides?.Production?.[key] ? s.sides.Production[key] : s[key])
const sapOrders = (s, env) => Object.values(side(s, env, 'sap')?.pos ?? {})
const docs = (s, env, type, dir) => Object.values(side(s, env, 'b2b')?.tx ?? {}).filter((t) => t.type === type && t.dir === dir)
const sentFor = (s, env) => sapOrders(s, env).some((p) => docs(s, env, '850', 'out').some((t) => t.ref === p.ebeln))
const confirmed = (s) => sapOrders(s, SBX).some((p) => docs(s, SBX, '855', 'in').some((t) => t.ref === p.ebeln))

// ---------- the Studio and deployment steps of one application ----------
const built = (name, what) => ({
  title: `Studio: build ${name}`,
  how: `${what} Open Anypoint Studio from the console menu, pick the project ${name} in the Task tab, and read the brief there. Build global.xml, ${name}.xml, config.yaml and the MUnit suite until every line of the list is ticked. "How to do it" under a line shows the XML of that part.`,
  done: (s) => Boolean(projectOf(s, name)?.taskDone),
})
const tested = (name) => ({
  title: `Studio: MUnit is green, then Commit and Push ${name}`,
  how: `In Studio, in the project ${name}, choose Run As > MUnit Test. Every test must pass (the MUnit view shows them). Then Team > Commit and Push: the project goes to the GitHub repository and the build makes ${jarOf(name)}.`,
  done: (s) => Boolean(projectOf(s, name)?.jar) && testsPass(projectOf(s, name)?.files),
})
const inSandbox = (name) => ({
  title: `Deploy ${name} to Sandbox`,
  how: `Runtime Manager, environment Sandbox, Deploy application. Application Name ${name}, Application File ${jarOf(name)}, Shared Space, 1 replica. Properties: copy the Sandbox lines of ${name} from the platform sheet in the Inbox. For each protected key of the sheet, Add property, type the key with the value ${PLACEHOLDER} and press Protect. Deploy Application. Then GitHub, Secrets pipeline, environment Sandbox, press Deploy in the row of ${name}: it reads brightmart-kv, sets the real secrets and restarts the app (until then the API cannot answer, because the placeholder is not a real password). Every key must show "in sync" and the app Running.`,
  done: (s) => deployed(s, SBX, name),
})
const part = (name, what, proof) => [built(name, what), tested(name), inSandbox(name), proof]

const poSys = part(PO_SYS, 'The System API over purchasing in SAP. Only this application holds the SAP login.', {
  title: 'Prove it: a purchase order is created in SAP',
  how: `API client (Sandbox): application ${PO_SYS}, client brightmart-process-apps, POST /purchase-orders with {"sku":"H-100","qty":100}. It answers 201 and a PO number that starts with 45. Then SAP (Sandbox), transaction SE37, function module BAPI_PO_GETDETAIL1, PURCHASEORDER = that number, Execute: SAP shows the order you made.`,
  done: (s) => got(s, 'posys') && Boolean(s.seen['sap:SE37']) && sapOrders(s, SBX).length > 0,
})
const edi = part(EDI, 'The System API over the EDI with Northwind Supplies. Only this application talks to Partner Manager.', {
  title: 'Prove it: the 850 reaches Northwind',
  how: `API client (Sandbox): application ${EDI}, client brightmart-process-apps, POST /documents/850 with {"poId":"<the PO number of SAP>","lines":[{"sku":"H-100","qty":100}]}. It answers 201. Then Partner Manager, Activity, Transmissions: an outbound 850 to Northwind Supplies carries your PO number. Open it and look at the raw EDI.`,
  done: (s) => got(s, 'edi') && Boolean(s.seen['b2b:tracking']) && docs(s, SBX, '850', 'out').some((t) => sapOrders(s, SBX).some((p) => p.ebeln === t.ref)),
})
const prc = part(PRC, 'The Process API that buys from a supplier: first the order in SAP, then the 850.', {
  title: 'Prove it: one request makes the order and sends it',
  how: `API client (Sandbox): application ${PRC}, client brightmart-experience-apps, POST /purchase-orders with {"sku":"H-100","qty":240}. It answers 201 with the PO number. Check both systems: SE37 BAPI_PO_GETDETAIL1 in SAP, and Partner Manager, Activity: the 850 of the same number. Then open the logs of ${PRC} in Runtime Manager and find the start and end lines with the same correlation ID.`,
  done: (s) => got(s, 'prc') && sentFor(s, SBX) && sapOrders(s, SBX).some((p) => p.items.some((i) => i.qty === 240)) && Boolean(s.seen[`logs:${PRC}`]),
})
const sup = part(SUP, 'The Experience API for suppliers without EDI. A supplier sees the number and the status, nothing else.', {
  title: 'Prove it: Northwind reads the order and confirms it',
  how: `API client (Sandbox): application ${SUP}, client Northwind Supplies (it has a contract on the SLA tier Silver). GET /purchase-orders/<PO number> answers 200 with poId and status. Then POST /purchase-orders/<PO number>/acknowledgement with {"poId":"<PO number>","status":"AC","lines":[{"sku":"H-100","qty":240}]}. Partner Manager, Activity: the 855 of Northwind for that number.`,
  done: (s) => got(s, 'supGet') && got(s, 'supAck') && confirmed(s),
})
const b2b = part(B2B, 'The Experience API for wholesale customers such as Driftwood Cafes.', {
  title: 'Prove it: Driftwood Cafes reads a product and an order',
  how: `API client (Sandbox): application ${B2B}, client Driftwood Cafes. GET /catalog/H-100 answers 200 with sku, name and price. GET /orders/O-2001 answers 200 with the status. Then change one letter of the client_secret and send GET /catalog/H-100 again: the gateway answers 401, so only a client with a contract gets in.`,
  done: (s) => got(s, 'b2bCatalog') && got(s, 'b2bOrder'),
})
const orders = part(ORDERS, 'A small read only view of an order for partner systems.', {
  title: 'Prove it: a partner sees the status and no personal data',
  how: `API client (Sandbox): application ${ORDERS}, client Driftwood Cafes, GET /partner-orders/O-2001. It answers 200 with orderId, status and trackingId. There is no name and no email address in the answer.`,
  done: (s) => got(s, 'orders'),
})

const released = {
  title: `Release ${PRC} through Git and the pipeline`,
  how: `In a real team nobody deploys by hand after the first time. GitHub, repository ${PRC}: make a branch with a commit message that starts with ${CHANGE}, open a pull request, Approve it as the reviewer and Merge. The release workflow builds the jar, runs MUnit and deploys it to Sandbox with the settings the app has.`,
  done: (s) => (s.github?.repos?.[PRC]?.prs ?? []).some((p) => p.status === 'merged' && p.deploy?.app === PRC && !p.deploy.error),
}

const prodDeploy = (title, names, extra) => ({
  title,
  how: `Runtime Manager, environment Production, Deploy application, for each of ${names.join(', ')}: the same jar, the Production lines of the platform sheet, and each protected key with the value ${PLACEHOLDER}. Then GitHub, Secrets pipeline, environment Production, Deploy in the row of each. ${extra} The change ${CHANGE} (Release, Change board) allows it.`,
  done: (s) => names.every((n) => deployed(s, PRD, n)),
})

const smoke = {
  title: 'Production: one real purchase order, end to end',
  how: `API client (Production): ${PRC}, client brightmart-experience-apps, POST /purchase-orders with {"sku":"H-100","qty":480}. Then SAP (Production), SE37 BAPI_PO_GETDETAIL1, and Partner Manager (Production), Activity: the 850 of the same number left for Northwind.`,
  done: (s) => got(s, 'prdPrc') && sentFor(s, PRD),
}
const smokePartners = {
  title: 'Production: the three partner APIs answer',
  how: `API client (Production). ${SUP} as Northwind Supplies: GET /purchase-orders/<the Production PO number> answers 200. ${B2B} as Driftwood Cafes: GET /catalog/H-100 answers 200. ${ORDERS} as Driftwood Cafes: GET /partner-orders/O-2001 answers 200.`,
  done: (s) => got(s, 'prdSup') && got(s, 'prdB2b') && got(s, 'prdOrders'),
}

const alerted = (s, name) => s.monAlerts.some((x) => x.enabled && x.env === PRD && x.resource === 'Application' && x.name_ === name && x.metric === 'Message Error Count' && String(x.recipients).includes(OWNER))
const alerts = {
  title: 'Hypercare: an alert on the errors of the new APIs',
  how: `Monitoring (Production), Alerts, Create Alert: resource type Application, ${PRC}, metric Message Error Count Above 0, recipient ${OWNER}. A second one for ${SUP}. Without an alert the first person to notice a failure is the supplier.`,
  done: (s) => alerted(s, PRC) && alerted(s, SUP),
}
const watched = {
  title: 'Hypercare: watch Production for 30 minutes',
  how: 'Move the clock 30 minutes (Runtime Manager or the clock of the console). All six applications stay Running in Production and no alert of them is firing.',
  done: (s) => APPS.every((n) => {
    const a = appNamed(s, n, PRD)
    return a?.status === 'Running' && s.clock - a.updated >= 30 * MINUTE
  }) && !s.monAlerts.some((x) => x.env === PRD && APPS.includes(x.name_) && x.state && x.state !== 'OK'),
}

export const closed = (s) => ticketOf(s, CHANGE)?.state === 'Closed'

export const STEPS = [
  {
    title: 'Read the requirement and the platform sheet',
    how: 'Open the Inbox from the menu under Lab tools. Lena Dorsey explains the six applications and why each exists. The second mail is the platform sheet with the settings of every application.',
    done: (s) => Boolean(s.seen?.inbox),
  },
  ask(
    'Who talks to SAP',
    'A buyer places a purchase order. Which application may call SAP?',
    [
      `${SUP}, because the supplier is the one who needs the order`,
      `${PRC}, because it is the one that runs the buying`,
      `Only ${PO_SYS}. The Process API calls it, and the Experience APIs call the Process API`,
      'Any of them, if it has the SAP password',
    ],
    2,
    'The System API holds the SAP login and the BAPI names. A change in SAP then changes one application, and the password lives in one place.',
  ),
  ...poSys,
  ...edi,
  ...prc,
  released,
  ...sup,
  ...b2b,
  ...orders,
  prodDeploy('Production: the two System APIs', [PO_SYS, EDI], 'System APIs go first, because the others call them.'),
  prodDeploy('Production: the Process API and the three Experience APIs', [PRC, SUP, B2B, ORDERS], 'The addresses in the sheet are the internal addresses of Production.'),
  smoke,
  smokePartners,
  alerts,
  watched,
  ask(
    'The same jar everywhere',
    `${PRC} runs the same jar in Sandbox and Production. How does it call the right systems in each?`,
    [
      'The jar has an if for each environment',
      'The addresses and the client credentials are properties of the deployment, and the secrets come from Key Vault through the pipeline',
      'A second jar is built for Production with the Production addresses typed in',
      'Production uses the addresses of config.yaml',
    ],
    1,
    'config.yaml is only for a run on your computer. Runtime Manager holds the values of each environment, so what you tested is what you deploy.',
  ),
  {
    title: 'Close the change with the proofs',
    how: `Release, Change board, ${CHANGE}, Move to Review. Close code Successful. Close notes (at least 60 characters): the six APIs, the purchase order that reached SAP and Northwind, and the alerts. Close change.`,
    done: closed,
  },
]
