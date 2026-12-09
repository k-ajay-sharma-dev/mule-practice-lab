// Business objects of the landscape and the lineage of a change: where the record lives, which apps carry it, which
// systems hold a copy and how each copy is read. A copy is { id, label, role, system, app, how, via, shape, test }.
//   role: 'record' is the system of record, 'copy' is a stored copy, 'live' is read from the record at each request (no copy)
//   test: { read } reads the value in the system, { landed } looks for a new record, { log } for a log line of the app,
//         { body } for a value in the answer of a step
import { sideView } from './platform-sides.js'
import { api, flow, custom } from './landscape-run.js'
import { NAMES } from './landscape-probes.js'
import { requestTest as requestB2bTest } from './platform-b2b.js'
import { createTestOrder } from './platform-shopify.js'

const PRD = 'Production'
const BRIGHT = 'Brightmart Web Shop'
const edit = (state, env, fn) => {
  const s = structuredClone(state)
  fn(env === PRD ? sideView(s, PRD) : s, s)
  return s
}
const acct = (v, env, id) => v.salesforce?.orgs?.[env]?.records?.Account?.find((a) => a.Brightmart_Customer_Id__c === id)
const lastMail = (v, addr) => v.mailServer?.accounts?.[addr]?.folders?.INBOX?.at(-1)?.text ?? ''
const rec = (o) => ({ role: 'record', ...o })
const cp = (o) => ({ role: 'copy', ...o })
const live = (o) => ({ role: 'live', ...o })
const rx = (s) => new RegExp(String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))

