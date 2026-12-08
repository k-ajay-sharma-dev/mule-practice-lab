// The global element types of the "Choose Global Type" dialog: the fields of each, the Mule 4 XML it writes, and how to
// read the values back from an existing element (for Edit). Pure data and functions. More fields and more types come from
// the connector families (flow/families).
import { FAMILIES } from '../../flow/families/index.js'
import { extraOf, withExtra } from '../../flow/keep.js'
import { parseXml } from '../../flow/xml-parse.js'
import { putAt, readAt } from '../../flow/xml-put.js'

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
const attr = (n, v) => (v === undefined || v === null || v === '' ? '' : ` ${n}="${esc(v)}"`)
const docName = (v, label) => attr('doc:name', v._docName || label)
const childOf = (el, name) => el.children.find((c) => c.name === name)
// the connection element of a configuration: the usual one, or the kind this one has
const connectionOf = (el, usual) => childOf(el, usual) ?? el.children.find((c) => /[-:]connection$/.test(c.name))
const readAttrs = (el, keys) => Object.fromEntries(keys.map((k) => [k, el.attrs[k] ?? '']))

const nameField = (def = '') => ({ key: 'name', label: 'Name', required: true, def })
const PROTOCOLS = ['HTTP', 'HTTPS']
// prefixes that xml-tools does not declare on <mule>: the element carries its own xmlns
const inlineNs = (xml, prefix) => xml.replace(new RegExp(`^<${prefix}:[\\w-]+`), (m) => `${m} xmlns:${prefix}="http://www.mulesoft.org/schema/mule/${prefix}"`)

// a config with one connection child: <p:x-config name ...><p:x-connection .../></p:x-config>
function connectionType({ id, label, path, element, connection, cfg = [], con = [], fields, ns = '', test }) {
  return {
    id,
    label,
    path,
    element,
    fields,
    test,
    build: (v) => {
      const inner = con.map((k) => attr(k, v[k])).join('')
      const outer = cfg.map((k) => attr(k, v[k])).join('')
      const xml = `<${element}${attr('name', v.name)}${outer}${docName(v, label)}>\n    <${connection}${inner} />\n</${element}>`
      return ns ? inlineNs(xml, ns) : xml
    },
    at: (key, el) => (con.includes(key) ? `${connectionOf(el, connection)?.name ?? connection}@${key}` : `@${key}`),
    read: (el) => {
      const c = connectionOf(el, connection)
      return { name: el.attrs.name ?? '', _docName: el.attrs['doc:name'], ...readAttrs(el, cfg), ...readAttrs(c ?? { attrs: {} }, con) }
    },
  }
}

const DB_KINDS = {
  MySQL: { tag: 'db:my-sql-connection', db: 'database', port: '3306' },
  Oracle: { tag: 'db:oracle-connection', db: 'instance', port: '1521' },
  'SQL Server': { tag: 'db:mssql-connection', db: 'databaseName', port: '1433' },
  PostgreSQL: { tag: 'db:generic-connection', port: '5432', jdbc: 'postgresql', driver: 'org.postgresql.Driver' },
  'Generic Connection': { tag: 'db:generic-connection' },
}
const dbKindOf = (el) => {
  const c = el.children.find((x) => x.name === 'db:generic-connection')
  if (c && /^jdbc:postgresql:/.test(c.attrs.url ?? '')) return ['PostgreSQL', DB_KINDS.PostgreSQL]
  return Object.entries(DB_KINDS).find(([n, k]) => n !== 'PostgreSQL' && el.children.some((x) => x.name === k.tag))
}

