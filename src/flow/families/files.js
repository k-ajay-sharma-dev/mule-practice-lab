// File, FTP, SFTP, Azure Blob Storage, Amazon S3.
// The shape of this object is in ./index.js.
import { parseXml } from '../xml-parse.js'
import { putAt } from '../xml-put.js'

const field = (key, label, at, more = {}) => ({ key, label, at, advanced: true, ...more })
const choice = (key, label, at, options, more = {}) => field(key, label, at, { options: ['', ...options], blank: '(default)', ...more })
const TIME_UNITS = ['MILLISECONDS', 'SECONDS', 'MINUTES', 'HOURS', 'DAYS']
const BOOLEAN = ['true', 'false']

// ---------- Matching rules ----------

// the settings of a matcher; `at` makes the place of each one, `key` its name in the settings
const matcher = (at, key = (k) => k) => [
  field(key('notUpdatedInTheLast'), 'Not updated in the last', at('notUpdatedInTheLast')),
  field(key('updatedInTheLast'), 'Updated in the last', at('updatedInTheLast')),
  choice(key('timeUnit'), 'Time unit', at('timeUnit'), TIME_UNITS),
  field(key('updatedSince'), 'Updated since', at('updatedSince')),
  field(key('updatedUntil'), 'Updated until', at('updatedUntil')),
  choice(key('directories'), 'Directories', at('directories'), ['REQUIRE', 'INCLUDE', 'EXCLUDE']),
  choice(key('regularFiles'), 'Regular files', at('regularFiles'), ['REQUIRE', 'INCLUDE', 'EXCLUDE']),
  field(key('pathPattern'), 'Path pattern', at('pathPattern')),
  field(key('minSize'), 'Min size', at('minSize')),
  field(key('maxSize'), 'Max size', at('maxSize')),
]
const childMatcher = (p) => matcher((name) => `${p}:matcher@${name}`)

// ---------- Listeners ----------

const listener = (p) => [
  // without an `at`: the hook writes the scheduling strategy, so that only the chosen one stands in the element
  { key: 'schedulingStrategy', label: 'Scheduling strategy', options: ['', 'fixed-frequency', 'cron'], blank: '(default)' },
  { key: 'pollFrequency', label: 'Frequency', show: (c) => c.schedulingStrategy !== 'cron' },
  { key: 'pollTimeUnit', label: 'Frequency time unit', options: ['', ...TIME_UNITS], blank: '(default: MILLISECONDS)', show: (c) => c.schedulingStrategy !== 'cron' },
  { key: 'pollStartDelay', label: 'Start delay', advanced: true, show: (c) => c.schedulingStrategy !== 'cron' },
  { key: 'cronExpression', label: 'Cron expression', show: (c) => c.schedulingStrategy !== 'fixed-frequency' },
  { key: 'cronTimeZone', label: 'Time zone', advanced: true, show: (c) => c.schedulingStrategy !== 'fixed-frequency' },
  choice('timeBetweenSizeCheckUnit', 'Time between size check unit', '@timeBetweenSizeCheckUnit', TIME_UNITS, { blank: '(MILLISECONDS)' }),
  choice('primaryNodeOnly', 'Primary node only', '@primaryNodeOnly', BOOLEAN),
  choice('recursive', 'Recursive', '@recursive', BOOLEAN),
  field('outputMimeType', 'MIME Type', '@outputMimeType'),
  ...childMatcher(p),
]

const strategyXml = (c) => {
  const cron = c.schedulingStrategy === 'cron' || (!c.schedulingStrategy && !c.pollFrequency && (c.cronExpression || c.cronTimeZone))
  const fixed = !cron && (c.schedulingStrategy || c.pollFrequency || c.pollTimeUnit || c.pollStartDelay)
  if (!cron && !fixed) return ''
  const set = cron
    ? [['@expression', c.cronExpression], ['@timeZone', c.cronTimeZone]]
    : [['@frequency', c.pollFrequency], ['@timeUnit', c.pollTimeUnit], ['@startDelay', c.pollStartDelay]]
  return set.reduce((xml, [at, value]) => putAt(xml, at, value), cron ? '<cron/>' : '<fixed-frequency/>')
}

