// The guided lab p-golive-26: Merchandise Hub, from the requirement to Production. See platform-labs.js for the shape of a lab.
//
// It starts from the solved state of part 16 (everything live, built lazily from golive.lab.js). The learner builds the three
// apps of Merchandise Hub in Studio (golive-26/studio.js), deploys them to Sandbox with every secret set by the pipeline from
// Key Vault, proves the three flows, releases a change through Git and goes to Production under an approved change. The apps
// do their work in brightmart-merch-feeds.js; the hub is brightmart-merch.js.
import { addMonAlert, advance, appNamed, deployApp, finishDeploys, mark, MINUTE, setBackend } from '../platform.js'
import { ask, OPS } from '../platform-kit.js'
import { sideView } from '../platform-sides.js'
import { LAYER_PROPERTY } from '../platform-led.js'
import { setVaultAccess } from '../platform-systems.js'
import { testFunction } from '../platform-sap.js'
import { closeTicket, newTicket, playApprovers, requestApproval, startImplement, toReview, whenText } from '../platform-release.js'
import { approve, createBranch, merge, openPullRequest } from '../github.js'
import { approveProposal } from '../brightmart-merch.js'
import { runFeed } from '../brightmart-merch-feeds.js'
import { deploySecrets, secretRows } from '../brightmart-secrets.js'
import { solveProject, studioDone } from '../studio-kit-lifecycle.js'
import { APPS, BAD_SKU, CHANGE_SHORT, DAY0, MASTER_APP, ORDERS_APP, PIPELINE, PRD, propsOf, SALES_APP, SBX, SFTP, sheetOf, start26, VAULT, VENDOR, WINDOW_END, WINDOW_START } from './golive-26/base.js'

const DOCS = 'https://docs.mulesoft.com/'
const inEnv = (s, env) => (env === PRD ? sideView(s, PRD) : s)
const appOf = (s, name, env) => appNamed(s, name, env)
const running = (s, env) => APPS.every((n) => appOf(s, n, env)?.status === 'Running')
const deployed = (s, env) =>
  APPS.every((n) => {
    const a = appOf(s, n, env)
    return a?.pkg === n && Object.entries(propsOf(s, n, env)).every(([k, v]) => k === LAYER_PROPERTY || a.props?.[k] === v)
  })
// every secret of the three apps is the one in Key Vault, and a pipeline run put it there
const fromVault = (s, env) =>
  running(s, env) &&
  APPS.every((n) => {
    const rows = secretRows(s, { env, app: n })
    return rows.length > 0 && rows.every((r) => r.status === 'in sync') && (s.secretRuns ?? []).some((r) => r.restarted.includes(`${env} ${n}`))
  })
// proposals of the hub that became a purchase order with their ID as reference, each exactly once
const ordered = (s, env) => {
  const v = inEnv(s, env)
  const pos = Object.values(v.sap?.pos ?? {})
  return (v.merch?.proposals ?? []).filter((p) => p.status === 'sent' && pos.filter((x) => x.ref === p.id).length === 1).length
}
const fed = (s, env, names) => names.every((f) => inEnv(s, env).merch?.feeds?.[f]?.accepted > 0)
const openRejects = (s, env) => (inEnv(s, env).merch?.rejects ?? []).filter((r) => r.status === 'open')
const merged = (s) => (s.github?.repos?.[ORDERS_APP]?.prs ?? []).some((p) => p.status === 'merged' && p.deploy?.app && !p.deploy.error)
const changeOf = (s) => (s.release?.tickets ?? []).findLast((t) => APPS.every((n) => t.cis?.includes(n)))
const alerted = (s) => APPS.every((n) => s.monAlerts.some((a) => a.enabled && a.env === PRD && a.resource === 'Application' && a.name_ === n && a.metric === 'Message Error Count'))

