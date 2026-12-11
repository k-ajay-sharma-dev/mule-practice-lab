// Production failures of the files, the mail, the vault and the logs (go-live part 28): the names every chapter shares and
// the start state.
//
// The start is the solved state of part 24 (everything live in Production). On top of it one bad Tuesday morning is put in
// place with the engine's own functions: files that arrive over SFTP and FTP, Azure Files and Blob, the mail server, Key
// Vault, Splunk and the schedules. It reads golive-18/base.js (editApp and lighten) and changes nothing there.
import { advance, appNamed, at, MINUTE, setSchedule } from '../../platform.js'
import { call, change, OPS } from '../../platform-kit.js'
import { newTicketData } from '../../platform-release.js'
import { attachment, MB } from '../../platform-mailserver.js'
import { createSas, finishWrite, putFile, putLocal, setServerSettings, setServerUser, setVaultAccess } from '../../platform-systems.js'
import { log4jTemplate, setToken } from '../../platform-observability.js'
import { editApp, lighten as lightenBase } from '../golive-18/base.js'

export const PRD = 'Production'
export const DAY0 = 22
export const CHANGE = 'CHG0041292'
export const GATE_APPS = ['stock-files-sys-api', 'pos-export-sys-api', 'scanner-files-sys-api', 'customer-export-sys-api', 'order-history-sys-api', 'order-mail-sys-api', 'notifications-sys-api', 'web-shop-exp-api', 'orders-prc-api', 'stock-dw-sys-api']

// SFTP: the stock file of Brightline Supply
export const SFTP_APP = 'stock-files-sys-api'
export const SFTP_HOST = 'sftp-prd.brightmart.lab'
export const SFTP_USER = 'mule_brightline'
export const SUPPLIER_USER = 'brightline_upload'
export const SUPPLIER_KEY = 'brightline-upload.pem'
export const STOCK_NAME = 'stock-brightline-20261124.csv'
export const IN_DIR = '/partners/brightline/in'
export const ARCHIVE = '/partners/brightline/archive'
export const ERROR_DIR = '/partners/brightline/error'
export const STOCK_ROWS = 8
export const STOCK_PARTIAL_ROWS = 3
export const STOCK_TEXT = `sku,warehouse,available\n${['H-100,DUB-1,412', 'H-130,DUB-1,96', 'H-200,DUB-1,158', 'H-250,DUB-2,40', 'H-300,DUB-2,77', 'H-410,ROT-2,215', 'H-520,ROT-2,0', 'H-610,ROT-2,330'].join('\n')}\n`
// FTP: the sales zips of the POS
export const POS_APP = 'pos-export-sys-api'
export const FTP_HOST = 'ftp-prd.brightmart.lab'
export const POS_VENDOR = 'legacy_pos'
export const POS_ZIPS = [
  ['pos-sales-prd-20261124-0500.zip', 38400],
  ['pos-sales-prd-20261124-0600.zip', 41984],
]
// Azure Files: the scanners of the warehouse
export const SCAN_APP = 'scanner-files-sys-api'
export const FILES_ACCOUNT = 'brightmartwarehouseprd'
export const SHARE = 'scanner-files'
export const SHARE_TARGET = `share:${FILES_ACCOUNT}/${SHARE}`
export const BAD_SCAN = 'scan-DUB1-HS07-0625.csv'
export const GOOD_SCAN = 'scan-DUB1-HS03-0626.csv'
export const BAD_LINE = 'C-07-02,H-300,n/a'
// Azure Blob and Key Vault
export const EXPORT_APP = 'customer-export-sys-api'
export const BLOB_ACCOUNT = 'brightmartexportsprd'
export const CONTAINER = 'customer-exports'
export const VAULT = 'brightmart-kv-prd'
export const SAS_SECRET = 'customer-export-sas'
export const EXPORT_FLOW = 'customer-export-flow'
export const EXPORT_CRON = '0 0 2 * * ?'
export const WRONG_TZ = 'America/New_York'
export const HISTORY_APP = 'order-history-sys-api'
export const DB_SECRET = 'order-history-db-password'
export const OLD_VERSION = 'a41c2e9b7d0f4a63b8e15c2d9f70a3b6'
// mail
export const MAIL_APP = 'order-mail-sys-api'
export const BOX = 'orders@brightmart.example'
export const CUSTOMER = 'mara.quinn@mail.example'
export const BIG_MAIL = 'return-photos-O-7640.zip'
export const MAXIN_NEW = 30
// Splunk and logging
export const LOGGED = ['web-shop-exp-api', 'orders-prc-api', 'notifications-sys-api']
export const NOTIFY = 'notifications-sys-api'
export const HEC_TOKEN = 'mule-golive-prd'
export const HEC_OLD = 'hbr-hec-80ca-mule-g'
export const HEC_NEW = 'hbr-hec-c417-mule-g'
export const SPLUNK_INDEX = 'mule'
// the schedule that someone paused
export const DW_APP = 'stock-dw-sys-api'
export const DW_FLOW = 'stock-snapshot-flow'
export const WEB = 'web-shop-exp-api'
export const WEB_CLIENT = 'Brightmart Web Shop'
export const ORDER_BODY = JSON.stringify({ orderId: 'O-7751', cartId: 'K-60', customerId: 'C-7', payment: 'card', lines: [{ sku: 'H-100', qty: 1 }] })
export const CONFIRM_BODY = JSON.stringify({ email: CUSTOMER, name: 'Mara' })
// the log4j2.xml of the release of 05:10: a copy of the sample file, with another index
export const BAD_LOG4J = log4jTemplate({ index: 'main' })
export const GOOD_LOG4J = log4jTemplate({ index: SPLUNK_INDEX })

