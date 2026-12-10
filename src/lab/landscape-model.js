// The Brightmart landscape as one model: channels, the three API layers, the System APIs and the systems behind them.
// It is built from the definitions of the estate (platform-enterprise-packages.js) and a table for the 24 integration
// System APIs of go-live parts 1 to 7. Nothing here reads a lab state: the screen and the checks add the state.
import { DEPLOYED, estateDef, SAMPLE } from './platform-enterprise-packages.js'
import { SHOP_ROUTES } from './platform-shop.js'

// the systems, with the console screen where each one lives
export const SYSTEMS = {
  sap: { name: 'SAP S/4HANA', product: 'SAP', hint: 'IDocs (WE02), sales orders (VA03)' },
  salesforce: { name: 'Salesforce', product: 'Salesforce', hint: 'Accounts and the API usage' },
  sql: { name: 'SQL Server brightmart-sql', product: 'Databases', hint: 'POS and order tables' },
  oracle: { name: 'Oracle brightmart-ora', product: 'Databases', hint: 'Carrier shipments and events' },
  snowflake: { name: 'Snowflake', product: 'Snowflake', hint: 'STOCK_LEVELS and the load history' },
  kafka: { name: 'Kafka brightmart-events', product: 'Kafka', hint: 'Topics, offsets and consumer groups' },
  mq: { name: 'Anypoint MQ', product: 'MQ', hint: 'Queues and dead letter queues' },
  activemq: { name: 'ActiveMQ', product: 'ActiveMQ', hint: 'JMS queues of the broker' },
  servicebus: { name: 'Azure Service Bus', product: 'Azure Service Bus', hint: 'Queues and subscriptions' },
  sftp: { name: 'SFTP server', product: 'SFTP and FTP', hint: 'Folders of the suppliers' },
  ftp: { name: 'FTP server', product: 'SFTP and FTP', hint: 'The legacy POS export' },
  azfiles: { name: 'Azure Files', product: 'Azure Files', hint: 'The scanner share of the warehouse' },
  azblob: { name: 'Azure Blob Storage', product: 'Azure Blob Storage', hint: 'The customer export container' },
  keyvault: { name: 'Azure Key Vault', product: 'Azure Key Vault', hint: 'Secrets and their versions' },
  mail: { name: 'Mail server', product: 'Mail server', hint: 'SMTP and IMAP mailboxes' },
  workday: { name: 'Workday', product: 'Workday', hint: 'Workers and reports' },
  servicenow: { name: 'ServiceNow', product: 'ServiceNow', hint: 'Incidents' },
  dynamics: { name: 'Dynamics and SharePoint', product: 'Dynamics and SharePoint', hint: 'Dataverse accounts and the contract library' },
  shopify: { name: 'Shopify', product: 'Shopify', hint: 'Orders and webhooks' },
  epic: { name: 'Epic (FHIR)', product: 'Epic (FHIR)', hint: 'Patients and observations' },
  hl7: { name: 'HL7 interface engine', product: 'HL7 interfaces', hint: 'ADT messages and ACKs' },
  aws: { name: 'AWS', product: 'AWS', hint: 'S3 bucket and SQS queue' },
  b2b: { name: 'Anypoint Partner Manager', product: 'Partner Manager', hint: 'EDI transmissions and 997 acknowledgments' },
  splunk: { name: 'Splunk', product: 'Splunk', hint: 'The logs that the apps forward' },
  // the stand-ins: the lab answers with the example of the route
  pim: { name: 'PIM', product: 'Backends', hint: 'Stand-in system' },
  pricing: { name: 'Price and promotion engine', product: 'Backends', hint: 'Stand-in system' },
  oms: { name: 'Order management system', product: 'Backends', hint: 'Stand-in system' },
  psp: { name: 'Tidewater Pay (PSP)', product: 'Backends', hint: 'Stand-in system' },
  wms: { name: 'Warehouse management system', product: 'Backends', hint: 'Stand-in system' },
  carriers: { name: 'Carrier APIs', product: 'Backends', hint: 'Stand-in system' },
  loyalty: { name: 'Loyalty platform', product: 'Backends', hint: 'Stand-in system' },
  commerce: { name: 'Commerce platform', product: 'Backends', hint: 'Stand-in system' },
}
// the backend id of an estate System API (platform-enterprise-packages.js) and the system it stands for
export const BACKEND_SYSTEM = { erp: 'sap', crm: 'salesforce', pim: 'pim', oms: 'oms', psp: 'psp', wms: 'wms', carriers: 'carriers', posdb: 'sql', planning: 'snowflake', loyalty: 'loyalty', pricing: 'pricing', commerce: 'commerce', edi: 'b2b', notify: 'mail', hr: 'workday' }

