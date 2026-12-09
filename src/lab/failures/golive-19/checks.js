// What the steps of the data and messaging failures lab read from the state, and its Studio task.
import { appNamed, mark, MINUTE } from '../../platform.js'
import { clientApps } from '../../platform-mq.js'
import { ticketOf } from '../../platform-release.js'
import { chk } from '../../studio-project/kit.js'
import { apiHead, studioPart } from '../golive-studio/gl-task-kit.js'
import { redeliveriesOf } from '../setup-activemq.pkg.js'
import { NEW_PASSWORD, OLD_PASSWORD } from '../setup-key-vault.pkg.js'
import {
  AMQ, AMQ_DLQ, AMQ_GOOD, AMQ_POISON, AMQ_Q, CE, CHANGE, DLQ_GOOD, DLQ_POISON, K_CLUSTER, K_TOPIC, LEGACY, MQ_CLIENT, OE, OH, ORA, ORA_USER, PRD, RL, RQ, RQ_DLQ, RQ_QUEUE, SB_NS, SB_Q, SECRET, SP, TEST_PICKUP, VAULT,
} from './base.js'

export const prd = (s, name) => appNamed(s, name, PRD)
export const running = (s, name) => prd(s, name)?.status === 'Running'
export const propOf = (s, name, key) => ({ ...prd(s, name)?.props, ...prd(s, name)?.secrets })[key]
export const updated = (s, name) => prd(s, name)?.updated ?? Infinity
export const seen = (s, key) => Boolean(s.seen?.[key])
const store = (s, name) => prd(s, name)?.store ?? {}
const lines = (s, name) => prd(s, name)?.logs ?? []
// What the events of the last minutes and the newest log lines show moves on while the learner works (an app that is changed
// again starts a new line of its log), so a step that reads it keeps a fact in the saved state (s.seen) once it was true.
// settleFacts() is the settle of the lab: it writes the facts after each change.
const FACTS = {
  history: (s) => historyFixed(s) && lines(s, OH).some((l) => /Copied \d+ new orders/.test(l.text) && l.t > updated(s, OH)),
  carrier: (s) => carrierAnswers(s),
  ledger: (s) => ledgerBooks(s),
}
const factKey = (k) => `fact:${k}`
export const latched = (s, k) => seen(s, factKey(k)) || Boolean(FACTS[k](s))
export const settleFacts = (s) => Object.keys(FACTS).reduce((x, k) => (!seen(x, factKey(k)) && FACTS[k](x) ? mark(x, factKey(k)) : x), s)
const num = (v) => (String(v ?? '').trim() === '' ? NaN : Number(v))
export const alerted = (s, name) => (s.monAlerts ?? []).some((a) => a.enabled && a.env === PRD && a.resource === 'Application' && a.name_ === name && a.metric === 'Message Error Count')

// 1. the password of the order history in the Key Vault
const versions = (s) => s.systems?.vaults?.[VAULT]?.secrets?.[SECRET]?.versions ?? []
export const versionRead = (s) => {
  const pin = String(propOf(s, OH, 'kv.secret.version') ?? '').trim()
  return pin ? versions(s).find((v) => v.id === pin) : versions(s).at(-1)
}
export const passwordRight = (s) => Boolean(versionRead(s)) && versionRead(s).enabled !== false && [OLD_PASSWORD, NEW_PASSWORD].includes(versionRead(s).value)
export const historyFixed = (s) => running(s, OH) && passwordRight(s)
export const historyProved = (s) => historyFixed(s) && latched(s, 'history')

// 2. the locked Oracle user and the forgotten copy of the app
const ora = (s) => s.databases?.servers?.[ORA]
const login = (s) => ora(s)?.logins?.find((l) => l.name === ORA_USER)
export const legacyStopped = (s) => prd(s, LEGACY)?.status !== 'Running'
export const unlocked = (s) => login(s)?.status === 'OPEN'
const lockedAt = (s) => Math.max(0, ...(ora(s)?.errorlog ?? []).filter((e) => /ORA-01017/.test(e.text)).map((e) => e.t))
export const accountBack = (s) => legacyStopped(s) && unlocked(s) && (store(s, CE).created ?? []).some((c) => c.t > lockedAt(s))
// 3. the reporting session and the pool of the carrier app
export const blockerGone = (s) => !(ora(s)?.locks ?? []).some((l) => ora(s).sessions.find((x) => x.id === l.s)?.kind !== 'app')
export const timeoutBack = (s) => running(s, CE) && num(propOf(s, CE, 'db.queryTimeout')) >= 1 && num(propOf(s, CE, 'db.queryTimeout')) <= 30
const carrierAnswers = (s) => {
  const recent = (s.events ?? []).filter((e) => e.k === 'in' && e.app === CE && e.env === PRD && e.t > s.clock - 2 * MINUTE)
  return accountBack(s) && blockerGone(s) && timeoutBack(s) && recent.length >= 3 && recent.every((e) => e.s === 201)
}
export const carrierProved = (s) => accountBack(s) && blockerGone(s) && timeoutBack(s) && latched(s, 'carrier')
export const hung = (s) => (ora(s)?.sessions ?? []).some((x) => x.kind === 'app' && x.blockedBy)

