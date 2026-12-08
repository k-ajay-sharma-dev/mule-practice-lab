// Anypoint MQ, JMS (ActiveMQ), Kafka, Service Bus, VM, Amazon SQS and SNS.
// The shape of this object is in ./index.js.
import { parseXml } from '../xml-parse.js'
import { putAt } from '../xml-put.js'

// ---------- fields ----------

const f = (key, label, at, more = {}) => ({ key, label, at, ...more })
const attr = (key, label, more) => f(key, label, `@${key}`, more)
const choice = (options, blank = '(default)') => ({ options: ['', ...options], blank })
const BOOL = choice(['true', 'false'])
const UNITS = choice(['MILLISECONDS', 'SECONDS', 'MINUTES', 'HOURS', 'DAYS'])
const ADVANCED = { advanced: true }
const LONG = { type: 'textarea' }
const SCRIPT = { cdata: true }

const MIME = attr('outputMimeType', 'MIME Type', ADVANCED)
const JOIN = attr('transactionalAction', 'Transactional action', { ...choice(['ALWAYS_JOIN', 'JOIN_IF_POSSIBLE', 'NOT_SUPPORTED'], '(default: JOIN_IF_POSSIBLE)'), ...ADVANCED })
const REDELIVERY = [
  f('maxRedeliveryCount', 'Redelivery policy: Max redelivery count', 'redelivery-policy@maxRedeliveryCount', ADVANCED),
  f('useSecureHash', 'Redelivery policy: Use secure hash', 'redelivery-policy@useSecureHash', { ...BOOL, ...ADVANCED }),
  f('idExpression', 'Redelivery policy: ID expression', 'redelivery-policy@idExpression', ADVANCED),
]

const jmsMessage = [
  f('body', 'Body', 'jms:message/jms:body', SCRIPT),
  f('userProperties', 'User properties', 'jms:message/jms:properties', SCRIPT),
  f('correlationId', 'Correlation ID', 'jms:message@correlationId'),
  f('jmsType', 'JMS type', 'jms:message@jmsType', ADVANCED),
  f('replyTo', 'Reply to: Destination', 'jms:message/jms:reply-to@destination', ADVANCED),
]

// ---------- what a field cannot say ----------

const childOf = (element, name) => element.children.find((c) => c.name === name)
// the element at `path`, made when it is not there, even with nothing to say
const made = (xml, path) => putAt(xml, `${path}@made`, '1').replace(' made="1"', '')
const dropped = (xml, e) => xml.slice(0, e.start).replace(/\r?\n?[ \t]*$/, '') + xml.slice(e.end)

const hooks = (...list) => ({
  write: (xml, config) => list.reduce((out, h) => h.write?.(out, config) ?? out, xml),
  read: (element, config) => list.forEach((h) => h.read?.(element, config)),
})

// redelivery-policy is the first child of a source
const redeliveryFirst = {
  write(xml) {
    const [first, ...rest] = parseXml(xml)[0].children
    const policy = rest.find((c) => c.name === 'redelivery-policy')
    if (!policy) return xml
    const text = xml.slice(policy.start, policy.end)
    const pad = /[ \t]*$/.exec(xml.slice(0, first.start))[0]
    const without = dropped(xml, policy)
    return `${without.slice(0, first.start)}${text}\n${pad}${without.slice(first.start)}`
  },
}

// the canvas leaves a default value out; one that the file wrote out stays written when the setting is changed back to it
const explicit = (defaults) => ({
  read(element, config) {
    for (const name of Object.keys(defaults)) if (element.attrs[name] !== undefined) config[`${name}Written`] = true
  },
  write: (xml, config) =>
    Object.entries(defaults).reduce((out, [name, value]) => (config[`${name}Written`] && String(config[name]) === value ? putAt(out, `@${name}`, value) : out), xml),
})

// a transaction type of LOCAL is the default: a listener of a file that did not say it stays without it
const localTransaction = {
  read(element, config) {
    if (element.attrs.transactionType === undefined) config.transactionTypeOmitted = true
  },
  write: (xml, config) => (config.transactionTypeOmitted && config.transactionType === 'LOCAL' ? putAt(xml, '@transactionType', '') : xml),
}

