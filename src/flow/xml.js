// Generates simplified Mule 4 configuration XML from a design, to show what the canvas
// corresponds to. Global configurations (connector configs) are omitted.
import { COMPONENTS, STREAM_BUFFERS } from './catalog.js'
import { headersScript, indent, withExtra, withoutAbsent } from './keep.js'
import { parseXml } from './xml-parse.js'
import { putAt } from './xml-put.js'

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

function attrs(obj) {
  return Object.entries(obj)
    .filter(([, v]) => v !== undefined && v !== null && String(v) !== '' && String(v) !== '0')
    .map(([k, v]) => ` ${k}="${esc(v)}"`)
    .join('')
}

const pad = (depth) => '  '.repeat(depth)

// an element around a list, left out when the list is empty
const wrapped = (depth, name, children) => (children.length ? [el(depth, name, {}, children)] : [])

function el(depth, name, attributes = {}, children = null) {
  const a = attrs(attributes)
  if (!children || !children.length) return `${pad(depth)}<${name}${a}/>`
  return `${pad(depth)}<${name}${a}>\n${children.join('\n')}\n${pad(depth)}</${name}>`
}

// the components of one list of an owner (a flow, scope or route), with the ones the canvas does not have back in place
function list(nodes, depth, owner = null, slot = 'steps') {
  const at = nodes.map(() => [])
  const first = []
  for (const k of owner?.kept ?? []) {
    if (k.slot !== slot) continue
    const found = k.after === null ? -1 : nodes.findIndex((n) => n.id === k.after)
    // after the component before it; when that one is gone, before the one that followed it
    const next = nodes.findIndex((n) => n.id === k.before)
    const place = k.after === null ? -1 : found >= 0 ? found : next >= 0 ? next - 1 : Math.min(k.index, nodes.length) - 1
    ;(place < 0 ? first : at[place]).push(indent(k.raw, pad(depth)))
  }
  const out = [...first]
  for (let i = 0; i < nodes.length; i++) {
    const { joined } = nodes[i]
    // one element that became several components is written once while none of them changed
    const group = joined && nodes.slice(i, i + joined.size)
    if (group && group.length === joined.size && group.every((n, j) => n.joined?.id === joined.id && elementWith(n, 0) === joined.gens[j])) {
      out.push(commented(nodes[i], indent(joined.raw, pad(depth)), depth), ...at.slice(i, i + joined.size).flat())
      i += joined.size - 1
    } else out.push(nodeXml(nodes[i], depth), ...at[i])
  }
  return out
}

const commented = (item, xml, d) => (item.comment ? `${indent(item.comment, pad(d))}\n${xml}` : xml)

function errorHandler(owner, depth) {
  const children = list(owner.errorHandlers ?? [], depth + 1, owner, 'errorHandlers')
  if (!children.length) return []
  const typed = (owner.handlerAttrs ?? []).map(([, attr]) => ` ${attr}`).join('')
  return [el(depth, 'error-handler', {}, children).replace('<error-handler', () => `<error-handler${typed}`)]
}

// One global Database Config per database product; the connection element differs per product.
const DB_CONFIGS = {
  Oracle: {
    name: 'Oracle_Config',
    connection: ['db:oracle-connection', { host: '${oracle.host}', port: '1521', user: '${oracle.user}', password: '${secure::oracle.password}', serviceName: '${oracle.service}' }],
  },
  'SQL Server': {
    name: 'SQL_Server_Config',
    connection: ['db:mssql-connection', { host: '${mssql.host}', port: '1433', user: '${mssql.user}', password: '${secure::mssql.password}', databaseName: '${mssql.database}' }],
  },
  MySQL: {
    name: 'MySQL_Config',
    connection: ['db:my-sql-connection', { host: '${mysql.host}', port: '3306', user: '${mysql.user}', password: '${secure::mysql.password}', database: '${mysql.database}' }],
  },
  // PostgreSQL has no dedicated connection type: it uses the generic JDBC connection with the driver class
  PostgreSQL: {
    name: 'PostgreSQL_Config',
    connection: ['db:generic-connection', { url: 'jdbc:postgresql://${pg.host}:5432/${pg.database}', driverClassName: 'org.postgresql.Driver', user: '${pg.user}', password: '${secure::pg.password}' }],
  },
}
const dbConfigRef = (c) => DB_CONFIGS[c.database]?.name ?? 'Database_Config'

function dbGlobals(body) {
  return Object.values(DB_CONFIGS)
    .filter((g) => body.includes(`config-ref="${g.name}"`))
    .map((g) => el(1, 'db:config', { name: g.name }, [el(2, ...g.connection)]))
}

// Shared by the File, FTP and SFTP connectors (same operations, different namespace)
function fileOp(prefix, op, c, d) {
  const ref = { file: 'File_Config', ftp: 'FTP_Config', sftp: 'SFTP_Config' }[prefix]
  switch (op) {
    case 'read':
      return el(d, `${prefix}:read`, { 'config-ref': ref, path: c.path, outputMimeType: c.outputMimeType === '(auto)' ? undefined : c.outputMimeType })
    case 'list':
      return el(d, `${prefix}:list`, { 'config-ref': ref, directoryPath: c.directoryPath, recursive: c.recursive === 'true' ? 'true' : undefined },
        c.matcher ? [el(d + 1, `${prefix}:matcher`, { filenamePattern: c.matcher })] : null)
    case 'delete':
      return el(d, `${prefix}:delete`, { 'config-ref': ref, path: c.path })
    case 'rename':
      return el(d, `${prefix}:rename`, { 'config-ref': ref, path: c.path, to: c.to })
    case 'copy':
      return el(d, `${prefix}:copy`, { 'config-ref': ref, sourcePath: c.sourcePath, targetPath: c.targetPath, overwrite: c.overwrite === 'true' ? 'true' : undefined, renameTo: c.renameTo })
    case 'create-directory':
      return el(d, `${prefix}:create-directory`, { 'config-ref': ref, directoryPath: c.directoryPath })
    default:
      return `${pad(d)}<!-- ${prefix}-${op} -->`
  }
}