export const prd = (s, name) => appNamed(s, name, PRD)

const saved = (s) => JSON.parse(JSON.stringify(s))
const cut = (list, n) => (Array.isArray(list) ? list.slice(-n) : list)
const each = (obj, fn) => Object.values(obj ?? {}).forEach(fn)

// the next morning: logs, events and calls of the go-live go, configuration and system state stay
function trim(state) {
  const s = saved(state)
  s.seen = {}
  s.lastCalls = []
  s.events = []
  s.links = {}
  s.mail = cut(s.mail, 1)
  for (const a of s.apps) {
    a.logs = []
    delete a.history
  }
  if (s.mailServer) s.mailServer.log = cut(s.mailServer.log, 3)
  each(s.systems?.servers, (x) => (x.log = cut(x.log, 4)))
  each(s.systems?.storage, (x) => (x.log = cut(x.log, 2)))
  each(s.systems?.vaults, (x) => (x.log = cut(x.log, 2)))
  if (s.systems) s.systems.transfers = cut(s.systems.transfers, 2)
  each(s.serviceBus?.namespaces, (x) => (x.requests = cut(x.requests, 2)))
  if (s.snowflake) for (const k of ['queries', 'logins']) s.snowflake[k] = cut(s.snowflake[k], 2)
  each(s.databases?.servers, (x) => (x.errorlog = cut(x.errorlog, 3)))
  each(s.salesforce?.orgs, (o) => {
    o.apiLog = cut(o.apiLog, 3)
    o.loginHistory = cut(o.loginHistory, 3)
  })
  if (s.sap) for (const k of ['gwlog', 'calls', 'requests']) s.sap[k] = cut(s.sap[k], 2)
  if (s.access) s.access.audit = cut(s.access.audit, 2)
  if (s.observability?.splunk) s.observability.splunk.events = []
  if (s.observability) s.observability.traces = []
  for (const k of ['tokenLog', 'audit']) if (s.epic?.[k]) s.epic[k] = cut(s.epic[k], 2)
  for (const k of ['audit', 'tx', 'syslog']) if (s.servicenow?.[k]) s.servicenow[k] = cut(s.servicenow[k], 2)
  if (s.b2b) s.b2b.tx = cut(s.b2b.tx, 2)
  if (s.aws) s.aws.trail = cut(s.aws.trail, 2)
  if (s.hl7) s.hl7.log = cut(s.hl7.log, 2)
  if (s.workday) s.workday.log = cut(s.workday.log, 2)
  if (s.msgraph) s.msgraph.log = cut(s.msgraph.log, 2)
  return s
}