// a transacted JMS listener does not acknowledge by itself: a transaction added here takes AUTO or IMMEDIATE away
const transacted = {
  read(element, config) {
    config.transactionAdded = element.attrs.transactionalAction !== 'ALWAYS_BEGIN'
  },
  write: (xml, config) =>
    config.transactionAdded && config.transactionalAction === 'ALWAYS_BEGIN' && ['AUTO', 'IMMEDIATE'].includes(config.ackMode) ? putAt(xml, '@ackMode', '') : xml,
}

// the child element that the schema wants after the others
const lastChild = (name) => ({
  write(xml) {
    const { children } = parseXml(xml)[0]
    const child = children.find((c) => c.name === name)
    if (!child || child === children.at(-1)) return xml
    const text = xml.slice(child.start, child.end)
    const pad = /[ \t]*$/.exec(xml.slice(0, child.start))[0]
    const without = dropped(xml, child)
    const { end } = parseXml(without)[0].children.at(-1)
    return `${without.slice(0, end)}\n${pad}${text}${without.slice(end)}`
  },
})

// a drop-down whose choice is the child element inside `around`: the other kinds are taken away
const kindChild = (key, around, tags) => ({
  read(element, config) {
    const inside = childOf(element, around)
    config[key] = Object.keys(tags).find((name) => inside && childOf(inside, tags[name])) ?? ''
  },
  write(xml, config) {
    const tag = tags[config[key]]
    if (!tag) return xml
    const out = made(xml, `${around}/${tag}`)
    const others = childOf(parseXml(out)[0], around).children.filter((c) => c.name !== tag && Object.values(tags).includes(c.name))
    return others.reverse().reduce(dropped, out)
  },
})

const SUBSCRIBER_TYPES = { Prefetch: 'anypoint-mq:prefetch', Polling: 'anypoint-mq:polling' }
const CONSUMER_TYPES = { 'Queue consumer': 'jms:queue-consumer', 'Topic consumer': 'jms:topic-consumer' }
// a hidden setting is not written, so one that already has a value stays shown while no kind is chosen
const polling = (key) => (config) => config.subscriberType === 'Polling' || (!config.subscriberType && Boolean(config[key]))
const topic = (key) => (config) =>
  config.consumerType === 'Topic consumer' || config.durable === 'true' || Boolean(config.subscriptionName) || (!config.consumerType && Boolean(config[key]))

// ---------- Service Bus and SNS components ----------

const SB = 'azure-service-bus-messaging'
const serviceBus = (label, operation, fields, more = {}) => ({
  label,
  group: 'messaging',
  kind: 'processor',
  glyph: '✉',
  element: `${SB}:${operation}`,
  configRef: 'Azure_Service_Bus_Config',
  fields,
  summary: (c) => c.destinationName || c.lockToken || '',
  ...more,
})
const destination = attr('destinationName', 'Destination name')
const lockToken = attr('lockToken', 'Lock token')
const sbBody = f('body', 'Body', `${SB}:body`, SCRIPT)
const sbMessage = [
  attr('messageId', 'Message ID'),
  attr('correlationId', 'Correlation ID', ADVANCED),
  attr('sessionId', 'Session ID', ADVANCED),
]