const database = {
  id: 'db:config',
  label: 'Database Config',
  path: ['Connector Configuration', 'Database'],
  element: 'db:config',
  fields: [
    nameField('Database_Config'),
    { key: 'kind', label: 'Connection', options: Object.keys(DB_KINDS), def: 'MySQL' },
    { key: 'host', label: 'Host', required: true, def: 'localhost', hide: (v) => v.kind === 'Generic Connection' },
    { key: 'port', label: 'Port', def: '3306', hide: (v) => v.kind === 'Generic Connection' },
    { key: 'dbName', label: 'Database / Instance', def: 'brightmart', hide: (v) => v.kind === 'Generic Connection' },
    { key: 'url', label: 'URL', required: true, def: 'jdbc:sqlserver://localhost:1433;databaseName=brightmart', hide: (v) => v.kind !== 'Generic Connection' },
    { key: 'driverClassName', label: 'Driver class name', def: 'com.microsoft.sqlserver.jdbc.SQLServerDriver', hide: (v) => v.kind !== 'Generic Connection' },
    { key: 'user', label: 'User' },
    { key: 'password', label: 'Password', secret: true },
  ],
  // when the connection kind changes, move the port from the old default to the new one
  onChange: (prev, next) =>
    prev.kind !== next.kind && (prev.port === (DB_KINDS[prev.kind]?.port ?? '') || prev.port === '') ? { ...next, port: DB_KINDS[next.kind]?.port ?? '' } : next,
  test: (v) => (v.kind === 'Generic Connection' ? String(v.url ?? '').trim() : String(v.host ?? '').trim()),
  // another kind of connection, or the URL of PostgreSQL, is written again
  at: (key, el, v) => {
    if (key === 'name') return '@name'
    const [kind, k] = dbKindOf(el) ?? []
    if (!k || key === 'kind' || v.kind !== kind || (kind === 'PostgreSQL' && ['host', 'port', 'dbName'].includes(key))) return null
    return `${k.tag}@${key === 'dbName' ? k.db : key}`
  },
  build: (v) => {
    const k = DB_KINDS[v.kind] ?? DB_KINDS.MySQL
    const inner =
      v.kind === 'PostgreSQL'
        ? `${attr('url', `jdbc:postgresql://${v.host}:${v.port}/${v.dbName}`)}${attr('driverClassName', k.driver)}${attr('user', v.user)}${attr('password', v.password)}`
        : v.kind === 'Generic Connection'
        ? `${attr('url', v.url)}${attr('driverClassName', v.driverClassName)}${attr('user', v.user)}${attr('password', v.password)}`
        : `${attr('host', v.host)}${attr('port', v.port)}${attr('user', v.user)}${attr('password', v.password)}${attr(k.db, v.dbName)}`
    return `<db:config${attr('name', v.name)}${docName(v, 'Database Config')}>\n    <${k.tag}${inner} />\n</db:config>`
  },
  read: (el) => {
    const [kind, k] = dbKindOf(el) ?? ['MySQL', DB_KINDS.MySQL]
    const a = { ...(childOf(el, k.tag) ?? { attrs: {} }).attrs }
    if (kind === 'PostgreSQL') {
      const m = /^jdbc:postgresql:\/\/([^:/]*):?(\d*)\/(.*)$/.exec(a.url ?? '')
      if (m) Object.assign(a, { host: m[1], port: m[2], [k.db ?? 'dbName']: m[3] })
    }
    return {
      name: el.attrs.name ?? '',
      _docName: el.attrs['doc:name'],
      kind,
      host: a.host ?? '',
      port: a.port ?? '',
      dbName: kind === 'PostgreSQL' ? (a.dbName ?? '') : (a[k.db] ?? ''),
      url: kind === 'PostgreSQL' ? '' : (a.url ?? ''),
      driverClassName: a.driverClassName ?? '',
      user: a.user ?? '',
      password: a.password ?? '',
    }
  },
}

const vm = {
  id: 'vm:config',
  label: 'VM Config',
  path: ['Connector Configuration', 'VM'],
  element: 'vm:config',
  fields: [nameField('VM_Config'), { key: 'queue', label: 'Queue name', required: true, def: 'orders' }],
  at: (key) => (key === 'queue' ? 'vm:queues/vm:queue@queueName' : '@name'),
  build: (v) =>
    `<vm:config${attr('name', v.name)}${docName(v, 'VM Config')}>\n    <vm:queues>\n        <vm:queue${attr('queueName', v.queue)} />\n    </vm:queues>\n</vm:config>`,
  read: (el) => ({
    name: el.attrs.name ?? '',
    _docName: el.attrs['doc:name'],
    queue: childOf(childOf(el, 'vm:queues') ?? { children: [] }, 'vm:queue')?.attrs.queueName ?? '',
  }),
}

const jms = {
  id: 'jms:config',
  label: 'JMS Config',
  path: ['Connector Configuration', 'JMS'],
  element: 'jms:config',
  fields: [nameField('JMS_Config'), { key: 'brokerUrl', label: 'Broker URL', required: true, def: 'tcp://localhost:61616' }],
  at: (key) => (key === 'brokerUrl' ? 'jms:active-mq-connection/jms:factory-configuration@brokerUrl' : '@name'),
  build: (v) =>
    `<jms:config${attr('name', v.name)}${docName(v, 'JMS Config')}>\n    <jms:active-mq-connection>\n        <jms:factory-configuration${attr('brokerUrl', v.brokerUrl)} />\n    </jms:active-mq-connection>\n</jms:config>`,
  read: (el) => ({
    name: el.attrs.name ?? '',
    _docName: el.attrs['doc:name'],
    brokerUrl: childOf(childOf(el, 'jms:active-mq-connection') ?? { children: [] }, 'jms:factory-configuration')?.attrs.brokerUrl ?? '',
  }),
}

