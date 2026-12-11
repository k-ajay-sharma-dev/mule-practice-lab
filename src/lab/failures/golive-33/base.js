// Go-live of the staff, finance and nightly data apps (part 24): the names, the values and the start state. The start is
// the solved state of part 16 (the whole estate is live) with the three apps still to build: their folders on the FTP
// servers, the Production database and data warehouse, the secrets that the owners stored in Key Vault, one hire in
// Production Workday, the approved change of the release and the requirement mails.
import { at } from '../../platform.js'
import { OPS } from '../../platform-kit.js'
import { newTicketData } from '../../platform-release.js'
import { sideView } from '../../platform-sides.js'
import { createTopic } from '../../platform-kafka.js'
import { MULE_ETL_KEY, publicKeyOf, runWorksheet } from '../../platform-snowflake.js'
import { addVersion, PIPELINE, secretNameFor } from '../../brightmart-secrets.js'
import { HCM_ISU, hireWorker } from '../../platform-workday.js'
import { part16, thin } from '../golive-23/base.js'
import { EXPORT, HR, LOAD, SECURITY_TOPIC, TILL_DIR } from './pkgs.js'

export const PRD = 'Production'
export const SBX = 'Sandbox'
export const DAY0 = 24
export const CHANGE = 'CHG0041633'
export const SALES_DATE = '2026-11-25'
export const APPS = [HR, LOAD, EXPORT]
export const TILL_USER = 'mule_nightly'
export const KAFKA_USER = 'svc-staff-sync'

// what differs between the two environments
export const ENV = {
  [SBX]: {
    ftp: 'ftp.legacy.brightmart.lab',
    sqlHost: 'sql.brightmart.lab',
    sqlServer: 'brightmart-sql',
    sfDb: 'BRIGHTMART_DW',
    blob: 'brightmartexports',
    kafka: 'brightmart-events',
  },
  [PRD]: {
    ftp: 'ftp-prd.brightmart.lab',
    sqlHost: 'sql-prd.brightmart.lab',
    sqlServer: 'brightmart-sql-prd',
    sfDb: 'BRIGHTMART_DW_PRD',
    blob: 'brightmartexportsprd',
    kafka: 'brightmart-events-prd',
  },
}

export const PROPS = {
  [HR]: {
    [SBX]: { 'workday.host': 'wd5-impl-services1.workday.lab', 'workday.tenant': 'brightmart1', 'workday.username': HCM_ISU.user, 'raas.owner': HCM_ISU.owner, 'raas.report': 'INT_Worker_Events', 'kafka.cluster': ENV[SBX].kafka, 'kafka.user': 'svc-staff-sync' },
    [PRD]: { 'workday.host': 'wd5-services1.workday.lab', 'workday.tenant': 'brightmart', 'workday.username': HCM_ISU.user, 'raas.owner': HCM_ISU.owner, 'raas.report': 'INT_Worker_Events', 'kafka.cluster': ENV[PRD].kafka, 'kafka.user': 'svc-staff-sync' },
  },
  [LOAD]: {
    [SBX]: { 'ftp.host': ENV[SBX].ftp, 'ftp.user': TILL_USER, 'db.host': ENV[SBX].sqlHost, 'db.user': 'mule_etl', 'snowflake.account': 'brightmart-dw', 'snowflake.user': 'MULE_ETL', 'snowflake.role': 'LOADER', 'snowflake.warehouse': 'LOAD_WH', 'snowflake.database': ENV[SBX].sfDb },
    [PRD]: { 'ftp.host': ENV[PRD].ftp, 'ftp.user': TILL_USER, 'db.host': ENV[PRD].sqlHost, 'db.user': 'mule_etl', 'snowflake.account': 'brightmart-dw', 'snowflake.user': 'MULE_ETL_PRD', 'snowflake.role': 'LOADER_PRD', 'snowflake.warehouse': 'LOAD_PRD_WH', 'snowflake.database': ENV[PRD].sfDb },
  },
  [EXPORT]: {
    [SBX]: { 'db.host': ENV[SBX].sqlHost, 'reports.db.user': 'mule_reports', 'blob.account': ENV[SBX].blob, 'blob.container': 'customer-exports' },
    [PRD]: { 'db.host': ENV[PRD].sqlHost, 'reports.db.user': 'mule_reports', 'blob.account': ENV[PRD].blob, 'blob.container': 'customer-exports' },
  },
}
export const SECRET_KEYS = { [HR]: ['workday.password', 'kafka.password'], [LOAD]: ['till.ftp.password', 'etl.db.password', 'snowflake.privateKey'], [EXPORT]: ['reports.db.password', 'blob.sas.token'] }