const components = {
  'sb-listener': serviceBus(
    'Service Bus Message Listener',
    'message-listener',
    [
      destination,
      attr('ackMode', 'Acknowledgement mode', choice(['AUTO', 'MANUAL', 'IMMEDIATE'])),
      attr('consumeFromDeadLetterQueue', 'Consume from dead letter queue', BOOL),
      attr('numberOfConsumers', 'Number of consumers'),
      attr('maxConcurrentCalls', 'Max concurrent calls'),
      attr('prefetchCount', 'Prefetch count'),
      MIME,
      ...REDELIVERY,
    ],
    { kind: 'source' },
  ),
  'sb-send': serviceBus('Service Bus Send', 'send', [
    destination,
    sbBody,
    ...sbMessage,
    attr('label', 'Label'),
    attr('properties', 'User properties'),
  ]),
  'sb-send-message': serviceBus('Service Bus Send Message', 'send-message', [
    destination,
    sbBody,
    f('userProperties', 'User properties', `${SB}:properties`, SCRIPT),
    f('scheduledEnqueueTime', 'Scheduled enqueue time', `${SB}:scheduled-enqueue-time`),
    ...sbMessage,
  ]),
  'sb-send-batch': serviceBus('Service Bus Send Message Batch', 'send-message-batch', [destination, sbBody]),
  'sb-complete': serviceBus('Service Bus Complete', 'complete-message', [lockToken]),
  'sb-abandon': serviceBus('Service Bus Abandon', 'abandon-message', [lockToken]),
  'sb-defer': serviceBus('Service Bus Defer', 'defer-message', [lockToken]),
  'sb-dead-letter': serviceBus('Service Bus Dead Letter', 'dead-letter-message', [
    lockToken,
    attr('deadLetterReason', 'Dead letter reason'),
    attr('deadLetterErrorDescription', 'Dead letter error description'),
  ]),
  'sb-receive-deferred': serviceBus('Service Bus Receive Deferred', 'receive-deferred-message', [destination, attr('sequenceNumber', 'Sequence number')]),
  'sns-publish': {
    label: 'Amazon SNS Publish',
    group: 'messaging',
    kind: 'processor',
    glyph: '✉',
    element: 'sns:publish',
    configRef: 'SNS_Config',
    fields: [attr('topicArn', 'Topic ARN'), attr('message', 'Message'), attr('subject', 'Subject'), attr('messageAttributes', 'Message attributes', LONG)],
    summary: (c) => String(c.topicArn ?? '').split(':').pop(),
  },
}

// ---------- settings of components of the catalog ----------

const ackTimeout = [
  attr('acknowledgementTimeout', 'Acknowledgement timeout'),
  attr('acknowledgementTimeoutUnit', 'Acknowledgement timeout unit', UNITS),
]
const kafkaListener = [
  attr('numberOfConsumers', 'Number of consumers'),
  attr('pollTimeout', 'Poll timeout', ADVANCED),
  attr('pollTimeoutTimeUnit', 'Poll timeout time unit', { ...UNITS, ...ADVANCED }),
  MIME,
]