const simple = ({ id, label, path = ['Global Configurations'], element, fields, tag = label }) => ({
  id,
  label,
  path,
  element,
  fields,
  at: (key) => `@${key}`,
  build: (v) => `<${element}${fields.map((f) => attr(f.key, v[f.key])).join('')}${docName(v, tag)} />`,
  read: (el) => ({ ...readAttrs(el, fields.map((f) => f.key)), _docName: el.attrs['doc:name'] }),
})

export const GLOBAL_TYPES = [
  simple({
    id: 'configuration-properties',
    label: 'Configuration properties',
    element: 'configuration-properties',
    fields: [{ key: 'file', label: 'File', required: true, def: 'config.yaml' }],
  }),
  simple({
    id: 'secure-properties:config',
    label: 'Secure Properties Config',
    element: 'secure-properties:config',
    fields: [
      nameField('Secure_Properties_Config'),
      { key: 'file', label: 'File', required: true, def: 'secure-config.yaml' },
      { key: 'key', label: 'Key', required: true },
    ],
  }),
  simple({
    id: 'api-gateway:autodiscovery',
    label: 'API Autodiscovery',
    element: 'api-gateway:autodiscovery',
    fields: [
      { key: 'apiId', label: 'API ID', required: true, def: '${api.id}' },
      { key: 'flowRef', label: 'Flow Name', required: true, choice: 'flows' },
    ],
  }),
  simple({
    id: 'apikit:config',
    label: 'APIkit Router config',
    element: 'apikit:config',
    fields: [
      nameField('api-config'),
      { key: 'api', label: 'API', required: true },
      { key: 'outboundHeadersMapName', label: 'Outbound headers map name', def: 'outboundHeaders' },
      { key: 'httpStatusVarName', label: 'HTTP status variable name', def: 'httpStatus' },
    ],
  }),
  simple({
    id: 'global-property',
    label: 'Global Property',
    element: 'global-property',
    fields: [nameField(), { key: 'value', label: 'Value' }],
  }),
  {
    id: 'error-handler',
    label: 'Global Error Handler',
    path: ['Global Configurations'],
    element: 'error-handler',
    fields: [nameField('globalErrorHandler')],
    at: () => '@name',
    build: (v) => `<error-handler${attr('name', v.name)}${docName(v, 'Global Error Handler')}>\n    <on-error-propagate type="ANY" />\n</error-handler>`,
    read: (el) => ({ name: el.attrs.name ?? '', _docName: el.attrs['doc:name'] }),
  },
  simple({
    id: 'configuration',
    label: 'Configuration',
    element: 'configuration',
    fields: [{ key: 'defaultErrorHandler-ref', label: 'Default error handler', required: true, def: 'globalErrorHandler' }],
  }),
  connectionType({
    id: 'http:listener-config',
    label: 'HTTP Listener config',
    path: ['Connector Configuration', 'HTTP'],
    element: 'http:listener-config',
    connection: 'http:listener-connection',
    cfg: ['basePath'],
    con: ['host', 'port', 'protocol'],
    fields: [
      nameField('HTTP_Listener_config'),
      { key: 'host', label: 'Host', required: true, def: '0.0.0.0' },
      { key: 'port', label: 'Port', required: true, def: '8081' },
      { key: 'protocol', label: 'Protocol', options: PROTOCOLS, def: 'HTTP' },
      { key: 'basePath', label: 'Base path' },
    ],
  }),
  connectionType({
    id: 'http:request-config',
    label: 'HTTP Request configuration',
    path: ['Connector Configuration', 'HTTP'],
    element: 'http:request-config',
    connection: 'http:request-connection',
    test: (v) => String(v.host ?? '').trim(),
    cfg: ['basePath'],
    con: ['host', 'port', 'protocol'],
    fields: [
      nameField('HTTP_Request_configuration'),
      { key: 'host', label: 'Host', required: true, def: 'localhost' },
      { key: 'port', label: 'Port', def: '80' },
      { key: 'protocol', label: 'Protocol', options: PROTOCOLS, def: 'HTTP' },
      { key: 'basePath', label: 'Base path' },
    ],
  }),
  database,
  connectionType({
    id: 'file:config',
    label: 'File Config',
    path: ['Connector Configuration', 'File'],
    element: 'file:config',
    connection: 'file:connection',
    con: ['workingDir'],
    fields: [nameField('File_Config'), { key: 'workingDir', label: 'Working directory', def: '${app.home}/data' }],
  }),
  connectionType({
    id: 'sftp:config',
    label: 'SFTP Config',
    path: ['Connector Configuration', 'SFTP'],
    element: 'sftp:config',
    connection: 'sftp:connection',
    test: (v) => String(v.host ?? '').trim(),
    con: ['host', 'port', 'username', 'password', 'workingDir'],
    fields: [
      nameField('SFTP_Config'),
      { key: 'host', label: 'Host', required: true, def: 'localhost' },
      { key: 'port', label: 'Port', def: '22' },
      { key: 'username', label: 'Username' },
      { key: 'password', label: 'Password', secret: true },
      { key: 'workingDir', label: 'Working directory', def: '/inbound' },
    ],
  }),
  vm,
  jms,
  connectionType({
    id: 'salesforce:sfdc-config',
    label: 'Salesforce Config',
    path: ['Connector Configuration', 'Salesforce'],
    element: 'salesforce:sfdc-config',
    connection: 'salesforce:basic-connection',
    ns: 'salesforce',
    con: ['username', 'password', 'securityToken'],
    test: (v) => String(v.username ?? '').trim(),
    fields: [
      nameField('Salesforce_Config'),
      { key: 'username', label: 'Username', required: true },
      { key: 'password', label: 'Password', secret: true },
      { key: 'securityToken', label: 'Security token', secret: true },
    ],
  }),
  connectionType({
    id: 'anypoint-mq:config',
    label: 'Anypoint MQ Config',
    path: ['Connector Configuration', 'Anypoint MQ'],
    element: 'anypoint-mq:config',
    connection: 'anypoint-mq:connection',
    ns: 'anypoint-mq',
    con: ['url', 'clientId', 'clientSecret'],
    test: (v) => String(v.url ?? '').trim(),
    fields: [
      nameField('Anypoint_MQ_Config'),
      { key: 'url', label: 'Broker URL', required: true, def: 'https://mq-us-east-1.anypoint.mulesoft.com/api/v1' },
      { key: 'clientId', label: 'Client app ID' },
      { key: 'clientSecret', label: 'Client secret', secret: true },
    ],
  }),
  connectionType({
    id: 'kafka:consumer-config',
    label: 'Kafka Consumer config',
    path: ['Connector Configuration', 'Apache Kafka'],
    element: 'kafka:consumer-config',
    connection: 'kafka:consumer-plaintext-connection',
    ns: 'kafka',
    con: ['bootstrapServers'],
    test: (v) => String(v.bootstrapServers ?? '').trim(),
    fields: [nameField('Apache_Kafka_Consumer_configuration'), { key: 'bootstrapServers', label: 'Bootstrap servers', required: true, def: 'localhost:9092' }],
  }),
  connectionType({
    id: 'kafka:producer-config',
    label: 'Kafka Producer config',
    path: ['Connector Configuration', 'Apache Kafka'],
    element: 'kafka:producer-config',
    connection: 'kafka:producer-plaintext-connection',
    ns: 'kafka',
    con: ['bootstrapServers'],
    test: (v) => String(v.bootstrapServers ?? '').trim(),
    fields: [nameField('Apache_Kafka_Producer_configuration'), { key: 'bootstrapServers', label: 'Bootstrap servers', required: true, def: 'localhost:9092' }],
  }),
  {
    id: 'tls:context',
    label: 'TLS Context',
    path: ['Global Configurations'],
    element: 'tls:context',
    fields: [
      nameField('TLS_Context'),
      { key: 'trustPath', label: 'Trust store path', def: 'truststore.jks' },
      { key: 'trustPassword', label: 'Trust store password', secret: true },
      { key: 'keyPath', label: 'Key store path' },
      { key: 'keyPassword', label: 'Key password', secret: true },
      { key: 'storePassword', label: 'Key store password', secret: true },
    ],
    at: (key) => ({ name: '@name', trustPath: 'tls:trust-store@path', trustPassword: 'tls:trust-store@password', keyPath: 'tls:key-store@path', keyPassword: 'tls:key-store@keyPassword', storePassword: 'tls:key-store@password' })[key],
    build: (v) => {
      const trust = v.trustPath ? `\n    <tls:trust-store${attr('path', v.trustPath)}${attr('password', v.trustPassword)} />` : ''
      const key = v.keyPath ? `\n    <tls:key-store${attr('path', v.keyPath)}${attr('keyPassword', v.keyPassword)}${attr('password', v.storePassword)} />` : ''
      return inlineNs(`<tls:context${attr('name', v.name)}${docName(v, 'TLS Context')}>${trust}${key}\n</tls:context>`, 'tls')
    },
    read: (el) => {
      const t = childOf(el, 'tls:trust-store')?.attrs ?? {}
      const k = childOf(el, 'tls:key-store')?.attrs ?? {}
      return { name: el.attrs.name ?? '', _docName: el.attrs['doc:name'], trustPath: t.path ?? '', trustPassword: t.password ?? '', keyPath: k.path ?? '', keyPassword: k.keyPassword ?? '', storePassword: k.password ?? '' }
    },
  },
  connectionType({
    id: 'email:smtp-config',
    label: 'SMTP',
    path: ['Connector Configuration', 'Email'],
    element: 'email:smtp-config',
    connection: 'email:smtp-connection',
    test: (v) => String(v.host ?? '').trim(),
    con: ['host', 'port', 'user', 'password'],
    fields: [
      nameField('Email_SMTP'),
      { key: 'host', label: 'Host', required: true, def: 'smtp.brightmart.test' },
      { key: 'port', label: 'Port', required: true, def: '587' },
      { key: 'user', label: 'User' },
      { key: 'password', label: 'Password', secret: true },
    ],
  }),
  connectionType({
    id: 'email:imap-config',
    label: 'IMAP',
    path: ['Connector Configuration', 'Email'],
    element: 'email:imap-config',
    connection: 'email:imap-connection',
    test: (v) => String(v.host ?? '').trim(),
    con: ['host', 'port', 'user', 'password'],
    fields: [
      nameField('Email_IMAP'),
      { key: 'host', label: 'Host', required: true, def: 'imap.brightmart.test' },
      { key: 'port', label: 'Port', required: true, def: '993' },
      { key: 'user', label: 'User' },
      { key: 'password', label: 'Password', secret: true },
    ],
  }),
]

