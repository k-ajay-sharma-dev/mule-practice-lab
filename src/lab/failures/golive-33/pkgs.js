// The three scheduled apps of the staff, finance and nightly data go-live (part 24). They reach Workday, the FTP server,
// SQL Server, Snowflake, Blob Storage and Kafka through the engine (ctx.*), so each console shows what a run did. Their
// package ids differ from the names of the apps, because the practice console has simpler apps with two of the names.
// The accounts of the Brightmart sign-in are written by the staff sync of the engine (brightmart-staff.js), which runs for
// the app hr-identity-sync in Sandbox; the package here is what Runtime Manager starts and schedules.
import { info, muleError, needs, warn } from '../../platform-log.js'
import { registerPackages } from '../../platform-packages.js'
import { roleOfJob } from '../../brightmart-staff.js'
import { wdConfig } from '../../platform-workday.js'
import { cfgOf as sfConfig } from '../../platform-snowflake.js'

export const HR = 'hr-identity-sync'
export const LOAD = 'orders-nightly-load'
export const EXPORT = 'customer-export'
export const HR_PKG = `${HR}-workday`
export const LOAD_PKG = `${LOAD}-till`
export const EXPORT_PKG = `${EXPORT}-marketing`
export const HR_FLOW = 'identity-sync-flow'
export const LOAD_FLOW = 'nightly-load-flow'
export const EXPORT_FLOW = 'customer-export-flow'
export const SECURITY_TOPIC = 'brightmart.security.v1'
export const TILL_DIR = '/export/till'

// the SQL Server behind a host name, so a wrong host is a connection error and not another server
const SQL_SERVERS = { 'sql.brightmart.lab': 'brightmart-sql', 'sql-prd.brightmart.lab': 'brightmart-sql-prd' }
const serverFor = (host) => SQL_SERVERS[String(host ?? '').toLowerCase()] ?? String(host ?? '')

const day = (t) => new Date(Date.UTC(2026, 10, 2) + t).toISOString().slice(0, 10)
const failed = (at, type, message, lines = [], ms = 400) => ({ ok: false, ms, errorType: type, log: [...lines, muleError({ ...at, type, message })] })
const cron = (flow, value) => ({ flow, type: 'cron', value, tz: 'UTC', enabled: true })

// ---------- hr-identity-sync ----------

const HR_PROPS = ['workday.host', 'workday.tenant', 'workday.username', 'workday.password', 'raas.owner', 'raas.report', 'kafka.cluster', 'kafka.user', 'kafka.password']
const ACCESS = ['Hire', 'Terminate', 'Change Job']

function runHr(ctx) {
  const p = ctx.props
  const lines = []
  const at = { flow: HR_FLOW, file: HR, at: 2, name: 'Read the worker events', dsl: '<http:request method="GET" doc:name="Read the worker events" config-ref="Workday_HTTP">' }
  const cfg = wdConfig(p)
  const r = ctx.workday.raas(cfg, p['raas.report'], {})
  if (!r.ok) return failed(at, r.type ?? 'HTTP:CONNECTIVITY', r.error ?? r.text, lines)
  const seen = ctx.store.seen ?? []
  const events = r.rows.filter((x) => ACCESS.includes(x.Business_Process) && !seen.includes(x.Event_ID))
  // one line for a quiet run: the job runs every 5 minutes, and the lines about people must stay readable
  if (!events.length) return { ok: true, ms: 800, log: [info(`${HR_FLOW}: no new worker event in ${p['raas.report']}. Job finished.`)] }
  lines.push(info(`Starting ${HR_FLOW}: RaaS ${p['raas.report']} of ${p['raas.owner']} has ${events.length} new event(s) about access`))
  const ids = [...new Set(events.map((e) => e.Worker_ID))]
  const g = ctx.workday.soap(cfg, 'Get_Workers', { ids, count: 999 })
  if (!g.ok) return failed({ ...at, name: 'Get_Workers' }, g.type ?? 'WSC:SOAP_FAULT', g.error ?? g.text, lines)
  for (const w of g.workers) {
    const role = roleOfJob(w.Job_Profile_ID)
    const status = w.Status === 'Terminated' || !role ? 'Disabled' : 'Active'
    if (!role && w.Status !== 'Terminated') {
      lines.push(info(`Worker ${w.Employee_ID} ${w.Worker}: job profile ${w.Job_Profile_ID} has no Brightmart role. No account.`))
      continue
    }
    const value = JSON.stringify({ type: 'staff.access-changed', employeeId: w.Employee_ID, name: w.Worker, role, status, source: HR })
    const sent = ctx.kafka.produce(p['kafka.cluster'], SECURITY_TOPIC, { key: w.Employee_ID, value, auth: { user: p['kafka.user'], password: p['kafka.password'] } })
    if (!sent.ok) return failed({ ...at, at: 5, name: 'Publish the access change', dsl: '<kafka:publish doc:name="Publish the access change" config-ref="Kafka_Producer">' }, sent.errorType ?? 'KAFKA:ERROR', sent.error ?? sent.text, lines)
    lines.push(info(`Worker ${w.Employee_ID} ${w.Worker}: role ${role ?? 'none'}, ${status}. staff.access-changed published to ${SECURITY_TOPIC}`))
  }
  lines.push(info(`${HR_FLOW} finished: ${g.workers.length} worker(s). Job finished.`))
  return { ok: true, ms: 2500, log: lines, store: { seen: [...seen, ...events.map((e) => e.Event_ID)].slice(-50), watermark: day(ctx.now) } }
}