const fields = {
  'mq-subscriber': [
    ...ackTimeout,
    { key: 'subscriberType', label: 'Subscriber type', ...choice(Object.keys(SUBSCRIBER_TYPES), '(default: Prefetch)') },
    f('maxLocalMessages', 'Max local messages', 'anypoint-mq:subscriber-type/anypoint-mq:prefetch@maxLocalMessages', { show: (c) => c.subscriberType !== 'Polling' }),
    f('fetchSize', 'Fetch size', 'anypoint-mq:subscriber-type/anypoint-mq:polling@fetchSize', { show: polling('fetchSize') }),
    f('fetchTimeout', 'Fetch timeout', 'anypoint-mq:subscriber-type/anypoint-mq:polling@fetchTimeout', { show: polling('fetchTimeout') }),
    f('onErrorTypes', 'Circuit breaker: On error types', 'anypoint-mq:circuit-breaker@onErrorTypes', ADVANCED),
    f('errorsThreshold', 'Circuit breaker: Errors threshold', 'anypoint-mq:circuit-breaker@errorsThreshold', ADVANCED),
    f('tripTimeout', 'Circuit breaker: Trip timeout', 'anypoint-mq:circuit-breaker@tripTimeout', ADVANCED),
    f('tripTimeoutUnit', 'Circuit breaker: Trip timeout unit', 'anypoint-mq:circuit-breaker@tripTimeoutUnit', { ...UNITS, ...ADVANCED }),
    f('circuitName', 'Circuit breaker: Circuit name', 'anypoint-mq:circuit-breaker@circuitName', ADVANCED),
    MIME,
    ...REDELIVERY,
  ],
  'mq-consume': [...ackTimeout, attr('pollingTime', 'Polling time', ADVANCED), MIME],
  'mq-publish': [
    f('body', 'Body', 'anypoint-mq:body', SCRIPT),
    f('userProperties', 'User properties', 'anypoint-mq:properties', SCRIPT),
    attr('messageId', 'Message ID'),
    attr('messageGroupId', 'Message group ID'),
    attr('deliveryDelay', 'Delivery delay', ADVANCED),
    attr('deliveryDelayUnit', 'Delivery delay unit', { ...UNITS, ...ADVANCED }),
    attr('sendContentType', 'Send content type', { ...BOOL, ...ADVANCED }),
  ],

  'jms-listener': [
    { key: 'consumerType', label: 'Consumer type', ...choice(Object.keys(CONSUMER_TYPES), '(default: Queue consumer)') },
    f('shared', 'Shared topic subscription', 'jms:consumer-type/jms:topic-consumer@shared', { ...BOOL, show: topic('shared') }),
    f('noLocal', 'No local', 'jms:consumer-type/jms:topic-consumer@noLocal', { ...BOOL, show: topic('noLocal') }),
    MIME,
    ...REDELIVERY,
  ],
  'jms-publish': [
    ...jmsMessage,
    JOIN,
    attr('timeToLiveUnit', 'Time to live unit', UNITS),
    attr('deliveryDelay', 'Delivery delay', ADVANCED),
    attr('deliveryDelayUnit', 'Delivery delay unit', { ...UNITS, ...ADVANCED }),
  ],
  'jms-publish-consume': [...jmsMessage, f('maximumWaitUnit', 'Maximum wait unit', 'jms:consume-configuration@maximumWaitUnit', UNITS), MIME],
  'jms-consume': [JOIN, MIME],

  'kafka-listener': kafkaListener,
  'kafka-batch-listener': [attr('recordLimit', 'Record limit'), ...kafkaListener],
  'kafka-publish': [
    f('body', 'Message', 'kafka:message/kafka:body', SCRIPT),
    f('headers', 'Headers', 'kafka:headers', SCRIPT),
    attr('partition', 'Partition', ADVANCED),
    JOIN,
  ],
  'kafka-bulk-publish': [attr('topic', 'Topic'), JOIN],
  'kafka-consume': [MIME],

  'vm-listener': [attr('numberOfConsumers', 'Number of consumers'), attr('timeout', 'Queue timeout', ADVANCED), attr('timeoutUnit', 'Queue timeout unit', { ...UNITS, ...ADVANCED }), ...REDELIVERY],
  'vm-publish': [f('content', 'Content', 'vm:content', SCRIPT), JOIN],
  'vm-publish-consume': [f('content', 'Content', 'vm:content', SCRIPT), attr('timeoutUnit', 'Timeout unit', UNITS), JOIN],
  'vm-consume': [attr('timeoutUnit', 'Timeout unit', UNITS), JOIN],

  'sqs-receive': [attr('numberOfConsumers', 'Number of consumers'), attr('visibilityTimeout', 'Visibility timeout'), attr('waitTimeSeconds', 'Wait time seconds')],
  'sqs-send': [f('delaySeconds', 'Delay seconds', 'sqs:message@delaySeconds', ADVANCED), f('messageAttributes', 'Message attributes', 'sqs:message@messageAttributes', { ...LONG, ...ADVANCED })],
}

// ---------- global elements ----------

// the Reconnection tab of a connection
const reconnection = (connection, { prefix = '', hide } = {}) => {
  const key = (name) => (prefix ? prefix + name[0].toUpperCase() + name.slice(1) : name)
  return [
    f(key('failsDeployment'), 'Fails deployment', `${connection}/reconnection@failsDeployment`, { ...BOOL, hide }),
    f(key('reconnectFrequency'), 'Reconnection (standard): frequency (ms)', `${connection}/reconnection/reconnect@frequency`, { hide }),
    f(key('reconnectCount'), 'Reconnection (standard): reconnection attempts', `${connection}/reconnection/reconnect@count`, { hide }),
    f(key('reconnectBlocking'), 'Reconnection (standard): blocking', `${connection}/reconnection/reconnect@blocking`, { ...BOOL, hide }),
    f(key('foreverFrequency'), 'Reconnection (forever): frequency (ms)', `${connection}/reconnection/reconnect-forever@frequency`, { hide }),
  ]
}