// the connectors that had no form: the element, its connection child and the settings of the connection
const more = (id, label, module, connection, keys, name) => {
  const prefix = id.split(':')[0]
  return connectionType({
    id,
    label,
    path: ['Connector Configuration', module],
    element: id,
    connection: `${prefix}:${connection}`,
    ns: prefix,
    con: keys.map((k) => k[0]),
    test: (v) => String(v[keys[0][0]] ?? '').trim(),
    fields: [nameField(name), ...keys.map(([key, text, def = '', secret], i) => ({ key, label: text, def, secret, required: i === 0 }))],
  })
}
const login = (host, port) => [['host', 'Host', host], ['port', 'Port', port], ['username', 'Username'], ['password', 'Password', '', true]]

GLOBAL_TYPES.push(
  more('ftp:config', 'FTP Config', 'FTP', 'connection', login('localhost', '21'), 'FTP_Config'),
  more('email:pop3-config', 'POP3', 'Email', 'pop3-connection', login('pop3.brightmart.test', '995'), 'Email_POP3'),
  more('s3:config', 'Amazon S3 Configuration', 'Amazon S3', 'connection', [['accessKey', 'Access key'], ['secretKey', 'Secret key', '', true], ['region', 'Region', 'us-east-1']], 'Amazon_S3_Configuration'),
  more('sqs:config', 'Amazon SQS Configuration', 'Amazon SQS', 'basic-connection', [['accessKey', 'Access key'], ['secretKey', 'Secret key', '', true], ['region', 'Region', 'us-east-1']], 'Amazon_SQS_Configuration'),
  simple({ id: 'xml-module:config', label: 'XML Config', path: ['Connector Configuration', 'XML'], element: 'xml-module:config', fields: [nameField('XML_Config')] }),
  more('azure-storage:config','Azure Blob Storage Config', 'Azure Blob Storage', 'shared-key-connection', [['accountName', 'Account name'], ['accountKey', 'Account key', '', true]], 'Azure_Blob_Storage_Config'),
  more('sap:sap-config', 'SAP Config', 'SAP', 'simple-connection-provider-connection', [['applicationServerHost', 'Application server host'], ['username', 'Username'], ['password', 'Password', '', true], ['client', 'Client', '100']], 'SAP_Config'),
  more('workday:config', 'Workday Config', 'Workday', 'basic-authentication-connection', [['hostName', 'Host name'], ['tenantName', 'Tenant'], ['username', 'Username'], ['password', 'Password', '', true]], 'Workday_Config'),
  more('wsc:config', 'Web Service Consumer Config', 'Web Service Consumer', 'connection', [['wsdlLocation', 'WSDL location'], ['service', 'Service'], ['port', 'Port']], 'Web_Service_Consumer_Config'),
)