export const OBJECTS = [
  { id: 'customer', title: 'Customer name', input: { label: 'New name of customer C-7', def: 'Mara Quinn-Hale' }, record: 'salesforce',
    apply: (s, env, val) => edit(s, env, (v) => { const a = acct(v, env, 'C-7'); if (a) { a.Name = val; a.LastModifiedDate = '2026-11-19T09:30:00.000+0000'; a.LastModifiedBy = 'you' } }),
    steps: (val) => [
      api({ title: 'The mobile app opens the profile', as: 'Brightmart Mobile App', app: 'mobile-app-exp-api', m: 'GET', p: () => '/me/C-7' }),
      api({ title: 'The customer orders in the web shop', as: BRIGHT, app: 'web-shop-exp-api', m: 'POST', p: () => '/checkout', body: () => '{"cartId":"K-61","customerId":"C-7","sku":"H-100","qty":1}' }),
      api({ title: 'The customer change goes to Dynamics', app: 'dynamics-customers-sys-api', m: 'POST', p: () => '/customers', body: () => JSON.stringify({ accountNumber: 'C-7', name: val, city: 'Harborview' }) }),
    ],
    copies: [
      rec({ id: 'sf', label: 'Salesforce Account C-7', system: 'salesforce', app: 'customers-sys-api', how: 'edited at the source', via: [], shape: (v) => `Account.Name = "${v}"`, test: { read: (v, env) => acct(v, env, 'C-7')?.Name } }),
      live({ id: 'profile', label: 'Profile answer to the mobile app', system: 'salesforce', app: 'customers-prc-api', how: 'API call, read at each request', via: ['mobile-app-exp-api', 'customers-prc-api', 'customers-sys-api'], shape: (v) => `{"name":"${v}"} from SOQL SELECT Name ... WHERE Brightmart_Customer_Id__c = 'C-7'`, test: { body: [0, (val) => rx(val)] } }),
      cp({ id: 'mail', label: 'Order confirmation mail', system: 'mail', app: 'notifications-sys-api', how: 'API call at the next order', via: ['web-shop-exp-api', 'orders-prc-api', 'customers-sys-api', 'notifications-sys-api'], shape: (v) => `Hello ${v}, thank you for your order`, test: { read: (v) => lastMail(v, 'mara.quinn@mail.example').match(/Hello ([^,\n]+)/)?.[1] } }),
      cp({ id: 'dv', label: 'Dataverse account C-7', system: 'dynamics', app: 'dynamics-customers-sys-api', how: 'API call (PATCH upsert)', via: ['dynamics-customers-sys-api'], shape: (v) => `accounts(accountnumber='C-7') name = "${v}"`, test: { read: (v) => v.msgraph?.dv?.tables?.account?.rows?.find((r) => r.accountnumber === 'C-7')?.name } }),
    ] },
  { id: 'loyalty-tier', title: 'Loyalty tier of a member', input: { label: 'Tier typed in Salesforce for Gull Rock Coffee', def: 'Gold' }, record: 'loyalty', want: () => 'Silver',
    apply: (s, env, val) => edit(s, env, (v) => { const a = acct(v, env, 'HC-30001'); if (a) a.Loyalty_Tier__c = val }),
    steps: () => [flow({ title: 'The loyalty sync runs', app: 'loyalty-crm-sys-api', flow: 'loyalty-customer-sync' })],
    copies: [
      rec({ id: 'loyalty', label: 'Loyalty platform (member HC-30001)', system: 'loyalty', app: 'loyalty-crm-sys-api', how: 'the system of record: the list of members of loyalty-crm-sys-api', via: [], shape: () => 'tier = Silver', test: { fixed: 'Silver' } }),
      cp({ id: 'sf', label: 'Salesforce Account tier', system: 'salesforce', app: 'loyalty-crm-sys-api', how: 'schedule, every 5 minutes (upsert on Brightmart_Customer_Id__c)', via: ['loyalty-crm-sys-api'], shape: () => 'Account.Loyalty_Tier__c = "Silver"', test: { read: (v, env) => acct(v, env, 'HC-30001')?.Loyalty_Tier__c } }),
    ] },
  { id: 'stock-sap', title: 'Warehouse stock of H-100 (SAP)', input: { label: 'New unrestricted stock', def: '512' }, record: 'sap',
    apply: (s, env, val) => edit(s, env, (v) => { if (v.sap?.materials?.['H-100']) v.sap.materials['H-100'].unrestricted = Number(val) }),
    steps: () => [api({ title: 'A Process API reads the stock', as: 'process', app: 'inventory-sys-api', m: 'GET', p: () => '/stock/H-100' })],
    copies: [
      rec({ id: 'sap', label: 'SAP material H-100, plant 1000', system: 'sap', app: 'inventory-sys-api', how: 'edited at the source (MMBE)', via: [], shape: (v) => `MARD-LABST = ${v}`, test: { read: (v) => String(v.sap?.materials?.['H-100']?.unrestricted) } }),
      live({ id: 'inv', label: 'Answer of inventory-sys-api', system: 'sap', app: 'inventory-sys-api', how: 'BAPI_MATERIAL_AVAILABILITY at each request', via: ['inventory-sys-api'], shape: (v) => `{"onHand":${v},...} from AV_QTY_PLT`, test: { body: [0, (val) => rx(`"onHand":${val}`)] } }),
    ] },
  { id: 'stock-pos', title: 'Stock count of store S-12 (POS)', input: { label: 'New count of H-100 in S-12', def: '27' }, record: 'sql',
    apply: (s, env, val) => edit(s, env, (v) => { const r = v.databases?.servers?.['brightmart-sql']?.tables?.['dbo.pos_store_stock']?.rows?.find((x) => x.store_id === 'S-12' && x.sku === 'H-100'); if (r) r.on_hand = Number(val) }),
    steps: () => [api({ title: 'A Process API reads the store count', as: 'process', app: 'pos-sys-api', m: 'GET', p: () => '/stores/S-12/stock/H-100' })],
    copies: [
      rec({ id: 'sql', label: 'SQL Server dbo.pos_store_stock', system: 'sql', app: 'pos-sys-api', how: 'edited at the source (the store systems)', via: [], shape: (v) => `on_hand = ${v}`, test: { read: (v) => String(v.databases?.servers?.['brightmart-sql']?.tables?.['dbo.pos_store_stock']?.rows?.find((x) => x.store_id === 'S-12' && x.sku === 'H-100')?.on_hand) } }),
      live({ id: 'pos', label: 'Answer of pos-sys-api', system: 'sql', app: 'pos-sys-api', how: 'SELECT at each request', via: ['pos-sys-api'], shape: (v) => `{"onHand":${v}}`, test: { body: [0, (val) => rx(`"onHand":${val}`)] } }),
    ] },
  { id: 'order', title: 'A new order (cart reference)', input: { label: 'Cart reference', def: 'K-7001' }, record: 'oms',
    steps: (val) => [
      api({ title: 'The customer pays', as: BRIGHT, app: 'web-shop-exp-api', m: 'POST', p: () => '/checkout', body: () => JSON.stringify({ cartId: val, payment: 'card', customerId: 'C-7', sku: 'H-100', qty: 1 }) }),
      api({ title: 'The order event is published', app: 'order-events-sys-api', m: 'POST', p: () => '/orders/test-events?count=1', wait: 2, listeners: ['warehouse-events-sys-api'] }),
      flow({ title: 'The order history is copied', app: 'order-history-sys-api', flow: 'history-sync-flow' }),
    ],
    copies: [
      rec({ id: 'oms', label: 'Order management system (stand-in)', system: 'oms', app: 'orders-sys-api', how: 'API call POST /orders', via: ['web-shop-exp-api', 'orders-prc-api', 'orders-sys-api'], shape: (v) => `{"orderId":"O-2001","cartId":"${v}"}`, test: { body: [0, () => /CONFIRMED/] } }),
      cp({ id: 'sap', label: 'SAP sales order of the web shop', system: 'sap', app: 'inventory-sys-api', how: 'API call (BAPI_SALESORDER_CREATEFROMDAT2)', via: ['web-shop-exp-api', 'orders-prc-api', 'inventory-sys-api'], shape: (v) => `VBAK-BSTNK = ${v}; VBAP-MATNR = H-100`, test: { landed: ['sap', (val) => rx(`reference ${val}`)] } }),
      cp({ id: 'mail', label: 'Confirmation mail', system: 'mail', app: 'notifications-sys-api', how: 'API call (SMTP)', via: ['orders-prc-api', 'notifications-sys-api'], shape: () => 'Your Brightmart order O-2001 is confirmed', test: { landed: ['mail', () => /confirmed/] } }),
      cp({ id: 'kafka', label: 'Kafka event order-events.v1', system: 'kafka', app: 'order-events-sys-api', how: 'event (producer)', via: ['order-events-sys-api'], shape: () => '{"orderId":"T-90xx","status":"CREATED"} on a partition', test: { landed: ['kafka', () => /offset/] } }),
      cp({ id: 'wh', label: 'Warehouse system (consumer group)', system: 'kafka', app: 'warehouse-events-sys-api', how: 'listener of the topic, group warehouse-orders', via: ['order-events-sys-api', 'warehouse-events-sys-api'], shape: () => 'order stored by the consumer', test: { log: ['warehouse-events-sys-api', /Stored [1-9]\d* orders/] } }),
      cp({ id: 'hist', label: 'Order history database', system: 'keyvault', app: 'order-history-sys-api', how: 'schedule, every 5 minutes (password from Key Vault)', via: ['order-history-sys-api'], shape: () => 'row copied as svc_order_history', test: { log: ['order-history-sys-api', /Connected to/] } }),
    ] },
  { id: 'shipment', title: 'Shipment status', input: { label: 'New status of shipment 500103', def: 'IN_TRANSIT' }, record: 'oracle',
    steps: (val) => [api({ title: 'The carrier posts the event', app: 'carrier-events-sys-api', m: 'POST', p: () => '/tracking-events', body: () => JSON.stringify({ shipmentId: 500103, status: val, location: 'Rotterdam' }) })],
    copies: [
      rec({ id: 'evt', label: 'Oracle SHIPMENT_EVENTS (new row)', system: 'oracle', app: 'carrier-events-sys-api', how: 'API call, one transaction', via: ['carrier-events-sys-api'], shape: (v) => `INSERT ... (SHIPMENT_ID 500103, STATUS '${v}')`, test: { landed: ['oracle', (val) => rx(`500103 ${val}`)] } }),
      cp({ id: 'ship', label: 'Oracle SHIPMENTS.STATUS', system: 'oracle', app: 'carrier-events-sys-api', how: 'same transaction (UPDATE)', via: ['carrier-events-sys-api'], shape: (v) => `UPDATE SHIPMENTS SET STATUS = '${v}'`, test: { landed: ['oracle', (val) => rx(`status ${val}`)] } }),
    ] },
  { id: 'pod', title: 'Proof of delivery', input: { label: 'Name that signed', def: 'A. Reyes' }, record: 'aws',
    steps: (val) => [api({ title: 'The carrier posts the POD', app: 'pod-aws-sys-api', m: 'POST', p: () => '/pod', wait: 2, body: (x) => JSON.stringify({ shipment: `SL-${x.n}`, order: 'O-2001', deliveredAt: '2026-11-19T10:00:00Z', signedBy: val }) })],
    copies: [
      rec({ id: 's3', label: 'S3 object pod/<date>/<shipment>.json', system: 'aws', app: 'pod-aws-sys-api', how: 'API call (Put Object)', via: ['pod-aws-sys-api'], shape: (v) => `{"signedBy":"${v}",...}`, test: { landed: ['aws', () => /S3 object/] } }),
      cp({ id: 'sqs', label: 'SQS event, then the order is marked delivered', system: 'aws', app: 'pod-aws-sys-api', how: 'event (queue listener, 2 consumers)', via: ['pod-aws-sys-api'], shape: () => '{"shipment":"SL-...","order":"O-2001"}', test: { log: ['pod-aws-sys-api', /marked delivered/] } }),
    ] },
  { id: 'return', title: 'A return and its refund', input: { label: 'Reason of the return', def: 'damaged' }, record: 'oms',
    steps: (val) => [
      api({ title: 'The assistant registers the return', as: 'Store Tablet', app: 'store-tablet-exp-api', m: 'POST', p: () => '/returns', body: () => JSON.stringify({ orderId: 'O-2001', customerId: 'C-7', reason: val }) }),
      api({ title: 'The refund goes to Anypoint MQ', app: 'returns-queue-sys-api', m: 'POST', p: () => '/returns/test?count=1', wait: 2 }),
      api({ title: 'The refund goes to the ledger', app: 'refund-ledger-sys-api', m: 'POST', p: () => '/refunds/test?count=1', wait: 1 }),
    ],
    copies: [
      rec({ id: 'ret', label: 'Return R-310 (Returns Process API)', system: 'psp', app: 'returns-prc-api', how: 'API call POST /returns', via: ['store-tablet-exp-api', 'returns-prc-api'], shape: (v) => `{"returnId":"R-310","reason":"${v}"}`, test: { body: [0, () => /REFUND_PENDING/] } }),
      cp({ id: 'mail', label: 'Return mail to the customer', system: 'mail', app: 'notifications-sys-api', how: 'API call (SMTP)', via: ['returns-prc-api', 'notifications-sys-api'], shape: () => 'Your return for order O-2001 is registered', test: { landed: ['mail', () => /return/] } }),
      cp({ id: 'mq', label: 'Refund booked from Anypoint MQ', system: 'mq', app: 'returns-queue-sys-api', how: 'queue subscriber, AUTO ack', via: ['returns-queue-sys-api'], shape: () => 'return request on returns-refunds', test: { log: ['returns-queue-sys-api', /Refund of/] } }),
      cp({ id: 'ledger', label: 'Refund ledger (ActiveMQ)', system: 'activemq', app: 'refund-ledger-sys-api', how: 'JMS listener, one transaction per message', via: ['refund-ledger-sys-api'], shape: () => 'message on RETURNS.REFUNDS', test: { log: ['refund-ledger-sys-api', /Booked [1-9]/] } }),
    ] },
  { id: 'po', title: 'Supplier purchase order', input: { label: 'Quantity of H-100', def: '480' }, record: 'sap',
    steps: (val) => [api({ title: 'Purchasing creates the purchase order', as: 'experience', app: 'purchasing-prc-api', m: 'POST', p: () => '/purchase-orders', body: () => JSON.stringify({ sku: 'H-100', qty: Number(val) }) })],
    copies: [
      rec({ id: 'po', label: 'SAP purchase order (BAPI_PO_CREATE1)', system: 'sap', app: 'purchase-orders-sys-api', how: 'API call', via: ['purchasing-prc-api', 'purchase-orders-sys-api'], shape: (v) => `EKPO-MENGE = ${v}, vendor 300100`, test: { body: [0, () => /"poId":"45\d{8}"/] } }),
      cp({ id: 'edi', label: 'EDI 850 to Northwind', system: 'b2b', app: 'edi-sys-api', how: 'API call, AS2 transmission', via: ['purchasing-prc-api', 'edi-sys-api'], shape: (v) => `PO1*1*${v}*EA*0.92**BP*NW-H-100`, test: { landed: ['b2b', () => /850 sent to northwind/] } }),
    ] },
  { id: 'edi', title: 'EDI 850 order of a partner', input: { label: 'Quantity ordered for the SAP order', def: '2' }, record: 'b2b',
    steps: (val) => [
      custom({ title: 'Bayside Foods sends a test 850', apps: ['b2b-orders-sys-api'], systems: ['b2b'], listeners: ['b2b-orders-sys-api'], wait: 5, run: (s, env) => (env === PRD ? sideView(requestB2bTest(sideView(s, PRD), 'bayside-foods'), PRD) : requestB2bTest(s, 'bayside-foods')) }),
      api({ title: 'The order is sent to SAP', app: 'sap-orders-sys-api', m: 'POST', p: () => '/orders', body: () => JSON.stringify({ customer: '4712', material: 'H-1300', qty: Number(val) }) }),
    ],
    copies: [
      rec({ id: 'in', label: 'EDI 850 received (Partner Manager)', system: 'b2b', app: 'b2b-orders-sys-api', how: 'AS2 receive, validation', via: [], shape: () => 'ISA*...*GS*PO*...ST*850*PO1*...', test: { landed: ['b2b', () => /850 received/] } }),
      cp({ id: '997', label: 'EDI 997 acknowledgment', system: 'b2b', app: 'b2b-orders-sys-api', how: 'Partner Manager answers by itself', via: [], shape: () => 'AK1*PO*...AK9*A', test: { landed: ['b2b', () => /997 sent/] } }),
      cp({ id: 'ord', label: 'Order of the order API', system: 'b2b', app: 'b2b-orders-sys-api', how: 'poll, every minute (JSON from Partner Manager)', via: ['b2b-orders-sys-api'], shape: () => '{"purchaseOrder":"BF-10001","lines":2}', test: { log: ['b2b-orders-sys-api', /created order/] } }),
      cp({ id: 'idoc', label: 'SAP IDoc ORDERS05', system: 'sap', app: 'sap-orders-sys-api', how: 'API call (SAP connector, tRFC)', via: ['b2b-orders-sys-api', 'sap-orders-sys-api'], shape: (v) => `E1EDP01-MENGE = ${v}; E1EDP19-IDTNR = H-1300`, test: { landed: ['sap', () => /ORDERS05/] } }),
    ] },
  { id: 'worker', title: 'Worker in Workday', input: { label: 'New mail name of worker 21001', def: 'lena.hart2' }, record: 'workday',
    apply: (s, env, val) => edit(s, env, (v, st) => { const w = v.workday?.workers?.['21001']; if (w) { w.email = `${val}@brightmart.example`; w.upd = st.clock - 1000 } }),
    steps: () => [flow({ title: 'The worker feed runs', app: 'workday-workers-sys-api', flow: 'worker-feed-flow' })],
    copies: [
      rec({ id: 'wd', label: 'Workday worker 21001', system: 'workday', app: 'workday-workers-sys-api', how: 'edited at the source (business process)', via: [], shape: (v) => `Email = ${v}@brightmart.example, Last_Functionally_Updated = now`, test: { read: (v) => v.workday?.workers?.['21001']?.email } }),
      cp({ id: 'hub', label: 'Identity hub', system: 'workday', app: 'workday-workers-sys-api', how: 'schedule, every 15 minutes (RaaS delta from the watermark)', via: ['workday-workers-sys-api'], shape: (v) => `{"Employee_ID":"21001","Email":"${v}@brightmart.example"}`, test: { log: ['workday-workers-sys-api', /[1-9]\d* workers sent/] } }),
    ] },
  { id: 'patient', title: 'Patient in Epic', input: { label: 'New family name of patient 203711', def: 'Tallon-Reed' }, record: 'epic',
    apply: (s, env, val) => edit(s, env, (v) => { const p = v.epic?.patients?.find((x) => x.mrn === '203711'); if (p) p.family = val }),
    steps: () => [
      api({ title: 'A nurse reads the patient', app: 'epic-patients-sys-api', m: 'GET', p: () => '/patients/203711' }),
      flow({ title: 'The patient sync runs', app: 'epic-patients-sys-api', flow: 'patient-sync-flow' }),
    ],
    copies: [
      rec({ id: 'epic', label: 'Epic Patient 203711', system: 'epic', app: 'epic-patients-sys-api', how: 'edited at the source (registration)', via: [], shape: (v) => `Patient.name.family = "${v}"`, test: { read: (v) => v.epic?.patients?.find((x) => x.mrn === '203711')?.family } }),
      live({ id: 'read', label: 'Answer of GET /patients/203711', system: 'epic', app: 'epic-patients-sys-api', how: 'FHIR read at each request', via: ['epic-patients-sys-api'], shape: (v) => `{"family":"${v}"}`, test: { body: [0, (val) => rx(val)] } }),
      cp({ id: 'sync', label: 'Patient sync run', system: 'epic', app: 'epic-patients-sys-api', how: 'schedule, every 15 minutes (SMART backend token)', via: ['epic-patients-sys-api'], shape: () => 'vital signs of 203711 paged and synced', test: { log: ['epic-patients-sys-api', /Patient 203711/] } }),
    ] },
  { id: 'incident', title: 'Incident in ServiceNow', input: { label: 'Summary of the alert', def: 'Pick queue above 500 orders' }, record: 'servicenow',
    steps: (val) => [
      api({ title: 'Monitoring posts the alert', app: 'servicenow-incidents-sys-api', m: 'POST', p: () => '/alerts', body: (x) => JSON.stringify({ key: `WMS-${x.n}`, ci: 'wms-dub1', summary: val, impact: '2' }) }),
      api({ title: 'Monitoring posts the same alert again', app: 'servicenow-incidents-sys-api', m: 'POST', p: () => '/alerts', body: (x) => JSON.stringify({ key: `WMS-${x.n}`, ci: 'wms-dub1', summary: val, impact: '2' }) }),
    ],
    copies: [
      rec({ id: 'inc', label: 'ServiceNow incident', system: 'servicenow', app: 'servicenow-incidents-sys-api', how: 'API call (Table API), once per alert key', via: ['servicenow-incidents-sys-api'], shape: (v) => `incident.short_description = "${v}", correlation_id = WMS-n`, test: { landed: ['servicenow', (val) => rx(val)] } }),
      cp({ id: 'note', label: 'Work note on the same incident', system: 'servicenow', app: 'servicenow-incidents-sys-api', how: 'second alert with the same key: no second incident', via: ['servicenow-incidents-sys-api'], shape: () => 'work_notes += alert text', test: { log: ['servicenow-incidents-sys-api', /work note|updated|already/i] } }),
    ] },
  { id: 'shopify', title: 'Order in the Shopify store', input: { label: 'Quantity', def: '1' }, record: 'shopify',
    steps: (val) => [custom({ title: 'A test order is made in Shopify', apps: ['shopify-webhooks-sys-api', 'shopify-orders-sys-api'], systems: ['shopify', 'mq'], listeners: ['shopify-webhooks-sys-api', 'shopify-orders-sys-api'], wait: 2, run: (s, env) => (env === PRD ? sideView(createTestOrder(sideView(s, PRD), { sku: 'H-1250', qty: Number(val) }).state, PRD) : createTestOrder(s, { sku: 'H-1250', qty: Number(val) }).state) })],
    copies: [
      rec({ id: 'shop', label: 'Shopify order', system: 'shopify', app: 'shopify-webhooks-sys-api', how: 'created in the store', via: [], shape: () => '{"name":"#1002","lines":[{"sku":"H-1250"}]}', test: { landed: ['shopify', () => /Shopify order/] } }),
      cp({ id: 'queue', label: 'Message on the order queue', system: 'mq', app: 'shopify-webhooks-sys-api', how: 'webhook, HMAC checked, then Anypoint MQ publish', via: ['shopify-webhooks-sys-api'], shape: () => 'orders/create payload on shopify-orders', test: { log: ['shopify-webhooks-sys-api', /put on/] } }),
      cp({ id: 'api', label: 'Order stored by the order API', system: 'mq', app: 'shopify-orders-sys-api', how: 'queue subscriber', via: ['shopify-webhooks-sys-api', 'shopify-orders-sys-api'], shape: () => 'GET /orders/1002', test: { log: ['shopify-orders-sys-api', /stored/] } }),
    ] },
]
export const objectOf = (id) => OBJECTS.find((o) => o.id === id)
export const hereNames = NAMES
