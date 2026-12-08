// Production incidents of the servicebus failures: what is done in the consoles. The contract is in ./index.js.
// props() and studio() are also used by kafka.js.
import { app, apply, restart, running, stop, sbRule, sbResubmit } from './kit.js'
import { commitStudio } from '../github.js'
import { deployApp, finishDeploys, jarsOf, saveStudioFiles } from '../platform.js'
import { packages } from '../incident.js'
import { createAlertRule, defaultServiceBus, explorerSend, newEntity, resendDeferred, setRule, updateEntity } from '../platform-servicebus.js'

// ---------- Runtime Manager properties ----------

// values: { key: value to set }
export const props = (values) => ({
  where: 'Runtime Manager',
  how: (f) => `Runtime Manager, ${f.app}, Settings, Properties: set ${Object.entries(values).map(([k, v]) => `${k} to ${v}`).join(' and ')}, then Apply Changes. The application reads ${Object.keys(values).length > 1 ? 'these properties' : 'this property'}.`,
  done: (s, f) => Object.entries(values).every(([k, v]) => String(app(s, f)?.props?.[k] ?? '').trim().toLowerCase() === v.toLowerCase()) && running(s, f),
  solve: (s, f) => apply(s, f, { props: { ...app(s, f).props, ...values } }),
})

// ---------- code, in Studio ----------