// the scheduling strategy is the first child element
function withStrategy(xml, config) {
  const strategy = strategyXml(config)
  if (!strategy) return xml
  const element = parseXml(xml)[0]
  const pad = /^[ \t]*/.exec(xml)[0]
  const block = `\n${pad}  <scheduling-strategy>\n${pad}    ${strategy}\n${pad}  </scheduling-strategy>`
  const open = xml.slice(0, element.openEnd)
  if (!open.endsWith('/>')) return open + block + xml.slice(element.openEnd)
  return `${open.slice(0, -2).trimEnd()}>${block}\n${pad}</${element.name}>${xml.slice(element.openEnd)}`
}

const listenerHooks = (p) => ({
  write(xml, config) {
    // a listener with no matching rule has no matcher element
    let out = putAt(xml, `${p}:matcher`, '')
    // a file that is moved can get a new name as well
    if (config.postAction === 'move' && config.renameTo) out = putAt(out, '@renameTo', config.renameTo)
    if (config.timeBetweenSizeCheck && !config.timeBetweenSizeCheckUnit) out = putAt(out, '@timeBetweenSizeCheckUnit', 'MILLISECONDS')
    return withStrategy(out, config)
  },
  read(element, config) {
    const strategy = element.children.find((c) => c.name === 'scheduling-strategy')?.children[0]
    const fixed = strategy?.name === 'fixed-frequency' ? strategy.attrs : {}
    const cron = strategy?.name === 'cron' ? strategy.attrs : {}
    config.schedulingStrategy = fixed === strategy?.attrs || cron === strategy?.attrs ? (strategy?.name ?? '') : ''
    config.pollFrequency = fixed.frequency ?? ''
    config.pollTimeUnit = fixed.timeUnit ?? ''
    config.pollStartDelay = fixed.startDelay ?? ''
    config.cronExpression = cron.expression ?? ''
    config.cronTimeZone = cron.timeZone ?? ''
  },
})

// ---------- Operations ----------

const list = (p) => [field('matcherRef', 'File matching rules (global matcher)', '@matcher'), ...childMatcher(p)]
const write = (p) => [
  field('content', 'Content', `${p}:content`, { cdata: true, advanced: false }),
  choice('lock', 'Lock', '@lock', BOOLEAN),
]
const createParents = choice('createParentDirectories', 'Create parent directories', '@createParentDirectories', BOOLEAN)
const overwrite = choice('overwrite', 'Overwrite', '@overwrite', BOOLEAN)
const renameTo = field('renameTo', 'Rename to', '@renameTo')
const mimeType = field('outputMimeType', 'MIME Type', '@outputMimeType')

// ---------- Connections ----------

const reconnection = (c) => [
  choice('failsDeployment', 'Fails deployment', `${c}/reconnection@failsDeployment`, BOOLEAN),
  field('reconnectFrequency', 'Reconnection (standard): frequency (ms)', `${c}/reconnection/reconnect@frequency`),
  field('reconnectCount', 'Reconnection (standard): reconnection attempts', `${c}/reconnection/reconnect@count`),
  choice('reconnectBlocking', 'Reconnection (standard): blocking', `${c}/reconnection/reconnect@blocking`, BOOLEAN),
  field('foreverFrequency', 'Reconnection (forever): frequency (ms)', `${c}/reconnection/reconnect-forever@frequency`),
  choice('foreverBlocking', 'Reconnection (forever): blocking', `${c}/reconnection/reconnect-forever@blocking`, BOOLEAN),
]
const pooling = (c) => [
  field('maxActive', 'Pooling: max active', `${c}/pooling-profile@maxActive`),
  field('maxIdle', 'Pooling: max idle', `${c}/pooling-profile@maxIdle`),
  field('maxWait', 'Pooling: max wait (ms)', `${c}/pooling-profile@maxWait`),
  choice('exhaustedAction', 'Pooling: exhausted action', `${c}/pooling-profile@exhaustedAction`, ['WHEN_EXHAUSTED_GROW', 'WHEN_EXHAUSTED_WAIT', 'WHEN_EXHAUSTED_FAIL']),
  choice('initialisationPolicy', 'Pooling: initialisation policy', `${c}/pooling-profile@initialisationPolicy`, ['INITIALISE_NONE', 'INITIALISE_ONE', 'INITIALISE_ALL']),
  field('minEvictionMillis', 'Pooling: min eviction (ms)', `${c}/pooling-profile@minEvictionMillis`),
  field('evictionCheckIntervalMillis', 'Pooling: eviction check interval (ms)', `${c}/pooling-profile@evictionCheckIntervalMillis`),
]
const timeouts = (c) => [
  field('connectionTimeout', 'Connection timeout', `${c}@connectionTimeout`),
  choice('connectionTimeoutUnit', 'Connection timeout unit', `${c}@connectionTimeoutUnit`, TIME_UNITS),
  field('responseTimeout', 'Response timeout', `${c}@responseTimeout`),
  choice('responseTimeoutUnit', 'Response timeout unit', `${c}@responseTimeoutUnit`, TIME_UNITS),
]

