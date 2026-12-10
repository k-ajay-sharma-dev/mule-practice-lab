// What a business event leaves behind in each system: a list of records per system before and after, and the new ones.
// A record is { k, text }; k is its identity, so a record that was there before is not new.
import { sideView } from './platform-sides.js'

const PRD = 'Production'
const list = (v) => (Array.isArray(v) ? v : [])
const obj = (v) => (v && typeof v === 'object' ? v : {})
const shorten = (t, n = 150) => (String(t).length > n ? `${String(t).slice(0, n)}...` : String(t))

// the resource names of each environment (the same names as in go-live parts 1 to 16)
export const NAMES = {
  Sandbox: { kafka: 'brightmart-events', mq: ['returns-refunds', 'shopify-orders'], broker: 'brightmart-amq', bus: 'brightmart-bus', ora: 'brightmart-ora', dw: 'BRIGHTMART_DW', sqs: 'brightmart-pod-events', bucket: 'brightmart-pod-archive', vault: 'brightmart-kv', iface: 'BVH_ADT_LIS', sftp: 'sftp.brightmart.lab', ftp: 'ftp.legacy.brightmart.lab', files: 'brightmartwarehouse', blob: 'brightmartexports' },
  Production: { kafka: 'brightmart-events-prd', mq: ['returns-refunds-prd', 'shopify-orders-prd'], broker: 'brightmart-amq-prd', bus: 'brightmart-bus-prd', ora: 'brightmart-ora-prd', dw: 'BRIGHTMART_DW_PRD', sqs: 'brightmart-pod-events-prd', bucket: 'brightmart-pod-archive-prd', vault: 'brightmart-kv-prd', iface: 'BVH_ADT_LIS_PRD', sftp: 'sftp-prd.brightmart.lab', ftp: 'ftp-prd.brightmart.lab', files: 'brightmartwarehouseprd', blob: 'brightmartexportsprd' },
}
// the systems that keep a Production side of their own are read through sideView
export const viewOf = (state, env) => (env === PRD ? sideView(state, PRD) : state)

