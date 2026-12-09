// What the steps of the files, mail, vault and logs lab read from the state, and its Studio task.
import { appNamed, DAY, nextRun } from '../../platform.js'
import { MB } from '../../platform-mailserver.js'
import { sasState } from '../../platform-systems.js'
import { loggingOf } from '../../platform-observability.js'
import { ticketOf } from '../../platform-release.js'
import { chk } from '../../studio-project/kit.js'
import { apiFlow, apiHead, studioPart } from '../golive-studio/gl-task-kit.js'
import { smtpOf } from '../setup-mail.pkg.js'
import {
  ARCHIVE, BAD_SCAN, BIG_MAIL, BLOB_ACCOUNT, BOX, CHANGE, CONTAINER, DW_APP, DW_FLOW, ERROR_DIR, EXPORT_APP, EXPORT_CRON, EXPORT_FLOW, FILES_ACCOUNT, FTP_HOST, GOOD_SCAN, HEC_TOKEN, HISTORY_APP, IN_DIR, LOGGED, MAIL_APP, NOTIFY, POS_APP, POS_VENDOR,
  POS_ZIPS, PRD, SAS_SECRET, SCAN_APP, SFTP_APP, SFTP_HOST, SFTP_USER, SHARE, STOCK_NAME, STOCK_TEXT, SUPPLIER_USER, VAULT, WEB,
} from './base.js'

export const prd = (s, name) => appNamed(s, name, PRD)
export const running = (s, name) => prd(s, name)?.status === 'Running'
export const propOf = (s, name, key) => ({ ...prd(s, name)?.props, ...prd(s, name)?.secrets })[key]
export const updated = (s, name) => prd(s, name)?.updated ?? Infinity
export const seen = (s, key) => Boolean(s.seen?.[key])
export const storeOf = (s, name) => prd(s, name)?.store ?? {}
export const flowOf = (s, name, flow) => prd(s, name)?.schedules?.find((x) => x.flow === flow)
const server = (s, host) => s.systems?.servers?.[host]
const storage = (s, account) => s.systems?.storage?.[account]
const vault = (s) => s.systems?.vaults?.[VAULT]
const uploads = (s, user, ok = true) => (s.systems?.transfers ?? []).filter((x) => x.direction === 'upload' && x.user === user && x.ok === ok)
const clean = (v) => String(v ?? '').trim().replace(/^\?/, '')

// 1. SFTP: the half file, then the right to write the archive
export const sizeFixed = (s) => running(s, SFTP_APP) && Number(propOf(s, SFTP_APP, 'sftp.timeBetweenSizeCheck')) >= 1
export const resent = (s) => uploads(s, SUPPLIER_USER).some((x) => String(x.remote).endsWith(`/${STOCK_NAME}`))
export const archiveWritable = (s) => {
  const u = server(s, SFTP_HOST)?.users?.[SFTP_USER]
  return Boolean(u) && !u.locked && !u.readOnly && Array.isArray(u.writeDirs) && [IN_DIR, ARCHIVE, ERROR_DIR].every((d) => u.writeDirs.includes(d)) && u.writeDirs.length <= 4
}
export const stockOnce = (s) => {
  const files = server(s, SFTP_HOST)?.files ?? {}
  const loads = (storeOf(s, SFTP_APP).loaded ?? []).filter((l) => l.name === STOCK_NAME && l.rows === 8)
  // a move that fails is not booked as a load, and a file that the learner sends twice is loaded twice: both are fine
  return sizeFixed(s) && archiveWritable(s) && loads.length >= 1 && files[`${ARCHIVE}/${STOCK_NAME}`]?.size === STOCK_TEXT.length && !files[`${IN_DIR}/${STOCK_NAME}`]
}