// 4. the order topic of Kafka
const topic = (s) => s.kafka?.clusters?.[K_CLUSTER]?.topics?.[K_TOPIC]
export const minIsr = (s) => num(topic(s)?.config?.['min.insync.replicas'])
export const topicWritable = (s) => minIsr(s) >= 2 && (topic(s)?.partitions ?? []).every((p) => p.isr.length >= minIsr(s))
export const kafkaProved = (s) => topicWritable(s) && num(store(s, OE).next) > 9002

// 5. the client secret of the returns queue
export const mqSecret = (s) => clientApps(s, PRD).find((c) => c.name === MQ_CLIENT)?.clientSecret
export const secretFixed = (s) => running(s, RQ) && Boolean(mqSecret(s)) && propOf(s, RQ, 'mq.clientSecret') === mqSecret(s)
const queueOf = (s, name) => (s.queues ?? []).find((q) => q.name === name)
export const BACKLOG = ['R-5301', 'R-5302', 'R-5303', 'R-5304', 'R-5305', 'R-5306']
export const returnsProved = (s) => secretFixed(s) && queueOf(s, RQ_QUEUE)?.messages.length === 0 && BACKLOG.every((id) => (store(s, RQ).done ?? []).includes(id))
// 6. the dead letter queue of the returns
const dead = (s) => queueOf(s, RQ_DLQ)?.messages ?? []
export const redriven = (s) => DLQ_GOOD.every((id) => (store(s, RQ).done ?? []).includes(id)) && !dead(s).some((m) => DLQ_GOOD.some((id) => m.body.includes(id)))
export const poisonKept = (s) => dead(s).some((m) => m.body.includes(DLQ_POISON))

