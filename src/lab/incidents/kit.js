// The building blocks of what is done outside the code in a production incident, in the console where it is really done:
// Runtime Manager (stop, start, replicas, worker size, properties), the SFTP or FTP client, Azure, Anypoint MQ, ActiveMQ,
// Service Bus, Kafka and the database. The contract is in ./index.js.
import { deployApp, finishDeploys, startApp, stopApp } from '../platform.js'
import { fileRec, moveFile, newContainer, newServerSys, newShare, newStorage, removeFile, setTier, systemsOf } from '../platform-systems.js'
import { ackMessage, moveBack } from '../platform-mq.js'
import { defaultJms, moveMessage, purgeQueue, sendTo } from '../platform-jms.js'
import { defaultServiceBus, deleteRule, explorerSend, newEntity, resendDeadLetters } from '../platform-servicebus.js'
import { createTopic, newCluster, newKafka, resetOffsets } from '../platform-kafka.js'
import { defaultDatabases, killSession } from '../platform-db.js'

export const app = (s, f) => s.apps.find((a) => a.incident === f.id && a.env === 'Sandbox')
export const running = (s, f) => app(s, f)?.status === 'Running'
export const apply = (s, f, patch) => {
  const a = app(s, f)
  return finishDeploys(deployApp(s, { name: a.name, pkg: a.pkg, jar: a.jar, replicas: a.replicas, vCores: a.vCores, props: a.props, secrets: a.secrets, ...patch, editing: true }).state)
}
const RM = 'Runtime Manager'

// ---------- Runtime Manager ----------

// the lab remembers that the app was stopped (incident.js, settle), so a start after it is a restart
export const restart = () => ({
  where: RM,
  how: (f) => `Runtime Manager, Applications, ${f.app}: Stop, then Start.`,
  done: (s, f) => Boolean(app(s, f)?.store?.stopped) && running(s, f),
  stops: true,
  solve: (s, f) => finishDeploys(startApp(stopApp(s, f.app), f.app)),
})
export const stop = () => ({
  where: RM,
  how: (f) => `Runtime Manager, Applications, ${f.app}: Stop. It starts again when you deploy the fix.`,
  done: (s, f) => app(s, f)?.status === 'Stopped',
  solve: (s, f) => stopApp(s, f.app),
})
export const size = (key, label, from, to) => ({
  where: RM,
  how: (f) => `Runtime Manager, ${f.app}, Settings, Runtime: set ${label} to ${to} and Apply Changes.`,
  seed: (s, f) => void (app(s, f)[key] = from),
  done: (s, f) => app(s, f)?.[key] === to && running(s, f),
  solve: (s, f) => apply(s, f, { [key]: to }),
})
export const replicas = (from, to) => size('replicas', 'Replica Count', from, to)
export const vcores = (from, to) => size('vCores', 'Replica Size (vCores)', from, to)
export const prop = (key, from, to) => ({
  where: RM,
  how: (f) => `Runtime Manager, ${f.app}, Settings, Properties: set ${key} to ${to} and Apply Changes.`,
  seed: (s, f) => void (app(s, f).props = { ...app(s, f).props, [key]: from }),
  done: (s, f) => String(app(s, f)?.props?.[key] ?? '').trim() === to && running(s, f),
  solve: (s, f) => apply(s, f, { props: { ...app(s, f).props, [key]: to } }),
})

// ---------- files ----------

const HOSTS = { SFTP: 'sftp.brightmart.lab', FTP: 'ftp.brightmart.lab' }
const USER = 'svc-mule'
// move one file on the vendor server: from and to are full paths
export const fileMove = (protocol, from, to, text = 'order_id,sku,qty,price\nPW-77120,SKU-4471,2,12,50\n') => ({
  where: 'SFTP and FTP',
  how: () => `SFTP and FTP: Quickconnect to ${HOSTS[protocol]} as ${USER}, password lab. Move ${from} to ${to.slice(0, to.lastIndexOf('/')) || '/'} (Rename or move).`,
  seed: (s) => {
    const host = HOSTS[protocol]
    const dirs = ['/', '/upload', '/archive', '/error', '/hold']
    s.systems = systemsOf({ servers: [newServerSys(host, { protocol, users: { [USER]: { password: 'lab', home: '/' } }, dirs, files: { [from]: fileRec(text) } })] })
  },
  done: (s) => Boolean(s.systems?.servers?.[HOSTS[protocol]]?.files?.[to] && !s.systems.servers[HOSTS[protocol]].files[from]),
  solve: (s) => moveFile(s, HOSTS[protocol], from, to),
})