const generic = (v) => !v.connectionFactory
const ACTIVE = 'jms:active-mq-connection'
const GENERIC = 'jms:generic-connection'
const activeOnly = (v) => Boolean(v.connectionFactory)
const SPECIFICATION = choice(['JMS_1_1', 'JMS_2_0', 'JMS_1_0_2b'], '(default: JMS_1_1)')

// Kafka settings stand on the plaintext connection; the form moves them to the kind of connection that is chosen
const kafkaConnection = (side, settings) => {
  const connection = `kafka:${side}-plaintext-connection`
  return [
    ...settings.map(({ rel, ...field }) => ({ ...field, at: rel ? `${connection}/${rel}` : `${connection}@${field.key}` })),
    ...reconnection(connection),
  ]
}
const timed = (key, label) => [
  { key, label },
  { key: `${key}TimeUnit`, label: `${label} time unit`, ...UNITS },
]

const globalFields = {
  'jms:config': [
    f('username', 'Username', `${ACTIVE}@username`, { hide: activeOnly }),
    f('password', 'Password', `${ACTIVE}@password`, { secret: true, hide: activeOnly }),
    f('clientId', 'Client ID', `${ACTIVE}@clientId`, { hide: activeOnly }),
    f('specification', 'Specification', `${ACTIVE}@specification`, { ...SPECIFICATION, hide: activeOnly }),
    f('maxRedelivery', 'Max redelivery', `${ACTIVE}/jms:factory-configuration@maxRedelivery`, { hide: activeOnly }),
    ...reconnection(ACTIVE, { hide: activeOnly }),
    // a configuration with a generic connection (Artemis and other brokers)
    f('connectionFactory', 'Connection factory', `${GENERIC}@connectionFactory`, { hide: generic }),
    f('genericUsername', 'Username', `${GENERIC}@username`, { hide: generic }),
    f('genericPassword', 'Password', `${GENERIC}@password`, { secret: true, hide: generic }),
    f('genericClientId', 'Client ID', `${GENERIC}@clientId`, { hide: generic }),
    f('genericSpecification', 'Specification', `${GENERIC}@specification`, { ...SPECIFICATION, hide: generic }),
    ...reconnection(GENERIC, { prefix: 'generic', hide: generic }),
  ],
  'anypoint-mq:config': [
    f('defaultUrl', 'URL (default connection)', 'anypoint-mq:default-connection@url', { hide: (v) => !v.defaultUrl }),
    ...reconnection('anypoint-mq:connection', { hide: (v) => Boolean(v.defaultUrl) }),
  ],
  'vm:config': [
    f('queueType', 'Queue type', 'vm:queues/vm:queue@queueType', choice(['TRANSIENT', 'PERSISTENT'], '(default: TRANSIENT)')),
    f('maxOutstandingMessages', 'Max outstanding messages', 'vm:queues/vm:queue@maxOutstandingMessages'),
  ],
  'kafka:consumer-config': kafkaConnection('consumer', [
    { key: 'groupId', label: 'Group ID' },
    { key: 'topicPattern', label: 'Topic pattern', rel: 'kafka:topic-patterns/kafka:topic-pattern@value' },
    { key: 'subscriptionTopic', label: 'Topic subscription pattern: topic', rel: 'kafka:topic-subscription-patterns/kafka:topic-subscription-pattern@topic' },
    { key: 'bootstrapServer', label: 'Bootstrap servers (list, one for each broker)', rel: 'kafka:bootstrap-servers', item: 'kafka:bootstrap-server', single: 'value' },
    { key: 'autoOffsetReset', label: 'Auto offset reset', ...choice(['LATEST', 'EARLIEST', 'ERROR'], '(default: LATEST)') },
    { key: 'isolationLevel', label: 'Isolation level', ...choice(['READ_UNCOMMITTED', 'READ_COMMITTED']) },
    { key: 'recordLimit', label: 'Record limit' },
    ...timed('maximumPollingInterval', 'Maximum polling interval'),
    ...timed('sessionTimeout', 'Session timeout'),
    ...timed('heartbeatInterval', 'Heartbeat interval'),
    { key: 'consumerProperties', label: 'Additional properties (key=value; key=value)', rel: 'kafka:consumer-properties', item: 'kafka:consumer-property' },
  ]),
  'kafka:producer-config': kafkaConnection('producer', [
    { key: 'bootstrapServer', label: 'Bootstrap servers (list, one for each broker)', rel: 'kafka:bootstrap-servers', item: 'kafka:bootstrap-server', single: 'value' },
    { key: 'producerAck', label: 'Producer ACK mode', ...choice(['ALL', 'LEADER_ONLY', 'NONE']) },
    { key: 'acks', label: 'Acks', ...choice(['ALL', 'LEADER_ONLY', 'NONE']) },
    { key: 'idempotence', label: 'Idempotence', ...BOOL },
    { key: 'retries', label: 'Retries' },
    { key: 'maxInFlightRequests', label: 'Max in flight requests' },
    ...timed('requestTimeout', 'Request timeout'),
    ...timed('deliveryTimeout', 'Delivery timeout'),
    { key: 'compressionType', label: 'Compression type', ...choice(['NONE', 'GZIP', 'SNAPPY', 'LZ4', 'ZSTD']) },
    { key: 'producerProperties', label: 'Additional properties (key=value; key=value)', rel: 'kafka:producer-properties', item: 'kafka:producer-property' },
  ]),
}