// the values the owners of the credentials stored in Key Vault. Nobody in the lab types them.
const PRD_ETL_KEY = 'lab-only-private-key-mule-etl-prd'
const VALUES = {
  [SBX]: { 'workday.password': HCM_ISU.password, 'kafka.password': 'staff-sbx-lab-26', 'till.ftp.password': 'Till-Lab-Pull-26', 'etl.db.password': 'Etl-Lab-2026', 'snowflake.privateKey': MULE_ETL_KEY, 'reports.db.password': 'Reports-Lab-2026' },
  [PRD]: { 'workday.password': HCM_ISU.password, 'kafka.password': 'staff-prd-lab-26', 'till.ftp.password': 'Till-Prd-Pull-26', 'etl.db.password': 'Etl-Prd-2026', 'snowflake.privateKey': PRD_ETL_KEY, 'reports.db.password': 'Reports-Prd-2026' },
}

const saved = (s) => JSON.parse(JSON.stringify(s))
const cut = (list, n) => (Array.isArray(list) ? list.slice(-n) : list)

// the landscape as it runs: the logs, events and calls of the go-live go, the configuration and the data stay
function trim(state) {
  const s = saved(state)
  s.seen = {}
  s.lastCalls = []
  s.events = []
  s.links = {}
  s.mail = []
  s.traffic = []
  for (const a of s.apps) {
    a.logs = []
    delete a.history
    for (const x of a.schedules ?? []) x.enabled = false
  }
  thin(s, 1)
  if (s.access) s.access.audit = cut(s.access.audit, 2)
  if (s.observability?.splunk) {
    s.observability.splunk.events = []
    s.observability.splunk.internal = []
    s.observability.splunk.hec = []
  }
  if (s.observability) s.observability.traces = []
  return s
}

// the folder of the stores' till files on one FTP server, and the login of the nightly job that may only use it
function tillFolder(server, password, files, now) {
  server.users[TILL_USER] = { password, home: '/export', readDirs: [TILL_DIR], writeDirs: [TILL_DIR] }
  for (const d of [TILL_DIR, `${TILL_DIR}/done`, `${TILL_DIR}/error`]) if (!server.dirs.includes(d)) server.dirs.push(d)
  for (const [name, content] of Object.entries(files)) server.files[`${TILL_DIR}/${name}`] = { size: content.length, t: now - 5 * 3600000, content, owner: 'store_tills', mode: '-rw-rw-r--' }
}
const tillFile = (store, line) => [`sales_${store}_${SALES_DATE}.txt`, `${line}\n`]
const FILES = {
  [SBX]: Object.fromEntries([tillFile('S-12', `S-12|${SALES_DATE}|340|6120.50`), tillFile('S-14', `S-14|${SALES_DATE}|198|2954.20`), tillFile('S-15', `S-15|${SALES_DATE}|no sales file|0`)]),
  [PRD]: Object.fromEntries([tillFile('S-12', `S-12|${SALES_DATE}|911|17402.75`), tillFile('S-14', `S-14|${SALES_DATE}|507|8830.40`)]),
}

const SNOW_PRD = [
  'USE ROLE ACCOUNTADMIN',
  'CREATE SCHEMA IF NOT EXISTS BRIGHTMART_DW_PRD.RAW',
  'CREATE TABLE IF NOT EXISTS BRIGHTMART_DW_PRD.RAW.ORDERS (ORDER_ID NUMBER(10,0), ORDER_DATE DATE, CUSTOMER_ID VARCHAR(20), STORE VARCHAR(10), AMOUNT NUMBER(10,2))',
  'CREATE WAREHOUSE IF NOT EXISTS LOAD_PRD_WH WAREHOUSE_SIZE = XSMALL AUTO_SUSPEND = 60 AUTO_RESUME = TRUE INITIALLY_SUSPENDED = TRUE',
  'CREATE ROLE IF NOT EXISTS LOADER_PRD',
  'GRANT USAGE ON WAREHOUSE LOAD_PRD_WH TO ROLE LOADER_PRD',
  'GRANT USAGE ON DATABASE BRIGHTMART_DW_PRD TO ROLE LOADER_PRD',
  'GRANT USAGE ON SCHEMA BRIGHTMART_DW_PRD.RAW TO ROLE LOADER_PRD',
  'GRANT SELECT, INSERT ON TABLE BRIGHTMART_DW_PRD.RAW.ORDERS TO ROLE LOADER_PRD',
  `CREATE USER IF NOT EXISTS MULE_ETL_PRD TYPE = SERVICE DEFAULT_ROLE = LOADER_PRD DEFAULT_WAREHOUSE = LOAD_PRD_WH DEFAULT_NAMESPACE = 'BRIGHTMART_DW_PRD.RAW' RSA_PUBLIC_KEY = '${publicKeyOf(PRD_ETL_KEY)}'`,
  'GRANT ROLE LOADER_PRD TO USER MULE_ETL_PRD',
].join(';\n')