// What a file listener does with a file once read, and how long it waits for the file to stop growing
const postAction = (c) => ({
  autoDelete: c.postAction === 'delete' ? 'true' : undefined,
  // kept whenever one is typed (Studio has no "After reading" choice, and a value must not vanish while it is typed);
  // reading the XML back turns a directory into "move"
  moveToDirectory: c.postAction === 'move' || (c.moveTo && c.postAction !== 'delete') ? c.moveTo : undefined,
  renameTo: c.postAction === 'rename' ? c.renameTo : undefined,
  timeBetweenSizeCheck: c.timeBetweenSizeCheck,
  timeBetweenSizeCheckUnit: c.timeBetweenSizeCheck ? (c.timeBetweenSizeCheckUnit ?? 'MILLISECONDS') : undefined,
})

// The doc:name that marks a Validate component set to JSON schema (see the validation case)
export const VALIDATION_DOC_NAME = 'Validation'

// The topic and the consumer group of a Kafka listener live on a global Kafka Consumer config.
// Each topic and group pair gets its own config, named after them.
const slug = (s) => String(s).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
function kafkaConfigName(c) {
  const part = [c.topic, c.groupId].filter(Boolean).map(slug).filter(Boolean)
  return part.length ? `Kafka_Consumer_${part.join('_')}` : 'Kafka_Consumer_config'
}

// Every node of a design, with the nodes inside scopes, routes and error handlers
function allNodes(design) {
  const out = []
  const walk = (n) => {
    out.push(n)
    for (const key of ['steps', 'otherwise', 'errorHandlers', 'onComplete']) (n[key] ?? []).forEach(walk)
    for (const r of n.routes ?? []) r.steps.forEach(walk)
  }
  for (const f of design.flows) {
    if (f.source) walk(f.source)
    f.steps.forEach(walk)
    ;(f.errorHandlers ?? []).forEach(walk)
  }
  return out
}

// Global configs that carry settings of a component: Kafka consumers (topic, group) and APIkit (API spec)
function settingsGlobals(design) {
  const made = new Map()
  for (const n of allNodes(design)) {
    const c = n.config ?? {}
    // a chosen consumer configuration holds the topic and the group itself
    if ((n.type === 'kafka-listener' || n.type === 'kafka-batch-listener') && (c.topic || c.groupId) && !c.configRef) {
      made.set(
        kafkaConfigName(c),
        el(1, 'kafka:consumer-config', { name: kafkaConfigName(c), groupId: c.groupId }, [
          el(2, 'kafka:consumer-plaintext-connection', { bootstrapServers: '${kafka.bootstrapServers}' }),
          ...(c.topic ? [el(2, 'kafka:topic-patterns', {}, [el(3, 'kafka:topic-pattern', { value: c.topic })])] : []),
        ]),
      )
    } else if (n.type === 'apikit-router' && c.config && c.api) {
      made.set(`apikit:${c.config}`, el(1, 'apikit:config', { name: c.config, api: c.api }))
    }
  }
  return [...made.values()]
}

const txAttrs = (c) =>
  c.transactionalAction === 'ALWAYS_BEGIN' ? { transactionalAction: 'ALWAYS_BEGIN', transactionType: c.transactionType } : {}

// Salesforce Replay listeners: streamingChannel, topic, replayOption, replayId and autoReplay appear in the docs' samples.
const replayAttrs = (c) => ({
  'config-ref': 'Salesforce_Config',
  replayOption: c.replayOption,
  replayId: c.replayOption === 'FROM_REPLAY_ID' ? c.replayId : undefined,
  autoReplay: c.autoReplay === 'true' ? 'true' : undefined,
})

// The docs' XML shows `key` on sap:send, sap:sync-rfc and sap:async-rfc. The current RFC elements are
// documented only by the display name Function Name, so confirm that attribute in Studio.
const sapGateway = (c) => ({ 'config-ref': 'SAP_Config', gatewayHost: c.gatewayHost, gatewayService: c.gatewayService, programID: c.programID })

// the Display Name of the Properties view is the doc:name of the element, as in Studio
function named(xml, n) {
  const name = String(n.config?.displayName ?? '').trim()
  if (!name || name === COMPONENTS[n.type]?.label) return xml
  const head = /^\s*<[\w:.-]+(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(xml)?.[0]
  if (!head || head.includes('doc:name=')) return xml
  const close = head.endsWith('/>') ? '/>' : '>'
  return head.slice(0, -close.length) + ' doc:name="' + esc(name) + '"' + close + xml.slice(head.length)
}

// the Connector configuration chosen in the Properties view replaces the usual name
const referring = (xml, n) => (n.config?.configRef ? xml.replace(/ config-ref="[^"]*"/, () => ' config-ref="' + esc(n.config.configRef) + '"') : xml)

// the element and the connector configuration a component points to when none is chosen, or null
export function configOf(n) {
  const head = elementXml(n, 0).split('\n')[0]
  const found = / config-ref="([^"]*)"/.exec(head)
  return found ? { element: /<([\w:.-]+)/.exec(head)[1], ref: found[1] } : null
}

export function nodeXml(n, d) {
  // a component nobody changed since the file was read is written as it was typed
  if (n.verbatim && elementWith(n, 0) === n.verbatim.gen) return commented(n, indent(n.verbatim.raw, pad(d)), d)
  // settings the file did not say stay out while they are unchanged; a chosen connector configuration is written
  const absent = n.config?.configRef ? n.absent?.filter((a) => a.attr !== 'config-ref') : n.absent
  return commented(n, withExtra(withoutAbsent(elementWith(n, d), absent), n.extra, d), d)
}