// 2. FTP: the passive ports, then the transfer mode
export const passiveOpen = (s) => server(s, FTP_HOST)?.passive?.open === true
// a learner who fixed the mode before moving the clock never sees the rejection: the zips loaded then count as well
export const zipsRejected = (s) => passiveOpen(s) && ((storeOf(s, POS_APP).rejected ?? []).some((r) => POS_ZIPS.some(([n]) => n === r.name)) || zipsLoaded(s))
export const binaryMode = (s) => running(s, POS_APP) && ['', 'BINARY'].includes(String(propOf(s, POS_APP, 'ftp.transferMode') ?? '').trim().toUpperCase())
export const zipsSent = (s) => uploads(s, POS_VENDOR).filter((x) => POS_ZIPS.some(([n]) => String(x.remote).endsWith(`/${n}`))).length >= POS_ZIPS.length
export const zipsLoaded = (s) => passiveOpen(s) && binaryMode(s) && POS_ZIPS.every(([n]) => (storeOf(s, POS_APP).loaded ?? []).some((l) => l.name === n) && Boolean(server(s, FTP_HOST)?.files?.[`/export/done/${n}`]))

// 3. Azure Files: the rights of the SAS, then the file with a bad row
export const shareSas = (s) => storage(s, FILES_ACCOUNT)?.sas?.find((x) => x.token === clean(propOf(s, SCAN_APP, 'share.sas')))
export const sasRights = (s) => {
  const x = shareSas(s)
  return (
    running(s, SCAN_APP) && !prd(s, SCAN_APP).props['share.sas'] && Boolean(x) && x.box === SHARE && x.services === 'f' && ['r', 'l', 'c', 'w'].every((p) => x.perms.includes(p)) && !x.perms.includes('d') && sasState(s, FILES_ACCOUNT, x) === 'Active' && x.expires >= s.clock + DAY
  )
}
export const picksWritten = (s) => sasRights(s) && Object.entries(storage(s, FILES_ACCOUNT)?.shares?.[SHARE]?.files ?? {}).some(([k, f]) => /^picks\/picks-DUB1-20261124/.test(k) && f.t > updated(s, SCAN_APP))
export const badRejected = (s) => sasRights(s) && (storeOf(s, SCAN_APP).rejected ?? []).some((r) => r.name === BAD_SCAN)
export const recounted = (s) => badRejected(s) && (storeOf(s, SCAN_APP).scans ?? []).some((x) => /HS07/.test(x.name) && x.name !== BAD_SCAN && x.lines >= 3) && (storeOf(s, SCAN_APP).scans ?? []).some((x) => x.name === GOOD_SCAN)

// 4. Azure Blob: the SAS in the vault, then the time zone of the job
export const exportSas = (s) => {
  const latest = vault(s)?.secrets?.[SAS_SECRET]?.versions?.at(-1)
  const x = storage(s, BLOB_ACCOUNT)?.sas?.find((y) => y.token === clean(latest?.value))
  return Boolean(x) && latest.enabled !== false && x.box === CONTAINER && x.services === 'b' && x.perms.includes('c') && x.perms.includes('w') && !x.perms.includes('d') && sasState(s, BLOB_ACCOUNT, x) === 'Active' && x.expires >= s.clock + DAY
}
export const exportFile = (s) => exportSas(s) && Object.keys(storage(s, BLOB_ACCOUNT)?.containers?.[CONTAINER]?.blobs ?? {}).some((k) => /^daily\/customers-2026-11-24\.csv$/.test(k))
export const zoneFixed = (s) => {
  const x = flowOf(s, EXPORT_APP, EXPORT_FLOW)
  const next = x && nextRun(x, s.clock)
  return Boolean(x) && x.enabled && x.tz === 'UTC' && x.value === EXPORT_CRON && next !== null && ((next % DAY) / 3600000) === 2
}

// 5. Key Vault: the access policy, then the pinned version
export const policyFixed = (s) => {
  const p = vault(s)?.access?.[HISTORY_APP] ?? []
  return p.includes('get') && p.length === 1
}
// a learner who removed the pin before the first run never gets the refusal of the disabled version: the fix counts then
export const disabledSeen = (s) => (storeOf(s, HISTORY_APP).denied ?? []).some((d) => d.kind === 'disabled') || (policyFixed(s) && pinGone(s))
export const pinGone = (s) => running(s, HISTORY_APP) && !String(propOf(s, HISTORY_APP, 'kv.secret.version') ?? '').trim()
export const copyRuns = (s) => {
  const x = flowOf(s, HISTORY_APP, 'history-sync-flow')
  return policyFixed(s) && pinGone(s) && Boolean(x?.last?.ok) && x.last.t > updated(s, HISTORY_APP)
}