// the login of the nightly load on SQL Server, as the DBAs made it
function etlLogin(server, password) {
  const login = server.logins.find((l) => l.name === 'mule_etl')
  if (login) Object.assign(login, { password, disabled: false })
  else server.logins.push({ name: 'mule_etl', type: 'SQL login', password, disabled: false, defaultDb: 'BrightmartOrders', policy: true, failed: 0 })
  if (!server.users.some((u) => u.name === 'mule_etl')) server.users.push({ name: 'mule_etl', login: 'mule_etl', schema: 'dbo', roles: ['db_datareader', 'db_datawriter'] })
}

// the user of the staff sync on a Kafka cluster, allowed to write the security topic only
function kafkaUser(cluster, password) {
  cluster.scram[KAFKA_USER] = password
  cluster.acls.push({ principal: `User:${KAFKA_USER}`, resource: 'TOPIC', name: SECURITY_TOPIC, pattern: 'LITERAL', operation: 'WRITE', permission: 'ALLOW', host: '*' })
}

// the Production SQL Server: the same tables as Sandbox, its own host and its own passwords
function productionSql(s) {
  const prd = saved(s.databases.servers[ENV[SBX].sqlServer])
  prd.host = ENV[PRD].sqlHost
  if (prd.name) prd.name = ENV[PRD].sqlServer
  for (const l of prd.logins) {
    if (l.name === 'mule_reports') l.password = VALUES[PRD]['reports.db.password']
    if (l.name === 'mule_orders') l.password = 'Orders-Prd-2026'
  }
  etlLogin(prd, VALUES[PRD]['etl.db.password'])
  prd.pools = {}
  prd.sessions = (prd.sessions ?? []).filter((x) => x.kind !== 'app')
  s.databases.servers[ENV[PRD].sqlServer] = prd
}

function vaultSecrets(s) {
  const v = s.systems.vaults['brightmart-kv']
  v.access[PIPELINE] = ['get', 'list']
  const sas = (account) => s.systems.storage[account].sas.find((x) => x.box === 'customer-exports').token
  let next = s
  const put = (app, key, env, value) => {
    const name = secretNameFor(app, key, env)
    if (!next.systems.vaults['brightmart-kv'].secrets[name]) next = addVersion(next, name, value, { contentType: /password/i.test(key) ? 'password' : /key/i.test(key) ? 'private key' : 'SAS token' })
  }
  for (const env of [SBX, PRD]) for (const app of APPS) for (const key of SECRET_KEYS[app]) put(app, key, env, key === 'blob.sas.token' ? sas(ENV[env].blob) : VALUES[env][key])
  return next
}