// a change made before the morning, when no gate was in the way
const ungated = (s, fn) => {
  const gate = s.release.gate
  s.release.gate = false
  const out = fn(s)
  out.release.gate = gate
  return out
}

// the admin of a system did it, not "you": the log of a system names a person or a team
const signed = (s, place, name, from, who) => {
  const x = s.systems[place][name]
  for (const l of x.log) if (l.who === from && !l.signed) Object.assign(l, { who, signed: true })
  return s
}
const sealed = (s) => {
  for (const place of ['servers', 'storage', 'vaults']) for (const x of Object.values(s.systems[place])) for (const l of x.log) delete l.signed
  return s
}

const reports = (t0) => [
  { t: t0 - 62 * MINUTE, source: 'Brightline Supply', subject: `We sent ${STOCK_NAME} with 8 products, 3 were loaded`, body: `Hello Brightmart,\n\nour stock file ${STOCK_NAME} has 8 products. Your data warehouse shows new numbers for H-100, H-130 and H-200 only. We uploaded the file at 05:20 and our system says the upload ended at 05:25.\n\nBrightline Supply, stock desk` },
  { t: t0 - 55 * MINUTE, source: 'POS team', subject: 'The sales of the shops of last night are not in the system', body: `The two sales zips of the shops ( ${POS_ZIPS.map((z) => z[0]).join(', ')} ) are in the outbox of ${FTP_HOST} since 05:00 and 06:00. The sales report of the finance team is empty for Tuesday.\nBrightmart POS team` },
  { t: t0 - 47 * MINUTE, source: 'Warehouse Dublin', subject: 'Handhelds: no pick list for the next wave, and counts missing', body: 'The pick list of the next wave did not arrive on the handhelds, and the cycle count of aisle C of this morning is not in the system. We changed the share key of the scanners at 06:20, nothing else.\nAoife, Dublin DC' },
  { t: t0 - 38 * MINUTE, source: 'Marketing', subject: 'The customer export of today is not in the container', body: `Our mailing starts at 08:00 and needs the file daily/customers-2026-11-24.csv in the container ${CONTAINER}. Yesterday it was there at 02:15 UTC. Today there is nothing.\nNia, Marketing`, },
  { t: t0 - 33 * MINUTE, source: 'Finance', subject: 'The order history database stopped copying orders', body: 'The report of orders per day shows no new rows since 04:05. The copy runs every 5 minutes. It worked yesterday.\nFinance data team' },
  { t: t0 - 29 * MINUTE, source: 'Digital team', subject: 'Customers get no order confirmation mail', body: `Since Monday afternoon no customer gets the confirmation of an order, for example ${CUSTOMER}. The shop says "order placed" and nothing arrives.\nMila, Digital on call` },
  { t: t0 - 24 * MINUTE, source: 'Customer service', subject: 'Return mails that nobody answers', body: `Return mails to ${BOX} stay in the inbox as unread, and some customers write that the photos of the damaged box bounced back.\nCustomer service desk` },
  { t: t0 - 18 * MINUTE, source: 'Security team', subject: 'Splunk: the HEC token mule-golive-prd was rotated at 03:00', body: `As planned, the token ${HEC_TOKEN} of the HTTP Event Collector got a new value at 03:00 (see Splunk, Settings, Data inputs, HTTP Event Collector). Apps that still send the old value are refused. Please update your apps.\nSecurity team` },
  { t: t0 - 12 * MINUTE, source: 'Operations', subject: 'No Splunk events since 03:00 and empty Runtime Manager logs', body: `The Splunk search index=mule shows nothing after 03:00. And notifications-sys-api has no log lines in Runtime Manager since the release of 05:10.\nBrightmart Ops night shift` },
  { t: t0 - 7 * MINUTE, source: 'Supply planning', subject: 'The stock levels in the data warehouse are from Monday', body: `The stock snapshot in Snowflake was not refreshed since Monday afternoon. The app ${DW_APP} is Running.\nHelena, Supply planning` },
]