// 6. mail: STARTTLS, the folder Processed, the size limit
export const tlsFixed = (s) => {
  if (!running(s, MAIL_APP)) return false
  const c = smtpOf({ ...prd(s, MAIL_APP).props, ...prd(s, MAIL_APP).secrets })
  return (String(c.port).trim() === '587' && c.protocol === 'smtp' && c.tls) || (String(c.port).trim() === '465' && c.protocol === 'smtps')
}
export const confirmationsSent = (s) => tlsFixed(s) && (storeOf(s, MAIL_APP).sent ?? []).some((x) => x.t > updated(s, MAIL_APP))
const box = (s) => s.mailServer?.accounts?.[BOX]
export const folderBack = (s) => Array.isArray(box(s)?.folders?.Processed)
export const returnsMoved = (s) => folderBack(s) && box(s).folders.Processed.filter((m) => /^Return of order/.test(m.subject)).length >= 3
export const limitRaised = (s) => (s.mailServer?.maxInbound ?? 0) >= 30 * MB && (s.mailServer?.maxInbound ?? 0) <= 60 * MB
export const bigArrived = (s) => limitRaised(s) && Object.values(box(s)?.folders ?? {}).some((list) => list.some((m) => (m.attachments ?? []).some((a) => a.name === BIG_MAIL)))

// 7. Splunk and the log4j2.xml of notifications-sys-api
export const hecValue = (s) => s.observability?.splunk?.tokens?.find((t) => t.name === HEC_TOKEN)?.value
export const tokenFixed = (s) => LOGGED.every((n) => running(s, n) && prd(s, n).secrets?.['splunk.hec.token'] === hecValue(s) && !prd(s, n).props?.['splunk.hec.token'])
export const log4jFixed = (s) => {
  const a = prd(s, NOTIFY)
  const x = a?.log4j ?? ''
  return Boolean(a) && running(s, NOTIFY) && a.disableChLogs === true && /collector\/raw\?[^"']*\bindex=mule(?![\w-])/.test(x) && !/index=main/.test(x) && /\$\{sys:splunk\.hec\.token\}/.test(x) && loggingOf(a).cloudhub && loggingOf(a).appenders.some((y) => y.type === 'Http')
}
export const forwarding = (s) => tokenFixed(s) && log4jFixed(s)
// the search of one order is kept in lastCorr, so a later search of the learner does not undo the step
export const traced = (s) => {
  const sp = s.observability?.splunk
  return forwarding(s) && [sp?.lastCorr, sp?.lastSearch].some((l) => Boolean(l) && /correlationId\s*=/i.test(l.q) && LOGGED.every((n) => (l.apps ?? []).includes(n)) && (l.newest ?? 0) > updated(s, NOTIFY))
}
// an order sent after the token was put in, kept in the events of Splunk and in the last calls of the API client
export const orderSent = (s) => {
  const web = updated(s, WEB)
  return (s.lastCalls ?? []).some((c) => c.app === WEB && c.env === 'Production' && c.method === 'POST' && /checkout/.test(c.path) && c.status === 201) || (s.observability?.splunk?.events ?? []).some((e) => e.app === WEB && e._time > web)
}
export const refusalAlert = (s) => (s.observability?.splunk?.alerts ?? []).some((a) => a.enabled && /_internal/i.test(a.search) && /HttpInputDataHandler/i.test(a.search) && String(a.to ?? '').includes('@'))

// 8. the schedule that was paused
export const dwEnabled = (s) => flowOf(s, DW_APP, DW_FLOW)?.enabled === true
export const dwRan = (s) => dwEnabled(s) && Boolean(flowOf(s, DW_APP, DW_FLOW)?.last?.ok) && flowOf(s, DW_APP, DW_FLOW).last.t > updated(s, DW_APP) && flowOf(s, DW_APP, DW_FLOW).last.t > s.clock - 60 * 60000 * 24

// the closing
export const alertsClear = (s) => [SFTP_APP, POS_APP, SCAN_APP, EXPORT_APP, HISTORY_APP, MAIL_APP].every((n) => (s.monAlerts ?? []).filter((a) => a.env === PRD && a.name_ === n).every((a) => a.state !== 'Alerting'))
export const ticket = (s) => ticketOf(s, CHANGE)
export const closed = (s) => ticket(s)?.state === 'Closed' && Boolean(ticket(s).closeCode) && String(ticket(s).closeNotes ?? '').trim().length >= 60

// ---------- Studio: the log4j2.xml of notifications-sys-api ----------
const F_MAIL = apiFlow({ name: NOTIFY }, 'post', '/emails')
const mainOf = (p) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}

  <flow name="${F_MAIL}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Mail request received']"/>
    <set-variable variableName="httpStatus" value="202"/>
  </flow>`
const log4j = (index) => `<?xml version="1.0" encoding="utf-8"?>
<Configuration status="WARN" packages="com.mulesoft.ch.logging.appender">
  <Appenders>
    <Http name="Splunk" url="https://splunk.brightmart.lab:8088/services/collector/raw?index=${index}&amp;sourcetype=mule:app" connectTimeoutMillis="2000">
      <Property name="Authorization" value="Splunk \${sys:splunk.hec.token}"/>
      <JsonLayout compact="true" eventEol="true" properties="true"/>
    </Http>
    <Async name="AsyncSplunk" bufferSize="1024" blocking="false">
      <AppenderRef ref="Splunk"/>
    </Async>
    <Log4J2CloudhubLogAppender name="CLOUDHUB"
        addressProvider="com.mulesoft.ch.logging.DefaultAggregatorAddressProvider"
        applicationContext="com.mulesoft.ch.logging.DefaultApplicationContext">
      <PatternLayout pattern="[%d{MM-dd HH:mm:ss}] %-5p %c{1} [%t]: %m%n"/>
    </Log4J2CloudhubLogAppender>
  </Appenders>
  <Loggers>
    <AsyncRoot level="INFO">
      <AppenderRef ref="CLOUDHUB"/>
      <AppenderRef ref="AsyncSplunk"/>
    </AsyncRoot>
  </Loggers>