// the settings of the families, each in its place (families/index.js)
function familySettings(xml, n) {
  const def = COMPONENTS[n.type]
  const written = (def?.fields ?? []).reduce((out, f) => {
    const value = n.config?.[f.key]
    // a setting that another one hides is not written
    const hidden = f.show && !f.show(n.config)
    return f.at && !hidden && value !== undefined && value !== null && value !== '' ? putAt(out, f.at, value, f) : out
  }, xml)
  return def?.hooks?.write?.(written, n.config ?? {}) ?? written
}

// the element the canvas writes from the settings of a component
// A streaming strategy is written as the first child element, as Studio does:
// <http:request ...><repeatable-in-memory-stream maxBufferSize="64"/></http:request>
// The default one is left out unless it was chosen (or was in the file) or has a buffer size.
export function elementWith(n, d) {
  const xml = familySettings(referring(named(elementXml(n, d), n), n), n)
  const strategy = n.config?.streamingStrategy
  const field = COMPONENTS[n.type]?.fields?.find((f) => f.key === 'streamingStrategy')
  if (!field || !strategy) return xml
  const buffers = Object.fromEntries((STREAM_BUFFERS[strategy] ?? []).map((key) => [key, n.config[key]]))
  if (strategy === field.default && !n.config.streamingWritten && !Object.values(buffers).some(Boolean)) return xml
  const [first, ...rest] = xml.split('\n')
  const child = el(d + 1, strategy, buffers)
  // it keeps the place it had in the file among the other child elements
  const before = n.config.streamingAfter
  const sibling = before && parseXml(xml)[0].children.filter((c) => before.includes(c.name)).at(-1)
  if (sibling) return `${xml.slice(0, sibling.end)}\n${child}${xml.slice(sibling.end)}`
  if (!first.endsWith('/>')) return [first, child, ...rest].join('\n')
  const name = first.match(/<([\w:.-]+)/)[1]
  return [`${first.slice(0, -2)}>`, child, `${pad(d)}</${name}>`, ...rest].join('\n')
}