const mails = (now) => {
  const m = (minutes, subject, body, source = 'Lena Dorsey') => ({ t: now - minutes * 60000, to: OPS, source, subject, body })
  return [
    m(
      90,
      'Go-live: three small apps that run by themselves',
      [
        'Good morning. This release has three apps. Nobody calls them: each one starts on a timer, does one job and writes down what it did. They are not built yet. You build them.',
        `1. ${HR} (every 5 minutes). Today HR makes a Workday entry and then somebody mails IT to create the account. Leavers keep their access for days. The app reads what happened in Workday (hire, new job, termination), works out the Brightmart role from the job profile and tells the sign-in what to change. It publishes each change on the Kafka topic ${SECURITY_TOPIC} for the security team.`,
        `2. ${LOAD} (every night at 02:00). Each store closes its till and puts one line into a file on the FTP server: store|date|receipts|takings. Finance wants the figures in the SQL database (table dbo.pos_daily_sales) and in Snowflake (RAW.ORDERS) every morning. A file that cannot be read must not stop the others: it goes to the error folder.`,
        `3. ${EXPORT} (every night at 03:00). The marketing agency gets the customer list (number, name, country) as a CSV file in Blob Storage, container customer-exports, folder marketing. Last year an export wrote an empty file when the database was slow: never write a file with no customers.`,
        'How we release: build and unit test in Studio, deploy to Sandbox, let the pipeline set the passwords from Key Vault, prove it, then the same file to Production under change ' + CHANGE + '.',
        'Lena',
      ].join('\n\n'),
    ),
    m(
      60,
      'Passwords are in Key Vault, please do not ask for them',
      [
        'Morning. The owners of the credentials stored every password, key and token of the three apps in brightmart-kv, for Sandbox (-sbx) and Production (-prd). The pipeline "Deploy secrets from Key Vault" (GitHub, Secrets pipeline) puts them into the app.',
        'In Runtime Manager give each protected property the placeholder value from-key-vault, press Protect, and then run the pipeline for that one application with the Deploy button of its row. Do not use "Deploy all applications": other apps are not part of this release.',
        'Production Workday already holds one new hire, entered by HR for the go-live check. Do not enter test people in Production.',
        'Priya',
      ].join('\n\n'),
      'Priya Raman',
    ),
  ]
}

let START = null
function build() {
  let s = trim(part16())
  s.env = SBX
  s.clock = at(DAY0, 9)
  s.identity = { syncApp: true }
  s.jars = (s.jars ?? []).filter((j) => !APPS.includes(typeof j === 'string' ? j : j.pkg))
  tillFolder(s.systems.servers[ENV[SBX].ftp], VALUES[SBX]['till.ftp.password'], FILES[SBX], s.clock)
  tillFolder(s.systems.servers[ENV[PRD].ftp], VALUES[PRD]['till.ftp.password'], FILES[PRD], s.clock)
  etlLogin(s.databases.servers[ENV[SBX].sqlServer], VALUES[SBX]['etl.db.password'])
  productionSql(s)
  const made = runWorksheet(s, SNOW_PRD)
  s = made.state
  s.snowflake.queries = cut(s.snowflake.queries, 2)
  for (const cluster of [ENV[SBX].kafka, ENV[PRD].kafka]) if (!s.kafka.clusters[cluster].topics[SECURITY_TOPIC]) s = createTopic(s, cluster, { name: SECURITY_TOPIC, partitions: 3, replicationFactor: 3 }).state
  for (const env of [SBX, PRD]) kafkaUser(s.kafka.clusters[ENV[env].kafka], VALUES[env]['kafka.password'])
  s = vaultSecrets(s)
  // HR entered one new employee in Production Workday for the go-live check
  const view = sideView(s, PRD)
  const hired = hireWorker(view, { first: 'Nora', last: 'Lindqvist', job: 'JP_SALES_ASSOCIATE', loc: 'LOC_PIER_01', hireDate: '2026-11-23' })
  s = sideView(hired.state, PRD)
  const ticket = newTicketData(41633, {
    type: 'Normal',
    short: `Release of ${APPS.join(', ')} to Production`,
    risk: 'Moderate',
    impl: 'Deploy the files tested in Sandbox, set the secrets with the pipeline from Key Vault, run each job once and check the data.',
    test: 'Each job runs, its rows, files and messages are in the Production systems, and an alert watches each app.',
    backout: 'Stop the app in Runtime Manager. The jobs only add data, and the stores keep their till files.',
    start: at(DAY0, 0),
    end: at(DAY0 + 6, 23),
    rollbackMinutes: 15,
    cis: APPS,
    state: 'Implement',
    opened: at(DAY0 - 1, 11),
  })
  ticket.approvals = ticket.approvals.map((x) => ({ ...x, state: 'Approved', t: at(DAY0 - 1, 16), comment: 'Approved for the release window.' }))
  s.release.tickets = [...s.release.tickets, ticket]
  s.release.gate = true
  s.mail = mails(s.clock)
  // who works for Brightmart before the learner does anything
  s.g33 = { workers: Object.keys(s.workday.workers) }
  s.seen = {}
  s.lastCalls = []
  return s
}

export const startState = () => saved((START ??= build()))
