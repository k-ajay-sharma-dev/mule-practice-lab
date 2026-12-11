// The three System APIs of the "My orders" screen as go-live part 10 builds them: they read and write the systems of the
// console (SQL Server, Oracle, the SFTP server), so what the learner sees there is what the API answers. An app without
// the properties of this lab (db.user, sftp.user) behaves as before (platform-led.js), so the API-led labs are unchanged.
import { LED_PACKAGES } from '../../platform-led.js'
import { line } from '../../platform-log.js'

export const SQL_DB = 'brightmart-sql'
export const ORA_DB = 'brightmart-ora'
export const CUSTOMERS_TABLE = 'dbo.web_customers'
export const ORDERS_TABLE = 'BRIGHTMART.APP_ORDERS'
export const STOCK_PATH = '/out/web-stock.csv'

const json = (v) => JSON.stringify(v)
const answer = (status, ms, flow, value) => ({ status, ms, flow, body: json(value) })
const down = (flow, type, text) => ({ status: 503, ms: 900, flow, error: type, log: [line('ERROR', `${type}: ${text}`)], body: json({ message: 'A system behind this API does not answer' }) })
const last = (path) => path.split('?')[0].split('/').at(-1)
const bodyOf = (text) => {
  try {
    return JSON.parse(text) ?? {}
  } catch {
    return {}
  }
}

// replaces the answer of the package for an app that has the property `own`
function onConsole(name, own, handle) {
  const base = LED_PACKAGES[name]
  const before = base.handle
  base.handle = (ctx, req) => (ctx.props[own] ? handle(ctx, req) : before(ctx, req))
}

const login = (ctx, database) => ({ user: ctx.props['db.user'], password: ctx.props['sqlserver.password'] ?? ctx.props['oracle.password'], host: ctx.props['db.host'], ...(database && { database }) })

onConsole('customers-sapi', 'db.user', (ctx, req) => {
  const flow = 'get:\\customers\\(customerId)'
  if (req.method !== 'GET' || !/^\/customers\/[\w-]+$/.test(req.path.split('?')[0])) return answer(404, 10, flow, { message: 'Resource not found' })
  const r = ctx.db.select(SQL_DB, login(ctx, 'BrightmartOrders'), `SELECT customer_id, name, email FROM ${CUSTOMERS_TABLE} WHERE customer_id = :customerId`, { customerId: last(req.path) })
  if (!r.ok) return down(flow, 'DB:CONNECTIVITY', r.text ?? r.error)
  const row = r.rows[0]
  if (!row) return answer(404, r.ms + 10, flow, { message: 'Customer not found' })
  ctx.say(`SQL Server answered with the row of ${row.customer_id}`)
  return answer(200, r.ms + 20, flow, { id: row.customer_id, name: row.name, email: row.email })
})

onConsole('orders-sapi', 'db.user', (ctx, req) => {
  const path = req.path.split('?')[0]
  if (req.method === 'POST' && path === '/orders') {
    const flow = 'post:\\orders'
    const all = ctx.db.select(ORA_DB, login(ctx), `SELECT ORDER_ID FROM ${ORDERS_TABLE}`, {})
    if (!all.ok) return down(flow, 'DB:CONNECTIVITY', all.text ?? all.error)
    const orderId = `O-${1001 + all.rows.length}`
    const made = ctx.db.insert(ORA_DB, login(ctx), `INSERT INTO ${ORDERS_TABLE} (ORDER_ID, STATUS, CUSTOMER_ID) VALUES (:orderId, 'NEW', :customerId)`, { orderId, customerId: bodyOf(req.body).customerId ?? 'C-7' })
    if (!made.ok) return down(flow, 'DB:QUERY_EXECUTION', made.text ?? made.error)
    ctx.say(`Order ${orderId} inserted into ${ORDERS_TABLE}`)
    return answer(201, made.ms + 30, flow, { orderId })
  }
  const flow = 'get:\\orders\\(orderId)'
  if (req.method !== 'GET' || !/^\/orders\/[\w-]+$/.test(path)) return answer(404, 10, flow, { message: 'Resource not found' })
  const r = ctx.db.select(ORA_DB, login(ctx), `SELECT ORDER_ID, STATUS, CUSTOMER_ID FROM ${ORDERS_TABLE} WHERE ORDER_ID = :orderId`, { orderId: last(path) })
  if (!r.ok) return down(flow, 'DB:CONNECTIVITY', r.text ?? r.error)
  const row = r.rows[0]
  if (!row) return answer(404, r.ms + 10, flow, { message: 'Order not found' })
  return answer(200, r.ms + 20, flow, { orderId: row.ORDER_ID, status: row.STATUS, customerId: row.CUSTOMER_ID })
})

onConsole('inventory-sapi', 'sftp.user', (ctx, req) => {
  const flow = 'get:\\inventory\\(sku)'
  if (req.method !== 'GET' || !/^\/inventory\/[\w-]+$/.test(req.path.split('?')[0])) return answer(404, 10, flow, { message: 'Resource not found' })
  const got = ctx.systems.files(ctx.props['sftp.host'], { user: ctx.props['sftp.user'], password: ctx.props['sftp.password'] }).read(STOCK_PATH)
  if (!got.ok) return down(flow, got.type ?? 'SFTP:CONNECTIVITY', got.message ?? got.error ?? got.text)
  const sku = last(req.path)
  const row = String(got.content ?? '').split('\n').map((l) => l.split(',')).find(([k]) => k === sku)
  if (!row) return answer(404, 60, flow, { message: `No stock line for ${sku}` })
  ctx.say(`Read ${STOCK_PATH} from the SFTP server`)
  return answer(200, 140, flow, { sku, available: Number(row[2]) })
})