const ACCOUNT = 'brightmartfiles'
export const shareDelete = (share, path) => ({
  where: 'Azure Files',
  how: () => `Azure Files: storage account ${ACCOUNT}, file share ${share}. Select ${path} and delete it.`,
  seed: (s) => {
    s.systems = systemsOf({ storage: [newStorage(ACCOUNT, { shares: { [share]: newShare({ [path]: fileRec('run started 04:31\n') }, { dirs: ['', path.slice(0, path.lastIndexOf('/'))] }) } })] })
  },
  done: (s) => !s.systems?.storage?.[ACCOUNT]?.shares?.[share]?.files?.[path],
  solve: (s) => removeFile(s, `share:${ACCOUNT}/${share}`, path),
})
export const rehydrate = (container, blob) => ({
  where: 'Azure Blob Storage',
  how: () => `Azure Blob Storage: storage account ${ACCOUNT}, container ${container}. Open ${blob} and change its access tier from Archive to Hot.`,
  seed: (s) => {
    s.systems = systemsOf({ storage: [newStorage(ACCOUNT, { containers: { [container]: newContainer({ [blob]: fileRec('sku,price\n', { tier: 'Archive' }) }) } })] })
  },
  done: (s) => s.systems?.storage?.[ACCOUNT]?.containers?.[container]?.blobs?.[blob]?.tier === 'Hot',
  solve: (s) => setTier(s, ACCOUNT, container, blob, 'Hot'),
})

// ---------- Anypoint MQ ----------

export const queue = (name, extra = {}) => ({ name, type: 'Standard queue', dlq: '', attempts: 10, ttl: 7 * 86400000, lockTtl: 120000, encrypted: true, messages: [], ...extra })
export const msg = (id, body) => ({ id, body: JSON.stringify(body), deliveries: 5, t: 0 })
export const seedQueues = (s, list) => void (s.queues = [...s.queues, ...list])
export const messagesOf = (s, name) => s.queues.find((q) => q.name === name)?.messages ?? []
export const mqRedrive = (dlq, to) => ({
  where: 'MQ',
  how: () => `MQ: open ${dlq}, Message Browser, and move its messages back to ${to}.`,
  seed: (s) => seedQueues(s, [queue(to, { dlq }), queue(dlq, { messages: [1, 2, 3].map((n) => msg(`m-dl${n}`, { order: `O-${7000 + n}` })) })]),
  done: (s) => !messagesOf(s, dlq).length && messagesOf(s, to).length > 0,
  solve: (s) => moveBack(s, dlq, to),
})
// delete the messages that must go, keep the others
export const mqDelete = (name, bad, good) => ({
  where: 'MQ',
  how: () => `MQ: open ${name}, Message Browser, Get Messages. Read the bodies, then delete only the message that must go.`,
  seed: (s) => seedQueues(s, [queue(name, { messages: [msg('m-good1', good), msg('m-bad', bad), msg('m-good2', { ...good, order: 'O-7003' })] })]),
  done: (s) => !messagesOf(s, name).some((m) => m.id === 'm-bad') && messagesOf(s, name).length === 2,
  solve: (s) => ackMessage(s, name, 'm-bad'),
})

// ---------- ActiveMQ ----------

const BROKER = 'brightmart-amq'
export const jmsQueue = (s, name) => s.jms?.brokers?.[BROKER]?.queues?.[name]?.messages ?? []
export const seedJms = (s, dest, count, body) => {
  s.jms = sendTo({ ...s, jms: s.jms ?? defaultJms(s.clock) }, BROKER, { dest, body, count }).state.jms
}
export const jmsMove = (from, to) => ({
  where: 'ActiveMQ',
  how: () => `ActiveMQ web console of ${BROKER}: browse ${from}, open the message and move it to ${to}.`,
  seed: (s) => seedJms(s, from, 1, '{"scan":"BL-88'),
  done: (s) => !jmsQueue(s, from).length && jmsQueue(s, to).length > 0,
  solve: (s) => moveMessage(s, BROKER, from, jmsQueue(s, from)[0].id, to).state,
})
export const jmsPurge = (name) => ({
  where: 'ActiveMQ',
  how: () => `ActiveMQ web console of ${BROKER}, Queues: purge ${name}.`,
  seed: (s) => seedJms(s, name, 1, '{"catalog":"full export, 120 MB"}'),
  done: (s) => Boolean(s.jms?.brokers?.[BROKER]?.queues?.[name]) && !jmsQueue(s, name).length,
  solve: (s) => purgeQueue(s, BROKER, name).state,
})

// ---------- Azure Service Bus ----------