// the 24 integration System APIs of parts 1 to 7: what each one fronts, and what starts it
export const INTEGRATIONS = {
  'order-history-sys-api': { systems: ['keyvault', 'sql'], source: 'a schedule, every 5 minutes', what: 'copies new orders into the order history database' },
  'carrier-events-sys-api': { systems: ['oracle'], source: 'a carrier event posted to the API', what: 'inserts a tracking event and sets the shipment status' },
  'stock-dw-sys-api': { systems: ['snowflake'], source: 'a schedule, every 15 minutes', what: 'loads the stock snapshot into Snowflake' },
  'order-events-sys-api': { systems: ['kafka'], source: 'an order event', what: 'publishes the order event to the topic order-events.v1' },
  'warehouse-events-sys-api': { systems: ['kafka'], source: 'the Kafka topic', what: 'reads the order events in a consumer group' },
  'returns-queue-sys-api': { systems: ['mq'], source: 'a return request', what: 'publishes to the return queue and books a refund per request' },
  'refund-ledger-sys-api': { systems: ['activemq'], source: 'a refund', what: 'books each refund of the JMS queue in the ledger' },
  'store-pickup-sys-api': { systems: ['servicebus'], source: 'a store pickup', what: 'sends the pickup to the queue and tells the customer by SMS' },
  'stock-files-sys-api': { systems: ['sftp'], source: 'a stock file of the supplier', what: 'loads the stock CSV of Brightline Supply' },
  'pos-export-sys-api': { systems: ['ftp'], source: 'a sales zip of the POS', what: 'extracts the receipts of the stores' },
  'customer-export-sys-api': { systems: ['azblob', 'keyvault'], source: 'a schedule, 02:00 UTC', what: 'exports the changed customers to a blob' },
  'scanner-files-sys-api': { systems: ['azfiles'], source: 'a scan file of a handheld scanner', what: 'books the counts of the warehouse scanners' },
  'loyalty-crm-sys-api': { systems: ['salesforce'], source: 'a schedule, every 5 minutes', what: 'upserts the loyalty members as Accounts' },
  'sap-orders-sys-api': { systems: ['sap'], source: 'an order for SAP', what: 'sends an ORDERS05 IDoc and logs the IDocs SAP sends back' },
  'order-mail-sys-api': { systems: ['mail'], source: 'an order, or a mail in the INBOX', what: 'sends the confirmation mail and reads the mail of customers' },
  'b2b-orders-sys-api': { systems: ['b2b'], source: 'an EDI 850 mapped by Partner Manager', what: 'creates an order for each purchase order of a partner' },
  'workday-workers-sys-api': { systems: ['workday'], source: 'a schedule, every 15 minutes', what: 'sends the active workers to the identity hub' },
  'servicenow-incidents-sys-api': { systems: ['servicenow'], source: 'a monitoring alert', what: 'opens or updates an incident' },
  'dynamics-customers-sys-api': { systems: ['dynamics'], source: 'a customer change', what: 'upserts the customer in Dataverse and files contracts in SharePoint' },
  'shopify-orders-sys-api': { systems: ['mq'], source: 'the order queue', what: 'stores the orders of the queue' },
  'shopify-webhooks-sys-api': { systems: ['shopify', 'mq'], source: 'a Shopify webhook', what: 'checks the signature and queues the order' },
  'epic-patients-sys-api': { systems: ['epic'], source: 'a schedule, every 15 minutes', what: 'reads patients and vital signs from Epic' },
  'hl7-adt-sys-api': { systems: ['hl7'], source: 'an HL7 ADT message', what: 'validates the message and forwards it to the LIS' },
  'pod-aws-sys-api': { systems: ['aws'], source: 'a proof of delivery of a carrier', what: 'writes the POD to S3 and sends an event to SQS' },
}