// 7. the broker address of the refund ledger
export const brokerOf = (s) => s.jms?.brokers?.[AMQ]
export const failoverUrl = (s) => {
  const u = String(propOf(s, RL, 'jms.url') ?? '')
  return /^failover:\(/.test(u) && u.includes('amq1-prd.brightmart.lab') && u.includes('amq2-prd.brightmart.lab')
}
export const ledgerFixed = (s) => running(s, RL) && failoverUrl(s)
const ledgerBooks = (s) => ledgerFixed(s) && (brokerOf(s)?.conns ?? []).some((c) => c.app === RL && !c.broken) && lines(s, RL).some((l) => /Booked \d+ refund/.test(l.text) && l.t > updated(s, RL))
export const ledgerProved = (s) => ledgerFixed(s) && latched(s, 'ledger')
// 8. the poison refund
export const redeliveryFixed = (s) => running(s, RL) && redeliveriesOf({ ...prd(s, RL)?.props, ...prd(s, RL)?.secrets }) >= 1 && redeliveriesOf({ ...prd(s, RL)?.props, ...prd(s, RL)?.secrets }) <= 10
export const poisonParked = (s) => (brokerOf(s)?.queues?.[AMQ_DLQ]?.messages ?? []).some((m) => String(m.body).includes(AMQ_POISON))
export const poisonProved = (s) => redeliveryFixed(s) && poisonParked(s) && (brokerOf(s)?.queues?.[AMQ_Q]?.messages ?? []).length === 0 && AMQ_GOOD.every((id) => (store(s, RL).done ?? []).includes(id))

// 9. the lock of the pickup queue
export const pickupQueue = (s) => s.serviceBus?.namespaces?.[SB_NS]?.queues?.[SB_Q]
export const lockFixed = (s) => pickupQueue(s)?.lockMs >= 45000 && pickupQueue(s)?.lockMs <= 300000
export const pickupProved = (s) => lockFixed(s) && store(s, SP).notified?.[TEST_PICKUP] === 1 && (store(s, SP).done ?? []).includes(TEST_PICKUP)

// the closing
export const ticket = (s) => ticketOf(s, CHANGE)
export const closed = (s) => ticket(s)?.state === 'Closed' && Boolean(ticket(s).closeCode) && String(ticket(s).closeNotes ?? '').trim().length >= 60
export const alertsClear = (s) => [CE, RL].every((n) => (s.monAlerts ?? []).filter((a) => a.env === PRD && a.name_ === n).every((a) => a.state !== 'Alerting'))

// ---------- Studio: the broker address of refund-ledger-sys-api ----------
const F_REFUND = 'refund-ledger-flow'
const jmsNs = 'xmlns:jms="http://www.mulesoft.org/schema/mule/jms"'
const ledgerMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}

  <jms:config name="AMQ_Config" ${jmsNs}>
    <jms:active-mq-connection username="\${jms.user}" password="\${jms.password}">
      <jms:factory-configuration brokerUrl="${fixed ? '${jms.url}' : 'tcp://amq1-prd.brightmart.lab:61616'}"/>
    </jms:active-mq-connection>
  </jms:config>

  <flow name="${F_REFUND}" ${jmsNs}>
    <jms:listener config-ref="AMQ_Config" destination="\${jms.queue}"/>
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Refund received']"/>
    <set-variable variableName="httpStatus" value="202"/>
  </flow>`
const yaml = (url) => `http:\n  port: "8081"\n  timeout: "6000"\njms:\n  url: "${url}"\n  user: mule-refunds\n  queue: RETURNS.REFUNDS\n  maxRedelivery: "3"\n`
const PROJECT_FAILOVER = 'failover:(tcp://amq1-prd.brightmart.lab:61616,tcp://amq2-prd.brightmart.lab:61616)?randomize=false&jms.prefetchPolicy.queuePrefetch=1'
const ramlOf = (name) => `#%RAML 1.0\ntitle: ${name}\nversion: v1\n/refunds:\n  post:\n    responses:\n      202:\n        body:\n          application/json:\n            example: '{ "status": "ACCEPTED" }'\n`
const ledger = {
  app: RL,
  after: 'Read the reports of the morning',
  create: { raml: ramlOf(RL) },
  title: 'refund-ledger-sys-api in Studio: the broker address',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project refund-ledger-sys-api. Commit when every line is ticked.',
  brief: `The refund ledger listener of Production lost its broker when amq1 was patched. The ActiveMQ Classic pair of Production has a master and a slave on a shared store, and a client must know both hosts to follow the master. The deploy of the next release sends the properties of this project to Runtime Manager, so the project has to carry the right address.

In the project the JMS Configuration has the address of amq1 typed in the connection, and config.yaml has only that host. Change the project so that the broker address is the property jms.url, and so that config.yaml gives jms.url the failover address with both hosts, amq1-prd.brightmart.lab and amq2-prd.brightmart.lab, port 61616, randomize=false and the prefetch of 1 that the team agreed.

How to work: Global Elements, select AMQ_Config, Edit: the Broker URL of the Factory configuration takes the placeholder. Then open config.yaml from the Package Explorer. Commit when every line is ticked (Team, Commit and Push).`,
  main: (p) => ledgerMain(p, false),
  fixedMain: (p) => ledgerMain(p, true),
  files: { 'src/main/resources/config.yaml': yaml('tcp://amq1-prd.brightmart.lab:61616') },
  fixedFiles: { 'src/main/resources/config.yaml': yaml(PROJECT_FAILOVER) },
  checks: [
    chk('The connection', 'The broker address is the property jms.url', { has: '<jms:factory-configuration[^>]*brokerUrl="\\$\\{jms\\.url\\}"' }),
    chk('The connection', 'No host of a broker is typed in the XML', { not: 'amq1-prd|amq2-prd|tcp://' }),
    chk('The property', 'config.yaml gives jms.url a failover address', { in: 'config.yaml', has: 'url:\\s*"?failover:\\(' }),
    chk('The property', 'The address names both hosts of the pair', { in: 'config.yaml', has: '(?:amq1-prd\\.brightmart\\.lab:61616[^"\\n]*amq2-prd\\.brightmart\\.lab:61616|amq2-prd\\.brightmart\\.lab:61616[^"\\n]*amq1-prd\\.brightmart\\.lab:61616)' }),
    chk('The property', 'randomize is false, so the client tries amq1 first', { in: 'config.yaml', has: 'randomize=false' }),
    chk('Keep what works', 'The listener still reads the queue from the property jms.queue', { flow: F_REFUND, has: '<jms:listener[^>]*destination="\\$\\{jms\\.queue\\}"' }),
  ],
}

export const STUDIO = studioPart([ledger])