// a comment does not count as the change
const code = (text) => String(text ?? '').replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*(\/\/|--|#).*$/gm, '')

export const xml = (body) => `<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core">\n\n${body}\n\n</mule>\n`

// a second change in other files of the project, committed and deployed
// files: [{ path, before, after, need: [RegExp], not: [RegExp] }], say: what to change, in words
export const studio = (files, say) => ({
  where: 'Studio',
  // with a path, "Choose the change" points at the next step and not at a file of the failure page
  path: files[0].path,
  files,
  how: (f) => `Studio, project ${f.app}, ${files.map((x) => x.path).join(' and ')}: ${say} Then Commit and Push, and in Runtime Manager, ${f.app}, Settings, choose the new jar and Apply Changes.`,
  seed: (s, f) => {
    const project = s.studio.find((p) => p.name === f.app)
    project.files = { ...project.files, ...Object.fromEntries(files.map((x) => [x.path, x.before])) }
  },
  built: (have) => files.every((x) => (x.need ?? []).every((re) => re.test(code(have[x.path]))) && !(x.not ?? []).some((re) => re.test(code(have[x.path])))),
  done: (s, f) => app(s, f)?.pkg === packages(f).second && running(s, f),
  solve: (s, f) => {
    const project = s.studio.find((p) => p.name === f.app)
    const next = commitStudio(saveStudioFiles(s, f.app, { ...project.files, ...Object.fromEntries(files.map((x) => [x.path, x.after])) }), f.app)
    const jar = jarsOf(next).find((j) => j.project === f.app)
    return finishDeploys(deployApp(next, { replicas: app(next, f).replicas, vCores: app(next, f).vCores, ...jar, name: f.app, editing: true }).state)
  },
})

// ---------- the Azure portal ----------

const NS = () => Object.keys(defaultServiceBus().namespaces)[0]
const busOf = (s) => s.serviceBus?.namespaces?.[NS()]
const ensureBus = (s) => void (s.serviceBus ??= defaultServiceBus(s.clock))
const PORTAL = 'Azure Service Bus'

const queueName = 'returns'
const resendFromSource = {
  where: PORTAL,
  how: () => `${PORTAL}: queue ${queueName}, Service Bus Explorer, Send messages. The shop table gives the lost requests, for example {"returnId":"R-8801","order":"PW-70412"}. Send it (Repeat send stands for all 830).`,
  seed: (s) => {
    ensureBus(s)
    busOf(s).queues[queueName] = newEntity(queueName, { ttlMs: 3600000, lockMs: 60000 }, s.clock)
  },
  done: (s) => (busOf(s)?.queues?.[queueName]?.messages.length ?? 0) > 0,
  solve: (s) => explorerSend(s, NS(), queueName, { body: '{"returnId":"R-8801","order":"PW-70412"}', contentType: 'application/json' }).state,
}

const deferredIn = (s) => busOf(s)?.queues?.payments?.messages.filter((m) => m.state === 'Deferred') ?? []
const receiveDeferred = {
  where: PORTAL,
  how: () => `${PORTAL}: queue payments, Service Bus Explorer, Peek from start and note the sequence numbers of the Deferred messages. Then Receive deferred, enter the numbers and send them to payments again.`,
  seed: (s) => {
    ensureBus(s)
    busOf(s).queues.payments = newEntity('payments', {}, s.clock)
    let next = s
    for (let n = 1; n <= 3; n++) next = explorerSend(next, NS(), 'payments', { body: JSON.stringify({ paymentId: `PY-${4400 + n}`, orderId: `PW-${61200 + n}` }), contentType: 'application/json' }).state
    s.serviceBus = next.serviceBus
    for (const m of busOf(s).queues.payments.messages) Object.assign(m, { state: 'Deferred', deliveryCount: 1 })
  },
  done: (s) => Boolean(busOf(s)?.queues?.payments) && !deferredIn(s).length && busOf(s).queues.payments.messages.length > 0,
  solve: (s) => resendDeferred(s, NS(), 'payments', deferredIn(s).map((m) => m.seq)).state,
}

// lock duration on the queue, renewal on the listener
const renewal = props({ 'sb.autoLockRenewal': 'true', 'sb.maxAutoLockRenewDuration': 'PT5M' })
const shortLock = {
  where: `${PORTAL} and Runtime Manager`,
  how: (f) => `${PORTAL}: queue orders, Properties, set Message lock duration to 1 minute and Save changes. ${renewal.how(f)}`,
  seed: ensureBus,
  done: (s, f) => busOf(s)?.queues?.orders?.lockMs === 60000 && renewal.done(s, f),
  solve: (s, f) => renewal.solve(updateEntity(s, NS(), 'orders', { lockMs: 60000 }), f),
}

const EU = 'orders/subscriptions/eu-warehouse'
const euRules = (s) => busOf(s)?.topics?.orders?.subscriptions?.['eu-warehouse']?.rules ?? []
const likeEu = {
  where: PORTAL,
  how: () => `${PORTAL}: topic orders, subscription eu-warehouse, Filters. Edit the rule eu-only (the EU filter) so that it also takes the regions that only start with EU (region LIKE 'EU%'). No rule may match every message.`,
  done: (s) => euRules(s).some((r) => /region\s+like\s+'EU%'/i.test(r.sql)) && euRules(s).every((r) => /like\s+'EU%'/i.test(r.sql)),
  solve: (s) => setRule(s, NS(), EU, 'eu-only', "region LIKE 'EU%'"),
}

// A namespace cannot hold a queue and a topic with one name (the portal would open the queue for both), so the queue of
// the default namespace goes.
const orderRules = sbRule('orders', 'eu-warehouse', '$Default', "region = 'EU'")
const dropDefaultRule = {
  ...orderRules,
  seed: (s, f) => {
    orderRules.seed(s, f)
    delete busOf(s).queues.orders
  },
}

const watches = (a) => {
  const has = (metric, test) => a.conditions.some((c) => c.metric === metric && test(c))
  return a.entity === 'orders' && a.minutes >= 5 && a.minutes <= 15 && has('Active messages', (c) => c.operator === 'Greater than' && c.threshold >= 1 && c.threshold <= 1000) && has('Outgoing messages', (c) => c.operator !== 'Greater than' && c.threshold === 0)
}
const stuckAlert = {
  where: PORTAL,
  how: () => `${PORTAL}: namespace, Alerts, New alert rule for the queue orders. Two conditions: Active messages greater than 100, and Outgoing messages equal to 0, over 10 minutes. Action group on-call.`,
  seed: ensureBus,
  done: (s) => (busOf(s)?.alerts ?? []).some(watches),
  solve: (s) => createAlertRule(s, NS(), { name: 'orders-not-read', entity: 'orders', minutes: 10, group: 'on-call', conditions: [{ metric: 'Active messages', operator: 'Greater than', threshold: 100 }, { metric: 'Outgoing messages', operator: 'Equal to', threshold: 0 }] }),
}

// ---------- the second problem: code ----------

const SEND = (id) => `<sub-flow name="send-booking">\n  <azure-service-bus-messaging:send-message config-ref="Service_Bus"\n      destinationName="shipments" messageId="${id}"/>\n</sub-flow>`
const TICKET_BEFORE = '<sub-flow name="open-support-ticket">\n  <http:request config-ref="Ticket_API" method="POST" path="/tickets"/>\n</sub-flow>'
const TICKET_AFTER = `<sub-flow name="open-support-ticket">
  <db:select config-ref="Ops_DB" target="group">
    <db:sql>SELECT ticket_id FROM TICKET_GROUPS WHERE reason = :reason AND opened_at &gt; DATEADD(hour, -1, SYSDATETIME())</db:sql>
    <db:input-parameters>#[{ reason: attributes.deadLetterReason }]</db:input-parameters>
  </db:select>
  <choice>
    <when expression="#[isEmpty(vars.group)]">
      <http:request config-ref="Ticket_API" method="POST" path="/tickets"/>
    </when>
  </choice>
</sub-flow>`
const LIFECYCLE = (days) => `resource claimsLifecycle 'Microsoft.Storage/storageAccounts/managementPolicies@2023-01-01' = {
  parent: storage
  name: 'default'
  properties: {
    policy: {
      rules: [
        {
          name: 'delete-claims'
          type: 'Lifecycle'
          definition: {
            filters: { blobTypes: [ 'blockBlob' ], prefixMatch: [ 'claims/' ] }
            actions: { baseBlob: { delete: { daysAfterModificationGreaterThan: ${days} } } }
          }
        }
      ]
    }
  }
}
`
const RESUBMIT = (extra) => `<sub-flow name="resubmit-order">\n  <azure-service-bus-messaging:send-message config-ref="Service_Bus" destinationName="orders">\n    <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>\n    <azure-service-bus-messaging:properties>#[{ resubmitCount: vars.tries + 1 }]</azure-service-bus-messaging:properties>${extra}\n  </azure-service-bus-messaging:send-message>\n</sub-flow>`
const GROUP = (extra) => `<sub-flow name="send-price-group">\n  <azure-service-bus-messaging:send-message-batch config-ref="Service_Bus" destinationName="prices">\n    <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>\n  </azure-service-bus-messaging:send-message-batch>${extra}\n</sub-flow>`

export const SECOND = {
  'servicebus-lock-lost': shortLock,
  'servicebus-dlq-unnoticed': studio([{ path: 'src/main/mule/support-ticket.xml', before: xml(TICKET_BEFORE), after: xml(TICKET_AFTER), need: [/TICKET_GROUPS/i, /reason/i, /<choice/] }], 'open a ticket only when TICKET_GROUPS has no ticket for this reason in the last hour: a db:select on TICKET_GROUPS by reason, and a choice around the ticket request.'),
  'servicebus-receive-and-delete': studio(
    [
      { path: 'src/main/resources/db/ledger-index.sql', before: '-- indexes of LEDGER_ENTRIES\n', after: 'CREATE UNIQUE INDEX ux_ledger_payment ON LEDGER_ENTRIES (payment_id);\n', need: [/unique\s+index[^;]*LEDGER_ENTRIES\s*\(\s*payment_id\s*\)/i] },
      { path: 'src/main/resources/db/ledger-insert.sql', before: 'INSERT INTO LEDGER_ENTRIES (payment_id, amount) VALUES (:paymentId, :amount)\n', after: 'INSERT INTO LEDGER_ENTRIES (payment_id, amount)\nSELECT :paymentId, :amount WHERE NOT EXISTS (SELECT 1 FROM LEDGER_ENTRIES WHERE payment_id = :paymentId)\n', need: [/not\s+exists|merge/i, /payment_id/i] },
    ],
    'add a unique index on LEDGER_ENTRIES (payment_id), and make the insert skip a payment that is already there (WHERE NOT EXISTS, or a MERGE).',
  ),
  'servicebus-duplicate-send': studio([{ path: 'src/main/mule/shipments-send.xml', before: xml(SEND('#[payload.orderId]')), after: xml(SEND("#[payload.orderId ++ '-r' ++ payload.revision]")), need: [/messageId="#\[[^"]*orderId[^"]*revision/] }], "build the messageId of the send from payload.orderId and payload.revision, for example #[payload.orderId ++ '-r' ++ payload.revision]."),
  'servicebus-subscription-filter': likeEu,
  'servicebus-session-order': props({ 'sb.sessionIdleTimeoutSeconds': '2', 'sb.maxConcurrentSessions': '32' }),
  'servicebus-message-too-large': studio([{ path: 'infra/storage.bicep', before: LIFECYCLE(30), after: LIFECYCLE(60), need: [/daysAfterModificationGreaterThan:\s*([6-9]\d|[1-3]\d\d)\b/] }], 'let the rule delete-claims keep a claim for 60 days.'),
  'servicebus-ttl-expired-lost': props({ 'sb.maxConcurrentCalls': '1' }),
  'servicebus-dlq-resubmit-loop': studio(
    [{ path: 'src/main/mule/orders-resubmit.xml', before: xml(RESUBMIT('')), after: xml(RESUBMIT("\n    <azure-service-bus-messaging:scheduled-enqueue-time>#[now() + (if (vars.tries == 0) |PT10M| else |PT30M|)]</azure-service-bus-messaging:scheduled-enqueue-time>")), need: [/scheduled-?enqueue-?time/i, /PT10M|\b10\b/, /PT30M|\b30\b/] }],
    'give the send a scheduled enqueue time: now() + |PT10M| for the first resubmit and + |PT30M| for the second (element azure-service-bus-messaging:scheduled-enqueue-time inside send-message).',
  ),
  'servicebus-listener-stays-down': stuckAlert,
  'servicebus-batch-send-too-big': studio(
    [{ path: 'src/main/mule/prices-send-group.xml', before: xml(GROUP('')), after: xml(GROUP('\n  <db:update config-ref="Prices_DB">\n    <db:sql>UPDATE PRICE_CHANGES SET sent = 1 WHERE sku IN (:skus)</db:sql>\n  </db:update>')), need: [/send-message-batch[\s\S]*<db:update[\s\S]*UPDATE\s+PRICE_CHANGES\s+SET\s+sent\s*=\s*1/i] }],
    'after the send-message-batch, add a db:update that runs UPDATE PRICE_CHANGES SET sent = 1 for the rows of the group.',
  ),
  'servicebus-deferred-forgotten': studio(
    [{ path: 'src/main/resources/db/deferred-select.sql', before: 'SELECT sequence_number FROM DEFERRED_PAYMENTS ORDER BY deferred_at\n', after: 'SELECT d.sequence_number FROM DEFERRED_PAYMENTS d\nJOIN LEDGER_ORDERS o ON o.order_id = d.order_id\nORDER BY d.deferred_at\n', need: [/DEFERRED_PAYMENTS/i, /LEDGER_ORDERS/i, /order_id/i] }],
    'select only the deferred rows whose order_id is now in LEDGER_ORDERS.',
  ),
  'servicebus-prefetch-lock-expiry': props({ 'sb.maxConcurrentCalls': '16', 'sb.prefetchCount': '32' }),
}

export const QUICK = {
  'servicebus-listener-stays-down': restart(),
  'servicebus-dlq-resubmit-loop': stop(),
  'servicebus-subscription-filter': dropDefaultRule,
  'servicebus-dlq-unnoticed': sbResubmit('orders'),
  'servicebus-prefetch-lock-expiry': sbResubmit('orders'),
  'servicebus-ttl-expired-lost': resendFromSource,
  'servicebus-deferred-forgotten': receiveDeferred,
}

export const FIX = {}

export const OVERRIDES = {}
