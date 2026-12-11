// The guided lab p-golive-33: the staff, finance and nightly data apps, built from the requirement to Production. See
// platform-labs.js for the shape of a lab. It starts from the solved state of part 24 and the learner builds three apps that
// nobody calls: hr-identity-sync, orders-nightly-load and customer-export (golive-33/).
import { addMonAlert, advance, appNamed, at, deployApp, finishDeploys, mark, runNow } from '../platform.js'
import { ask, OPS } from '../platform-kit.js'
import { deploySecrets } from '../brightmart-secrets.js'
import { closeTicket, toReview } from '../platform-release.js'
import { afterBusinessProcess } from '../brightmart-staff.js'
import { hireWorker } from '../platform-workday.js'
import { solveProject, studioDone } from '../studio-kit-lifecycle.js'
import { APPS, CHANGE, DAY0, ENV, PRD, PROPS, SALES_DATE, SBX, SECRET_KEYS, startState, TILL_USER } from './golive-33/base.js'
import { EXPORT, EXPORT_FLOW, EXPORT_PKG, HR, HR_FLOW, HR_PKG, LOAD, LOAD_FLOW, LOAD_PKG, SECURITY_TOPIC, TILL_DIR } from './golive-33/pkgs.js'
import { withProjects } from './golive-33/studio.js'
import { alerted, badFileKept, closed, deployed, exported, hireSynced, loaded, nightProved, prdSynced, secretsSet, settleFacts } from './golive-33/checks.js'

const PKG = { [HR]: HR_PKG, [LOAD]: LOAD_PKG, [EXPORT]: EXPORT_PKG }
const jarOf = (name) => `${name}-1.0.0-mule-application.jar`
const propList = (name, env) => Object.entries(PROPS[name][env]).map(([k, v]) => `${k}=${v}`).join(', ')
const secretList = (name) => SECRET_KEYS[name].join(', ')

const studioStep = (name, extra) => ({
  title: `Studio: build ${name} and its MUnit tests`,
  how: `Open Anypoint Studio from the console menu and the project ${name}. The Task tab lists the connections, the flows, the error handling and the tests. ${extra} Then Project, Team, Commit and Push: the pipeline builds ${jarOf(name)}.`,
  done: studioDone(name),
})

const sandboxSteps = (name) => [
  {
    title: `Deploy ${name} to Sandbox`,
    how: `Runtime Manager, environment Sandbox, Deploy application. Name ${name}, Application File ${jarOf(name)}, Shared Space. On the Properties tab add ${propList(name, SBX)}. Then add ${secretList(name)}, each with the value from-key-vault and the Protect button on (this is a placeholder, not a password). Deploy.`,
    done: (s) => deployed(s, name, SBX),
  },
  {
    title: `Let the pipeline set the secrets of ${name}`,
    how: `GitHub, tab Secrets pipeline, environment Sandbox. In the row of ${name} press Deploy. The log shows each secret read from brightmart-kv (value ***) and the restart. The row then says "in sync". Use the button of the row, not Deploy all applications.`,
    done: (s) => secretsSet(s, name, SBX),
  },
]

const productionStep = (name) => ({
  title: `Release ${name} to Production`,
  how: `Runtime Manager, environment Production, Deploy application: Name ${name}, the same file ${jarOf(name)} that you tested. Properties: ${propList(name, PRD)}. Protected, value from-key-vault: ${secretList(name)}. Deploy (the release gate lets it through because ${CHANGE} covers it). Then GitHub, Secrets pipeline, environment Production, Deploy in the row of ${name}.`,
  done: (s) => secretsSet(s, name, PRD),
})

const alertStep = (name) => ({
  title: `Hypercare: alert on errors of ${name}`,
  how: `Monitoring, environment Production, Alerts, Create Alert. Resource type Application, ${name}. Metric Message Error Count, severity High, Above 0 for 1 minute. Recipient ${OPS}. A job that nobody calls fails in silence unless an alert watches it.`,
  done: (s) => alerted(s, name),
})