const NS = () => Object.keys(defaultServiceBus().namespaces)[0]
const nsOf = (s) => s.serviceBus?.namespaces?.[NS()]
export const sbRule = (topic, sub, rule, sql) => ({
  where: 'Azure Service Bus',
  how: () => `Azure Service Bus: topic ${topic}, subscription ${sub}, Filters. Delete the ${rule} rule and keep the region filter.`,
  seed: (s) => {
    s.serviceBus = defaultServiceBus(s.clock)
    nsOf(s).topics[topic] = { ...newEntity(topic, {}, s.clock), subscriptions: { [sub]: { ...newEntity(sub, {}, s.clock), rules: [{ name: '$Default', sql: '1=1' }, { name: 'eu-only', sql }] } } }
  },
  done: (s) => Boolean(nsOf(s)?.topics?.[topic]) && !nsOf(s).topics[topic].subscriptions[sub].rules.some((r) => r.name === rule),
  solve: (s) => deleteRule(s, NS(), `${topic}/subscriptions/${sub}`, rule),
})
export const sbResubmit = (name) => ({
  where: 'Azure Service Bus',
  how: () => `Azure Service Bus: queue ${name}, Service Bus Explorer, Dead-letter. Select the messages and re-send them.`,
  seed: (s) => {
    let sb = { ...s, serviceBus: defaultServiceBus(s.clock) }
    const q = nsOf(sb).queues[name] ?? (nsOf(sb).queues[name] = newEntity(name, {}, s.clock))
    q.messages = []
    q.dupDetect = false
    q.sessions = false
    for (let n = 1; n <= 3; n++) sb = explorerSend(sb, NS(), name, { body: JSON.stringify({ orderId: `O-${6000 + n}` }) }).state
    const entity = nsOf(sb).queues[name]
    entity.dlq = entity.messages.splice(0).map((m) => ({ ...m, deadLetterReason: 'MaxDeliveryCountExceeded', deadLetterErrorDescription: '', deadLetterSource: name, deadLettered: s.clock }))
    s.serviceBus = sb.serviceBus
  },
  done: (s) => Boolean(nsOf(s)?.queues?.[name]) && !nsOf(s).queues[name].dlq.length && nsOf(s).queues[name].messages.length > 0,
  solve: (s) => resendDeadLetters(s, NS(), name, nsOf(s).queues[name].dlq.map((m) => m.sequenceNumber ?? m.seq)).state,
})

// ---------- Kafka ----------

const CLUSTER = 'brightmart-kafka'
export const kafkaReset = (group, topic, partitions, partition, to, current, say) => ({
  where: 'Kafka',
  how: (f) => `Runtime Manager: stop ${f.app}, so the group has no member. Kafka, ${CLUSTER}, Consumer groups, ${group}, Reset offsets of ${topic}: ${say}.`,
  seed: (s) => {
    const made = createTopic({ clock: s.clock, kafka: newKafka({ clusters: { [CLUSTER]: newCluster(CLUSTER) } }) }, CLUSTER, { name: topic, partitions, replicationFactor: 3, config: { 'cleanup.policy': 'compact' } }).state
    const c = made.kafka.clusters[CLUSTER]
    for (const p of Object.values(c.topics[topic].partitions)) p.nextOffset = current + 500
    c.groups[group] = { members: [], offsets: { [topic]: Object.fromEntries(Array.from({ length: partitions }, (_, i) => [i, current])) }, positions: {}, topics: [topic], state: 'Empty', generation: 1, history: [] }
    s.kafka = made.kafka
  },
  done: (s) => s.kafka?.clusters?.[CLUSTER]?.groups?.[group]?.offsets?.[topic]?.[partition] === to,
  solve: (s, f) => resetOffsets(stopApp(s, f.app), CLUSTER, group, topic, { offset: to }, partition).state,
})

// ---------- databases ----------

export const dbKill = (server, ids) => ({
  where: 'Databases',
  how: () => `Databases: ${server}, Activity. Find the sessions of the application that hang (${ids.join(', ')}) and kill them.`,
  seed: (s, f) => {
    s.databases = defaultDatabases(s.clock)
    const srv = s.databases.servers[server]
    const base = srv.sessions[0]
    for (const id of ids)
      srv.sessions.push({ ...base, id, serial: base.serial == null ? null : id * 31, kind: 'app', app: f.app, env: 'Sandbox', login: 'svc_mule', host: f.app, program: 'Mule runtime (JDBC)', openTran: 1, tranStarted: s.clock - 600000, undo: [], lastBatch: s.clock - 600000, status: 'sleeping' })
  },
  done: (s) => Boolean(s.databases?.servers?.[server]) && !s.databases.servers[server].sessions.some((x) => ids.includes(x.id)),
  solve: (s) => ids.reduce((n, id) => killSession(n, server, id).state, s),
})
