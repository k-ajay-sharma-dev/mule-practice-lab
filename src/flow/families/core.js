// Mule core and the modules: scheduler, logger, scopes, routers, error handlers, batch, Object Store, validation, JSON, XML, crypto.
// The shape of this object is in ./index.js.
const choose = (...options) => ({ options: ['', ...options], blank: '(default)' })
const FLAG = choose('true', 'false')
const TIME_UNIT = choose('NANOSECONDS', 'MICROSECONDS', 'MILLISECONDS', 'SECONDS', 'MINUTES', 'HOURS', 'DAYS')

// the settings of an Object Store, on its global element or on the private one inside another element (`at` its element)
const storeFields = (at = '') => [
  { key: 'persistent', label: 'Persistent', at: `${at}@persistent`, ...FLAG },
  { key: 'maxEntries', label: 'Max entries', at: `${at}@maxEntries` },
  { key: 'entryTtl', label: 'Entry TTL', at: `${at}@entryTtl` },
  { key: 'entryTtlUnit', label: 'Entry TTL Unit', at: `${at}@entryTtlUnit`, ...TIME_UNIT },
  { key: 'expirationInterval', label: 'Expiration interval', at: `${at}@expirationInterval` },
  { key: 'expirationIntervalUnit', label: 'Expiration interval unit', at: `${at}@expirationIntervalUnit`, ...TIME_UNIT },
]

const attr = (key, label, more = {}) => ({ key, label, at: `@${key}`, ...more })
const HANDLER = [attr('enableNotifications', 'Enable notifications', FLAG), attr('logException', 'Log exception', FLAG)]

const ZIP = 'compression:extractor/compression:zip-extractor'
const child = (element, name) => element.children.find((c) => c.name === name)

export default {
  fields: {
    scheduler: [
      attr('disallowConcurrentExecution', 'Disallow concurrent execution', FLAG),
      { key: 'startDelay', label: 'Start delay', at: 'scheduling-strategy/fixed-frequency@startDelay', show: (c) => c.strategy !== 'cron' },
      { key: 'timeZone', label: 'Time zone', at: 'scheduling-strategy/cron@timeZone', show: (c) => c.strategy === 'cron' },
    ],
    logger: [attr('category', 'Category')],
    try: [attr('transactionType', 'Transaction type', choose('LOCAL', 'XA'))],
    foreach: [attr('counterVariableName', 'Counter Variable Name'), attr('rootMessageVariableName', 'Root Message Variable Name')],
    'parallel-foreach': [attr('target', 'Target Variable')],
    'batch-job': [
      attr('maxConcurrency', 'Max Concurrency'),
      attr('jobInstanceId', 'Job Instance Id'),
      attr('schedulingStrategy', 'Scheduling Strategy', choose('ORDERED_SEQUENTIAL', 'ROUND_ROBIN')),
    ],
    idempotent: storeFields('os:private-object-store').map((f) => ({ ...f, label: `Private object store: ${f.label}`, advanced: true })),
    'os-store': [attr('failIfPresent', 'Fail if present', FLAG), attr('failOnNullValue', 'Fail on null value', FLAG)],
    'os-retrieve': [attr('target', 'Target Variable')],
    'on-error-continue': HANDLER,
    'on-error-propagate': HANDLER,
  },

  components: {
    'scripting-execute': {
      label: 'Scripting Execute',
      group: 'core',
      kind: 'processor',
      element: 'scripting:execute',
      fields: [
        attr('engine', 'Engine', choose('groovy', 'nashorn', 'jython', 'jruby')),
        { key: 'code', label: 'Code', at: 'scripting:code', cdata: true },
        { key: 'parameters', label: 'Parameters', at: 'scripting:parameters', cdata: true },
        attr('target', 'Target Variable'),
      ],
      summary: (c) => c.engine,
    },
    'cache-invalidate-key': {
      label: 'Invalidate Key',
      group: 'core',
      kind: 'processor',
      element: 'ee:invalidate-key',
      fields: [attr('cachingStrategy-ref', 'Caching strategy'), attr('key', 'Key')],
      summary: (c) => c.key,
    },
    'cache-invalidate': {
      label: 'Invalidate Cache',
      group: 'core',
      kind: 'processor',
      element: 'ee:invalidate-cache',
      fields: [attr('cachingStrategy-ref', 'Caching strategy')],
      summary: (c) => c['cachingStrategy-ref'],
    },
    'compression-extract': {
      label: 'Compression Extract',
      group: 'modules',
      kind: 'processor',
      element: 'compression:extract',
      fields: [
        { key: 'compressed', label: 'Compressed', at: 'compression:compressed' },
        // an empty element, so it has no place for a value: see the hooks
        { key: 'extractor', label: 'Extractor', ...choose('zip-extractor') },
      ],
      summary: (c) => c.compressed,
    },
  },

  hooks: {
    'compression-extract': {
      write: (xml, config) => {
        if (!config.extractor) return xml
        const pad = /^[ \t]*/.exec(xml)[0]
        const lines = xml.endsWith('/>') ? [`${xml.slice(0, -2)}>`, `${pad}</compression:extract>`] : xml.split('\n')
        const [outer, inner] = ZIP.split('/')
        lines.splice(-1, 0, `${pad}  <${outer}>`, `${pad}    <${inner}/>`, `${pad}  </${outer}>`)
        return lines.join('\n')
      },
      read: (element, config) => {
        const [outer, inner] = ZIP.split('/')
        const found = child(element, outer)
        config.extractor = found && child(found, inner) ? 'zip-extractor' : ''
      },
    },
    // a file without a Default route, an On Complete phase or a block size does not get one from a change elsewhere
    choice: {
      write: (xml, config) => (config.noOtherwise ? xml.replace(/\n[ \t]*<otherwise\/>/, '') : xml),
      read: (element, config) => {
        if (!child(element, 'otherwise')) config.noOtherwise = true
      },
    },
    'batch-job': {
      write: (xml, config) => (config.noOnComplete ? xml.replace(/\n[ \t]*<batch:on-complete\/>/, '') : xml),
      read: (element, config) => {
        if (!child(element, 'batch:on-complete')) config.noOnComplete = true
        if (element.attrs.blockSize === undefined) config.blockSize = ''
      },
    },
  },

  globalFields: {
    'secure-properties:config': [
      { key: 'algorithm', label: 'Algorithm', at: 'secure-properties:encrypt@algorithm', ...choose('AES', 'Blowfish', 'DES', 'DESede', 'RC2', 'RCA') },
      { key: 'mode', label: 'Mode', at: 'secure-properties:encrypt@mode', ...choose('CBC', 'CFB', 'ECB', 'OFB') },
      { key: 'useRandomIVs', label: 'Use random IVs', at: 'secure-properties:encrypt@useRandomIVs', ...FLAG },
    ],
  },

  globals: [
    { element: 'os:object-store', label: 'Object store', module: 'ObjectStore', name: 'Object_store', fields: storeFields() },
    {
      element: 'ee:object-store-caching-strategy',
      label: 'Caching Strategy',
      name: 'Caching_Strategy',
      fields: [
        attr('keyGenerationExpression', 'Key Generation Expression'),
        ...storeFields('os:private-object-store'),
      ],
    },
  ],
}