</Configuration>
`
const logging = {
  app: NOTIFY,
  after: 'See the events of the first three apps arrive',
  title: 'notifications-sys-api in Studio: the log4j2.xml of the release',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: the project holds the log4j2.xml of the release of 05:10. Commit when every line is ticked.',
  brief: `The release of 05:10 brought a log4j2.xml for notifications-sys-api that sends the logs to Splunk. Since then HEC answers this app with "Incorrect index" and no event of the app reaches the index mule, while Runtime Manager still shows its logs.

The project is the source of the file that the next release puts into the jar. Find in src/main/resources/log4j2.xml where the Http appender names the index, and correct it so that the logs go to the index that the token of Production allows. Keep the CloudHub appender in the root logger, so Runtime Manager keeps its logs, and keep the token as the protected property splunk.hec.token, never as text in the file.

How to work: open log4j2.xml from the Package Explorer, read the url of the Http appender and the Authorization property. Commit when every line is ticked (Team, Commit and Push).`,
  main: (p) => mainOf(p),
  fixedMain: (p) => mainOf(p),
  files: { 'src/main/resources/log4j2.xml': log4j('main') },
  fixedFiles: { 'src/main/resources/log4j2.xml': log4j('mule') },
  checks: [
    chk('The index', 'The Http appender sends to the index mule', { in: 'log4j2.xml', has: 'collector/raw\\?[^"\']*\\bindex=mule(?:&|"|\')' }),
    chk('The index', 'No appender sends to the index main', { in: 'log4j2.xml', not: 'index=main' }),
    chk('Keep what works', 'The CloudHub appender stays in the root logger', { in: 'log4j2.xml', has: '<AppenderRef ref="CLOUDHUB"' }),
    chk('Keep what works', 'The token is read from the property splunk.hec.token', { in: 'log4j2.xml', has: 'value=["\']Splunk \\$\\{sys:splunk\\.hec\\.token\\}["\']' }),
    chk('Keep what works', 'No token is written into the file', { in: 'log4j2.xml', not: 'Splunk hbr-hec-' }),
  ],
}
export const STUDIO = studioPart([logging])