function elementXml(n, d) {
  const c = n.config ?? {}
  const steps = () => list(n.steps ?? [], d + 1, n)
  // an element around a branch (when, route, batch step), with the attributes it was typed with
  const branch = (depth, name, attributes, r) => withExtra(el(depth, name, attributes, list(r.steps, depth + 1, r)), r.extra, depth)
  const cdata = (name, value, depth) => (value ? [`${pad(depth)}<${name}><![CDATA[${value}]]></${name}>`] : [])
  switch (n.type) {
    // Sources
    case 'http-listener': {
      // the Responses page: <http:response> and <http:error-response>
      const response = (name, status, reason, body, headers) => {
        let rows = []
        try {
          rows = JSON.parse(headers || '[]')
        } catch {
          // not rows: nothing to write
        }
        const children = [...cdata('http:body', body, d + 2), ...cdata('http:headers', headersScript(rows), d + 2)]
        return children.length || status || reason ? [el(d + 1, name, { statusCode: status, reasonPhrase: reason }, children)] : []
      }
      return el(d, 'http:listener', { 'config-ref': 'HTTP_Listener_config', path: c.path, allowedMethods: c.allowedMethods }, [
        ...response('http:response', c.responseStatusCode, c.responseReasonPhrase, c.responseBody, c.responseHeaders),
        ...response('http:error-response', c.errorResponseStatusCode, c.errorResponseReasonPhrase, c.errorResponseBody, c.errorResponseHeaders),
      ])
    }
    case 'scheduler': {
      const strategy =
        c.strategy === 'cron'
          ? el(d + 2, 'cron', { expression: c.expression })
          : el(d + 2, 'fixed-frequency', { frequency: c.frequency, timeUnit: c.timeUnit })
      return el(d, 'scheduler', {}, [el(d + 1, 'scheduling-strategy', {}, [strategy])])
    }
    case 'sftp-listener':
      return el(d, 'sftp:listener', { 'config-ref': 'SFTP_Config', directory: c.directory, ...postAction(c) }, [...(c.matcher ? [el(d + 1, 'sftp:matcher', { filenamePattern: c.matcher })] : [])])
    case 'file-listener':
      return el(d, 'file:listener', {
        'config-ref': 'File_Config',
        directory: c.directory,
        ...postAction(c),
        watermarkMode: c.watermarkMode && c.watermarkMode !== 'DISABLED' ? c.watermarkMode : undefined,
      }, c.matcher ? [el(d + 1, 'file:matcher', { filenamePattern: c.matcher })] : null)
    case 'email-listener':
      return el(d, 'email:listener-imap', {
        'config-ref': 'Email_IMAP',
        folder: c.folder,
        deleteAfterRetrieve: c.deleteAfterRetrieve === 'true' ? 'true' : undefined,
        enableWatermark: c.enableWatermark === 'false' ? 'false' : undefined,
      }, c.subjectRegex ? [el(d + 1, 'email:imap-matcher', { subjectRegex: c.subjectRegex })] : null)
    case 'email-listener-pop3':
      return el(d, 'email:listener-pop3', { 'config-ref': 'Email_POP3', folder: c.folder, deleteAfterRetrieve: c.deleteAfterRetrieve === 'true' ? 'true' : undefined })
    case 'mq-subscriber':
      return el(d, 'anypoint-mq:subscriber', { 'config-ref': 'Anypoint_MQ_Config', destination: c.destination, acknowledgementMode: c.acknowledgementMode })
    case 'jms-listener':
      return el(d, 'jms:listener', {
        'config-ref': 'JMS_Config',
        destination: c.destination,
        ackMode: c.ackMode,
        selector: c.selector,
        numberOfConsumers: c.numberOfConsumers === 4 ? undefined : c.numberOfConsumers,
        ...txAttrs(c),
      }, c.durable === 'true' || c.subscriptionName
        ? [el(d + 1, 'jms:consumer-type', {}, [el(d + 2, 'jms:topic-consumer', { durable: c.durable === 'true' ? 'true' : undefined, subscriptionName: c.subscriptionName })])]
        : null)
    case 'vm-listener':
      return el(d, 'vm:listener', { 'config-ref': 'VM_Config', queueName: c.queueName, ...txAttrs(c) })
    case 'db-listener':
      return el(d, 'db:listener', { 'config-ref': dbConfigRef(c), table: c.table, watermarkColumn: c.watermarkColumn, idColumn: c.idColumn })
    case 'sf-listener':
      return el(d, `salesforce:${c.event}-object-listener`, { 'config-ref': 'Salesforce_Config', objectType: c.objectType })
    case 'sf-replay-channel':
      return el(d, 'salesforce:replay-channel-listener', { streamingChannel: c.streamingChannel, ...replayAttrs(c) })
    case 'sf-replay-topic':
      return el(d, 'salesforce:replay-topic-listener', { topic: c.topic, ...replayAttrs(c) })
    case 'sap-document-listener':
      return el(d, 'sap:document-listener', { ...sapGateway(c), idocTypeFilterRegex: c.idocTypeFilterRegex })
    case 'sap-function-listener':
      return el(d, 'sap:function-listener', sapGateway(c))
    case 'wd-modified-objects':
      return el(d, 'workday:modified-objects-listener', {
        'config-ref': 'Workday_Config',
        objectType: c.objectType,
        updatedFrom: c.updatedFrom,
        watermarkEnabled: c.watermarkEnabled === 'true' ? 'true' : undefined,
      }, [el(d + 1, 'scheduling-strategy', {}, [el(d + 2, 'fixed-frequency', { frequency: c.frequency, timeUnit: c.timeUnit })])])
    case 'ftp-listener':
      return el(d, 'ftp:listener', {
        'config-ref': 'FTP_Config',
        directory: c.directory,
        ...postAction(c),
        watermarkEnabled: c.watermarkEnabled === 'true' ? 'true' : undefined,
        applyPostActionWhenFailed: c.applyPostActionWhenFailed === 'false' ? 'false' : undefined,
      }, c.matcher ? [el(d + 1, 'ftp:matcher', { filenamePattern: c.matcher })] : null)
    case 'kafka-listener':
      // topic and group id live on the consumer configuration, not on the listener
      return el(d, 'kafka:message-listener', { 'config-ref': kafkaConfigName(c), ackMode: c.ackMode, parallelConsumersAmount: c.parallelConsumersAmount === 1 ? undefined : c.parallelConsumersAmount })
    case 'kafka-batch-listener':
      return el(d, 'kafka:batch-message-listener', { 'config-ref': kafkaConfigName(c), ackMode: c.ackMode, parallelConsumersAmount: c.parallelConsumersAmount === 1 ? undefined : c.parallelConsumersAmount })
    case 'sqs-receive':
      return el(d, 'sqs:receivemessages', { 'config-ref': 'Amazon_SQS_Configuration', queueUrl: c.queueUrl, numberOfMessages: c.numberOfMessages, preserveMessages: c.preserveMessages === 'true' ? 'true' : undefined })

    // Core
    case 'logger':
      return el(d, 'logger', { level: c.level, message: c.message })
    case 'transform': {
      const variable = c.target === 'variable'
      const name = variable ? 'ee:set-variable' : 'ee:set-payload'
      const open = `${pad(d + 2)}<${name}${variable ? ` variableName="${esc(c.variableName)}"` : ''}`
      // a script kept in a .dwl file stays a reference to the file
      const file = /^\/\/ Script kept in (\S+)$/.exec(c.script ?? '')?.[1]
      const target = file ? `${open} resource="${esc(file)}"/>` : `${open}><![CDATA[${c.script}]]></${name}>`
      const group = variable ? 'ee:variables' : 'ee:message'
      return `${pad(d)}<ee:transform>\n${pad(d + 1)}<${group}>\n${target}\n${pad(d + 1)}</${group}>\n${pad(d)}</ee:transform>`
    }
    case 'set-payload':
      return el(d, 'set-payload', { value: c.value })
    case 'set-variable':
      return el(d, 'set-variable', { variableName: c.variableName, value: c.value })
    case 'remove-variable':
      return el(d, 'remove-variable', { variableName: c.variableName })
    case 'dynamic-evaluate':
      return el(d, 'ee:dynamic-evaluate', { expression: c.expression })
    case 'custom-business-event':
      return el(d, 'tracking:custom-event', { 'event-name': c.eventName })
    case 'os-contains':
      return el(d, 'os:contains', { key: c.key, objectStore: c.objectStore, target: c.target || undefined })
    case 'flow-ref':
      return el(d, 'flow-ref', { name: c.name, target: c.target })
    case 'apikit-router':
      return el(d, 'apikit:router', { 'config-ref': c.config })
    case 'raise-error':
      return el(d, 'raise-error', { type: c.type, description: c.description })
    case 'validation': {
      // The JSON module writes the same element. doc:name tells the two components apart, and the message
      // (which json:validate-schema has no attribute for) is kept in doc:description.
      if (c.check === 'json-schema') return el(d, 'json:validate-schema', { schema: c.expression, 'doc:name': VALIDATION_DOC_NAME, 'doc:description': c.message })
      // 'is-not-empty' is the old palette name, kept so designs saved before the rename still export
      const op = c.check === 'is-not-empty' ? 'is-not-blank-string' : c.check
      const attrName = { 'is-true': 'expression', 'matches-regex': 'regex', 'is-email': 'email', 'is-not-empty-collection': 'values' }[op] ?? 'value'
      return el(d, `validation:${op}`, { [attrName]: c.expression, message: c.message })
    }
    case 'idempotent':
      return el(d, 'idempotent-message-validator', { idExpression: c.idExpression, objectStore: c.objectStore })
    case 'os-store':
      return el(d, 'os:store', { key: c.key, objectStore: c.objectStore }, [el(d + 1, 'os:value', {}, [`${pad(d + 2)}${esc(c.value)}`])])
    case 'parse-template':
      return el(d, 'parse-template', { location: c.location })
    case 'os-remove':
      return el(d, 'os:remove', { key: c.key, objectStore: c.objectStore })
    case 'os-retrieve':
      return el(d, 'os:retrieve', { key: c.key, objectStore: c.objectStore }, c.defaultValue ? [el(d + 1, 'os:default-value', {}, [`${pad(d + 2)}${esc(c.defaultValue)}`])] : null)

    // Routers
    case 'choice':
      return el(d, 'choice', {}, [
        ...n.routes.map((r) => branch(d + 1, 'when', { expression: r.config.expression }, r)),
        // Mule has no empty otherwise
        ...wrapped(d + 1, 'otherwise', list(n.otherwise ?? [], d + 2, n, 'otherwise')),
      ])
    case 'scatter-gather':
      return el(d, 'scatter-gather', { timeout: c.timeout, maxConcurrency: c.maxConcurrency }, n.routes.map((r) => branch(d + 1, 'route', {}, r)))
    case 'first-successful':
      return el(d, 'first-successful', {}, n.routes.map((r) => branch(d + 1, 'route', {}, r)))
    case 'round-robin':
      return el(d, 'round-robin', {}, n.routes.map((r) => branch(d + 1, 'route', {}, r)))

    // Scopes
    case 'foreach':
      return el(d, 'foreach', { collection: c.collection, batchSize: c.batchSize === 1 ? undefined : c.batchSize }, steps())
    case 'parallel-foreach':
      return el(d, 'parallel-foreach', { collection: c.collection, maxConcurrency: c.maxConcurrency, timeout: c.timeout }, steps())
    case 'try':
      return el(d, 'try', { transactionalAction: c.transactionalAction === 'INDIFFERENT' ? undefined : c.transactionalAction }, [
        ...steps(),
        ...errorHandler(n, d + 1),
      ])
    case 'until-successful':
      return el(d, 'until-successful', { maxRetries: c.maxRetries, millisBetweenRetries: c.millisBetweenRetries }, steps())
    case 'async':
      return el(d, 'async', { maxConcurrency: c.maxConcurrency }, steps())
    case 'cache':
      return el(d, 'ee:cache', { 'cachingStrategy-ref': c.cachingStrategy }, steps())
    case 'batch-job':
      return el(d, 'batch:job', { jobName: c.jobName, blockSize: c.blockSize, maxFailedRecords: c.maxFailedRecords }, [
        el(d + 1, 'batch:process-records', {}, n.routes.map((r) =>
          branch(d + 2, 'batch:step', {
            name: r.config.name,
            acceptPolicy: r.config.acceptPolicy === 'NO_FAILURES' ? undefined : r.config.acceptPolicy,
            acceptExpression: r.config.acceptExpression,
          }, r),
        )),
        ...wrapped(d + 1, 'batch:on-complete', list(n.onComplete ?? [], d + 2, n, 'onComplete')),
      ])
    case 'batch-aggregator':
      return el(d, 'batch:aggregator', { size: c.streaming === 'true' ? undefined : c.size, streaming: c.streaming === 'true' ? 'true' : undefined }, steps())

    // Connectors
    case 'http-request':
      return el(d, 'http:request', { method: c.method, 'config-ref': 'HTTP_Request_config', [c.addressAttr === 'url' ? 'url' : 'path']: c.path, responseTimeout: c.responseTimeout }, [
        ...cdata('http:body', c.body, d + 1),
        ...cdata('http:headers', c.headers, d + 1),
        ...cdata('http:uri-params', c.uriParams, d + 1),
        ...cdata('http:query-params', c.queryParams, d + 1),
        ...(String(c.successStatusCodes ?? '').trim()
          ? [el(d + 1, 'http:response-validator', {}, [el(d + 2, 'http:success-status-code-validator', { values: c.successStatusCodes })])]
          : []),
      ])
    case 'db-query-single':
    case 'db-bulk-delete':
    case 'db-execute-script':
    case 'db-execute-ddl':
    case 'db-select':
    case 'db-insert':
    case 'db-bulk-insert':
    case 'db-update':
    case 'db-bulk-update':
    case 'db-delete':
    case 'db-stored-procedure': {
      const op = n.type.replace('db-', '')
      const select = n.type === 'db-select' ? { fetchSize: c.fetchSize, maxRows: c.maxRows } : {}
      const params = String(c.inputParameters ?? '').trim() ? [`${pad(d + 1)}<db:input-parameters><![CDATA[${c.inputParameters}]]></db:input-parameters>`] : []
      return el(d, `db:${op}`, { 'config-ref': dbConfigRef(c), ...select, target: c.target || undefined }, [`${pad(d + 1)}<db:sql><![CDATA[${c.sql}]]></db:sql>`, ...params])
    }
    case 'sf-query':
      return el(d, 'salesforce:query', { 'config-ref': 'Salesforce_Config' }, [`${pad(d + 1)}<salesforce:salesforce-query><![CDATA[${c.soql}]]></salesforce:salesforce-query>`])
    case 'sf-upsert':
      return el(d, 'salesforce:upsert', { 'config-ref': 'Salesforce_Config', objectType: c.objectType, externalIdFieldName: c.externalIdField })
    case 'sf-create':
      return el(d, 'salesforce:create', { 'config-ref': 'Salesforce_Config', type: c.objectType })
    case 'sf-update':
      return el(d, 'salesforce:update', { 'config-ref': 'Salesforce_Config', type: c.objectType })
    case 'sf-delete':
      return el(d, 'salesforce:delete', { 'config-ref': 'Salesforce_Config' })
    case 'sf-query-all':
    case 'sf-query-xml-stream':
      return el(d, `salesforce:${n.type.replace('sf-', '')}`, { 'config-ref': 'Salesforce_Config' }, [`${pad(d + 1)}<salesforce:salesforce-query><![CDATA[${c.soql}]]></salesforce:salesforce-query>`])
    case 'sf-publish-platform-event':
      return el(d, 'salesforce:publish-platform-event-message', { 'config-ref': 'Salesforce_Config', platformEventName: c.platformEventName })
    case 'sf-create-job-v2':
      return el(d, 'salesforce:create-job-bulk-api-v2', {
        'config-ref': 'Salesforce_Config',
        objectType: c.objectType,
        operation: c.operation,
        externalIdFieldName: c.externalIdFieldName,
        lineEnding: c.lineEnding === 'LF' ? undefined : c.lineEnding,
        columnDelimiter: c.columnDelimiter === 'COMMA' ? undefined : c.columnDelimiter,
        target: c.target,
      })
    case 'sf-create-query-job-v2':
      return el(d, 'salesforce:create-query-job-bulk-api-v2', { 'config-ref': 'Salesforce_Config', query: c.query, operation: c.operation === 'QUERY' ? undefined : c.operation })
    case 'sf-get-job-state-v2':
      return el(d, 'salesforce:get-job-state-bulk-api-v2', { 'config-ref': 'Salesforce_Config', jobId: c.jobId })
    case 'sf-abort-job-v2':
      return el(d, 'salesforce:abort-job-bulk-api-v2', { 'config-ref': 'Salesforce_Config', jobId: c.jobId })
    case 'sf-retrieve-failed-v2':
      return el(d, 'salesforce:retrieve-job-failed-results-bulk-v2', { 'config-ref': 'Salesforce_Config', jobId: c.jobId })
    case 'sf-retrieve-successful-v2':
      return el(d, 'salesforce:retrieve-job-successful-results-bulk-v2', { 'config-ref': 'Salesforce_Config', jobId: c.jobId })
    case 'sf-retrieve-unprocessed-v2':
      return el(d, 'salesforce:retrieve-job-unprocessed-results-bulk-v2', { 'config-ref': 'Salesforce_Config', jobId: c.jobId })
    case 'sf-get-query-job-info-v2':
      return el(d, 'salesforce:get-query-job-info-bulk-api-v2', { 'config-ref': 'Salesforce_Config', id: c.jobId })
    case 'sf-get-query-job-results-v2':
      return el(d, 'salesforce:get-query-job-results-bulk-api-v2', { 'config-ref': 'Salesforce_Config', id: c.jobId })
    case 'sap-send-idoc':
      return el(d, 'sap:send', { 'config-ref': 'SAP_Config', key: c.key, transactionId: c.transactionId, queueName: c.queueName, version: c.version })
    case 'sap-sync-rfc':
      return el(d, 'sap:synchronous-remote-function-call', { 'config-ref': 'SAP_Config', key: c.key, target: c.target })
    case 'sap-async-rfc':
      return el(d, 'sap:asynchronous-remote-function-call', { 'config-ref': 'SAP_Config', key: c.key, transactionId: c.transactionId, queueName: c.queueName })
    case 'sap-start-transaction':
      return el(d, 'sap:create-transaction-id', { 'config-ref': 'SAP_Config', target: c.target })
    case 'sap-confirm-transaction':
      return el(d, 'sap:confirm-transaction-id', { 'config-ref': 'SAP_Config', transactionId: c.transactionId })
    case 'sap-get-function':
      return el(d, 'sap:get-function', { 'config-ref': 'SAP_Config', key: c.key })
    case 'sap-retrieve-idoc':
      return el(d, 'sap:retrieve-idoc', { 'config-ref': 'SAP_Config', key: c.key })
    case 'wd-human-resources':
    case 'wd-staffing':
    case 'wd-recruiting':
    case 'wd-compensation':
    case 'wd-benefits-administration':
    case 'wd-absence-management':
    case 'wd-time-tracking':
    case 'wd-payroll':
    case 'wd-talent':
    case 'wd-learning':
    case 'wd-identity-management':
    case 'wd-integrations':
    case 'wd-financial-management':
      return el(d, `workday:${n.type.replace('wd-', '')}`, { 'config-ref': 'Workday_Config', operation: c.operation, target: c.target })
    case 'sftp-write':
      return el(d, 'sftp:write', { 'config-ref': 'SFTP_Config', path: c.path, mode: c.mode })
    case 'sftp-move':
      return el(d, 'sftp:move', { 'config-ref': 'SFTP_Config', sourcePath: c.sourcePath, targetPath: c.targetPath })
    case 'file-write':
      return el(d, 'file:write', { 'config-ref': 'File_Config', path: c.path, mode: c.mode })
    case 'file-move':
      // file:move has its own renameTo attribute, so a move with a new name stays a move
      return el(d, 'file:move', { 'config-ref': 'File_Config', sourcePath: c.sourcePath, targetPath: c.targetPath, renameTo: c.renameTo })
    case 's3-put':
      return el(d, 's3:put-object', { 'config-ref': 'Amazon_S3_Configuration', bucketName: c.bucket, key: c.key })
    case 'mq-publish':
      return el(d, 'anypoint-mq:publish', { 'config-ref': 'Anypoint_MQ_Config', destination: c.destination })
    case 'mq-consume':
      return el(d, 'anypoint-mq:consume', { 'config-ref': 'Anypoint_MQ_Config', destination: c.destination, acknowledgementMode: c.acknowledgementMode })
    case 'mq-ack':
      return el(d, 'anypoint-mq:ack', { 'config-ref': 'Anypoint_MQ_Config', ackToken: c.ackToken })
    case 'mq-nack':
      return el(d, 'anypoint-mq:nack', { 'config-ref': 'Anypoint_MQ_Config', ackToken: c.ackToken })
    case 'jms-publish':
      return el(d, 'jms:publish', {
        'config-ref': 'JMS_Config',
        destination: c.destination,
        destinationType: c.destinationType === 'TOPIC' ? 'TOPIC' : undefined,
        persistentDelivery: c.persistentDelivery === 'true' ? 'true' : undefined,
        priority: c.priority === 4 ? undefined : c.priority,
        timeToLive: c.timeToLive,
      })
    case 'jms-ack':
      return el(d, 'jms:ack', { ackId: c.ackId })
    case 'jms-recover-session':
      return el(d, 'jms:recover-session', { ackId: c.ackId })
    case 'jms-consume':
      return el(d, 'jms:consume', { 'config-ref': 'JMS_Config', destination: c.destination, ackMode: c.ackMode, maximumWait: c.maximumWait === 10000 ? undefined : c.maximumWait, selector: c.selector })
    case 'jms-publish-consume':
      return el(
        d,
        'jms:publish-consume',
        { 'config-ref': 'JMS_Config', destination: c.destination },
        c.maximumWait && c.maximumWait !== 10000 ? [el(d + 1, 'jms:consume-configuration', { maximumWait: c.maximumWait, maximumWaitUnit: 'MILLISECONDS' })] : null,
      )
    case 'vm-consume':
    case 'vm-publish-consume':
      return el(d, `vm:${n.type.replace('vm-', '')}`, { 'config-ref': 'VM_Config', queueName: c.queueName, timeout: c.timeout })
    case 'vm-publish':
      return el(d, 'vm:publish', { 'config-ref': 'VM_Config', queueName: c.queueName })
    case 'email-send':
      return el(d, 'email:send', { 'config-ref': 'Email_SMTP', subject: c.subject }, [
        // an expression is one value: its own commas do not separate addresses
        // a list written as one expression stays the content of the element
        /^#\[\s*\[/.test(c.toAddresses ?? '') ? `${pad(d + 1)}<email:to-addresses>${esc(c.toAddresses)}</email:to-addresses>` : el(d + 1, 'email:to-addresses', {}, (String(c.toAddresses ?? '').trim().startsWith('#[') ? [String(c.toAddresses).trim()] : String(c.toAddresses ?? '').split(',')).map((a) => el(d + 2, 'email:to-address', { value: a.trim() }))),
        `${pad(d + 1)}<email:body contentType="${esc(c.contentType ?? 'text/plain')}">\n${pad(d + 2)}<email:content>${esc(c.content ?? '#[payload]')}</email:content>\n${pad(d + 1)}</email:body>`,
        ...(c.attachments ? [`${pad(d + 1)}<email:attachments>${esc(c.attachments)}</email:attachments>`] : []),
      ])
    case 'email-list-imap':
      return el(d, 'email:list-imap', { 'config-ref': 'Email_IMAP', mailboxFolder: c.mailboxFolder, limit: c.limit === -1 ? undefined : c.limit })
    case 'email-mark-read':
      return el(d, 'email:mark-as-read', { 'config-ref': 'Email_IMAP', emailId: c.emailId })
    case 'email-move':
      return el(d, 'email:move-to-folder', { 'config-ref': 'Email_IMAP', emailId: c.emailId, targetFolder: c.targetFolder, createTargetFolder: c.createTargetFolder === 'true' ? 'true' : undefined })
    case 'email-delete':
      return el(d, 'email:delete', { 'config-ref': 'Email_IMAP', emailId: c.emailId })
    case 'wsc-consume':
      return el(d, 'wsc:consume', { 'config-ref': 'Web_Service_Consumer_Config', operation: c.operation })

    case 'ftp-write':
      return el(d, 'ftp:write', { 'config-ref': 'FTP_Config', path: c.path, mode: c.mode, createParentDirectories: c.createParentDirectories === 'false' ? 'false' : undefined })
    case 'ftp-move':
      return el(d, 'ftp:move', { 'config-ref': 'FTP_Config', sourcePath: c.sourcePath, targetPath: c.targetPath, overwrite: c.overwrite === 'true' ? 'true' : undefined })
    case 's3-get':
      return el(d, 's3:get-object', { 'config-ref': 'Amazon_S3_Configuration', bucketName: c.bucket, key: c.key })
    case 's3-list':
      return el(d, 's3:list-objects', { 'config-ref': 'Amazon_S3_Configuration', bucketName: c.bucket, prefix: c.prefix })
    case 's3-delete':
      return el(d, 's3:delete-object', { 'config-ref': 'Amazon_S3_Configuration', bucketName: c.bucket, key: c.key })
    case 'azure-upload-blob':
      return el(d, 'azure-storage:upload-blob', { 'config-ref': 'Azure_Storage_Config', contentType: c.contentType }, [
        el(d + 1, 'azure-storage:storblob', { container: c.container, fileName: c.fileName, fileStream: c.fileStream }),
      ])
    case 'azure-download-blob':
    case 'azure-delete-blob':
      return el(d, `azure-storage:${n.type.replace('azure-', '')}`, { 'config-ref': 'Azure_Storage_Config' }, [
        el(d + 1, 'azure-storage:blob', { container: c.container, fileName: c.fileName }),
      ])
    case 'azure-list-blobs':
      return el(d, 'azure-storage:list-blobs-in-container', { 'config-ref': 'Azure_Storage_Config', containerName: c.containerName, blobPath: c.blobPath })
    case 'kafka-publish':
      return el(d, 'kafka:publish', { 'config-ref': 'Kafka_Producer_config', topic: c.topic, key: c.key })
    case 'kafka-bulk-publish':
      return el(d, 'kafka:bulk-publish', { 'config-ref': 'Kafka_Producer_config', messages: c.messages === '#[payload]' ? undefined : c.messages })
    case 'kafka-commit':
      // the XML attribute of the Consumer commit key field is commitKey (Kafka connector 4.x)
      return el(d, 'kafka:commit', { 'config-ref': 'Kafka_Consumer_config', commitKey: c.consumerCommitKey })
    case 'kafka-consume':
      return el(d, 'kafka:consume', { 'config-ref': 'Kafka_Consumer_config', ackMode: c.ackMode, timeout: c.timeout, timeoutTimeUnit: c.timeoutTimeUnit })
    case 'kafka-seek':
      return `${pad(d)}<kafka:seek config-ref="Kafka_Consumer_config" topic="${esc(c.topic)}" partition="${esc(c.partition)}" offset="${esc(c.offset)}"/>`
    case 'sqs-send':
      return el(d, 'sqs:send-message', { 'config-ref': 'Amazon_SQS_Configuration', queueUrl: c.queueUrl }, [
        el(d + 1, 'sqs:message', { body: c.body, groupId: c.groupId, deduplicationId: c.deduplicationId }),
      ])
    case 'sqs-delete':
      return el(d, 'sqs:delete-message', { 'config-ref': 'Amazon_SQS_Configuration', queueUrl: c.queueUrl, receiptHandle: c.receiptHandle })

    // JSON & XML modules
    case 'json-validate':
      return el(d, 'json:validate-schema', { schema: c.schema, content: c.content === '#[payload]' ? undefined : c.content })
    case 'xml-validate':
      return el(d, 'xml-module:validate-schema', { 'config-ref': 'XML_Config', schemas: c.schemas, schemaLanguage: c.schemaLanguage === 'W3C' ? undefined : c.schemaLanguage })
    case 'xml-xpath':
      return el(d, 'xml-module:xpath-extract', { 'config-ref': 'XML_Config', xpath: c.xpath, target: c.target })
    case 'xml-xslt':
      return `${pad(d)}<xml-module:xslt-transform config-ref="XML_Config" outputMimeType="${esc(c.outputMimeType)}">\n${pad(d + 1)}<xml-module:xslt><![CDATA[${c.xslt}]]></xml-module:xslt>\n${pad(d)}</xml-module:xslt-transform>`

    // Error handlers
    case 'on-error-propagate':
    case 'on-error-continue':
      return el(d, n.type, { type: c.type, when: c.when }, steps())

    default: {
      // a component of a connector family: its element, and its fields are written by familySettings
      const { element, configRef } = COMPONENTS[n.type] ?? {}
      if (element) return el(d, element, { 'config-ref': configRef })
      const m = /^(file|ftp|sftp)-(read|list|delete|rename|copy|create-directory)$/.exec(n.type)
      return m ? fileOp(m[1], m[2], c, d) : `${pad(d)}<!-- ${n.type} -->`
    }
  }
}