// ---------- the families ----------

const placed = (xml, fields, v) => fields.reduce((out, f) => (v[f.key] ? putAt(out, f.at, v[f.key], f) : out), xml)
const readAll = (el, fields) => Object.fromEntries(fields.map((f) => [f.key, readAt(el, f.at)]))
const familyForm = (f) => ({ def: '', ...f })

// a type a family declares: its element with each value in its place
function declared({ element, label, module, name, fields }) {
  const named = name === undefined ? [] : [{ ...nameField(name), at: '@name' }]
  const all = [...named, ...fields.map(familyForm)]
  const prefix = element.includes(':') ? element.split(':')[0] : ''
  return {
    id: element,
    label,
    path: module ? ['Connector Configuration', module] : ['Global Configurations'],
    element,
    fields: all,
    build: (v) => {
      const xml = placed(`<${element}${docName(v, label)}/>`, all, v)
      return prefix ? inlineNs(xml, prefix) : xml
    },
    read: (el) => ({ ...readAll(el, all), _docName: el.attrs['doc:name'] }),
  }
}

for (const family of FAMILIES) {
  GLOBAL_TYPES.push(...(family.globals ?? []).map(declared))
  for (const [element, fields] of Object.entries(family.globalFields ?? {})) {
    const type = GLOBAL_TYPES.find((g) => g.element === element)
    if (!type) throw new Error(`A family has fields for an unknown global type: ${element}`)
    const { build, read } = type
    const more = fields.map(familyForm)
    type.fields = [...type.fields, ...more]
    type.build = (v) => placed(build(v), more, v)
    type.read = (el) => ({ ...read(el), ...readAll(el, more) })
  }
}

