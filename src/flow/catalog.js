// Palette of Mule 4 building blocks for the Flow Designer (design only, never executed). Settings that only Studio's
// Properties view needs are added by connector family, in ./families.
//
// kind decides where a component may be placed and what it contains:
//   source    – the single trigger at the top of a flow
//   processor – a plain step
//   scope     – a step that wraps its own list of steps
//   router    – a step with several routes, each holding steps
//   handler   – an error handler (On Error Propagate / Continue), holds steps
//
// Field types: text | expression | number | select | textarea

import { addFamilies } from './families/index.js'

export const GROUPS = [
  { id: 'sources', label: 'Sources' },
  { id: 'core', label: 'Core' },
  { id: 'routers', label: 'Routers' },
  { id: 'scopes', label: 'Scopes' },
  { id: 'connectors', label: 'Connectors' },
  { id: 'database', label: 'Database' },
  { id: 'files', label: 'Files & storage (File, FTP, SFTP, S3, Azure Blob)' },
  { id: 'messaging', label: 'Messaging' },
  { id: 'modules', label: 'JSON & XML modules' },
  { id: 'enterprise', label: 'Salesforce, SAP & Workday' },
  { id: 'errors', label: 'Error handling' },
]

const text = (key, label, value = '') => ({ key, label, type: 'text', default: value })
const expr = (key, label, value = '') => ({ key, label, type: 'expression', default: value })
const num = (key, label, value) => ({ key, label, type: 'number', default: value })
const select = (key, label, options, value = options[0]) => ({ key, label, type: 'select', options, default: value })
const area = (key, label, value = '') => ({ key, label, type: 'textarea', default: value })
// A line of help shown under a field in the settings panel
const help = (field, text) => ({ ...field, help: text })
// Database operations replace the payload with their result unless a Target variable is set
const DB_TARGET = help(text('target', 'Target variable (optional)'), 'Keeps the result in this variable and leaves the payload as it was.')
const DB_PARAMS = help(expr('inputParameters', 'Input parameters (optional)'), 'The values for the :names in the SQL, for example #[{ id: vars.orderId }].')

const ACK_MODES = ['AUTO', 'IMMEDIATE', 'MANUAL']
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
const WRITE_MODES = ['OVERWRITE', 'APPEND', 'CREATE_NEW']
const MIME_TYPES = ['(auto)', 'application/json', 'application/xml', 'application/csv', 'text/plain', 'application/flatfile']
// Which database the Database Config connects to (decides the connection element in the exported XML)
export const DATABASES = ['Generic JDBC', 'Oracle', 'SQL Server', 'MySQL', 'PostgreSQL']
const dbField = () => select('database', 'Database', DATABASES)
const dbName = (c) => (c.database && c.database !== 'Generic JDBC' ? `[${c.database}] ` : '')

// File-style connectors (File, FTP, SFTP) share the same operations; prefix = XML namespace
function fileOps(prefix, name, base) {
  return {
    [`${prefix}-read`]: {
      label: `${name} Read`,
      group: 'files',
      kind: 'processor',
      glyph: '⇣',
      fields: [text('path', 'File path', `${base}/in/orders.csv`), select('outputMimeType', 'Output MIME type', MIME_TYPES)],
      summary: (c) => c.path,
    },
    [`${prefix}-list`]: {
      label: `${name} List`,
      group: 'files',
      kind: 'processor',
      glyph: '☰',
      fields: [text('directoryPath', 'Directory', `${base}/in`), text('matcher', 'File name pattern', '*.csv'), select('recursive', 'Recursive', ['false', 'true'])],
      summary: (c) => `${c.directoryPath}/${c.matcher || '*'}`,
    },
    [`${prefix}-delete`]: {
      label: `${name} Delete`,
      group: 'files',
      kind: 'processor',
      glyph: '✕',
      fields: [expr('path', 'Path', '#[attributes.path]')],
      summary: (c) => c.path,
    },
    [`${prefix}-rename`]: {
      label: `${name} Rename`,
      group: 'files',
      kind: 'processor',
      glyph: '✎',
      fields: [expr('path', 'Path', '#[attributes.path]'), text('to', 'New name', 'orders.csv.done')],
      summary: (c) => `→ ${c.to}`,
    },
    [`${prefix}-copy`]: {
      label: `${name} Copy`,
      group: 'files',
      kind: 'processor',
      glyph: '⧉',
      fields: [
        expr('sourcePath', 'Source path', '#[attributes.path]'),
        text('targetPath', 'Target directory', `${base}/backup`),
        select('overwrite', 'Overwrite', ['false', 'true']),
        text('renameTo', 'Rename to (optional)'),
      ],
      summary: (c) => `→ ${c.targetPath}`,
    },
    [`${prefix}-create-directory`]: {
      label: `${name} Create Directory`,
      group: 'files',
      kind: 'processor',
      glyph: '▣',
      fields: [text('directoryPath', 'Directory', `${base}/out/2026`)],
      summary: (c) => c.directoryPath,
    },
  }
}

// Salesforce Bulk API v2 operations that only need a job ID
function sfJobOp(type, label) {
  return {
    [type]: {
      label,
      group: 'enterprise',
      kind: 'processor',
      glyph: '☁',
      fields: [expr('jobId', 'Job ID', '#[vars.jobId]')],
      summary: (c) => c.jobId,
    },
  }
}

// One palette item per Workday web service; the Operation field picks the SOAP operation of that service
function workdayService(type, label, operation = '') {
  return {
    [type]: {
      label: `Workday ${label}`,
      group: 'enterprise',
      kind: 'processor',
      glyph: 'W',
      fields: [text('operation', 'Operation', operation), text('target', 'Target variable (optional)')],
      summary: (c) => `${c.operation}${c.target ? ` → vars.${c.target}` : ''}`,
    },
  }
}

const REPLAY_OPTIONS = ['ONLY_NEW', 'ALL', 'FROM_REPLAY_ID', 'FROM_LAST_REPLAY_ID']
const replayFields = () => [
  select('replayOption', 'Replay option', REPLAY_OPTIONS),
  text('replayId', 'Replay ID (FROM_REPLAY_ID only)'),
  select('autoReplay', 'Replay failed events or resume from last replay ID', ['false', 'true']),
]
const sapGatewayFields = () => [
  text('gatewayHost', 'Gateway host', '${sap.gateway.host}'),
  text('gatewayService', 'Gateway service', '${sap.gateway.service}'),
  text('programID', 'Program ID', 'MULE_PID'),
]