// the morning, built from the solved state of part 24
export function inject(prd0) {
  let s = trim(prd0)
  s.env = PRD
  const edit = (fn) => void (s = ungated(s, fn))
  const props = (name, patch) => edit((x) => editApp(x, name, { props: patch }))
  // Monday afternoon: a developer copies the file settings of a template, the pipeline releases new properties, a schedule is paused
  s.clock = at(DAY0 - 1, 16, 30)
  props(SFTP_APP, { 'sftp.timeBetweenSizeCheck': '0' })
  props(POS_APP, { 'ftp.transferMode': 'ASCII' })
  props(MAIL_APP, { 'smtp.starttls': 'false' })
  props(HISTORY_APP, { 'kv.secret.version': OLD_VERSION })
  s.systems.vaults[VAULT].secrets[DB_SECRET].versions.unshift({ id: OLD_VERSION, value: 'lab-practice-db-pass-1', created: at(DAY0 - 8, 10), enabled: true, contentType: 'password' })
  s = setSchedule(s, DW_APP, DW_FLOW, { enabled: false })
  s = setSchedule(s, EXPORT_APP, EXPORT_FLOW, { tz: WRONG_TZ })
  s = advance(s, 4 * MINUTE)
  // 00:00 the SAS of the customer export ends (its token and the secret of the vault hold the same text)
  s.clock = at(DAY0, 0, 0) - MINUTE
  const sas = s.systems.storage[BLOB_ACCOUNT].sas.find((x) => x.box === CONTAINER)
  const old = sas.token
  sas.expires = at(DAY0)
  sas.token = old.replace(/se=[^&]+/, 'se=2026-11-24T00:00:00Z')
  const sec = s.systems.vaults[VAULT].secrets[SAS_SECRET].versions.at(-1)
  sec.value = `?${sas.token}`
  // 02:52 the web shop sends an order a minute, which makes logs in three apps and events in Splunk
  s.traffic = [{ app: MAIL_APP, env: PRD, method: 'POST', path: '/orders/O-7750/confirmation', body: CONFIRM_BODY, perMinute: 1 }]
  s.clock = at(DAY0, 2, 52)
  s = run(s, 8)
  // 03:00 security rotates the HEC token
  s = setToken(s, HEC_TOKEN, { value: HEC_NEW })
  s = run(s, 4)
  // 04:00 a clean-up of the vault removes the access policy of the order history, and the rotation job disables the old version
  s.clock = at(DAY0, 4, 0)
  s = setVaultAccess(s, VAULT, HISTORY_APP, null)
  signed(s, 'vaults', VAULT, 'you', 'keyvault-cleanup@brightmart.lab')
  const v = s.systems.vaults[VAULT].secrets[DB_SECRET].versions.find((x) => x.id === OLD_VERSION)
  v.enabled = false
  s.systems.vaults[VAULT].log.push({ t: s.clock, who: 'rotation-job@brightmart.lab', op: 'SecretUpdate', path: DB_SECRET, ok: true, text: `SecretUpdate ${DB_SECRET}/${OLD_VERSION.slice(0, 8)}, disabled` })
  s = run(s, 6)
  // 05:10 the release of notifications-sys-api brings a log4j2.xml that sends the logs to the index main
  s.clock = at(DAY0, 5, 10)
  edit((x) => change(x, NOTIFY, { log4j: BAD_LOG4J, disableChLogs: true }))
  // 05:20 Brightline starts the upload of its stock file over a slow line, the app reads the first rows at 05:21
  s.clock = at(DAY0, 5, 20)
  const part = STOCK_TEXT.split('\n').slice(0, STOCK_PARTIAL_ROWS + 1).join('\n').length + 1
  s = putFile(s, SFTP_HOST, `${IN_DIR}/${STOCK_NAME}`, STOCK_TEXT, { writing: true, part, owner: SUPPLIER_USER, who: SUPPLIER_USER })
  s = run(s, 3)
  s.clock = at(DAY0, 5, 25)
  s = finishWrite(s, SFTP_HOST, `${ARCHIVE}/${STOCK_NAME}`)
  signed(s, 'servers', SFTP_HOST, 'you', SUPPLIER_USER)
  // 06:00 the hosting company of Brightline hardens the account of the app: it may no longer write the archive
  s.clock = at(DAY0, 6, 0)
  s = setServerUser(s, SFTP_HOST, SFTP_USER, { writeDirs: [IN_DIR, ERROR_DIR] }, { who: 'brightline-hosting', text: `User ${SFTP_USER} changed: write ${IN_DIR}, ${ERROR_DIR}` })
  // 06:10 the firewall of the FTP server closes the passive ports, the sales zips are in the outbox
  s.clock = at(DAY0, 6, 10)
  s = setServerSettings(s, FTP_HOST, { passive: { open: false } })
  signed(s, 'servers', FTP_HOST, 'admin', 'network-team')
  for (const [name, size] of POS_ZIPS) s = putFile(s, FTP_HOST, `/export/outbox/${name}`, '', { size, binary: true, owner: POS_VENDOR, who: POS_VENDOR })
  // 06:20 the warehouse IT replaces the SAS of the share by one that reads and lists only, the scanners send their files
  s.clock = at(DAY0, 6, 20)
  const made = createSas(s, FILES_ACCOUNT, { name: 'scanner-files rotation 24 Nov', services: 'f', box: SHARE, perms: 'rl', expires: at(DAY0 + 60), key: 'key1' })
  s = made.state
  s = ungated(s, (x) => editApp(x, SCAN_APP, { secrets: { 'share.sas': made.token } }))
  signed(s, 'storage', FILES_ACCOUNT, 'you', 'warehouse-it@brightmart.lab')
  s.clock = at(DAY0, 6, 25)
  s = putFile(s, SHARE_TARGET, `scans/${BAD_SCAN}`, `bin,sku,counted\nA-01-03,H-100,12\n${BAD_LINE}\nB-03-05,H-200,7\n`, { owner: 'HS-07', who: 'HS-07' })
  s.clock = at(DAY0, 6, 26)
  s = putFile(s, SHARE_TARGET, `scans/${GOOD_SCAN}`, 'bin,sku,counted\nA-02-11,H-200,30\nA-02-12,H-210,18\n', { owner: 'HS-03', who: 'HS-03' })
  // 06:40 someone deletes the folder Processed of the web shop mailbox, and the returns of the customers arrive
  s.clock = at(DAY0, 6, 40)
  const box = s.mailServer.accounts[BOX]
  delete box.folders.Processed
  box.quota = 200 * MB
  s.mailServer.log.push({ t: s.clock, proto: 'IMAP', client: 'admin@brightmart.lab', dir: 'C', text: `a8 DELETE "Processed" as ${BOX}`, ok: true })
  s.mailServer.feeds = [
    ...s.mailServer.feeds,
    { to: BOX, every: 8, at: s.clock, n: 7600, mails: [{ from: 'Mara Quinn <mara.quinn@mail.example>', subject: 'Return of order O-{n}', text: 'Order: O-{n}\nReason: too small' }] },
    {
      to: BOX,
      every: 20,
      at: s.clock,
      n: 7640,
      mails: [{ from: 'Jon Berg <jon.berg@mail.example>', subject: 'Damaged box O-{n}, photos', text: 'Order: O-{n}\nReason: damaged in transport. The photos are attached.', attachments: [attachment(BIG_MAIL, 'application/zip', Math.round(19.5 * MB))] }],
    },
  ]
  s = run(s, 55, 12)
  // 07:35 the reports
  s.mail = [...s.mail, ...reports(s.clock).map((m) => ({ to: OPS, ...m }))]
  const ticket = newTicketData(41292, {
    type: 'Emergency',
    short: 'Production incidents of the files, the mail and the logs',
    risk: 'Moderate',
    impl: 'Fix each cause with the smallest change, one app at a time, and prove it.',
    test: 'Each file, mail and log path works again and its alert clears.',
    backout: 'Put the earlier value back.',
    start: at(DAY0, 7, 0),
    end: at(DAY0, 23, 0),
    rollbackMinutes: 30,
    cis: GATE_APPS,
    state: 'Implement',
    opened: at(DAY0, 7, 10),
  })
  ticket.approvals = ticket.approvals.map((a) => ({ ...a, state: 'Approved', t: at(DAY0, 7, 12), comment: 'Approved for the incidents of the morning.' }))
  ticket.notes = [{ t: at(DAY0, 7, 12), who: 'Priya Raman, change manager', text: 'Emergency change approved for the apps of the morning. Close it with the cause and the prevention of each incident.' }]
  s.release.tickets = [...s.release.tickets, ticket]
  // the files that the supplier and the POS vendor send again, on the local side of the SFTP client
  s = putLocal(s, STOCK_NAME, STOCK_TEXT)
  for (const [name, size] of POS_ZIPS) s = putLocal(s, name, '', { size, binary: true })
  s.seen = {}
  s.lastCalls = []
  sealed(s)
  return lighten(s)
}