const PROBES = {
  sap: (v) => [
    ...Object.values(obj(v.sap?.orders)).map((o) => {
      const gone = list(o.items).some((i) => i.rejected)
      return { k: `so${o.vbeln}${gone ? 'x' : ''}`, text: `Sales order ${o.vbeln} for customer ${o.kunnr}, reference ${o.po || '-'}, ${list(o.items).length} item(s)${gone ? ', all rejected (cancelled)' : ''}. SAP GUI: VA03` }
    }),
    ...list(v.sap?.idocs).map((d) => ({ k: `idoc${d.docnum}${d.dir}`, text: `IDoc ${d.docnum} ${d.idoctp}, ${d.dir === 'in' ? 'inbound' : 'outbound'}, status ${d.status}, reference ${d.ref ?? '-'}. SAP GUI: WE02` })),
  ],
  salesforce: (v, env) => {
    const org = obj(v.salesforce?.orgs?.[env])
    return [
      ...list(org.apiLog).map((a, i) => ({ k: `api${a.t}${a.client}${a.call}${a.status}${i}`, text: `API call ${a.call} by ${a.client}: ${a.status}`, by: a.client })),
      ...list(org.records?.Account).filter((a) => a.Brightmart_Customer_Id__c).map((a) => ({ k: `acc${a.Id}${a.LastModifiedDate}`, text: `Account ${a.Name} (${a.Brightmart_Customer_Id__c}), tier ${a.Loyalty_Tier__c ?? '-'}, modified by ${a.LastModifiedBy ?? '-'}`, by: /loyalty/.test(a.LastModifiedBy ?? '') ? 'loyalty-crm-sys-api' : undefined })),
    ]
  },
  mail: (v) => [
    ...list(v.mailServer?.outbound).map((m) => ({ k: `out${m.queueId}`, text: `Mail from ${m.client ?? m.from} to ${m.to}: ${m.subject}`, by: m.client })),
    ...Object.entries(obj(v.mailServer?.accounts)).flatMap(([addr, a]) => Object.entries(obj(a.folders)).flatMap(([folder, msgs]) => list(msgs).map((m) => ({ k: `mb${addr}${folder}${m.messageId}`, text: `Mail in ${addr}, folder ${folder}: ${m.subject}`, by: addr === 'webshop@brightmart.example' ? 'order-mail-sys-api' : undefined })))),
  ],
  kafka: (v, env) => {
    const c = obj(v.kafka?.clusters?.[NAMES[env].kafka])
    return Object.entries(obj(c.topics)).flatMap(([topic, t]) => list(t.partitions).flatMap((p) => Array.from({ length: Math.min(60, p.nextOffset ?? 0) }, (_, o) => ({ k: `${topic}${p.id}.${(p.nextOffset ?? 0) - 1 - o}`, text: `Topic ${topic}, partition ${p.id}, offset ${(p.nextOffset ?? 0) - 1 - o}` }))))
  },
  oracle: (v, env) => {
    const t = obj(v.databases?.servers?.[NAMES[env].ora]?.tables)
    return [
      ...list(t['BRIGHTMART.SHIPMENT_EVENTS']?.rows).map((r) => ({ k: `ev${r.EVENT_ID}`, text: `Row of SHIPMENT_EVENTS ${r.EVENT_ID}: shipment ${r.SHIPMENT_ID} ${r.STATUS} at ${r.LOCATION}` })),
      ...list(t['BRIGHTMART.SHIPMENTS']?.rows).map((r) => ({ k: `sh${r.SHIPMENT_ID}${r.STATUS}`, text: `Shipment ${r.SHIPMENT_ID} has the status ${r.STATUS}` })),
    ]
  },
  sql: (v) => {
    const t = obj(v.databases?.servers?.['brightmart-sql']?.tables)
    return ['dbo.orders', 'dbo.order_lines', 'dbo.payments'].flatMap((n) => list(t[n]?.rows).map((r) => ({ k: `${n}${JSON.stringify(r)}`, text: `Row of ${n}: ${shorten(JSON.stringify(r), 110)}` })))
  },
  snowflake: (v, env) => {
    const rows = list(v.snowflake?.dbs?.[NAMES[env].dw]?.schemas?.SUPPLY?.tables?.STOCK_LEVELS?.rows)
    return [{ k: `stock${rows.length}`, text: `STOCK_LEVELS has ${rows.length} rows`, by: 'stock-dw-sys-api' }, ...list(v.snowflake?.copies).slice(-3).map((c, i) => ({ k: `copy${list(v.snowflake?.copies).length}${i}`, text: `COPY INTO of the stage, load ${i + 1}` }))].slice(0, 1)
  },
  sftp: (v, env) => Object.keys(obj(v.systems?.servers?.[NAMES[env].sftp]?.files)).map((f) => ({ k: `sftp${f}`, text: `File ${f} on ${NAMES[env].sftp}` })),
  ftp: (v, env) => Object.keys(obj(v.systems?.servers?.[NAMES[env].ftp]?.files)).map((f) => ({ k: `ftp${f}`, text: `File ${f} on ${NAMES[env].ftp}` })),
  azfiles: (v, env) => Object.keys(obj(v.systems?.storage?.[NAMES[env].files]?.shares?.['scanner-files']?.files)).map((f) => ({ k: `az${f}`, text: `File ${f} in the share scanner-files`, by: /^picks/.test(f) ? 'scanner-files-sys-api' : undefined })),
  azblob: (v, env) => Object.keys(obj(v.systems?.storage?.[NAMES[env].blob]?.containers?.['customer-exports']?.blobs)).map((f) => ({ k: `bl${f}`, text: `Blob ${f} in customer-exports`, by: 'customer-export-sys-api' })),
  keyvault: (v, env) => list(v.systems?.vaults?.[NAMES[env].vault]?.log).map((l, i, all) => ({ k: `kv${l.t}${l.op}${i === all.length - 1 ? all.length : ''}`, text: `${l.op} ${l.path ?? ''} by ${l.who}${l.ok ? '' : ', refused'}`, by: l.who })),
  workday: (v) => list(v.workday?.log).map((l, i) => ({ k: `wd${l.t}${l.op}${i}`, text: `Workday ${l.kind} ${l.op} by ${l.app}: ${l.ok ? `${l.rows} rows` : l.msg}`, by: l.app })),
  servicenow: (v) => list(v.servicenow?.tables?.incident).map((r) => ({ k: `inc${r.number}${r.sys_mod_count}`, text: `Incident ${r.number}: ${r.short_description}` })),
  dynamics: (v) => list(v.msgraph?.dv?.tables?.account?.rows).map((r) => ({ k: `dv${r.accountid}${r.modifiedon}`, text: `Dataverse account ${r.accountnumber}: ${r.name}, ${r.address1_city ?? ''}`, by: r.by })),
  shopify: (v) => list(v.shopify?.orders).map((o) => ({ k: `so${o.id}`, text: `Shopify order ${o.name}, total ${o.total}` })),
  epic: (v) => [{ k: `epic${list(v.epic?.audit).length}`, text: `Epic audit log: ${list(v.epic?.audit).length} FHIR calls`, by: 'epic-patients-sys-api' }],
  hl7: (v) => list(v.hl7?.log).map((l) => ({ k: `hl7${l.id}`, text: `HL7 ${l.type ?? ''} for MRN ${l.mrn ?? '-'}: ACK ${l.ack ?? l.status}, leg ${l.leg ?? '-'}`, by: l.app })),
  aws: (v, env) => Object.keys(obj(v.aws?.buckets?.[NAMES[env].bucket]?.objects)).map((o) => ({ k: `s3${o}`, text: `S3 object ${NAMES[env].bucket}/${o}` })),
  b2b: (v) => list(v.b2b?.tx).map((t) => ({ k: `tx${t.id}${t.status}`, text: `EDI ${t.type} ${t.dir === 'in' ? 'received from' : 'sent to'} ${t.partner}, reference ${t.ref ?? '-'}: ${t.status}` })),
  splunk: (v) => list(v.observability?.splunk?.events).map((e, i) => ({ k: `sp${e._time}${e.correlationId}${i}`, text: `Splunk event of ${e.app}: ${shorten(e.message, 90)}` })),
}