const STEPS = [
  {
    title: 'Read the two mails',
    how: 'Open the Inbox (the button at the top of the console). Lena explains the three apps and why the business needs them, Priya explains where the passwords are. Nothing about these apps exists yet.',
    done: (s) => Boolean(s.seen?.inbox),
  },
  ask(
    'Which layer, and why no API',
    'The three apps start on a timer, read from one system and write to another. How do you build them in API-led connectivity?',
    [
      'As Experience APIs, because a business user sees the result in the end',
      'As Process applications with a scheduler: they carry out a piece of business work across systems, and nobody calls them, so they need no RAML or listener for the job itself',
      'As System APIs, because each one touches a database or a file',
      'As one application with three flows, so there is only one thing to deploy and watch',
    ],
    1,
    'They hold a business process (who gets access, what Finance sees, what the agency gets) and reach several systems, so they sit in the process layer. A scheduler starts them. One application for all three would mean that a change in the marketing export redeploys the access sync.',
  ),
  studioStep(HR, 'The role comes from the job profile of Workday.'),
  ...sandboxSteps(HR),
  {
    title: 'Prove it: a new hire gets an account',
    how: `Workday, the Sandbox side, Hire Employee: first name Noor, last name Haddad, job profile Sales Associate, any location, today. Workday tells ${HR} at once and the account is there. Then Runtime Manager, ${HR}, Schedules, ${HR_FLOW}, Run (or wait 5 minutes). Check the Logs of ${HR}: one line says that the account of Noor Haddad was created with the role Store associate, and another that the change was published. Then Kafka, cluster ${ENV[SBX].kafka}, topic ${SECURITY_TOPIC}: a staff.access-changed message with her name.`,
    done: hireSynced,
  },
  studioStep(LOAD, 'A broken file must not stop the other stores.'),
  ...sandboxSteps(LOAD),
  {
    title: 'Prove it: the takings reach Finance',
    how: `Look first: SFTP and FTP, ${ENV[SBX].ftp}, folder ${TILL_DIR}: three till files of ${SALES_DATE}, and the file of S-15 is broken. Runtime Manager, ${LOAD}, Schedules, select ${LOAD_FLOW}, Run. Then check: Databases, ${ENV[SBX].sqlServer}, dbo.pos_daily_sales has S-12 (6120.50) and S-14 (2954.20); Snowflake, BRIGHTMART_DW.RAW.ORDERS has two TILL rows; on the FTP server the two good files are in ${TILL_DIR}/done (login of the app: ${TILL_USER}).`,
    done: (s) => loaded(s, SBX),
  },
  {
    title: 'See what happened to the broken file',
    how: `The Logs of ${LOAD} have a WARN line for the file of S-15, and the file is in ${TILL_DIR}/error. The store has to send it again; the other stores were not held up.`,
    done: (s) => loaded(s, SBX) && badFileKept(s),
  },
  studioStep(EXPORT, 'The agency gets three columns and never an empty file.'),
  ...sandboxSteps(EXPORT),
  {
    title: 'Prove it: the file for the agency',
    how: `Runtime Manager, ${EXPORT}, Schedules, ${EXPORT_FLOW}, Run. Then Azure Blob Storage, account ${ENV[SBX].blob}, container customer-exports: a new blob marketing/customers-<date>.csv with the header customer_id,name,country.`,
    done: (s) => exported(s, SBX),
  },
  ask(
    'What goes to Production',
    `All three work in Sandbox. The change ${CHANGE} is approved. What do you release?`,
    [
      'The same jar files that were tested, with the Production properties and the secrets that the pipeline reads from the -prd entries of Key Vault',
      'A new build for Production with the Production hosts and passwords written into config.yaml',
      'The Sandbox applications, with their addresses changed to the Production systems',
      'The jar files with the Sandbox secrets first, and the Production secrets once a week has gone well',
    ],
    0,
    'One build goes through every environment, so what you tested is what runs. Only the properties differ, and the secrets come from the vault of the environment. A new build is an untested build, and a password in the project is a password in Git.',
  ),
  productionStep(HR),
  {
    title: 'Verify the staff sync in Production',
    how: `HR entered one new employee, Nora Lindqvist, in Production Workday. Do not add test people. Runtime Manager, ${HR}, Schedules, ${HR_FLOW}, Run. Read the Logs, and open Kafka, cluster ${ENV[PRD].kafka}, topic ${SECURITY_TOPIC}: the staff.access-changed message names her with the role Store associate.`,
    done: prdSynced,
  },
  productionStep(LOAD),
  {
    title: 'Verify the nightly load in Production',
    how: `Runtime Manager, ${LOAD}, Schedules, ${LOAD_FLOW}, Run. Check dbo.pos_daily_sales on ${ENV[PRD].sqlServer} (S-12 17402.75, S-14 8830.40), BRIGHTMART_DW_PRD.RAW.ORDERS in Snowflake, and the files in ${TILL_DIR}/done on ${ENV[PRD].ftp}.`,
    done: (s) => loaded(s, PRD),
  },
  productionStep(EXPORT),
  {
    title: 'Verify the customer export in Production',
    how: `Run ${EXPORT_FLOW} of ${EXPORT} and open Azure Blob Storage, account ${ENV[PRD].blob}, container customer-exports: the new file under marketing/.`,
    done: (s) => exported(s, PRD),
  },
  ...APPS.map(alertStep),
  {
    title: 'Hypercare: watch the first night',
    how: `Move the clock to after 03:00 of tomorrow (Move the clock, in steps). Then Runtime Manager, Production: ${LOAD} ran by its schedule at 02:00 and ${EXPORT} at 03:00, both successfully, and the alerts stayed quiet.`,
    done: nightProved,
  },
  ask(
    'Hypercare: a till file did not arrive',
    'Tomorrow morning Finance says store S-14 has no figures. The nightly job ran and reports success. Where do you look first?',
    [
      'Redeploy the application, because the job must have lost the file',
      'The FTP server and the log of the run: whether the file of S-14 is in the folder, in done or in error. A run that finds no file is a success for the job, so a missing file needs its own check, such as a count of the stores that were loaded',
      'The SQL Server, and add the row by hand from last week',
      'Anypoint Monitoring: if no alert fired, the data must be there and Finance is wrong',
    ],
    1,
    'An alert on errors says nothing about work that never came. Follow the file from its source, and add a check of what should have arrived, for example a warning when fewer stores are loaded than the company has.',
  ),
  {
    title: `Close the change ${CHANGE}`,
    how: `Change board, ${CHANGE}, Move to Review. Close code Successful. Close notes: what was released, how each app was verified and what watches it (at least 60 characters). Close change.`,
    done: closed,
  },
]