// a matcher declared once and referred to by name from a List
const globalMatcher = (p, module) => ({
  element: `${p}:matcher`,
  label: `${module} matcher`,
  module,
  name: `${module}_Matcher`,
  fields: [field('filenamePattern', 'Filename pattern', '@filenamePattern'), ...matcher((name) => `@${name}`)],
})

export default {
  fields: {
    'file-listener': listener('file'),
    'sftp-listener': listener('sftp'),
    'ftp-listener': listener('ftp'),
    'file-list': list('file'),
    'sftp-list': list('sftp'),
    'ftp-list': list('ftp'),
    'file-read': [choice('lock', 'Lock', '@lock', BOOLEAN)],
    'file-write': [...write('file'), createParents],
    'sftp-write': [...write('sftp'), createParents],
    'ftp-write': write('ftp'),
    'file-move': [createParents, overwrite],
    'sftp-move': [createParents, overwrite, renameTo],
    'ftp-move': [createParents, renameTo],
    's3-put': [
      choice('serverSideEncryption', 'Server side encryption', '@serverSideEncryption', ['AES256', 'aws:kms']),
      field('sseKmsKeyId', 'SSE-KMS key id', '@ssekmsKeyId'),
    ],
    'azure-download-blob': [mimeType],
  },
  hooks: {
    'file-listener': listenerHooks('file'),
    'sftp-listener': listenerHooks('sftp'),
    'ftp-listener': listenerHooks('ftp'),
  },
  globalFields: {
    'file:config': reconnection('file:connection'),
    'sftp:config': [
      // key login
      field('identityFile', 'Identity file', 'sftp:connection@identityFile', { advanced: false }),
      field('passphrase', 'Passphrase', 'sftp:connection@passphrase', { advanced: false, secret: true }),
      field('knownHostsFile', 'Known hosts file', 'sftp:connection@knownHostsFile', { advanced: false }),
      field('preferredAuthenticationMethods', 'Preferred authentication methods', 'sftp:connection@preferredAuthenticationMethods', { help: 'PUBLIC_KEY, PASSWORD, GSSAPI_WITH_MIC' }),
      ...timeouts('sftp:connection'),
      ...reconnection('sftp:connection'),
      ...pooling('sftp:connection'),
    ],
    'ftp:config': [
      field('workingDir', 'Working directory', 'ftp:connection@workingDir', { advanced: false }),
      // text, so that a property placeholder can be given
      field('passive', 'Passive', 'ftp:connection@passive', { advanced: false, help: 'true or false' }),
      field('transferMode', 'Transfer mode', 'ftp:connection@transferMode', { advanced: false, help: 'BINARY or ASCII' }),
      field('controlEncoding', 'Control encoding', 'ftp:connection@controlEncoding'),
      ...timeouts('ftp:connection'),
      ...reconnection('ftp:connection'),
      ...pooling('ftp:connection'),
    ],
  },
  globals: [globalMatcher('file', 'File'), globalMatcher('sftp', 'SFTP'), globalMatcher('ftp', 'FTP')],
}