// what happened for a moment is kept as a fact: the log lines and the files roll over
export function settle(state) {
  const seen = state.g26 ?? {}
  const log = (n, text) => appOf(state, n, SBX)?.logs?.some((l) => l.text.includes(text))
  const now = {
    noDouble: seen.noDouble || log(SALES_APP, 'No sales to send'),
    sapWaited: seen.sapWaited || log(ORDERS_APP, 'SAP does not answer'),
    night: seen.night || Object.keys(state.systems?.servers?.[SFTP[PRD]]?.files ?? {}).some((f) => /\/archive\/merch\/stock_\d{8}0130\d\d\.csv$/.test(f)),
  }
  return Object.keys(now).every((k) => Boolean(now[k]) === Boolean(seen[k])) ? state : { ...state, g26: now }
}

const WHERE_SECRETS = 'GitHub from the console menu, the tab Secrets pipeline'

const STEPS = [
  {
    title: 'Read the requirement',
    how: 'Open the Inbox (the button at the top of the console). Two mails: the requirement of the integration lead in plain words, and the change manager with the text of the change you need later. Note the three apps, the rules and the window.',
    done: (s) => Boolean(s.seen?.inbox),
  },
  ask(
    'Which way the data goes',
    'The requirement names three flows. Which list is right?',
    [
      'Items, sales and stock go from Brightmart to the hub. Approved order proposals come from the hub to SAP as purchase orders',
      'Items come from the hub to SAP. Sales, stock and order proposals go from Brightmart to the hub',
      'Everything goes to the hub, and the planner types the purchase orders into SAP',
      'Everything comes from the hub, because the hub is where planning happens',
    ],
    0,
    'The hub plans with what Brightmart owns (items, sales, stock) and gives back a decision (an approved proposal). SAP stays the owner of purchase orders.',
  ),
  {
    title: 'Key Vault: let the pipeline read the secrets',
    how: `Azure Key Vault from the console menu, ${VAULT}. Look at Secrets: the client secret of each of the three apps for sbx and prd, process-apps-clientsecret and sftp-password are already there. Then Access policies, create one for ${PIPELINE} with the secret permissions Get and List only.`,
    done: (s) => [...(s.systems?.vaults?.[VAULT]?.access?.[PIPELINE] ?? [])].sort().join() === 'get,list',
  },
  {
    title: `Studio: ${MASTER_APP}, items to the hub`,
    how: `Open Anypoint Studio from the console menu. It opens ${MASTER_APP}. Do the task in its Task tab: the flow, the error handling and the MUnit suite. Each line ticks when your project has it, and "How to do it" under a line shows the model answer. Then Project, Team, Commit and Push.`,
    done: studioDone(MASTER_APP),
  },
  {
    title: `Studio: ${SALES_APP}, sales and stock files`,
    how: `In Studio, open the next project, ${SALES_APP}. Task tab: the nightly flow that writes two CSV files on SFTP, with a watermark so no sale goes twice. Then Project, Team, Commit and Push.`,
    done: studioDone(SALES_APP),
  },
  {
    title: `Studio: ${ORDERS_APP}, approved proposals to SAP`,
    how: `In Studio, open the next project, ${ORDERS_APP}. Task tab: the flow that turns each approved proposal into one purchase order, with the proposal ID as the idempotency key, retries and MUnit. Then Project, Team, Commit and Push.`,
    done: studioDone(ORDERS_APP),
  },
  ask(
    'Never two purchase orders',
    `${ORDERS_APP} creates the purchase order and then the app restarts before the hub is told. The proposal is still approved. What stops a second order?`,
    [
      'Nothing is needed, a Scheduler never reads the same record twice',
      'The proposal ID goes with the order as its reference, and a persistent Object Store remembers the IDs already ordered, so the same proposal is found again and not ordered twice',
      'Running the app on one replica only',
      'A longer Scheduler frequency, so the hub has time to update the status',
    ],
    1,
    'Retries and restarts are normal. A business key that travels with the record, and a check of it before the create, makes the second attempt harmless.',
  ),
  {
    title: 'Deploy the three apps to Sandbox',
    how: `Runtime Manager in Sandbox, Deploy application, once for each app: the name of the app, its jar from Commit and Push, 1 replica of 0.1 vCores, and the properties of its block below. Add no secret: nobody types one. The three apps show Failed for now, because a secret is missing. The next step sets it.`,
    get code() {
      return sheetOf({ clients: [] }, SBX)
    },
    done: (s) => deployed(s, SBX),
  },
  {
    title: 'Secrets from Key Vault in Sandbox',
    how: `${WHERE_SECRETS}. Environment Sandbox, type merch in the search box, and press Deploy on the row of each of the three apps. Read the log of the run: each secret is read from ${VAULT}, set as a protected property and the app restarts. The three apps are Running.`,
    done: (s) => fromVault(s, SBX),
  },
  {
    title: 'The items arrive, and one is refused',
    how: 'Move the lab clock 1 minute. Open Merchandise Hub from the console menu, tab Items: the items are there. Tab Interfaces: suppliers, stores and items have accepted records, and under Rejected records one item has a reason. The others went through.',
    done: (s) => Object.keys(s.merch?.items ?? {}).length > 20 && s.merch.rejects.some((r) => r.feed === 'items' && r.key === BAD_SKU),
  },
  {
    title: 'Fix the refused item in SAP',
    how: `The article ${BAD_SKU} has no supplier in the SAP material master. Open SAP from the console menu, transaction SE37, function module Z_MATERIAL_SET_VENDOR, MATERIAL ${BAD_SKU}, VENDOR ${VENDOR}, Execute. Move the lab clock 1 minute: the app sends the changed item by itself and the reject in Merchandise Hub, Interfaces, turns to resent.`,
    done: (s) => Boolean(s.merch?.items?.[BAD_SKU]) && openRejects(s, SBX).length === 0 && s.sap?.materials?.[BAD_SKU]?.vendor === VENDOR,
  },
  {
    title: 'Sales and stock reach the hub',
    how: 'The nightly job runs at 01:30. To test now: Merchandise Hub, Interfaces, Run now on sales, then Run now on stock. SFTP and FTP from the console menu, sftp.brightmart.lab, /archive/merch: the two CSV files. Merchandise Hub, Forecast and orders: the hub has made order proposals from the new stock.',
    done: (s) => fed(s, SBX, ['sales', 'stock']) && s.merch.proposals.length > 0,
  },
  {
    title: 'Prove that no sale goes twice',
    how: `Merchandise Hub, Interfaces, Run now on sales again. Nothing new was sold, so no file is written: Runtime Manager, ${SALES_APP}, Logs says No sales to send.`,
    done: (s) => Boolean(s.g26?.noDouble),
  },
  {
    title: 'Approve a proposal: one purchase order in SAP',
    how: 'Merchandise Hub, Forecast and orders: Approve one proposal. Move the lab clock 1 minute. The proposal is sent and shows a purchase order number. Check it in SAP: SE37, BAPI_PO_GETDETAIL1, PURCHASEORDER that number, Execute: the supplier, the article and the quantity of the proposal, and the proposal ID in COLLECT_NO.',
    done: (s) => ordered(s, SBX) >= 1,
  },
  {
    title: 'SAP is down, and nothing is lost',
    how: `Backends from the console menu: stop erp. In Merchandise Hub approve a second proposal and move the clock 1 minute: it stays approved, Interfaces shows 1 waiting for proposals, and the log of ${ORDERS_APP} says SAP does not answer. Start erp again and move 1 minute: exactly one purchase order for it.`,
    done: (s) => Boolean(s.g26?.sapWaited) && s.backends?.erp?.up !== false && ordered(s, SBX) >= 2,
  },
  {
    title: 'A change goes through Git and the pipeline',
    how: `From now on nobody changes ${ORDERS_APP} by hand. GitHub from the console menu, repository ${ORDERS_APP}: create the branch BM-901-log-line with a commit message that starts BM-901, open a pull request, Approve it as the reviewer and Merge. The Release workflow builds, runs MUnit and deploys to Sandbox. Open Actions: the run passed, and the app is Running with its secrets.`,
    done: (s) => merged(s) && appOf(s, ORDERS_APP, SBX)?.status === 'Running',
  },
  {
    title: 'Open the change and get it approved',
    how: `Change and release, Change board, New change. Type Normal, Risk Moderate, Short description "${CHANGE_SHORT}", the Implementation, Test and Backout plan from the mail of the change manager, Planned start ${whenText(WINDOW_START)}, Planned end ${whenText(WINDOW_END)}, Rollback window 60, Configuration items the three apps. Save, Request approval, Run the approvers (lab), Start implementation.`,
    code: APPS.join(', '),
    done: (s) => ['Implement', 'Review', 'Closed'].includes(changeOf(s)?.state),
  },
  {
    title: 'Deploy the same jars to Production',
    how: 'Runtime Manager, switch to Production. Deploy the three apps with the same jars and the Production values below, again with no secret. They show Failed until the next step.',
    get code() {
      return sheetOf({ clients: [] }, PRD)
    },
    done: (s) => ['Implement', 'Review', 'Closed'].includes(changeOf(s)?.state) && deployed(s, PRD),
  },
  {
    title: 'Secrets from Key Vault in Production',
    how: `${WHERE_SECRETS}. Environment Production, search merch, Deploy on the row of each of the three apps. They are Running, and every value is the one of the prd secret.`,
    done: (s) => fromVault(s, PRD),
  },
  {
    title: 'The items arrive in the Production hub',
    how: 'Move the lab clock 1 minute. Merchandise Hub, choose System of Production at the top. Items and Interfaces: every item is accepted and nothing is rejected.',
    done: (s) => Object.keys(inEnv(s, PRD).merch?.items ?? {}).length > 20 && openRejects(s, PRD).length === 0,
  },
  {
    title: 'Smoke test in Production',
    how: 'Merchandise Hub on the Production side: Interfaces, Run now on sales and on stock. Forecast and orders: Approve one proposal, move the clock 1 minute, and read its purchase order number. SAP, side Production, SE37, BAPI_PO_GETDETAIL1: the order is there.',
    done: (s) => fed(s, PRD, ['sales', 'stock']) && ordered(s, PRD) >= 1,
  },
  {
    title: 'Alerts for the three apps in Production',
    how: `Monitoring, environment Production, Alerts: for each of ${APPS.join(', ')} a basic alert on Application, Message Error Count above 0, severity High, to ${OPS}.`,
    done: alerted,
  },
  {
    title: 'Hypercare: the first night run',
    how: `Press Next job until the lab clock is past 01:30 of tomorrow, so the nightly job runs by itself. SFTP and FTP, ${SFTP[PRD]}, /archive/merch: the stock file of 01:30. Merchandise Hub, Production side, Interfaces: last run of stock at 01:30 and no rejects.`,
    done: (s) => Boolean(s.g26?.night) && openRejects(s, PRD).length === 0,
  },
  ask(
    'If the first week goes wrong',
    'On the second day the hub starts to send odd proposals, and nobody knows why yet. What does the team do first?',
    [
      'Delete the apps and the hub data',
      `Stop ${ORDERS_APP} (the backout of the change), so no purchase order is created from them. Items and sales keep flowing, approved proposals wait in the hub and nothing is lost`,
      'Switch off SAP until the hub team answers',
      'Wait until the end of hypercare and look then',
    ],
    1,
    'Stop the smallest part that does harm. Purchase orders cost money and suppliers act on them, and because the app keeps no queue of its own, what waits in the hub goes out once it starts again.',
  ),
  {
    title: 'Close the change',
    how: 'Change board, your change, Move to Review. Close code Successful. Close notes: what went live, the smoke order, the night run and how hypercare ends (at least 20 characters). Close change.',
    done: (s) => {
      const t = changeOf(s)
      return Boolean(s.g26?.night) && t?.state === 'Closed' && t.closeCode === 'Successful' && String(t.closeNotes ?? '').trim().length >= 20
    },
  },
]