// one order of the web shop every minute: the lines of three apps are logged and the forwarders send them
const run = (state, minutes, every = 2) => {
  let s = state
  for (let i = 0; i < minutes; i++) {
    const client = s.clients.find((c) => c.name === WEB_CLIENT)
    if (i % every === 0) s = call(s, WEB, client, '/checkout', 'POST', ORDER_BODY).state
    s = advance(s, MINUTE)
  }
  return s
}

// the apps of the incidents keep more log lines, and the systems of the incidents keep the lines that matter
const KEEP = [SFTP_APP, POS_APP, SCAN_APP, EXPORT_APP, HISTORY_APP, MAIL_APP, DW_APP, ...LOGGED]
// A system log keeps what a person did (admin, upload, delete, rights, secrets), the first and the last two lines of each
// refusal, and the newest lines. The polls that repeat every minute go.
const NOTABLE = /^(admin|upload|delete|VaultPatch|SecretUpdate|SecretSet|Generate SAS|Update Networking|Regenerate Key)$/
const distinct = (log, n) => {
  const list = log ?? []
  const keep = new Set(list.map((_, i) => i).slice(-8))
  const groups = new Map()
  list.forEach((l, i) => {
    if (NOTABLE.test(l.op ?? '') || l.proto === 'ADMIN' || /DELETE "/.test(l.text ?? '')) keep.add(i)
    if (l.ok === false) groups.set(l.text, [...(groups.get(l.text) ?? []), i])
  })
  for (const idx of groups.values()) [idx[0], ...idx.slice(-2)].forEach((i) => keep.add(i))
  return list.filter((_, i) => keep.has(i)).slice(-n)
}
// the log of an app keeps the first and the last two lines of each text, so a loop shows when it began
const thin = (logs) => {
  const by = new Map()
  logs.forEach((l, i) => by.set(`${l.level}|${l.text}`, [...(by.get(`${l.level}|${l.text}`) ?? []), i]))
  const keep = new Set([...by.values()].flatMap((idx) => [idx[0], ...idx.slice(-2)]))
  return logs.filter((_, i) => keep.has(i)).slice(-30)
}
export function lighten(state, logs = 2) {
  const mine = [['servers', SFTP_HOST], ['servers', FTP_HOST], ['storage', FILES_ACCOUNT], ['storage', BLOB_ACCOUNT], ['vaults', VAULT]]
  const kept = mine.map(([place, name]) => distinct(state.systems?.[place]?.[name]?.log, 14))
  const mailLog = distinct(state.mailServer?.log, 24)
  const transfers = (state.systems?.transfers ?? []).slice(-8)
  const s = lightenBase(state, logs)
  if (s.systems) s.systems.transfers = transfers
  mine.forEach(([place, name], i) => s.systems?.[place]?.[name] && (s.systems[place][name].log = kept[i]))
  if (s.mailServer) s.mailServer.log = mailLog
  for (const a of s.apps) if (a.env === PRD && KEEP.includes(a.name)) a.logs = thin(a.logs ?? [])
  s.observability.traces = []
  s.links = {}
  s.events = s.events.slice(-120)
  for (const x of Object.values(s.serviceBus?.namespaces ?? {})) x.requests = (x.requests ?? []).slice(-2)
  for (const x of Object.values(s.mailServer?.accounts ?? {})) if (x.folders?.INBOX?.length > 12 && x.password === 'Customer-2611') x.folders.INBOX = x.folders.INBOX.slice(-3)
  // the alert mails of one app are one line each, the reports stay
  const last = new Map()
  for (const m of s.mail) last.set(`${m.source}|${m.subject}`, m)
  s.mail = s.mail.filter((m) => last.get(`${m.source}|${m.subject}`) === m).slice(-24)
  return s
}
export { call }