// the parties outside Brightmart and the Experience API (or entry System API) each one uses
export const CHANNELS = [
  { id: 'web', name: 'Web shop', who: 'Brightmart Web Shop', entry: ['web-shop-exp-api'] },
  { id: 'mobile', name: 'Mobile app', who: 'Brightmart Mobile App', entry: ['mobile-app-exp-api'] },
  { id: 'tablet', name: 'Store tablet', who: 'Store Tablet', entry: ['store-tablet-exp-api'] },
  { id: 'partner', name: 'Partner B2B and EDI', who: 'Driftwood Cafes, Bayside Foods', entry: ['partner-b2b-exp-api', 'b2b-orders-sys-api'] },
  { id: 'supplier', name: 'Suppliers', who: 'Northwind Supplies, Brightline Supply', entry: ['supplier-exp-api', 'stock-files-sys-api'] },
  { id: 'carrier', name: 'Carriers', who: 'Bayline Logistics', entry: ['pod-aws-sys-api', 'carrier-events-sys-api'] },
  { id: 'hospital', name: 'Bayview Health', who: 'Epic and the ADT feed', entry: ['hl7-adt-sys-api', 'epic-patients-sys-api'] },
  { id: 'internal', name: 'Brightmart staff and systems', who: 'HR, stores, warehouse, monitoring', entry: ['workday-workers-sys-api', 'pos-export-sys-api', 'scanner-files-sys-api', 'servicenow-incidents-sys-api', 'loyalty-crm-sys-api'] },
  { id: 'shopify', name: 'Shopify store', who: 'The live web store', entry: ['shopify-webhooks-sys-api'] },
]

export const defOf = (name) => estateDef(name)
export const isIntegration = (name) => Boolean(INTEGRATIONS[name])
export const layerOf = (name) => defOf(name)?.layer ?? (INTEGRATIONS[name] ? 'System' : null)
export const estateApps = () => DEPLOYED.map((d) => d.name)
export const allApps = () => [...estateApps(), ...Object.keys(INTEGRATIONS)]
export const callsOfApp = (name) => [...new Set((defOf(name)?.routes ?? []).flatMap((r) => r.calls.map((c) => c[0])))]
export const systemsOfApp = (name) => {
  const d = defOf(name)
  if (d?.backend) return [BACKEND_SYSTEM[d.backend.id]].filter(Boolean)
  return INTEGRATIONS[name]?.systems ?? []
}
export const backendIdOf = (name) => defOf(name)?.backend?.id ?? null

function closure(start, next) {
  const seen = new Set()
  const visit = (n) => !seen.has(n) && (seen.add(n), next(n).forEach(visit))
  visit(start)
  seen.delete(start)
  return seen
}
// every app that the app calls, directly or not
export const downstreamApps = (name) => closure(name, callsOfApp)
export const callersOf = (name) => allApps().filter((a) => callsOfApp(a).includes(name))
export const upstreamApps = (name) => closure(name, callersOf)
export const downstreamSystems = (name) => [...new Set([name, ...downstreamApps(name)].flatMap(systemsOfApp))]
export const channelsOf = (name) => {
  const set = new Set([name, ...upstreamApps(name)])
  return CHANNELS.filter((c) => c.entry.some((e) => set.has(e)))
}

// ---------- the planned path of one request ----------

const fill = (p, vars = {}) => p.replace(/\{(\w+)\}/g, (all, k) => vars[k] ?? SAMPLE[k] ?? all)
const patternOf = (route) => new RegExp(`^${route.p.replace(/\{(\w+)\}/g, '([\\w-]+)')}$`)
export const routeOf = (app, method, path) => {
  const clean = String(path).split('?')[0]
  const found = (routes) => routes?.find((r) => r.m === method && patternOf(r).test(clean))
  // a route of the shop apps is not in the definitions of the estate (platform-shop.js)
  return found(defOf(app)?.routes) ?? found(SHOP_ROUTES[app]) ?? null
}
// the tree of calls that a route makes, from the definitions: { app, m, p, system, children, soft }
export function planOf(app, method, path, soft = false, depth = 0) {
  const route = depth < 6 ? routeOf(app, method, path) : null
  const vars = {}
  if (route) {
    const hit = String(path).split('?')[0].match(patternOf(route))
    ;[...route.p.matchAll(/\{(\w+)\}/g)].forEach((m, i) => (vars[m[1]] = hit[i + 1]))
  }
  const children = (route?.calls ?? []).map(([to, m, p, mode]) => planOf(to, m, fill(p, vars), mode === 'fallback' || mode === 'pending', depth + 1))
  return { app, m: method, p: path, layer: layerOf(app), systems: systemsOfApp(app), children, soft }
}
export const planApps = (plan) => [plan.app, ...plan.children.flatMap(planApps)]