const ANSWERS = Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask))

const lab = {
  id: 'p-golive-26',
  group: 'Brightmart go-live',
  title: 'Go-live part 23: Merchandise Hub, from requirement to Production',
  minutes: 150,
  scenario: `Brightmart is live, and the business has bought Merchandise Hub to plan its buying. You connect it from the first mail to Production: read the requirement, build three Mule apps in Studio with MUnit, deploy them to Sandbox with every secret from Azure Key Vault through the pipeline, prove that items, sales, stock and purchase orders arrive once and only once, release a change through Git, take the apps to Production under an approved change, and watch the first night.`,
  start: start26,
  steps: STEPS,
  settle,
  why: 'An integration starts with plain rules: what flows which way, how often, and what happens when a system is away. Each rule becomes something you can show. A refused record is listed with its reason and does not stop the others. A watermark moves only after the file is written, and a business key travels with each order, so a retry or a restart repeats nothing. Secrets stay in Key Vault and reach the app as protected properties through a pipeline identity that can only read. The same jar goes to Sandbox and to Production with other values, under an approved change with a backout, and the first run that happens by itself is watched before the change is closed.',
  docs: `${DOCS}mule-runtime/latest/secure-configuration-properties`,
  solve(start) {
    let s = mark(start, 'inbox')
    const go = (fn) => {
      s = settle(fn(s))
    }
    const wait = (n = 2) => go((x) => advance(x, n * MINUTE))
    const deploy = (env) => {
      for (const n of APPS) go((x) => ({ ...finishDeploys(deployApp({ ...x, env }, { name: n, pkg: n, jar: `${n}-1.0.0-mule-application.jar`, replicas: 1, vCores: 0.1, props: propsOf(x, n, env), secrets: {} }).state), env: SBX }))
      for (const n of APPS) go((x) => deploySecrets(x, { app: n, env }).state)
    }
    const prd = (x, fn) => sideView(fn(sideView(x, PRD)), PRD)
    const approveNext = (x) => approveProposal(x, x.merch.proposals.find((p) => p.status === 'proposed').id, 'merch.admin').state
    go((x) => setVaultAccess(x, VAULT, PIPELINE, ['get', 'list']))
    for (const n of APPS) go((x) => solveProject(x, n))
    deploy(SBX)
    wait()
    go((x) => testFunction(x, 'Z_MATERIAL_SET_VENDOR', { MATERIAL: BAD_SKU, VENDOR }).state)
    wait()
    for (const f of ['sales', 'stock', 'sales']) go((x) => runFeed(x, f, 'merch.admin').state)
    go(approveNext)
    wait()
    go((x) => setBackend(x, 'erp', { up: false }))
    go(approveNext)
    wait()
    go((x) => setBackend(x, 'erp', { up: true }))
    wait()
    go((x) => createBranch(x, ORDERS_APP, 'BM-901-log-line', 'BM-901: log the proposal ID'))
    go((x) => openPullRequest(x, ORDERS_APP, { branch: 'BM-901-log-line', title: 'BM-901: log the proposal ID', body: 'Reviewed.' }))
    go((x) => approve(x, ORDERS_APP, 1))
    go((x) => finishDeploys(merge(x, ORDERS_APP, 1)))
    const made = newTicket(s, { type: 'Normal', risk: 'Moderate', short: CHANGE_SHORT, impl: 'Deploy the three apps to Production, then the secrets with the pipeline.', test: 'Items, stock, one purchase order and the 01:30 run.', backout: 'Stop the three apps.', start: WINDOW_START, end: WINDOW_END, rollbackMinutes: 60, cis: [...APPS] })
    s = made.state
    go((x) => requestApproval(x, made.id).state)
    go((x) => playApprovers(x).state)
    go((x) => startImplement(x, made.id).state)
    deploy(PRD)
    wait()
    for (const f of ['sales', 'stock']) go((x) => prd(x, (v) => runFeed(v, f, 'merch.admin').state))
    go((x) => prd(x, approveNext))
    wait()
    for (const n of APPS) go((x) => ({ ...addMonAlert({ ...x, env: PRD }, { title: `${n} errors in Production`, resource: 'Application', name_: n, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: OPS }), env: SBX }))
    // past 01:30 of the next day
    go((x) => advance(x, (DAY0 + 1) * 24 * 60 * MINUTE + 100 * MINUTE - x.clock))
    go((x) => toReview(x, made.id).state)
    go((x) => closeTicket(x, made.id, 'Successful', 'The three apps are live, one smoke order in SAP, the 01:30 run happened by itself. Hypercare ends here.').state)
    return s
  },
  answers: ANSWERS,
}

export const LABS = [lab]