function flowXml(f) {
  // a global handler typed without a name keeps none
  const around = (name, children, settings) => commented(f, withExtra(el(1, name, { name: f.name === f.unnamed ? undefined : f.name, ...settings }, children), f.extra, 1), 1)
  if (f.kind === 'error-handler') return around('error-handler', list(f.errorHandlers ?? [], 2, f, 'errorHandlers'))
  if (f.kind === 'sub-flow') return around('sub-flow', list(f.steps, 2, f))
  // a flow that points at a shared handler keeps the reference, until it gets handlers of its own
  const own = errorHandler(f, 2)
  const handlers = f.handlerRef && !own.length ? [el(2, 'error-handler', { ref: f.handlerRef })] : own
  const body = list(f.steps, 2, f)
  // the source goes first; a fragment that had it lower down keeps it there
  if (f.source) body.splice(f.sourceAt ?? 0, 0, nodeXml(f.source, 2))
  return around('flow', [...body, ...handlers], { maxConcurrency: f.maxConcurrency })
}

// Declare only the namespace prefixes the body actually uses.
function namespaces(body) {
  // CDATA (DataWeave, XSLT) may contain its own prefixes, e.g. xsl: — those are not Mule namespaces
  const markup = body.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
  const prefixes = [...new Set([...markup.matchAll(/<([a-z][a-z0-9-]*):/g)].map((m) => m[1]))].sort()
  return [
    'xmlns="http://www.mulesoft.org/schema/mule/core"',
    ...(/\sdoc:[a-z]+="/.test(markup) ? ['xmlns:doc="http://www.mulesoft.org/schema/mule/documentation"'] : []),
    ...prefixes.map((p) => `xmlns:${p}="http://www.mulesoft.org/schema/mule/${p === 'ee' ? 'ee/core' : p}"`),
  ]
}

export function toXml(design, { comment = true } = {}) {
  const flows = design.flows.map(flowXml).join('\n\n')
  const globals = [...dbGlobals(flows), ...settingsGlobals(design)]
  const body = globals.length ? `${globals.join('\n\n')}\n\n${flows}` : flows
  return `<?xml version="1.0" encoding="UTF-8"?>
${comment ? '<!-- Generated from the Flow Designer. Simplified: most global connector configs\n     and schema locations are omitted. -->\n' : ''}<mule ${namespaces(body).join('\n      ')}>

${body}

</mule>`
}