// The XML of an existing global element after its form: only the settings that changed are written into `raw`, so what the
// form does not hold stays as typed.
export function editGlobal(type, raw, values) {
  const el = parseXml(raw)[0]
  const was = type.read(el)
  const text = (v) => String(v ?? '').trim()
  const changed = type.fields.filter((f) => text(values[f.key]) !== text(was[f.key]))
  const places = changed.map((f) => f.at ?? type.at?.(f.key, el, values))
  if (places.every(Boolean)) return changed.reduce((out, f, i) => putAt(out, places[i], text(values[f.key]), f), raw)
  // a change that makes it another element (the kind of connection): written again, with what the form does not hold
  return withExtra(type.build(values), extraOf(raw, el, parseXml(type.build(was))[0]), 0)
}

// the global type that configures an element of a flow, such as db:select or email:send
export function typeForElement(element) {
  const [prefix, op = ''] = String(element).split(':')
  const id = {
    http: op === 'listener' ? 'http:listener-config' : 'http:request-config',
    db: 'db:config',
    salesforce: 'salesforce:sfdc-config',
    kafka: /publish|producer/.test(op) ? 'kafka:producer-config' : 'kafka:consumer-config',
    email: /send/.test(op) ? 'email:smtp-config' : /pop3/.test(op) ? 'email:pop3-config' : 'email:imap-config',
    sap: 'sap:sap-config',
    apikit: 'apikit:config',
  }[prefix] ?? `${prefix}:config`
  return GLOBAL_TYPES.find((g) => g.id === id) ?? null
}

export const typeOfElement = (el) => GLOBAL_TYPES.find((t) => t.element === el?.name) ?? null
export const prefixOf = (element) => (element.includes(':') ? element.split(':')[0] : null)
export const defaultsOf = (type) => Object.fromEntries(type.fields.map((f) => [f.key, f.def ?? (f.options ? f.options[0] : '')]))

// The groups for the tree: [{ label, children: [type | { label, children }] }]
export function typeTree(types = GLOBAL_TYPES) {
  const root = []
  for (const t of types) {
    let level = root
    for (const part of t.path) {
      let g = level.find((n) => n.label === part && n.children)
      if (!g) {
        g = { label: part, children: [] }
        level.push(g)
      }
      level = g.children
    }
    level.push(t)
  }
  return root
}