export const COMPONENTS = {
  // ---------- Sources ----------
  'http-listener': {
    label: 'HTTP Listener',
    group: 'sources',
    kind: 'source',
    glyph: '⇢',
    fields: [text('path', 'Path', '/api/*'), text('allowedMethods', 'Allowed methods (comma separated)')],
    summary: (c) => `${c.allowedMethods ? `${c.allowedMethods} ` : ''}${c.path}`,
  },
  scheduler: {
    label: 'Scheduler',
    group: 'sources',
    kind: 'source',
    glyph: '◷',
    fields: [
      select('strategy', 'Scheduling strategy', ['fixed-frequency', 'cron']),
      num('frequency', 'Frequency', 60000),
      select('timeUnit', 'Time unit', ['MILLISECONDS', 'SECONDS', 'MINUTES', 'HOURS', 'DAYS']),
      text('expression', 'Cron expression (cron strategy)'),
    ],
    summary: (c) => (c.strategy === 'cron' ? `cron ${c.expression}` : `every ${c.frequency} ${c.timeUnit.toLowerCase()}`),
  },
  'sftp-listener': {
    label: 'SFTP On New or Updated File',
    group: 'sources',
    kind: 'source',
    glyph: '⇣',
    fields: [
      text('directory', 'Directory', '/inbound'),
      text('matcher', 'File name pattern', '*.csv'),
      select('postAction', 'After reading', ['none', 'move', 'delete', 'rename']),
      text('moveTo', 'Move to directory'),
      text('renameTo', 'Rename to'),
      num('timeBetweenSizeCheck', 'Size check wait (ms, 0 = off)', 0),
    ],
    summary: (c) => `${c.directory}/${c.matcher}`,
  },
  'file-listener': {
    label: 'File On New or Updated File',
    group: 'sources',
    kind: 'source',
    glyph: '⇣',
    fields: [
      text('directory', 'Directory', '/data/in'),
      text('matcher', 'File name pattern', '*.*'),
      select('postAction', 'After reading', ['none', 'move', 'delete', 'rename']),
      text('moveTo', 'Move to directory'),
      text('renameTo', 'Rename to'),
      num('timeBetweenSizeCheck', 'Size check wait (ms, 0 = off)', 0),
      select('watermarkMode', 'Watermark', ['DISABLED', 'MODIFIED_TIMESTAMP', 'CREATED_TIMESTAMP']),
    ],
    summary: (c) => `${c.directory}/${c.matcher}`,
  },
  'email-listener': {
    label: 'Email On New Email (IMAP)',
    group: 'sources',
    kind: 'source',
    glyph: '✉',
    fields: [
      text('folder', 'Folder', 'INBOX'),
      select('deleteAfterRetrieve', 'Delete after retrieve', ['false', 'true']),
      select('enableWatermark', 'Watermark (skip already seen)', ['true', 'false']),
      text('subjectRegex', 'Subject filter (regex)'),
    ],
    summary: (c) => c.folder,
  },
  'email-listener-pop3': {
    label: 'Email On New Email (POP3)',
    group: 'sources',
    kind: 'source',
    glyph: '✉',
    fields: [text('folder', 'Folder', 'INBOX'), select('deleteAfterRetrieve', 'Delete after retrieve', ['false', 'true'])],
    summary: (c) => c.folder,
  },
  'mq-subscriber': {
    label: 'Anypoint MQ Subscriber',
    group: 'sources',
    kind: 'source',
    glyph: '✉',
    fields: [text('destination', 'Queue', 'orders-queue'), select('acknowledgementMode', 'Acknowledgement', ACK_MODES)],
    summary: (c) => c.destination,
  },
  'jms-listener': {
    label: 'JMS On New Message',
    group: 'sources',
    kind: 'source',
    glyph: '✉',
    fields: [
      text('destination', 'Destination', 'orders'),
      select('ackMode', 'Acknowledgement (IMMEDIATE when transacted)', ['AUTO', 'IMMEDIATE', 'MANUAL', 'DUPS_OK']),
      text('selector', 'Message selector'),
      num('numberOfConsumers', 'Number of consumers', 4),
      select('durable', 'Durable topic subscription', ['false', 'true']),
      text('subscriptionName', 'Subscription name'),
      select('transactionalAction', 'Transactional action', ['NONE', 'ALWAYS_BEGIN']),
      select('transactionType', 'Transaction type', ['LOCAL', 'XA']),
    ],
    summary: (c) => `${c.destination}${c.transactionalAction === 'ALWAYS_BEGIN' ? ` · ${c.transactionType} tx` : ''}`,
  },
  'vm-listener': {
    label: 'VM Listener',
    group: 'sources',
    kind: 'source',
    glyph: '⇢',
    fields: [
      text('queueName', 'Queue name', 'work-queue'),
      select('transactionalAction', 'Transactional action', ['NONE', 'ALWAYS_BEGIN']),
      select('transactionType', 'Transaction type', ['LOCAL', 'XA']),
    ],
    summary: (c) => `${c.queueName}${c.transactionalAction === 'ALWAYS_BEGIN' ? ` · ${c.transactionType} tx` : ''}`,
  },
  'db-listener': {
    label: 'Database On Table Row',
    group: 'sources',
    kind: 'source',
    glyph: '⛁',
    fields: [dbField(), text('table', 'Table', 'orders'), text('watermarkColumn', 'Watermark column', 'updated_at'), text('idColumn', 'ID column', 'id')],
    summary: (c) => `${dbName(c)}${c.table} (watermark ${c.watermarkColumn})`,
  },
  'ftp-listener': {
    label: 'FTP On New or Updated File',
    group: 'sources',
    kind: 'source',
    glyph: '⇣',
    fields: [
      text('directory', 'Directory', '/inbound'),
      text('matcher', 'File name pattern', '*.csv'),
      select('postAction', 'After reading', ['none', 'move', 'delete', 'rename']),
      text('moveTo', 'Move to directory'),
      text('renameTo', 'Rename to'),
      num('timeBetweenSizeCheck', 'Size check wait (ms, 0 = off)', 0),
      select('watermarkEnabled', 'Watermark (skip unchanged files)', ['false', 'true']),
      select('applyPostActionWhenFailed', 'Run the after-reading action when processing fails', ['true', 'false']),
    ],
    summary: (c) => `${c.directory}/${c.matcher}`,
  },
  'kafka-listener': {
    label: 'Kafka Message Listener',
    group: 'sources',
    kind: 'source',
    glyph: '⇶',
    fields: [text('topic', 'Topic (set on the consumer config)', 'orders'), text('groupId', 'Consumer group', 'order-sync'), select('ackMode', 'Acknowledgement', ['AUTO', 'MANUAL', 'IMMEDIATE', 'DUPS_OK']), num('parallelConsumersAmount', 'Parallel consumers', 1)],
    summary: (c) => `${c.topic} · group ${c.groupId}`,
  },
  'kafka-batch-listener': {
    label: 'Kafka Batch Message Listener',
    group: 'sources',
    kind: 'source',
    glyph: '⇶',
    fields: [text('topic', 'Topic (set on the consumer config)', 'orders'), text('groupId', 'Consumer group', 'order-sync'), select('ackMode', 'Acknowledgement', ['AUTO', 'MANUAL', 'IMMEDIATE', 'DUPS_OK']), num('parallelConsumersAmount', 'Parallel consumers', 1)],
    summary: (c) => `${c.topic} · group ${c.groupId} · batch`,
  },
  'sqs-receive': {
    label: 'Amazon SQS Receive Messages',
    group: 'sources',
    kind: 'source',
    glyph: '✉',
    fields: [
      text('queueUrl', 'Queue URL', 'https://sqs.us-east-1.amazonaws.com/123456789012/orders'),
      num('numberOfMessages', 'Messages per poll (max 10)', 10),
      // false (the default) deletes each message as soon as it is read, so a failed flow loses it
      select('preserveMessages', 'Preserve messages after reading', ['false', 'true']),
    ],
    summary: (c) => c.queueUrl.split('/').pop(),
  },
  'sf-listener': {
    label: 'Salesforce Object Listener',
    group: 'sources',
    kind: 'source',
    glyph: '☁',
    fields: [select('event', 'Event', ['new', 'modified', 'deleted']), text('objectType', 'Object type', 'Account')],
    summary: (c) => `${c.event} ${c.objectType}`,
  },

  // ---------- Core ----------
  logger: {
    label: 'Logger',
    group: 'core',
    kind: 'processor',
    glyph: '✎',
    fields: [select('level', 'Level', ['INFO', 'DEBUG', 'WARN', 'ERROR']), expr('message', 'Message', '#[payload]')],
    summary: (c) => `${c.level} ${c.message}`,
  },
  transform: {
    label: 'Transform Message',
    group: 'core',
    kind: 'processor',
    glyph: '⟲',
    fields: [
      select('target', 'Output to', ['payload', 'variable']),
      text('variableName', 'Variable name (if variable)'),
      area('script', 'DataWeave script', '%dw 2.0\noutput application/json\n---\npayload'),
    ],
    summary: (c) => (c.target === 'variable' ? `→ vars.${c.variableName}` : '→ payload'),
  },
  'set-payload': {
    label: 'Set Payload',
    group: 'core',
    kind: 'processor',
    glyph: '≔',
    fields: [expr('value', 'Value', '#[payload]')],
    summary: (c) => c.value,
  },
  'set-variable': {
    label: 'Set Variable',
    group: 'core',
    kind: 'processor',
    glyph: '≔',
    fields: [text('variableName', 'Name', 'myVar'), expr('value', 'Value', '#[payload]')],
    summary: (c) => `vars.${c.variableName}`,
  },
  'flow-ref': {
    label: 'Flow Reference',
    group: 'core',
    kind: 'processor',
    glyph: '↪',
    fields: [text('name', 'Flow name'), text('target', 'Target variable (optional)')],
    summary: (c) => `${c.name || '(choose a flow)'}${c.target ? ` → vars.${c.target}` : ''}`,
  },
  'apikit-router': {
    label: 'APIkit Router',
    group: 'core',
    kind: 'processor',
    glyph: '⌥',
    fields: [text('config', 'APIkit config', 'api-config'), text('api', 'API spec', 'orders-api.raml')],
    summary: (c) => c.api,
  },
  'raise-error': {
    label: 'Raise Error',
    group: 'core',
    kind: 'processor',
    glyph: '⚠',
    fields: [text('type', 'Error type', 'APP:VALIDATION'), text('description', 'Description')],
    summary: (c) => c.type,
  },
  validation: {
    label: 'Validate',
    group: 'core',
    kind: 'processor',
    glyph: '✓',
    fields: [
      select('check', 'Validation', ['is-true', 'is-not-null', 'is-not-blank-string', 'is-not-empty-collection', 'is-email', 'matches-regex', 'json-schema']),
      expr('expression', 'Expression / value', '#[payload != null]'),
      text('message', 'Error message'),
    ],
    summary: (c) => {
      const e = String(c.expression || '').replace(/^#\[\s*|\s*\]$/g, '')
      return e && c.check !== 'json-schema' ? `${c.check} · ${e}` : c.check
    },
  },
  idempotent: {
    label: 'Idempotent Message Validator',
    group: 'core',
    kind: 'processor',
    glyph: '⧉',
    fields: [expr('idExpression', 'ID expression', '#[payload.id]'), text('objectStore', 'Object store')],
    summary: (c) => c.idExpression,
  },
  'os-store': {
    label: 'Object Store: Store',
    group: 'core',
    kind: 'processor',
    glyph: '⛃',
    fields: [expr('key', 'Key', '#[vars.key]'), expr('value', 'Value', '#[payload]'), text('objectStore', 'Object store')],
    summary: (c) => `key ${c.key}`,
  },
  'parse-template': {
    label: 'Parse Template',
    group: 'core',
    kind: 'processor',
    glyph: '❏',
    fields: [text('location', 'Template file', 'templates/email.html')],
    summary: (c) => c.location,
  },
  'os-remove': {
    label: 'Object Store: Remove',
    group: 'core',
    kind: 'processor',
    glyph: '⛃',
    fields: [expr('key', 'Key', '#[vars.key]'), text('objectStore', 'Object store')],
    summary: (c) => `key ${c.key}`,
  },
  'os-retrieve': {
    label: 'Object Store: Retrieve',
    group: 'core',
    kind: 'processor',
    glyph: '⛃',
    fields: [expr('key', 'Key', '#[vars.key]'), expr('defaultValue', 'Default value'), text('objectStore', 'Object store')],
    summary: (c) => `key ${c.key}`,
  },

  // ---------- Routers ----------
  choice: {
    label: 'Choice',
    group: 'routers',
    kind: 'router',
    glyph: '⑂',
    fields: [],
    routeLabel: 'When',
    routeFields: [expr('expression', 'Condition', '#[true]')],
    defaultRoutes: 1,
    otherwise: true,
    summary: (_, n) => `${n.routes.length} condition${n.routes.length === 1 ? '' : 's'} + default`,
  },
  'scatter-gather': {
    label: 'Scatter-Gather',
    group: 'routers',
    kind: 'router',
    glyph: '⋔',
    fields: [num('timeout', 'Timeout (ms)', 0), num('maxConcurrency', 'Max concurrency', 0)],
    routeLabel: 'Route',
    routeFields: [],
    defaultRoutes: 2,
    summary: (c, n) => `${n.routes.length} routes${c.timeout ? `, timeout ${c.timeout} ms` : ''}`,
  },
  'first-successful': {
    label: 'First Successful',
    group: 'routers',
    kind: 'router',
    glyph: '⇉',
    fields: [],
    routeLabel: 'Route',
    routeFields: [],
    defaultRoutes: 2,
    summary: (_, n) => `${n.routes.length} routes, in order`,
  },
  'round-robin': {
    label: 'Round Robin',
    group: 'routers',
    kind: 'router',
    glyph: '⟳',
    fields: [],
    routeLabel: 'Route',
    routeFields: [],
    defaultRoutes: 2,
    summary: (_, n) => `${n.routes.length} routes`,
  },

  // ---------- Scopes ----------
  foreach: {
    label: 'For Each',
    group: 'scopes',
    kind: 'scope',
    glyph: '↻',
    fields: [expr('collection', 'Collection', '#[payload]'), num('batchSize', 'Batch size', 1)],
    summary: (c) => c.collection,
  },
  'parallel-foreach': {
    label: 'Parallel For Each',
    group: 'scopes',
    kind: 'scope',
    glyph: '⇶',
    fields: [expr('collection', 'Collection', '#[payload]'), num('maxConcurrency', 'Max concurrency', 4), num('timeout', 'Timeout (ms)', 0)],
    summary: (c) => `${c.collection}, max ${c.maxConcurrency}`,
  },
  try: {
    label: 'Try',
    group: 'scopes',
    kind: 'scope',
    glyph: '⛨',
    fields: [select('transactionalAction', 'Transactional action', ['INDIFFERENT', 'ALWAYS_BEGIN', 'BEGIN_OR_JOIN'])],
    errorHandlers: true,
    summary: (c) => (c.transactionalAction === 'INDIFFERENT' ? '' : c.transactionalAction),
  },
  'until-successful': {
    label: 'Until Successful',
    group: 'scopes',
    kind: 'scope',
    glyph: '↺',
    fields: [num('maxRetries', 'Max retries', 5), num('millisBetweenRetries', 'Millis between retries', 60000)],
    summary: (c) => `${c.maxRetries} retries, ${c.millisBetweenRetries} ms`,
  },
  async: {
    label: 'Async',
    group: 'scopes',
    kind: 'scope',
    glyph: '⤳',
    fields: [num('maxConcurrency', 'Max concurrency', 0)],
    summary: () => 'fire and forget',
  },
  cache: {
    label: 'Cache',
    group: 'scopes',
    kind: 'scope',
    glyph: '⛁',
    fields: [text('cachingStrategy', 'Caching strategy', 'default')],
    summary: (c) => c.cachingStrategy,
  },
  'batch-job': {
    label: 'Batch Job',
    group: 'scopes',
    kind: 'router',
    glyph: '▤',
    fields: [text('jobName', 'Job name', 'batch-job'), num('blockSize', 'Block size', 100), num('maxFailedRecords', 'Max failed records', 0)],
    routeLabel: 'Batch step',
    routeFields: [
      text('name', 'Step name', 'step'),
      help(
        select('acceptPolicy', 'Accept policy', ['NO_FAILURES', 'ONLY_FAILURES', 'ALL']),
        'Which records this step takes: NO_FAILURES only records no earlier step failed on, ONLY_FAILURES only the failed ones (for a step that reports or retries them), ALL every record.',
      ),
      help(expr('acceptExpression', 'Accept expression (optional)'), 'Also takes a record only when this is true, for example #[payload.country == "US"].'),
    ],
    defaultRoutes: 1,
    onComplete: true,
    summary: (c, n) => `${n.routes.length} step${n.routes.length === 1 ? '' : 's'}, max failed ${c.maxFailedRecords}`,
  },
  'batch-aggregator': {
    label: 'Batch Aggregator',
    group: 'scopes',
    kind: 'scope',
    glyph: '▦',
    fields: [
      num('size', 'Size', 200),
      help(
        select('streaming', 'Streaming', ['false', 'true']),
        'In Mule this is a true or false switch on the aggregator, not a streaming strategy. true gives the steps inside every record of the job as one stream, read once and in order, and the size is not used.',
      ),
    ],
    summary: (c) => (c.streaming === 'true' ? 'streaming' : `size ${c.size}`),
  },

  // ---------- More Core and module operations of the Studio palette ----------
  'remove-variable': {
    label: 'Remove Variable',
    group: 'core',
    kind: 'processor',
    glyph: '⌫',
    fields: [text('variableName', 'Name', 'myVar')],
    summary: (c) => `vars.${c.variableName}`,
  },
  'dynamic-evaluate': {
    label: 'Dynamic Evaluate',
    group: 'core',
    kind: 'processor',
    glyph: 'ƒ',
    fields: [expr('expression', 'Expression that gives the script', '#[vars.script]')],
    summary: (c) => c.expression,
  },
  'custom-business-event': {
    label: 'Custom Business Event',
    group: 'core',
    kind: 'processor',
    glyph: '★',
    fields: [text('eventName', 'Event name', 'order-received')],
    summary: (c) => c.eventName,
  },
  'os-contains': {
    label: 'Object Store: Contains',
    group: 'core',
    kind: 'processor',
    glyph: '⛃',
    fields: [expr('key', 'Key', '#[vars.key]'), text('objectStore', 'Object store'), text('target', 'Target variable')],
    summary: (c) => `key ${c.key}`,
  },
  'db-query-single': {
    label: 'Database Query Single',
    group: 'database',
    kind: 'processor',
    glyph: '⛁',
    fields: [dbField(), area('sql', 'SQL', 'SELECT * FROM orders WHERE id = :id'), DB_PARAMS, DB_TARGET],
    summary: (c) => dbName(c) + c.sql,
  },
  'db-bulk-delete': {
    label: 'Database Bulk Delete',
    group: 'database',
    kind: 'processor',
    glyph: '⛁',
    fields: [dbField(), area('sql', 'SQL', 'DELETE FROM orders WHERE id = :id'), DB_TARGET],
    summary: (c) => dbName(c) + c.sql,
  },
  'db-execute-script': {
    label: 'Database Execute Script',
    group: 'database',
    kind: 'processor',
    glyph: '⛁',
    fields: [dbField(), area('sql', 'SQL script', 'DELETE FROM staging; DELETE FROM errors;')],
    summary: (c) => dbName(c) + c.sql,
  },
  'db-execute-ddl': {
    label: 'Database Execute DDL',
    group: 'database',
    kind: 'processor',
    glyph: '⛁',
    fields: [dbField(), area('sql', 'DDL statement', 'TRUNCATE TABLE staging')],
    summary: (c) => dbName(c) + c.sql,
  },
  'vm-consume': {
    label: 'VM Consume',
    group: 'messaging',
    kind: 'processor',
    glyph: '⇠',
    fields: [text('queueName', 'Queue name', 'work-queue'), num('timeout', 'Timeout (seconds)', 5)],
    summary: (c) => c.queueName,
  },
  'vm-publish-consume': {
    label: 'VM Publish Consume',
    group: 'messaging',
    kind: 'processor',
    glyph: '⇄',
    fields: [text('queueName', 'Queue name', 'work-queue'), num('timeout', 'Timeout (seconds)', 5)],
    summary: (c) => c.queueName,
  },

  // ---------- Connectors ----------
  'http-request': {
    label: 'HTTP Request',
    group: 'connectors',
    kind: 'processor',
    glyph: '⇄',
    fields: [
      select('method', 'Method', HTTP_METHODS),
      text('path', 'Path', '/'),
      // a number, or a property such as ${http.responseTimeout}
      { ...num('responseTimeout', 'Response timeout (ms)', 0), property: true },
      help(text('successStatusCodes', 'Success status codes (optional)'), 'The response validator: for example 200..299,422 lets a 422 through as a normal answer. Empty means 200 to 399.'),
      area('headers', 'Headers (optional)'),
      help(area('queryParams', 'Query parameters (optional)'), 'A DataWeave object, for example #[{ status: vars.status }]. Headers and URI parameters are written the same way.'),
      area('uriParams', 'URI parameters (optional)'),
      area('body', 'Body (optional)'),
    ],
    summary: (c) => `${c.method} ${c.path}`,
  },
  'db-select': {
    label: 'Database Select',
    group: 'database',
    kind: 'processor',
    glyph: '⛁',
    fields: [dbField(), area('sql', 'SQL', 'SELECT * FROM orders WHERE id = :id'), num('fetchSize', 'Fetch size (rows read per trip)'), num('maxRows', 'Max rows'), DB_PARAMS, DB_TARGET],
    summary: (c) => dbName(c) + c.sql,
  },
  'db-insert': {
    label: 'Database Insert',
    group: 'database',
    kind: 'processor',
    glyph: '⛁',
    fields: [dbField(), area('sql', 'SQL', 'INSERT INTO orders (id, total) VALUES (:id, :total)'), DB_PARAMS, DB_TARGET],
    summary: (c) => dbName(c) + c.sql,
  },
  'db-bulk-insert': {
    label: 'Database Bulk Insert',
    group: 'database',
    kind: 'processor',
    glyph: '⛁',
    fields: [dbField(), area('sql', 'SQL', 'INSERT INTO orders (id, total) VALUES (:id, :total)'), DB_TARGET],
    summary: (c) => dbName(c) + c.sql,
  },
  'db-update': {
    label: 'Database Update',
    group: 'database',
    kind: 'processor',
    glyph: '⛁',
    fields: [dbField(), area('sql', 'SQL', 'UPDATE orders SET status = :status WHERE id = :id'), DB_PARAMS, DB_TARGET],
    summary: (c) => dbName(c) + c.sql,
  },
  'db-bulk-update': {
    label: 'Database Bulk Update',
    group: 'database',
    kind: 'processor',
    glyph: '⛁',
    fields: [dbField(), area('sql', 'SQL', 'UPDATE inventory SET qty = :qty WHERE sku = :sku'), DB_TARGET],
    summary: (c) => dbName(c) + c.sql,
  },
  'db-delete': {
    label: 'Database Delete',
    group: 'database',
    kind: 'processor',
    glyph: '⛁',
    fields: [dbField(), area('sql', 'SQL', 'DELETE FROM stock_reservations WHERE expires_at < :now'), DB_PARAMS, DB_TARGET],
    summary: (c) => dbName(c) + c.sql,
  },
  'db-stored-procedure': {
    label: 'Database Stored Procedure',
    group: 'database',
    kind: 'processor',
    glyph: '⛁',
    fields: [dbField(), area('sql', 'Call', '{ call RESERVE_STOCK(:sku, :qty, :reservation_id) }'), DB_PARAMS, DB_TARGET],
    summary: (c) => dbName(c) + c.sql,
  },
  'sf-query': {
    label: 'Salesforce Query',
    group: 'enterprise',
    kind: 'processor',
    glyph: '☁',
    fields: [area('soql', 'SOQL', 'SELECT Id, Name FROM Account')],
    summary: (c) => c.soql,
  },
  'sf-upsert': {
    label: 'Salesforce Upsert',
    group: 'enterprise',
    kind: 'processor',
    glyph: '☁',
    fields: [text('objectType', 'Object type', 'Contact'), text('externalIdField', 'External ID field', 'External_Id__c')],
    summary: (c) => `${c.objectType} on ${c.externalIdField}`,
  },
  'sf-create': {
    label: 'Salesforce Create',
    group: 'enterprise',
    kind: 'processor',
    glyph: '☁',
    fields: [text('objectType', 'Object type', 'Case')],
    summary: (c) => c.objectType,
  },
  'sftp-write': {
    label: 'SFTP Write',
    group: 'files',
    kind: 'processor',
    glyph: '⇡',
    fields: [text('path', 'Path', '/outbound/file.csv'), select('mode', 'Write mode', ['OVERWRITE', 'APPEND', 'CREATE_NEW'])],
    summary: (c) => c.path,
  },
  'sftp-move': {
    label: 'SFTP Move',
    group: 'files',
    kind: 'processor',
    glyph: '⇢',
    fields: [expr('sourcePath', 'Source path', '#[attributes.path]'), text('targetPath', 'Target directory', '/archive')],
    summary: (c) => `→ ${c.targetPath}`,
  },
  'file-write': {
    label: 'File Write',
    group: 'files',
    kind: 'processor',
    glyph: '⇡',
    fields: [text('path', 'Path', '/data/out/file.json'), select('mode', 'Write mode', ['OVERWRITE', 'APPEND', 'CREATE_NEW'])],
    summary: (c) => c.path,
  },
  'file-move': {
    label: 'File Move / Rename',
    group: 'files',
    kind: 'processor',
    glyph: '⇢',
    fields: [expr('sourcePath', 'Source path', '#[attributes.path]'), text('targetPath', 'Target directory', '/data/archive'), text('renameTo', 'Rename to (optional)')],
    summary: (c) => `→ ${c.targetPath}${c.renameTo ? `/${c.renameTo}` : ''}`,
  },
  's3-put': {
    label: 'Amazon S3 Put Object',
    group: 'files',
    kind: 'processor',
    glyph: '⇡',
    fields: [text('bucket', 'Bucket', 'my-bucket'), expr('key', 'Key', '#[vars.fileName]')],
    summary: (c) => `${c.bucket}/${c.key}`,
  },
  'mq-publish': {
    label: 'Anypoint MQ Publish',
    group: 'messaging',
    kind: 'processor',
    glyph: '✉',
    fields: [text('destination', 'Queue or exchange', 'orders-queue')],
    summary: (c) => c.destination,
  },
  'mq-consume': {
    label: 'Anypoint MQ Consume',
    group: 'messaging',
    kind: 'processor',
    glyph: '✉',
    fields: [text('destination', 'Queue', 'orders-dlq'), select('acknowledgementMode', 'Acknowledgement', ACK_MODES)],
    summary: (c) => c.destination,
  },
  'mq-ack': {
    label: 'Anypoint MQ Ack',
    group: 'messaging',
    kind: 'processor',
    glyph: '✔',
    fields: [expr('ackToken', 'Ack token', '#[attributes.ackToken]')],
    summary: () => 'acknowledge message',
  },
  'mq-nack': {
    label: 'Anypoint MQ Nack',
    group: 'messaging',
    kind: 'processor',
    glyph: '✘',
    fields: [expr('ackToken', 'Ack token', '#[attributes.ackToken]')],
    summary: () => 'return message to queue',
  },
  'jms-publish': {
    label: 'JMS Publish',
    group: 'messaging',
    kind: 'processor',
    glyph: '✉',
    fields: [
      text('destination', 'Destination', 'orders'),
      select('destinationType', 'Destination type', ['QUEUE', 'TOPIC']),
      select('persistentDelivery', 'Persistent delivery', ['false', 'true']),
      num('priority', 'Priority (0-9)', 4),
      num('timeToLive', 'Time to live (ms, 0 = never expires)', 0),
    ],
    summary: (c) => c.destination,
  },
  'jms-consume': {
    label: 'JMS Consume',
    group: 'messaging',
    kind: 'processor',
    glyph: '✉',
    fields: [text('destination', 'Destination', 'orders.dlq'), select('ackMode', 'Acknowledgement', ['IMMEDIATE', 'MANUAL']), num('maximumWait', 'Maximum wait (ms)', 10000), text('selector', 'Message selector')],
    summary: (c) => c.destination,
  },
  'jms-ack': {
    label: 'JMS Ack',
    group: 'messaging',
    kind: 'processor',
    glyph: '✓',
    fields: [text('ackId', 'Ack ID', '#[attributes.ackId]')],
    summary: (c) => c.ackId,
  },
  'jms-recover-session': {
    label: 'JMS Recover Session',
    group: 'messaging',
    kind: 'processor',
    glyph: '↺',
    fields: [text('ackId', 'Ack ID', '#[attributes.ackId]')],
    summary: () => 'redeliver unacknowledged messages',
  },
  'jms-publish-consume': {
    label: 'JMS Publish Consume (request-reply)',
    group: 'messaging',
    kind: 'processor',
    glyph: '⇄',
    fields: [text('destination', 'Destination', 'stock.check.request'), num('maximumWait', 'Maximum wait for the reply (ms)', 10000)],
    summary: (c) => c.destination,
  },
  'vm-publish': {
    label: 'VM Publish',
    group: 'messaging',
    kind: 'processor',
    glyph: '⇢',
    fields: [text('queueName', 'Queue name', 'work-queue')],
    summary: (c) => c.queueName,
  },
  'email-send': {
    label: 'Email Send',
    group: 'connectors',
    kind: 'processor',
    glyph: '✉',
    fields: [
      text('toAddresses', 'To (comma separated)', 'ops@example.com'),
      text('subject', 'Subject', 'Integration report'),
      expr('content', 'Body', '#[payload]'),
      select('contentType', 'Body type', ['text/plain', 'text/html']),
      expr('attachments', 'Attachments (optional)'),
    ],
    summary: (c) => c.toAddresses,
  },
  'email-list-imap': {
    label: 'Email List (IMAP)',
    group: 'connectors',
    kind: 'processor',
    glyph: '☰',
    fields: [text('mailboxFolder', 'Mailbox folder', 'INBOX'), num('limit', 'Limit (-1 = no limit)', -1)],
    summary: (c) => c.mailboxFolder,
  },
  'email-mark-read': {
    label: 'Email Mark as Read',
    group: 'connectors',
    kind: 'processor',
    glyph: '✓',
    fields: [expr('emailId', 'Email ID', '#[attributes.id]')],
    summary: (c) => c.emailId,
  },
  'email-move': {
    label: 'Email Move to Folder',
    group: 'connectors',
    kind: 'processor',
    glyph: '⇢',
    fields: [expr('emailId', 'Email ID', '#[attributes.id]'), text('targetFolder', 'Target folder', 'Processed'), select('createTargetFolder', 'Create target folder', ['false', 'true'])],
    summary: (c) => `→ ${c.targetFolder}`,
  },
  'email-delete': {
    label: 'Email Delete',
    group: 'connectors',
    kind: 'processor',
    glyph: '✕',
    fields: [expr('emailId', 'Email ID', '#[attributes.id]')],
    summary: (c) => c.emailId,
  },
  'wsc-consume': {
    label: 'Web Service Consumer',
    group: 'connectors',
    kind: 'processor',
    glyph: '⇄',
    fields: [text('operation', 'Operation', 'GetAccount')],
    summary: (c) => c.operation,
  },

  // ---------- Files & storage ----------
  ...fileOps('file', 'File', '/data'),
  ...fileOps('sftp', 'SFTP', ''),
  ...fileOps('ftp', 'FTP', ''),
  'ftp-write': {
    label: 'FTP Write',
    group: 'files',
    kind: 'processor',
    glyph: '⇡',
    fields: [text('path', 'Path', '/outbound/file.csv'), select('mode', 'Write mode', WRITE_MODES), select('createParentDirectories', 'Create parent directories', ['true', 'false'])],
    summary: (c) => c.path,
  },
  'ftp-move': {
    label: 'FTP Move',
    group: 'files',
    kind: 'processor',
    glyph: '⇢',
    fields: [expr('sourcePath', 'Source path', '#[attributes.path]'), text('targetPath', 'Target directory', '/archive'), select('overwrite', 'Overwrite', ['false', 'true'])],
    summary: (c) => `→ ${c.targetPath}`,
  },
  's3-get': {
    label: 'Amazon S3 Get Object',
    group: 'files',
    kind: 'processor',
    glyph: '⇣',
    fields: [text('bucket', 'Bucket', 'my-bucket'), expr('key', 'Key', '#[vars.fileName]')],
    summary: (c) => `${c.bucket}/${c.key}`,
  },
  's3-list': {
    label: 'Amazon S3 List Objects',
    group: 'files',
    kind: 'processor',
    glyph: '☰',
    fields: [text('bucket', 'Bucket', 'my-bucket'), text('prefix', 'Prefix', 'inbound/')],
    summary: (c) => `${c.bucket}/${c.prefix}`,
  },
  's3-delete': {
    label: 'Amazon S3 Delete Object',
    group: 'files',
    kind: 'processor',
    glyph: '✕',
    fields: [text('bucket', 'Bucket', 'my-bucket'), expr('key', 'Key', '#[vars.fileName]')],
    summary: (c) => `${c.bucket}/${c.key}`,
  },
  'azure-upload-blob': {
    label: 'Azure Blob Storage Upload Blob',
    group: 'files',
    kind: 'processor',
    glyph: '⇡',
    fields: [text('container', 'Container', 'invoices'), expr('fileName', 'Blob name', "#['inbound/' ++ vars.fileName]"), expr('fileStream', 'Content', '#[payload]'), text('contentType', 'Content type', 'application/json')],
    summary: (c) => `${c.container}/${c.fileName}`,
  },
  'azure-download-blob': {
    label: 'Azure Blob Storage Download Blob',
    group: 'files',
    kind: 'processor',
    glyph: '⇣',
    fields: [text('container', 'Container', 'invoices'), expr('fileName', 'Blob name', '#[vars.blobName]')],
    summary: (c) => `${c.container}/${c.fileName}`,
  },
  'azure-list-blobs': {
    label: 'Azure Blob Storage List Blobs',
    group: 'files',
    kind: 'processor',
    glyph: '☰',
    fields: [text('containerName', 'Container', 'invoices'), text('blobPath', 'Folder (virtual path)', 'inbound/')],
    summary: (c) => `${c.containerName}/${c.blobPath}`,
  },
  'azure-delete-blob': {
    label: 'Azure Blob Storage Delete Blob',
    group: 'files',
    kind: 'processor',
    glyph: '✕',
    fields: [text('container', 'Container', 'invoices'), expr('fileName', 'Blob name', '#[vars.blobName]')],
    summary: (c) => `${c.container}/${c.fileName}`,
  },

  // ---------- Messaging (streaming / cloud queues) ----------
  'kafka-publish': {
    label: 'Kafka Publish',
    group: 'messaging',
    kind: 'processor',
    glyph: '⇶',
    fields: [text('topic', 'Topic', 'orders'), expr('key', 'Key (keeps one key on one partition)', '#[payload.orderId]')],
    summary: (c) => c.topic,
  },
  'kafka-bulk-publish': {
    label: 'Kafka Bulk Publish',
    group: 'messaging',
    kind: 'processor',
    glyph: '⇶',
    fields: [expr('messages', 'Messages', '#[payload]')],
    summary: () => 'many messages in one operation',
  },
  'kafka-commit': {
    label: 'Kafka Commit',
    group: 'messaging',
    kind: 'processor',
    glyph: '✓',
    fields: [expr('consumerCommitKey', 'Consumer commit key', '#[attributes.consumerCommitKey]')],
    summary: () => 'commit offsets',
  },
  'kafka-consume': {
    label: 'Kafka Consume',
    group: 'messaging',
    kind: 'processor',
    glyph: '⇣',
    fields: [select('ackMode', 'Acknowledgement', ['IMMEDIATE', 'MANUAL']), num('timeout', 'Consumption timeout', 10), select('timeoutTimeUnit', 'Time unit', ['SECONDS', 'MILLISECONDS', 'MINUTES'])],
    summary: (c) => `wait ${c.timeout} ${String(c.timeoutTimeUnit).toLowerCase()}`,
  },
  'kafka-seek': {
    label: 'Kafka Seek',
    group: 'messaging',
    kind: 'processor',
    glyph: '⇤',
    fields: [text('topic', 'Topic', 'orders'), expr('partition', 'Partition', '0'), expr('offset', 'Offset', '0')],
    summary: (c) => `${c.topic}[${c.partition}] @ ${c.offset}`,
  },
  'sqs-send': {
    label: 'Amazon SQS Send Message',
    group: 'messaging',
    kind: 'processor',
    glyph: '✉',
    fields: [
      text('queueUrl', 'Queue URL', 'https://sqs.us-east-1.amazonaws.com/123456789012/orders'),
      expr('body', 'Message body', '#[payload]'),
      expr('groupId', 'Group ID (FIFO queues)'),
      expr('deduplicationId', 'Deduplication ID (FIFO queues)'),
    ],
    summary: (c) => c.queueUrl.split('/').pop(),
  },
  'sqs-delete': {
    label: 'Amazon SQS Delete Message',
    group: 'messaging',
    kind: 'processor',
    glyph: '✕',
    fields: [text('queueUrl', 'Queue URL', 'https://sqs.us-east-1.amazonaws.com/123456789012/orders'), expr('receiptHandle', 'Receipt handle', '#[attributes.receiptHandle]')],
    summary: (c) => c.queueUrl.split('/').pop(),
  },

  // ---------- JSON & XML modules ----------
  'json-validate': {
    label: 'JSON Validate Schema',
    group: 'modules',
    kind: 'processor',
    glyph: '{}',
    fields: [text('schema', 'Schema file', 'schemas/order.json'), expr('content', 'Content', '#[payload]')],
    summary: (c) => c.schema,
  },
  'xml-validate': {
    label: 'XML Validate Schema (XSD)',
    group: 'modules',
    kind: 'processor',
    glyph: '</>',
    fields: [text('schemas', 'Schema file(s)', 'schemas/order.xsd'), select('schemaLanguage', 'Schema language', ['W3C', 'RELAXNG'])],
    summary: (c) => c.schemas,
  },
  'xml-xpath': {
    label: 'XML XPath Extract',
    group: 'modules',
    kind: 'processor',
    glyph: '</>',
    fields: [text('xpath', 'XPath', '/order/items/item/sku'), text('target', 'Target variable (optional)')],
    summary: (c) => `${c.xpath}${c.target ? ` → vars.${c.target}` : ''}`,
  },
  'xml-xslt': {
    label: 'XML XSLT Transform',
    group: 'modules',
    kind: 'processor',
    glyph: '</>',
    fields: [area('xslt', 'Stylesheet', '<xsl:stylesheet version="2.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">\n  <xsl:template match="/">\n    <xsl:copy-of select="."/>\n  </xsl:template>\n</xsl:stylesheet>'), select('outputMimeType', 'Output MIME type', ['application/xml', 'text/html', 'text/plain'])],
    summary: () => 'XSLT stylesheet',
  },

  // ---------- Salesforce, SAP & Workday ----------
  // sf-query, sf-upsert and sf-create are defined with the other connector operations above.
  'sf-replay-channel': {
    label: 'Salesforce Replay Channel Listener',
    group: 'enterprise',
    kind: 'source',
    glyph: '☁',
    fields: [text('streamingChannel', 'Streaming channel', '/data/AccountChangeEvent'), ...replayFields()],
    summary: (c) => `${c.streamingChannel} · ${c.replayOption}`,
  },
  'sf-replay-topic': {
    label: 'Salesforce Replay Topic Listener',
    group: 'enterprise',
    kind: 'source',
    glyph: '☁',
    fields: [text('topic', 'Topic', 'AccountUpdates'), ...replayFields()],
    summary: (c) => `${c.topic} · ${c.replayOption}`,
  },
  'sf-update': {
    label: 'Salesforce Update',
    group: 'enterprise',
    kind: 'processor',
    glyph: '☁',
    fields: [text('objectType', 'Object type', 'Account')],
    summary: (c) => c.objectType,
  },
  'sf-delete': {
    label: 'Salesforce Delete',
    group: 'enterprise',
    kind: 'processor',
    glyph: '☁',
    fields: [],
    summary: () => 'record IDs from the payload',
  },
  'sf-query-all': {
    label: 'Salesforce Query All',
    group: 'enterprise',
    kind: 'processor',
    glyph: '☁',
    fields: [area('soql', 'SOQL', 'SELECT Id, Name, IsDeleted FROM Account')],
    summary: (c) => c.soql,
  },
  'sf-query-xml-stream': {
    label: 'Salesforce Query Xml Stream',
    group: 'enterprise',
    kind: 'processor',
    glyph: '☁',
    fields: [area('soql', 'SOQL', 'SELECT Id, Name FROM Account')],
    summary: (c) => c.soql,
  },
  'sf-publish-platform-event': {
    label: 'Salesforce Publish Platform Event Message',
    group: 'enterprise',
    kind: 'processor',
    glyph: '☁',
    fields: [text('platformEventName', 'Platform event name', 'Order_Shipped__e')],
    summary: (c) => c.platformEventName,
  },
  'sf-create-job-v2': {
    label: 'Salesforce Create Job Bulk Api V2',
    group: 'enterprise',
    kind: 'processor',
    glyph: '☁',
    fields: [
      text('objectType', 'Object type', 'Product2'),
      select('operation', 'Operation', ['insert', 'update', 'upsert', 'delete', 'hardDelete']),
      text('externalIdFieldName', 'External ID field (upsert)'),
      select('lineEnding', 'Line ending', ['LF', 'CRLF']),
      select('columnDelimiter', 'Column delimiter', ['COMMA', 'BACKQUOTE', 'CARET', 'PIPE', 'SEMICOLON', 'TAB']),
      text('target', 'Target variable (optional)'),
    ],
    summary: (c) => `${c.operation} ${c.objectType}`,
  },
  ...sfJobOp('sf-get-job-state-v2', 'Salesforce Get Job State Bulk Api V2'),
  ...sfJobOp('sf-retrieve-failed-v2', 'Salesforce Retrieve Job Failed Results Bulk V2'),
  ...sfJobOp('sf-retrieve-successful-v2', 'Salesforce Retrieve Job Successful Results Bulk V2'),
  ...sfJobOp('sf-retrieve-unprocessed-v2', 'Salesforce Retrieve Job Unprocessed Results Bulk V2'),
  ...sfJobOp('sf-abort-job-v2', 'Salesforce Abort Job Bulk Api V2'),
  'sf-create-query-job-v2': {
    label: 'Salesforce Create Query Job Bulk Api V2',
    group: 'enterprise',
    kind: 'processor',
    glyph: '☁',
    fields: [area('query', 'SOQL', 'SELECT Id, Name FROM Account'), select('operation', 'Operation', ['QUERY', 'QUERY_ALL'])],
    summary: (c) => c.query,
  },
  ...sfJobOp('sf-get-query-job-info-v2', 'Salesforce Get Query Job Info Bulk Api V2'),
  ...sfJobOp('sf-get-query-job-results-v2', 'Salesforce Get Query Job Results Bulk Api V2'),

  'sap-document-listener': {
    label: 'SAP Document Listener (IDoc)',
    group: 'enterprise',
    kind: 'source',
    glyph: 'S',
    fields: [...sapGatewayFields(), text('idocTypeFilterRegex', 'IDoc type filter (regex)')],
    summary: (c) => `${c.programID}${c.idocTypeFilterRegex ? ` · ${c.idocTypeFilterRegex}` : ''}`,
  },
  'sap-function-listener': {
    label: 'SAP Function Listener (BAPI)',
    group: 'enterprise',
    kind: 'source',
    glyph: 'S',
    fields: sapGatewayFields(),
    summary: (c) => c.programID,
  },
  'sap-send-idoc': {
    label: 'SAP Send IDoc',
    group: 'enterprise',
    kind: 'processor',
    glyph: 'S',
    fields: [
      text('key', 'IDoc name', 'MATMAS01'),
      expr('transactionId', 'Transaction ID (optional)'),
      text('queueName', 'Queue name (qRFC only)'),
      text('version', 'Version'),
    ],
    summary: (c) => `${c.key}${c.queueName ? ` · queue ${c.queueName}` : ''}`,
  },
  'sap-sync-rfc': {
    label: 'SAP Synchronous Remote Function Call',
    group: 'enterprise',
    kind: 'processor',
    glyph: 'S',
    fields: [text('key', 'Function name', 'BAPI_SALESORDER_CREATEFROMDAT2'), text('target', 'Target variable (optional)')],
    summary: (c) => c.key,
  },
  'sap-async-rfc': {
    label: 'SAP Asynchronous Remote Function Call',
    group: 'enterprise',
    kind: 'processor',
    glyph: 'S',
    fields: [text('key', 'Function name', 'BAPI_BANK_GETLIST'), expr('transactionId', 'Transaction ID', '#[vars.tid]'), text('queueName', 'Queue name')],
    summary: (c) => c.key,
  },
  'sap-start-transaction': {
    label: 'SAP Start SAP Transaction',
    group: 'enterprise',
    kind: 'processor',
    glyph: 'S',
    fields: [text('target', 'Target variable', 'tid')],
    summary: (c) => `→ vars.${c.target}`,
  },
  'sap-confirm-transaction': {
    label: 'SAP Confirm Transaction',
    group: 'enterprise',
    kind: 'processor',
    glyph: 'S',
    fields: [expr('transactionId', 'Transaction ID', '#[vars.tid]')],
    summary: (c) => c.transactionId,
  },
  'sap-get-function': {
    label: 'SAP Get Function',
    group: 'enterprise',
    kind: 'processor',
    glyph: 'S',
    fields: [text('key', 'Function name', 'BAPI_BANK_GETLIST')],
    summary: (c) => c.key,
  },
  'sap-retrieve-idoc': {
    label: 'SAP Retrieve IDoc',
    group: 'enterprise',
    kind: 'processor',
    glyph: 'S',
    fields: [text('key', 'IDoc name', 'MATMAS01')],
    summary: (c) => c.key,
  },

  'wd-modified-objects': {
    label: 'Workday On Modified Objects',
    group: 'enterprise',
    kind: 'source',
    glyph: 'W',
    fields: [
      select('objectType', 'Object type', ['WORKERS', 'POSITIONS', 'JOB_PROFILES', 'JOB_REQUISITIONS', 'EVERGREEN_REQUISITIONS']),
      text('updatedFrom', "Updated from (yyyy-MM-dd'T'HH:mm:ss.SSS)"),
      select('watermarkEnabled', 'Watermark enabled', ['false', 'true']),
      num('frequency', 'Frequency', 15),
      select('timeUnit', 'Time unit', ['MINUTES', 'SECONDS', 'HOURS', 'DAYS']),
    ],
    summary: (c) => `${c.objectType} every ${c.frequency} ${String(c.timeUnit).toLowerCase()}${c.watermarkEnabled === 'true' ? ' · watermark' : ''}`,
  },
  ...workdayService('wd-human-resources', 'Human Resources', 'Get_Workers'),
  ...workdayService('wd-staffing', 'Staffing'),
  ...workdayService('wd-recruiting', 'Recruiting', 'Create_Position'),
  ...workdayService('wd-compensation', 'Compensation'),
  ...workdayService('wd-benefits-administration', 'Benefits Administration'),
  ...workdayService('wd-absence-management', 'Absence Management'),
  ...workdayService('wd-time-tracking', 'Time Tracking'),
  ...workdayService('wd-payroll', 'Payroll'),
  ...workdayService('wd-talent', 'Talent'),
  ...workdayService('wd-learning', 'Learning'),
  ...workdayService('wd-identity-management', 'Identity Management'),
  ...workdayService('wd-integrations', 'Integrations'),
  ...workdayService('wd-financial-management', 'Financial Management', 'Put_Fund'),

  // ---------- Error handling ----------
  'on-error-propagate': {
    label: 'On Error Propagate',
    group: 'errors',
    kind: 'handler',
    glyph: '⇑',
    fields: [text('type', 'Error type', 'ANY'), expr('when', 'When (optional)')],
    summary: (c) => c.type || 'ANY',
  },
  'on-error-continue': {
    label: 'On Error Continue',
    group: 'errors',
    kind: 'handler',
    glyph: '↷',
    fields: [text('type', 'Error type', 'ANY'), expr('when', 'When (optional)')],
    summary: (c) => c.type || 'ANY',
  },
}

// Streaming strategies. A Mule 4 connector operation that returns a stream of bytes takes a byte strategy; one that
// returns pages of records (a Database Select, a Salesforce query) takes an object strategy. The first one of each
// list is the default in Mule runtime Enterprise Edition. The XML leaves it out until it is chosen, gets a buffer size or
// was written in the file already.
export const BYTE_STRATEGIES = ['repeatable-file-store-stream', 'repeatable-in-memory-stream', 'non-repeatable-stream']
export const OBJECT_STRATEGIES = ['repeatable-file-store-iterable', 'repeatable-in-memory-iterable', 'non-repeatable-iterable']
const STREAMING = [
  [
    BYTE_STRATEGIES,
    ['http-listener', 'http-request', 'file-listener', 'sftp-listener', 'ftp-listener', 'file-read', 'sftp-read', 'ftp-read', 's3-get', 'azure-download-blob', 'wsc-consume', 'sf-query-xml-stream'],
    'File store keeps the first part in memory and the rest in a temporary file, so the content can be read again (for example logged, then transformed). In memory keeps it all in memory and fails when it grows past the maximum. Non-repeatable reads it once: the fastest, but a second read finds it empty.',
  ],
  [
    OBJECT_STRATEGIES,
    ['db-select', 'sf-query', 'sf-query-all'],
    'File store keeps the first records in memory and the rest in a temporary file, so the result can be read again. In memory keeps every record in memory. Non-repeatable reads the records once, page by page: the lowest memory for a large result read by one For Each or Batch Job.',
  ],
]
// the attributes of each strategy element, shown under Streaming strategy as in Studio
export const STREAM_BUFFERS = {
  'repeatable-file-store-stream': ['inMemorySize', 'bufferUnit'],
  'repeatable-in-memory-stream': ['initialBufferSize', 'bufferSizeIncrement', 'maxBufferSize', 'bufferUnit'],
  'repeatable-file-store-iterable': ['inMemoryObjects'],
  'repeatable-in-memory-iterable': ['initialBufferSize', 'bufferSizeIncrement', 'maxBufferSize'],
}
const BUFFER_FIELDS = [
  text('inMemorySize', 'In memory size'),
  text('inMemoryObjects', 'In memory objects'),
  text('initialBufferSize', 'Initial buffer size'),
  text('bufferSizeIncrement', 'Buffer size increment'),
  text('maxBufferSize', 'Max buffer size'),
  { ...select('bufferUnit', 'Buffer unit', ['', 'BYTE', 'KB', 'MB', 'GB']), blank: '(default: KB)' },
]
for (const [options, types, text] of STREAMING) {
  const used = new Set(options.flatMap((o) => STREAM_BUFFERS[o] ?? []))
  const buffers = BUFFER_FIELDS.filter((f) => used.has(f.key)).map((f) => ({ ...f, advanced: true, required: false, show: (c) => STREAM_BUFFERS[c.streamingStrategy || options[0]]?.includes(f.key) ?? false }))
  for (const type of types) COMPONENTS[type].fields.push({ ...help(select('streamingStrategy', 'Streaming strategy', options), text), advanced: true }, ...buffers)
}

addFamilies(COMPONENTS)

export function defaultsFor(fields = []) {
  return Object.fromEntries(fields.map((f) => [f.key, f.default ?? '']))
}
