// The guided lab p-golive-31: Stores, the till data, the stock files, replenishment and end-of-day money. See
// platform-labs.js for the shape of a lab. The start state is golive-31/start.js (the whole Brightmart without the six
// store apps), the Studio projects are golive-31/studio.js and the behaviour of the stock job is golive-31/pkgs.js.
import { addMonAlert, addRmAlert, advance, appNamed, at, callApi, deployApp, finishDeploys, HOUR, mark, runNow, setSchedule } from '../platform.js'
import { ask, OPS } from '../platform-kit.js'
import { closeTicket, newTicket, playApprovers, requestApproval, startImplement, toReview, whenText } from '../platform-release.js'
import { deploySecrets, secretRows } from '../brightmart-secrets.js'
import { putFile } from '../platform-systems.js'
import { tablesOf, serverOf } from '../platform-db.js'
import { studioDone } from '../studio-kit-lifecycle.js'
import './golive-31/pkgs.js'
import { APIS, DB, OPS_API, POS, PRD, REPL, SBX, SETTLE, SFTP_HOST, SIX, STOCK, STOCK_VARIANT, TAB, VAULT } from './golive-31/names.js'
import { LEAD, SECRET_PLACEHOLDER, sheetOf, sheetText, start31 } from './golive-31/start.js'
import { solveStudio } from './golive-31/studio.js'

const CHANGE_SHORT = 'Stores go-live: six store apps to Production'
const WINDOW_START = at(2, 8)
const WINDOW_END = at(5, 18)
const SETTLED_DAY = '2026-11-03'
const PRD_FILE = 'stock-2026-11-05.csv'

// ---------- what was done ----------
const pkgOf = (name) => (name === STOCK ? STOCK_VARIANT : name)
function deployed(s, name, env) {
  const a = appNamed(s, name, env)
  const jar = s.studio.find((p) => p.name === name)?.jar
  if (a?.status !== 'Running' || a.pkg !== pkgOf(name) || !jar || a.jar !== jar || (APIS.includes(name) && !a.autodiscovery)) return false
  // in Production only the Experience API is public
  if (env === PRD && name !== TAB && APIS.includes(name) && a.publicEndpoint !== false) return false
  const want = sheetOf(s, name, env)
  return Object.entries(want.props).every(([k, v]) => String(a.props[k] ?? '').trim() === String(v)) && want.secrets.every((k) => k in (a.secrets ?? {}) && !(k in a.props)) && (name !== TAB || a.publicEndpoint !== false)
}
function vaulted(s, name, env) {
  const want = sheetOf(s, name, env)
  const rows = secretRows(s, { env, app: name })
  return deployed(s, name, env) && want.secrets.every((k) => rows.some((r) => r.key === k && r.status === 'in sync'))
}
const calledOk = (s, env, app, path) => (s.lastCalls ?? []).some((c) => c.env === env && c.app === app && c.status === 200 && path.test(c.path))
const rowsOf = (s, table) => {
  const server = serverOf(s, DB)
  return server ? (tablesOf(server)[table]?.rows ?? []) : []
}
const fileThere = (s, path) => Boolean(s.systems?.servers?.[SFTP_HOST]?.files?.[path])
const ordered = (s) => Object.values(s.sap?.pos ?? {}).some((p) => p.items?.some((i) => i.matnr === 'H-500'))
const ticket = (s) => (s.release?.tickets ?? []).find((t) => t.short.toLowerCase().includes('stores go-live'))
const stateIs = (s, ...states) => states.includes(ticket(s)?.state)
const schedulesOn = (s, name, env) => Boolean(appNamed(s, name, env)?.schedules?.some((x) => x.enabled))

