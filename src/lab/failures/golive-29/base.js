// Go-live part 11, warehouse and delivery: the names every file of the lab shares and the state it starts from. It is the
// Brightmart console as it is, with three orders that wait for the warehouse, and without the four apps of the warehouse
// area: the learner builds those. Their Exchange assets, API instances, queues, passwords in the key vault, the SFTP
// users and the MQ client apps are there from the start.
import { finishDeploys, newApi } from '../../platform.js'
import { openConsole } from '../../platform-project.js'
import { addVersion, secretNameFor } from '../../brightmart-secrets.js'
import { shopCall } from '../../brightmart-shop.js'
import { addClientApp, clientApps } from '../../platform-mq.js'
import { addServerUser, makeDir } from '../../platform-systems.js'
import { CONSUMER } from './pkgs.js'

export const WMS = 'warehouse-sys-api'
export const CARRIERS = 'carriers-sys-api'
export const SHIPMENTS = 'shipments-prc-api'
export { CONSUMER }
export const APPS = [WMS, CARRIERS, SHIPMENTS, CONSUMER]
export const ENVS = ['Sandbox', 'Production']
export const short = (env) => (env === 'Production' ? 'prd' : 'sbx')
export const SFTP_HOST = 'sftp.brightmart.lab'
export const QUEUE = { Sandbox: 'order-events', Production: 'order-events-prd' }
export const SFTP_USER = { Sandbox: 'mule_warehouse', Production: 'mule_warehouse_prd' }
export const SFTP_FOLDER = { Sandbox: '/warehouse/sbx/in', Production: '/warehouse/prd/in' }
export const SFTP_PASSWORD = { Sandbox: 'Pick-Sbx-2026', Production: 'Pick-Prd-2026' } // made-up lab values
export const WMS_HOST = { Sandbox: 'wms-test.brightmart.lab', Production: 'wms.brightmart.lab' }
export const CARRIER_URL = { Sandbox: 'https://sandbox.bayline.example/v3', Production: 'https://api.bayline.example/v3' }
export const API_ID = {
  [WMS]: { Sandbox: '18811351', Production: '18911351' },
  [CARRIERS]: { Sandbox: '18819270', Production: '18919270' },
  [SHIPMENTS]: { Sandbox: '18832228', Production: '18932228' },
}
export const PLATFORM_ID = { Sandbox: 'sbx-4f1c9a', Production: 'prd-81b0e2' }
export const SHIPMENT_CLIENT_ID = { Sandbox: 'f81f-1413', Production: 'eb96-f9e8' }
export const urlOf = (app, env) => `https://${app}-lab1a2.internal-${short(env)}.usa-e2.cloudhub.example/api`
export const mqIdOf = (state, env) => clientApps(state, env).find((c) => c.name === CONSUMER)?.clientId ?? ''
export const PLACEHOLDER = 'from-key-vault'

// the properties of each app in an environment, without the protected ones
export function propsFor(state, name, env) {
  if (name === WMS) return { 'wms.host': WMS_HOST[env], 'api.id': API_ID[WMS][env], 'anypoint.platform.client_id': PLATFORM_ID[env] }
  if (name === CARRIERS) return { 'carrier.url': CARRIER_URL[env], 'api.id': API_ID[CARRIERS][env], 'anypoint.platform.client_id': PLATFORM_ID[env] }
  if (name === SHIPMENTS)
    return {
      'orders-sys.url': urlOf('orders-sys-api', env), 'carriers-sys.url': urlOf(CARRIERS, env), 'notifications-sys.url': urlOf('notifications-sys-api', env),
      'client.id': SHIPMENT_CLIENT_ID[env], 'http.timeout': '6000', 'api.id': API_ID[SHIPMENTS][env], 'anypoint.platform.client_id': PLATFORM_ID[env],
    }
  return { 'queue.name': QUEUE[env], 'mq.clientId': mqIdOf(state, env), 'sftp.host': SFTP_HOST, 'sftp.user': SFTP_USER[env], 'sftp.folder': SFTP_FOLDER[env] }
}
export const SECRET_KEYS = {
  [WMS]: ['wms.password', 'anypoint.platform.client_secret'],
  [CARRIERS]: ['carrier.apikey', 'anypoint.platform.client_secret'],
  [SHIPMENTS]: ['client.secret', 'anypoint.platform.client_secret'],
  [CONSUMER]: ['mq.clientSecret', 'warehouse.sftp.password'],
}