// ---------- orders-nightly-load ----------

const LOAD_PROPS = ['ftp.host', 'ftp.user', 'till.ftp.password', 'db.host', 'db.user', 'etl.db.password', 'snowflake.account', 'snowflake.user', 'snowflake.privateKey', 'snowflake.role', 'snowflake.warehouse', 'snowflake.database']

// "S-12|2026-11-25|340|6120.50": store, date, receipts, takings. null for a line that cannot be read
export function parseTill(text) {
  const f = String(text ?? '').trim().split('|')
  if (f.length !== 4 || !/^S-\d+$/.test(f[0]) || !/^\d{4}-\d{2}-\d{2}$/.test(f[1])) return null
  const tickets = Number(f[2])
  const revenue = Number(f[3])
  return Number.isInteger(tickets) && f[3] !== '' && Number.isFinite(revenue) ? { storeId: f[0], salesDate: f[1], tickets, revenue } : null
}
// the number of the row in the data warehouse: the same file gives the same number, so a second run adds nothing
const orderId = (row) => Number(`9${row.salesDate.slice(2).replace(/-/g, '')}${row.storeId.slice(2).padStart(2, '0')}`)

function runLoad(ctx) {
  const p = ctx.props
  const lines = [info(`Starting ${LOAD_FLOW}`)]
  const list = { flow: LOAD_FLOW, file: LOAD, at: 1, name: 'List till files', dsl: '<ftp:list doc:name="List till files" config-ref="Till_FTP" directoryPath="/export/till">' }
  const ftp = ctx.systems.files(p['ftp.host'], { user: p['ftp.user'], password: p['till.ftp.password'] })
  const got = ftp.list(TILL_DIR)
  if (!got.ok) return failed(list, got.type ?? 'FTP:CONNECTIVITY', got.error ?? got.text ?? got.message, lines)
  const files = got.files.filter((f) => !f.dir && /sales_.*\.txt$/.test(f.path ?? f.name))
  lines.push(info(`${files.length} till file(s) in ${TILL_DIR} on ${p['ftp.host']}`))
  const server = serverFor(p['db.host'])
  const db = { host: p['db.host'], port: '1433', database: 'BrightmartOrders', user: p['db.user'], password: p['etl.db.password'] }
  const sf = sfConfig({ ...p, 'snowflake.schema': 'RAW' })
  const table = `${p['snowflake.database']}.RAW.ORDERS`
  let loaded = 0
  let rejected = 0
  for (const f of files) {
    const path = f.path ?? `${TILL_DIR}/${f.name}`
    const file = path.split('/').pop()
    const read = ftp.read(path)
    if (!read.ok) return failed({ ...list, at: 2, name: 'Read the till file' }, read.type ?? 'FTP:ILLEGAL_PATH', read.error ?? read.text, lines)
    const row = parseTill(read.content)
    if (!row) {
      lines.push(warn(`${file}: the line cannot be read (MULE:EXPRESSION). Moved to ${TILL_DIR}/error, the other files go on.`))
      const moved = ftp.move(path, `${TILL_DIR}/error/${file}`)
      if (!moved.ok) return failed({ ...list, at: 6, name: 'Move to error' }, moved.type ?? 'FTP:ACCESS_DENIED', moved.error ?? moved.text, lines)
      rejected += 1
      continue
    }
    const sqlAt = { flow: LOAD_FLOW, file: LOAD, at: 3, name: 'Book the daily sales', dsl: '<db:insert doc:name="Book the daily sales" config-ref="Sales_DB">' }
    const there = ctx.db.select(server, db, 'SELECT store_id FROM dbo.pos_daily_sales WHERE store_id = :store AND sales_date = :day', { store: row.storeId, day: row.salesDate })
    if (!there.ok) return failed(sqlAt, there.errorType, there.text, lines)
    if (!there.rows.length) {
      const ins = ctx.db.insert(server, db, 'INSERT INTO dbo.pos_daily_sales (store_id, sales_date, tickets, revenue) VALUES (:store, :day, :tickets, :revenue)', { store: row.storeId, day: row.salesDate, tickets: row.tickets, revenue: row.revenue })
      if (!ins.ok) return failed(sqlAt, ins.errorType, ins.text, lines)
    }
    const sfAt = { flow: LOAD_FLOW, file: LOAD, at: 4, name: 'Load the warehouse', dsl: '<snowflake:insert doc:name="Load the warehouse" config-ref="Snowflake_Config">' }
    const have = ctx.snowflake.execute(sf, `SELECT ORDER_ID FROM ${table} WHERE ORDER_ID = ${orderId(row)}`)
    if (!have.ok) return failed(sfAt, have.type ?? 'SNOWFLAKE:CONNECTIVITY', have.error ?? have.text, lines)
    if (!have.rows.length) {
      const put = ctx.snowflake.execute(sf, `INSERT INTO ${table} (ORDER_ID, ORDER_DATE, CUSTOMER_ID, STORE, AMOUNT) VALUES (${orderId(row)}, '${row.salesDate}', 'TILL', '${row.storeId}', ${row.revenue})`)
      if (!put.ok) return failed(sfAt, put.type ?? 'SNOWFLAKE:QUERY_EXECUTION', put.error ?? put.text, lines)
    }
    const moved = ftp.move(path, `${TILL_DIR}/done/${file}`)
    if (!moved.ok) return failed({ ...list, at: 5, name: 'Move to done' }, moved.type ?? 'FTP:ACCESS_DENIED', moved.error ?? moved.text, lines)
    loaded += 1
    lines.push(info(`${file}: ${row.storeId} ${row.salesDate}, ${row.tickets} receipts, ${row.revenue.toFixed(2)} booked in SQL Server and Snowflake`))
  }
  lines.push(info(`Loaded ${loaded} file(s), rejected ${rejected}. Job finished.`))
  return { ok: true, ms: 6000, log: lines }
}