const SAS = `${SB}:sas-connection`
const STRING = `${SB}:connection`

const globals = [
  {
    element: `${SB}:config`,
    label: 'Azure Service Bus Messaging Config',
    module: 'Azure Service Bus',
    name: 'Azure_Service_Bus_Config',
    fields: [
      f('namespace', 'Namespace', `${SAS}@namespace`),
      f('sharedAccessKeyName', 'Shared access key name', `${SAS}@sharedAccessKeyName`),
      f('sharedAccessKey', 'Shared access key', `${SAS}@sharedAccessKey`, { secret: true }),
      ...reconnection(SAS, { hide: (v) => Boolean(v.connectionString) }),
      f('connectionString', 'Connection string (instead of a shared access key)', `${STRING}@connectionString`),
      ...reconnection(STRING, { prefix: 'string', hide: (v) => !v.connectionString }),
    ],
  },
  {
    element: 'sns:config',
    label: 'Amazon SNS Configuration',
    module: 'Amazon SNS',
    name: 'SNS_Config',
    fields: [
      f('accessKey', 'Access key', 'sns:basic-connection@accessKey'),
      f('secretKey', 'Secret key', 'sns:basic-connection@secretKey', { secret: true }),
      f('region', 'Region', 'sns:basic-connection@region'),
    ],
  },
]

export default {
  fields,
  components,
  hooks: {
    'mq-subscriber': hooks(kindChild('subscriberType', 'anypoint-mq:subscriber-type', SUBSCRIBER_TYPES), redeliveryFirst),
    'jms-listener': hooks(kindChild('consumerType', 'jms:consumer-type', CONSUMER_TYPES), redeliveryFirst, transacted, explicit({ numberOfConsumers: '4' }), localTransaction),
    'jms-publish': explicit({ persistentDelivery: 'false', priority: '4' }),
    'jms-publish-consume': lastChild('jms:consume-configuration'),
    'vm-listener': hooks(redeliveryFirst, localTransaction),
    'sb-listener': redeliveryFirst,
    'kafka-listener': explicit({ parallelConsumersAmount: '1' }),
    'kafka-batch-listener': explicit({ parallelConsumersAmount: '1' }),
  },
  globalFields,
  globals,
}