const clone = (x) => JSON.parse(JSON.stringify(x))
const ORDER_ITEMS = [
  [[{ sku: 'H-100', qty: 2 }], 'delivery'],
  [[{ sku: 'H-200', qty: 1 }], 'delivery'],
  [[{ sku: 'H-100', qty: 1 }], 'ship'],
]

function build() {
  let s = openConsole()
  // three customers paid in the web shop: their orders wait for the warehouse (the shop runs on Sandbox)
  for (const [items, fulfilment] of ORDER_ITEMS) s = shopCall(s, { type: 'checkout', items, fulfilment }).state
  s = clone(finishDeploys(s))
  s.apps = s.apps.filter((a) => !APPS.includes(a.name))
  s.jars = s.jars.filter((j) => !APPS.includes(typeof j === 'string' ? j : j.pkg))
  // API Manager: the Production instance of the Warehouse System API, made by the platform team before the go-live
  const wmsApi = s.apis.find((a) => a.env === 'Sandbox' && a.label === `${WMS}-sbx`)
  s.apis.push(newApi(API_ID[WMS].Production, { ...clone(wmsApi), env: 'Production', label: `${WMS}-prd`, alerts: [] }))
  s.apis.at(-1).id = API_ID[WMS].Production
  // MQ: the Production queue of the order events, and a client app of the consumer in each environment
  s.queues.push(
    { name: QUEUE.Production, type: 'Standard queue', dlq: `${QUEUE.Production}-dlq`, attempts: 5, messages: [] },
    { name: `${QUEUE.Production}-dlq`, type: 'Standard queue', dlq: '', attempts: 5, messages: [] },
  )
  for (const env of ENVS) s = addClientApp(s, env, CONSUMER)
  // SFTP: one user of the warehouse per environment, each in its own folder
  for (const env of ENVS) {
    s = addServerUser(s, SFTP_HOST, SFTP_USER[env], { password: SFTP_PASSWORD[env], home: `/warehouse/${short(env)}` })
    s = makeDir(s, SFTP_HOST, SFTP_FOLDER[env])
  }
  // the order events of the three orders wait on the queue: nobody takes them yet
  const orders = s.shop.orders
  const event = (o) => JSON.stringify({ type: 'order.confirmed', orderId: o.orderId, customerId: o.customerId, total: o.total, items: o.items.map((i) => ({ sku: i.sku, qty: i.qty })) })
  const waiting = (list, o) => list.push({ id: `m-shop-${o.orderId}`, body: event(o), deliveries: 0, t: s.clock })
  for (const o of orders) waiting(s.queues.find((q) => q.name === QUEUE.Sandbox).messages, o)
  waiting(s.queues.find((q) => q.name === QUEUE.Production).messages, orders[0])
  // Key Vault: what the warehouse apps need and the other apps did not have yet
  const vault = (app, key, env, value) => {
    s = addVersion(s, secretNameFor(app, key, env), value, { contentType: /password/i.test(key) ? 'password' : 'client secret' })
  }
  vault(WMS, 'wms.password', 'Production', 'wms-prd-2026')
  for (const env of ENVS) {
    vault(CONSUMER, 'mq.clientSecret', env, clientApps(s, env).find((c) => c.name === CONSUMER).clientSecret)
    vault(CONSUMER, 'warehouse.sftp.password', env, SFTP_PASSWORD[env])
  }
  // the morning of the go-live: the logs and events of the console so far go, the configuration and the data stay
  s = clone(s)
  s.seen = {}
  s.lastCalls = []
  s.events = []
  s.mail = []
  s.traffic = []
  s.links = {}
  for (const a of s.apps) {
    a.logs = []
    delete a.history
  }
  for (const q of Object.values(s.systems?.servers ?? {})) q.log = []
  for (const v of Object.values(s.systems?.vaults ?? {})) v.log = []
  return s
}

let made = null
export const startState = () => structuredClone((made ??= build()))