// what the logs, the API client and the systems showed once is kept, so later traffic or work does not take a tick back
const FACTS = {
  pos: (s) => calledOk(s, SBX, POS, /^\/stores\/S-12\/stock\/H-100/),
  ops: (s) => calledOk(s, SBX, OPS_API, /^\/stores\/S-12\/dashboard/),
  tab: (s) => calledOk(s, SBX, TAB, /^\/stores\/S-12\/dashboard/),
  stock: (s) => fileThere(s, '/archive/stock-2026-11-03.csv') && rowsOf(s, 'dbo.stock').some((r) => r.sku === 'H-100' && r.warehouse === 'DUB-1'),
  repl: (s) => deployed(s, REPL, SBX) && ordered(s),
  settle: (s) => s.settlement?.days?.[SETTLED_DAY]?.status === 'RECONCILED',
  tabPrd: (s) => calledOk(s, PRD, TAB, /^\/stores\/S-12\/dashboard/),
  availPrd: (s) => calledOk(s, PRD, TAB, /^\/availability\//),
  stockPrd: (s) => Boolean(appNamed(s, STOCK, PRD)?.logs.some((l) => l.text.includes(`${PRD_FILE} into dbo.stock`))),
}
function settle(state) {
  const fresh = Object.keys(FACTS).filter((k) => !state.seen[`g31:${k}`] && FACTS[k](state))
  return fresh.reduce((s, k) => mark(s, `g31:${k}`), state)
}
const fact = (k) => (s) => Boolean(s.seen[`g31:${k}`]) || FACTS[k](s)

// ---------- the steps ----------
const SUFFIX = { Sandbox: 'sbx', Production: 'prd' }
const studioStep = (name, extra = '') => ({
  title: `Studio: build ${name} and its MUnit test`,
  how: `Open Anypoint Studio from the console menu and open the project ${name}. Its Task tab says what to build, in order, and ticks each line. ${extra}When all lines are ticked: Run, Run As, MUnit Test must pass. Then Project, Team, Commit and Push, so the pipeline builds the jar.`,
  done: studioDone(name),
})
const secretNames = { [OPS_API]: `${OPS_API}-clientsecret`, [TAB]: `${TAB}-clientsecret`, [STOCK]: `sftp-password and ${STOCK}-stockdb-password`, [REPL]: 'sftp-password', [SETTLE]: `sftp-password and ${SETTLE}-sap-password` }
let sheetState = null
// the deploy sheet only reads the client IDs and the credentials of the environments, so one start state serves every step
const state0 = () => (sheetState ??= start31())
const publicText = (name, env) => {
  if (name === TAB) return 'Keep Public endpoint ticked: the tablets call it. '
  if (!APIS.includes(name)) return 'Untick Public endpoint: nobody calls a job. '
  return env === PRD ? 'Untick Public endpoint: only other apps call it. ' : 'Keep Public endpoint ticked in Sandbox, so you can test it with the API client. '
}
const deployStep = (name, env, note = '') => ({
  title: `Deploy ${name} to ${env}`,
  get how() {
    return `${env === PRD ? 'Switch the environment to Production. ' : 'The environment is Sandbox. '}Runtime Manager, Deploy application. Application name ${name}, Application File: the ${name} jar you built in Studio, 1 replica, 0.1 vCores. ${publicText(name, env)}Add each property below (press Protect on the ones with ${SECRET_PLACEHOLDER}), then Deploy.${note}`
  },
  get code() {
    return sheetText(state0(), name, env)
  },
  done: (s) => deployed(s, name, env),
})
// pos-sys-api runs already (version 2.0.0): the new jar replaces it with a rolling update, its settings stay
const upgradeStep = (env) => ({
  title: `Upgrade pos-sys-api to your 2.1.0 in ${env}`,
  how: `${env === PRD ? 'Switch the environment to Production. ' : 'The environment is Sandbox. '}Runtime Manager, pos-sys-api (the running app). Choose your file pos-sys-api-2.1.0 as Application File. On the Ingress tab ${env === PRD ? 'leave Public endpoint unticked' : 'tick Public endpoint, so you can test it with the API client'}. The properties and the protected values stay as they are (the pipeline set them). Apply changes: a rolling update, the old replica answers until the new one is ready.`,
  done: (s) => vaulted(s, POS, env) && (env === PRD || appNamed(s, POS, env).publicEndpoint !== false),
})

const vaultStep = (name) => ({
  title: `Let the pipeline set the secrets of ${name}`,
  how: `GitHub from the console menu, Secrets pipeline. Environment Sandbox, find ${name} and press Deploy secrets. The run log shows Get ${VAULT}/${secretNames[name]}-${SUFFIX[SBX]}${APIS.includes(name) ? ' and the credentials of the environment (anypoint-platform-clientsecret-sbx)' : ''} with the values hidden, then the restart. An API that was blocked by the placeholder (its log says API Manager answered 401) is free again after it. The row of ${name} now says in sync.`,
  done: (s) => vaulted(s, name, SBX),
})

const STEPS = [
  {
    title: 'Read the mail: what the stores need',
    how: `Open the Inbox (top of the console). ${LEAD} says in plain words what the stores need, which six apps do it and the deploy sheet with every property.`,
    done: (s) => Boolean(s.seen.inbox),
  },
  ask(
    'Why three layers for the stores',
    'The tablet needs the sales of a store. Why does it not read the SQL Server itself, and why are there three apps?',
    [
      'A tablet cannot open a database connection for technical reasons only, so one app would be enough',
      'Three apps make the answer faster, because each one caches the table',
      'Each layer has one job: the System API is the only holder of the database login, the Process API puts data of several systems together, and the Experience API shapes it for the tablet. A change in the database or on the screen then touches one app only, and other apps can use the same System API',
      'The platform does not allow an app with more than one connector',
    ],
    2,
    'API-led connectivity: System APIs own the systems and their credentials, Process APIs own the business logic, Experience APIs own what one channel sees.',
  ),

  // ---------- pos-sys-api ----------
  studioStep(POS, 'pos-sys-api 2.0.0 of the old POS supplier runs today; you rebuild it and ship it as 2.1.0 with the same address and contract. '),
  upgradeStep(SBX),
  {
    title: `Check ${POS} against the database`,
    how: `Open the API client (menu). Application ${POS}, method GET, path /stores/S-12/stock/H-100, Client store-ops-prc-api (a client with a contract; without one the answer is 401), Send. The answer is 200 with onHand. Then Databases, ${DB}, New Query: SELECT * FROM dbo.pos_store_stock WHERE store_id = 'S-12'. The number of H-100 is the same: the app reads the real table.`,
    done: fact('pos'),
  },

  // ---------- store-ops-prc-api ----------
  studioStep(OPS_API, 'It calls pos-sys-api, which you deployed before, and products-sys-api-v1. '),
  deployStep(OPS_API, SBX),
  vaultStep(OPS_API),
  {
    title: 'Check the store dashboard',
    how: `API client: application ${OPS_API}, GET /stores/S-12/dashboard, Client store-tablet-exp-api. 200 with the revenue and the top product. Then Runtime Manager, ${POS}, Logs: the Process API's call arrived there.`,
    done: fact('ops'),
  },

  // ---------- store-tablet-exp-api ----------
  studioStep(TAB, 'The returns flows are already there. '),
  deployStep(TAB, SBX),
  vaultStep(TAB),
  {
    title: 'See what the tablet sees',
    how: `API client: application ${TAB}, GET /stores/S-12/dashboard, Client Store Tablet. 200. This is the whole chain: tablet app, Process API, System API, SQL Server. The revenue is the one in dbo.pos_daily_sales of store S-12.`,
    done: fact('tab'),
  },
  ask(
    'A System API is down',
    'The Products API is down for an hour. What should the tablet show for the dashboard?',
    [
      'The sales without the top product: the Try scope around the product call lets the flow go on, because the product name is extra and the sales are what the staff need',
      'An error page, so that the staff report it to IT quickly',
      'The revenue of yesterday from a copy kept in the tablet app',
      'Nothing: the Process API waits until the Products API is back',
    ],
    0,
    'Decide per call what is required and what is optional. A missing optional part is logged as a warning and left out; a missing required part gives a clear 503.',
  ),

  // ---------- stock-file-poll ----------
  studioStep(STOCK),
  deployStep(STOCK, SBX),
  vaultStep(STOCK),
  {
    title: 'Load the stock file of the supplier',
    how: `Runtime Manager, ${STOCK}, Schedules, stock-file-flow, Run (or wait for the 15 minutes). Then SFTP and FTP: ${SFTP_HOST}, the file stock-2026-11-03.csv has moved from /in to /archive. Then Databases, ${DB}: SELECT * FROM dbo.stock WHERE warehouse = 'DUB-1' shows the lines of the file.`,
    done: fact('stock'),
  },
  ask(
    'Why the move is last',
    'The database is down while the job runs. Why is the file moved to /archive only after all lines are in dbo.stock?',
    [
      'The SFTP server does not allow a move while a database call runs',
      'If the load fails, the file is still in /in and the next run loads it again; moved first, the lines would be lost and nobody would know. The update-or-insert makes loading the same file twice harmless',
      'It is faster, because a move after the load needs no new SFTP session',
      'The archive folder is only for files that failed',
    ],
    1,
    'Move or delete the source only after the work succeeded, and write the load so that doing it twice gives the same result.',
  ),

  // ---------- the nightly jobs ----------
  studioStep(REPL),
  deployStep(REPL, SBX),
  vaultStep(REPL),
  studioStep(SETTLE),
  deployStep(SETTLE, SBX),
  vaultStep(SETTLE),
  {
    title: 'Let the night pass',
    how: 'The replenishment job runs at 02:30 and the settlement job at 04:00. Move the lab clock with +1 hour (top bar) until it is past 04:00 of the next day. The till sales of today are already booked.',
    done: (s) => fact('repl')(s) && fact('settle')(s),
  },
  {
    title: 'Check the order for the coffee',
    how: `Runtime Manager, ${REPL}, Logs: a line says a purchase order for H-500 was sent to Northwind. Partner Manager (menu) shows the 850 that went out and what the supplier answered.`,
    done: (s) => fact('repl')(s) && Boolean(s.seen[`logs:${REPL}`]),
  },
  {
    title: 'Check the money',
    how: `SFTP and FTP: the report tidewater-settlement-${SETTLED_DAY}.csv is now in /archive/settlement. SAP, transaction FB03: the documents PSP fees and Payout to bank. Runtime Manager, ${SETTLE}, Logs: the matched lines and no exceptions.`,
    done: (s) => fact('settle')(s) && Boolean(s.seen['sap:FB03']),
  },
  ask(
    'The job runs twice',
    'Someone presses Run on the settlement job again the same morning. Why must this not post the money twice, and what protects it?',
    [
      'It cannot happen, a scheduled flow cannot be started by hand',
      'SAP refuses every second posting of the same amount',
      'The file was moved to /archive after the posting, so there is nothing left in /in to read; and a day that is already reconciled is archived without posting again',
      'The second run has another correlation ID, so SAP knows it is a copy',
    ],
    2,
    'Idempotency for batch jobs: take the work out of the input once it is done, and remember what was posted.',
  ),

  // ---------- Production ----------
  {
    title: 'Open the change request',
    how: `Change and release from the console menu, Change board, New change. Type Normal, Risk Moderate, Short description "${CHANGE_SHORT}", an Implementation plan (deploy bottom up: System, Process, Experience, then the jobs), a Test plan (tablet dashboard, one stock file, the schedules of the jobs), a Backout plan (stop the new apps; nothing else calls them yet), Planned start ${whenText(WINDOW_START)}, Planned end ${whenText(WINDOW_END)}, Rollback window 60 minutes, Configuration items the six apps. Save.`,
    code: SIX.join(', '),
    done: (s) => Boolean(ticket(s)),
  },
  { title: 'Get the change approved', how: 'On the change, Request approval, then Run the approvers (lab). It becomes Scheduled.', done: (s) => stateIs(s, 'Scheduled', 'Implement', 'Review', 'Closed') },
  { title: 'Start the implementation', how: `The window opens at ${whenText(WINDOW_START)}: move the clock past it, then Start implementation on the change.`, done: (s) => stateIs(s, 'Implement', 'Review', 'Closed') },
  upgradeStep(PRD),
  deployStep(OPS_API, PRD),
  deployStep(TAB, PRD),
  deployStep(STOCK, PRD),
  deployStep(REPL, PRD),
  deployStep(SETTLE, PRD),
  {
    title: 'Set all Production secrets with the pipeline',
    how: 'GitHub, Secrets pipeline, Environment Production, Deploy all applications. The run reads the -prd secrets of the vault, restarts the apps that changed and none is left behind the vault.',
    done: (s) => SIX.every((n) => vaulted(s, n, PRD)),
  },
  {
    title: 'Smoke test the tablet in Production',
    how: `Environment Production. API client, application ${TAB}, Client Store Tablet: GET /stores/S-12/dashboard, then GET /availability/H-100. Both 200.`,
    done: (s) => fact('tabPrd')(s) && fact('availPrd')(s),
  },
  {
    title: 'One poller only: switch the Sandbox schedule off',
    how: `In this lab both environments read the same SFTP folder, so the Sandbox job would take the files of Production. Switch to Sandbox, Runtime Manager, ${STOCK}, Schedules: disable stock-file-flow.`,
    done: (s) => Boolean(appNamed(s, STOCK, SBX)?.schedules.length) && !schedulesOn(s, STOCK, SBX),
  },
  {
    title: 'Load one file in Production',
    how: `SFTP and FTP: connect to ${SFTP_HOST} (user mule_stock, password lab), open the folder /in on the server side. On this computer press New file, name it ${PRD_FILE} with the content sku,warehouse,available and H-100,DUB-1,30, Save, then Upload it into /in. Then switch to Production, Runtime Manager, ${STOCK}, Schedules, Run. The log says the file was loaded into dbo.stock and moved to /archive.`,
    done: fact('stockPrd'),
  },
  {
    title: 'Check that the night jobs are scheduled in Production',
    how: `Production, Runtime Manager, ${REPL} and ${SETTLE}, Schedules: both enabled, cron 02:30 and 04:00 UTC. Open the Schedules tab of each. Their first real run is tonight and the team checks it tomorrow morning.`,
    done: (s) => [REPL, SETTLE].every((n) => deployed(s, n, PRD) && schedulesOn(s, n, PRD)) && Boolean(s.seen[`schedules:${REPL}`] && s.seen[`schedules:${SETTLE}`]),
  },
  {
    title: 'Hypercare: alerts for Production',
    how: `Production. Monitoring, Alerts, Create Alert: Application ${TAB}, Message Error Count above 0 for 1 minute, recipients ${OPS}. Then Runtime Manager, Alerts, +: Deployment failure for All applications, recipients ${OPS}.`,
    done: (s) => s.monAlerts.some((a) => a.enabled && a.env === PRD && a.name_ === TAB && a.metric === 'Message Error Count' && String(a.recipients).includes(OPS)) && s.rmAlerts.some((a) => a.enabled && a.env === PRD && a.condition === 'Deployment failure' && String(a.recipients ?? '').includes(OPS)),
  },
  {
    title: 'Close the change',
    how: 'Change board, the change, Move to Review. Close code Successful, close notes: the six apps live, the smoke test, what is watched tonight. Close change.',
    done: (s) => stateIs(s, 'Closed'),
  },
  ask(
    'The first night',
    'It is the first morning after the go-live. What is the first thing to check for the jobs?',
    [
      'Nothing, a job that was deployed runs by itself',
      'Only the vCores of Runtime Manager',
      'That both ran at their time and did their work: the purchase orders, the settlement report archived and no exceptions, and the logs free of errors, because a job that fails quietly is only noticed when shelves are empty or the books do not match',
      'Redeploy both jobs once to be sure they start fresh',
    ],
    2,
    'A scheduled job has no caller to complain. Check its run and its result, and alert on its failures.',
  ),
]

// ---------- the solved lab ----------
function deploy(state, name, env) {
  const want = sheetOf(state, name, env)
  const p = state.studio.find((x) => x.name === name)
  const running = appNamed(state, name, env)
  const form = { name, pkg: p.pkg, jar: p.jar, replicas: 1, vCores: 0.1, publicEndpoint: name === TAB || (env === SBX && APIS.includes(name)), autodiscovery: p.autodiscovery }
  const settings = running ? { editing: true, target: running.target } : { props: want.props, secrets: Object.fromEntries(want.secrets.map((k) => [k, SECRET_PLACEHOLDER])) }
  const r = deployApp({ ...state, env }, { ...form, ...settings })
  if (r.errors.length) throw new Error(r.errors.join(' '))
  return { ...finishDeploys(r.state), env: state.env }
}
const secretsOf = (state, options) => deploySecrets(state, options).state
const send = (s, env, app, caller, path) => {
  const c = s.clients.find((x) => x.name === caller)
  return settle(callApi(s, { env, app, method: 'GET', path, client: c.name, clientId: c.clientId, clientSecret: c.clientSecret }).state)
}
const SCHEDULE_FLOW = 'stock-file-flow'

function solve(start) {
  let s = mark(start, 'inbox')
  const sandbox = (name) => {
    s = solveStudio(s, name)
    s = deploy(s, name, SBX)
    s = secretsOf(s, { env: SBX, app: name })
  }
  sandbox(POS)
  s = send(s, SBX, POS, OPS_API, '/stores/S-12/stock/H-100')
  sandbox(OPS_API)
  s = send(s, SBX, OPS_API, TAB, '/stores/S-12/dashboard')
  sandbox(TAB)
  s = send(s, SBX, TAB, 'Store Tablet', '/stores/S-12/dashboard')
  sandbox(STOCK)
  s = settle(runNow(s, STOCK, SCHEDULE_FLOW))
  sandbox(REPL)
  sandbox(SETTLE)
  s = settle(advance(s, at(2, 5) - s.clock))
  s = mark(mark(s, `logs:${REPL}`), 'sap:FB03')
  // Production
  const made = newTicket(s, { type: 'Normal', risk: 'Moderate', short: CHANGE_SHORT, impl: 'Deploy bottom up: System, Process, Experience, then the jobs.', test: 'Tablet dashboard, one stock file, the schedules of the jobs.', backout: 'Stop the new apps; nothing else calls them yet.', start: WINDOW_START, end: WINDOW_END, rollbackMinutes: 60, cis: [...SIX] })
  s = playApprovers(requestApproval(made.state, made.id).state).state
  s = advance(s, Math.max(0, WINDOW_START + HOUR - s.clock))
  s = startImplement(s, made.id).state
  for (const name of SIX) s = deploy(s, name, PRD)
  s = secretsOf(s, { env: PRD })
  s = send(s, PRD, TAB, 'Store Tablet', '/stores/S-12/dashboard')
  s = send(s, PRD, TAB, 'Store Tablet', '/availability/H-100')
  s = setSchedule(s, STOCK, SCHEDULE_FLOW, { enabled: false })
  s = putFile(s, SFTP_HOST, `/in/${PRD_FILE}`, 'sku,warehouse,available\nH-100,DUB-1,30\n', { owner: 'mule_stock', who: 'mule_stock' })
  s = { ...runNow({ ...s, env: PRD }, STOCK, SCHEDULE_FLOW), env: SBX }
  s = settle(s)
  s = mark(mark(s, `schedules:${REPL}`), `schedules:${SETTLE}`)
  s = addMonAlert({ ...s, env: PRD }, { title: 'Tablet API errors', resource: 'Application', name_: TAB, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: OPS })
  s = addRmAlert(s, { name: 'Deployment failed', severity: 'Critical', app: 'All', condition: 'Deployment failure', recipients: OPS })
  s = { ...s, env: SBX }
  s = toReview(s, made.id).state
  s = closeTicket(s, made.id, 'Successful', 'The six store apps are live, the tablet and the stock file are proven, the night jobs are watched tomorrow.').state
  return settle(s)
}

const lab = {
  id: 'p-golive-31',
  group: 'Brightmart go-live',
  title: 'Go-live part 21: stores, till data, stock, replenishment and end-of-day money',
  minutes: 150,
  scenario: `Brightmart takes the stores live. The store staff look up stock and sales on a tablet, the suppliers send stock lists as files, running low articles are ordered every night and the card money is matched with SAP every morning. You build the six apps behind this, one by one, in Anypoint Studio with an MUnit test each, deploy them to Sandbox and Production with every secret from Azure Key Vault, and prove each one in a system. ${LEAD} has the plan and the deploy sheet in the Inbox.`,
  start: start31,
  steps: STEPS,
  settle,
  why: 'A go-live of an integration is the same every time. Understand what the business needs, put each job in the right layer (the System API owns the system and its login, the Process API combines, the Experience API serves one channel), keep every secret in a vault and let the pipeline set it, decide for each call what happens when it fails, test with MUnit, deploy to Sandbox and prove it in the real system, then take the same jar to Production under a change with a test and a backout plan. Files and batch jobs move the source only after the work succeeded and can run twice without harm. After the go-live somebody checks the first night.',
  docs: 'https://docs.mulesoft.com/mule-runtime/latest/about-mule-event',
  solve,
  answers: Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask)),
}

export const LABS = [lab]