// the moves of the learner, in the order of the steps
function solve(start) {
  let s = mark(start, 'inbox')
  const go = (next) => (s = settleFacts(next))
  for (const name of APPS) go(solveProject(s, name))
  const secretsOf = (name) => Object.fromEntries(SECRET_KEYS[name].map((k) => [k, 'from-key-vault']))
  const release = (name, env) => {
    s = { ...s, env }
    const result = deployApp(s, { name, pkg: PKG[name], jar: jarOf(name), props: { ...PROPS[name][env] }, secrets: secretsOf(name), replicas: 1, vCores: 0.1, target: 'Shared Space' })
    if (result.errors.length) throw new Error(`${name} ${env}: ${result.errors.join(' ')}`)
    go(finishDeploys(result.state))
    go(deploySecrets(s, { env, app: name }).state)
  }
  const run = (name, flow) => {
    if (appNamed(s, name)) go(runNow(s, name, flow))
  }
  release(HR, SBX)
  go(afterBusinessProcess(hireWorker(s, { first: 'Noor', last: 'Haddad', job: 'JP_SALES_ASSOCIATE', loc: 'LOC_PIER_01' })).state)
  run(HR, HR_FLOW)
  release(LOAD, SBX)
  run(LOAD, LOAD_FLOW)
  release(EXPORT, SBX)
  run(EXPORT, EXPORT_FLOW)
  release(HR, PRD)
  run(HR, HR_FLOW)
  release(LOAD, PRD)
  run(LOAD, LOAD_FLOW)
  release(EXPORT, PRD)
  run(EXPORT, EXPORT_FLOW)
  for (const name of APPS) go(addMonAlert(s, { title: `${name} failed in Production`, resource: 'Application', name_: name, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: OPS }))
  go(advance(s, at(DAY0 + 1, 3, 20) - s.clock))
  go(toReview(s, CHANGE).state)
  go(closeTicket(s, CHANGE, 'Successful', 'Released hr-identity-sync, orders-nightly-load and customer-export. Each job ran, its data was checked in the systems, and an alert watches each app.').state)
  return s
}

const lab = {
  id: 'p-golive-33',
  group: 'Brightmart go-live',
  title: 'Go-live part 16: staff, finance and nightly data',
  minutes: 180,
  scenario: `Brightmart takes three small apps live that nobody calls: ${HR} gives staff their access from Workday every 5 minutes, ${LOAD} books the takings of the stores for Finance every night, and ${EXPORT} writes the customer list for the marketing agency every night. None of them is built. You read the requirement, build each one in Studio with its tests, release it through Sandbox to Production with the secrets from Key Vault, check the result in the systems themselves and watch the first night.`,
  start() {
    return withProjects(startState())
  },
  steps: STEPS,
  settle: settleFacts,
  why: 'A scheduled app has no caller who complains, so it has to prove itself: a log line for each thing it did, an error handler that says what failed, an alert on its errors and a check of what should have arrived. It must be safe to run twice (look before you insert, move the file when it is done), one bad record must not stop the rest, and an empty result must not overwrite a good file. The same build goes from Sandbox to Production, with the properties of the environment and the secrets set by the pipeline from Key Vault.',
  docs: 'https://docs.mulesoft.com/mule-runtime/latest/scheduler-concept',
  solve,
}

export const LABS = [{ ...lab, answers: Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask)) }]