// ---------- customer-export ----------

const EXPORT_PROPS = ['db.host', 'reports.db.user', 'reports.db.password', 'blob.account', 'blob.container', 'blob.sas.token']
export const exportBlob = (t) => `marketing/customers-${day(t)}.csv`
const csv = (v) => (/[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''))

function runExport(ctx) {
  const p = ctx.props
  const lines = [info(`Starting ${EXPORT_FLOW}`)]
  const db = { host: p['db.host'], port: '1433', database: 'BrightmartOrders', user: p['reports.db.user'], password: p['reports.db.password'] }
  const r = ctx.db.select(serverFor(p['db.host']), db, 'SELECT customer_id, name, country FROM dbo.customers')
  if (!r.ok) return failed({ flow: EXPORT_FLOW, file: EXPORT, at: 1, name: 'Select the customers', dsl: '<db:select doc:name="Select the customers" config-ref="Reports_DB">' }, r.errorType, r.text, lines)
  if (!r.rows.length) {
    lines.push(warn('No customer was read, so no file is written. Job finished.'))
    return { ok: true, ms: 900, log: lines }
  }
  const text = `${['customer_id,name,country', ...r.rows.map((x) => [x.customer_id, x.name, x.country].map(csv).join(','))].join('\n')}\n`
  const blob = exportBlob(ctx.now)
  const out = ctx.systems.files(`blob:${p['blob.account']}/${p['blob.container']}`, { sas: p['blob.sas.token'] }).write(blob, text, { overwrite: true })
  if (!out.ok) return failed({ flow: EXPORT_FLOW, file: EXPORT, at: 3, name: 'Upload the file', dsl: '<http:request method="PUT" doc:name="Upload the file" config-ref="Blob_HTTP">' }, out.type ?? 'HTTP:FORBIDDEN', `HTTP PUT on resource 'https://${p['blob.account']}.blob.core.windows.net/${p['blob.container']}/${blob}' failed: ${out.error ?? out.text ?? out.message}`, lines)
  lines.push(info(`Uploaded ${blob} (${r.rows.length} customers) to ${p['blob.account']}/${p['blob.container']}. Job finished.`))
  return { ok: true, ms: 3000, log: lines }
}

export const PACKAGES = {
  [HR_PKG]: { note: 'Joiner, mover and leaver sync: reads the worker events of Workday and keeps the access of staff.', layer: 'Process', boot: needs(...HR_PROPS), schedules: [{ flow: HR_FLOW, type: 'fixed', value: 5, unit: 'minutes', enabled: true }], run: { [HR_FLOW]: runHr } },
  [LOAD_PKG]: { note: 'Nightly job: reads the till files of the stores from FTP and books the daily sales in SQL Server and Snowflake.', layer: 'Process', boot: needs(...LOAD_PROPS), schedules: [cron(LOAD_FLOW, '0 0 2 * * ?')], run: { [LOAD_FLOW]: runLoad } },
  [EXPORT_PKG]: { note: 'Nightly job: writes the customer list as a CSV file to Blob Storage for the marketing agency.', layer: 'Process', boot: needs(...EXPORT_PROPS), schedules: [cron(EXPORT_FLOW, '0 0 3 * * ?')], run: { [EXPORT_FLOW]: runExport } },
}
registerPackages(PACKAGES)