export const snapshot = (state, env) => {
  const v = viewOf(state, env)
  return Object.fromEntries(Object.entries(PROBES).map(([id, fn]) => {
    try {
      return [id, fn(v, env)]
    } catch {
      return [id, []]
    }
  }))
}

// the records that are in `after` and not in `before`, per system
export function landed(before, after) {
  const out = []
  for (const [id, now] of Object.entries(after)) {
    const had = new Map()
    for (const r of before[id] ?? []) had.set(r.k, (had.get(r.k) ?? 0) + 1)
    for (const r of now) {
      if (had.get(r.k)) had.set(r.k, had.get(r.k) - 1)
      else out.push({ system: id, text: r.text, by: r.by })
    }
  }
  return out
}

// queue depths: how many messages wait now
export function gauges(state, env) {
  const v = viewOf(state, env)
  const n = NAMES[env]
  const out = []
  for (const q of n.mq) out.push({ system: 'mq', text: `Anypoint MQ queue ${q}: ${list(state.queues.find((x) => x.name === q)?.messages).length} waiting` })
  for (const [name, q] of Object.entries(obj(v.jms?.brokers?.[n.broker]?.queues))) if (!/DLQ/.test(name) && name === 'RETURNS.REFUNDS') out.push({ system: 'activemq', text: `ActiveMQ queue ${name}: ${list(q.messages).length} waiting` })
  const sb = obj(v.serviceBus?.namespaces?.[n.bus]?.queues)
  for (const [name, q] of Object.entries(sb)) out.push({ system: 'servicebus', text: `Service Bus queue ${name}: ${list(q.messages).length} waiting` })
  const sqs = v.aws?.queues?.[n.sqs]
  if (sqs) out.push({ system: 'aws', text: `SQS queue ${n.sqs}: ${list(sqs.messages).length} waiting` })
  const c = obj(v.kafka?.clusters?.[n.kafka]?.groups?.['warehouse-orders'])
  if (c.members) out.push({ system: 'kafka', text: `Consumer group warehouse-orders: ${list(c.members).length} member(s)` })
  return out
}
