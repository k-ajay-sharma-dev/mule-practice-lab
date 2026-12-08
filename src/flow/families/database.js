// Database connector (Oracle, SQL Server) and its configuration.
// The shape of this object is in ./index.js.
import { parseXml } from '../xml-parse.js'

const UNITS = ['', 'MILLISECONDS', 'SECONDS', 'MINUTES', 'HOURS', 'DAYS']
const BOOLEAN = ['', 'true', 'false']
const select = (key, label, at, options, more) => ({ key, label, at, options, blank: '(default)', ...more })
const text = (key, label, at, more) => ({ key, label, at, ...more })

// ---------- operations ----------

const queryTimeout = [
  text('queryTimeout', 'Query timeout', '@queryTimeout'),
  select('queryTimeoutUnit', 'Query timeout unit', '@queryTimeoutUnit', UNITS),
]
const transaction = select('transactionalAction', 'Transactional action', '@transactionalAction', ['', 'JOIN_IF_POSSIBLE', 'ALWAYS_JOIN', 'NOT_SUPPORTED'], { advanced: true })
const fetching = [
  text('fetchSize', 'Fetch size (rows read per trip)', '@fetchSize'),
  text('maxRows', 'Max rows', '@maxRows'),
]
const autoKeys = select('autoGenerateKeys', 'Auto generate keys', '@autoGenerateKeys', BOOLEAN, { advanced: true })
const bulk = { key: 'bulkInputParameters', label: 'Input parameters (list of maps)', at: 'db:bulk-input-parameters', cdata: true }
// a list of elements, so a hook writes it: "ref=VARCHAR, fromTs=TIMESTAMP"
const parameterTypes = { key: 'parameterTypes', label: 'Parameter types (key=TYPE, ...)', help: 'One key=TYPE pair for each parameter, with commas between them, for example ref=VARCHAR.' }

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

const types = {
  write(xml, config) {
    const rows = String(config.parameterTypes ?? '').split(',').map((r) => r.trim()).filter(Boolean)
    if (!rows.length) return xml
    const element = parseXml(xml)[0]
    // after the SQL, as Studio writes it
    const sql = element.children.find((c) => c.name === 'db:sql')
    if (!sql) return xml
    const pad = /^[ \t]*/.exec(xml.slice(xml.lastIndexOf('\n', sql.start - 1) + 1))[0]
    const list = rows.map((row) => {
      const [key, type] = row.split('=').map((s) => s.trim())
      return `${pad}  <db:parameter-type key="${esc(key)}"${type ? ` type="${esc(type)}"` : ''}/>`
    })
    return `${xml.slice(0, sql.end)}\n${pad}<db:parameter-types>\n${list.join('\n')}\n${pad}</db:parameter-types>${xml.slice(sql.end)}`
  },
  read(element, config) {
    const list = element.children.find((c) => c.name === 'db:parameter-types')
    config.parameterTypes = (list?.children ?? []).map((p) => [p.attrs.key, p.attrs.type].filter(Boolean).join('=')).join(', ')
  },
}

const single = [...queryTimeout, parameterTypes, transaction]
const many = [bulk, ...queryTimeout, parameterTypes, transaction]

const fields = {
  'db-select': [...single],
  'db-query-single': [...fetching, ...single],
  'db-insert': [...single, autoKeys],
  'db-update': [...single, autoKeys],
  'db-delete': [...single],
  'db-stored-procedure': [...fetching, ...single, autoKeys],
  'db-bulk-insert': [...many, autoKeys],
  'db-bulk-update': [...many, autoKeys],
  'db-bulk-delete': [...many],
  'db-execute-script': [...queryTimeout, transaction],
  'db-execute-ddl': [...queryTimeout, transaction],
  'db-listener': [...fetching, ...queryTimeout, transaction],
}
const hooks = Object.fromEntries(Object.entries(fields).filter(([, list]) => list.includes(parameterTypes)).map(([type]) => [type, types]))

// ---------- Database Config ----------

// the connection element differs with the kind of connection, so each has its own set of fields
const CONNECTIONS = [
  ['mysql', 'db:my-sql-connection', ['MySQL']],
  ['oracle', 'db:oracle-connection', ['Oracle']],
  ['mssql', 'db:mssql-connection', ['SQL Server']],
  ['generic', 'db:generic-connection', ['PostgreSQL', 'Generic Connection']],
]

const connectionFields = (tag) => [
  ...(tag === 'db:oracle-connection' ? [text('serviceName', 'Service name', '@serviceName')] : []),
  text('connectionProperties', 'Connection properties (key=value; key=value)', 'db:connection-properties', { item: 'db:connection-property' }),
  select('transactionIsolation', 'Transaction isolation', '@transactionIsolation', ['', 'NOT_CONFIGURED', 'NONE', 'READ_COMMITTED', 'READ_UNCOMMITTED', 'REPEATABLE_READ', 'SERIALIZABLE']),
  select('failsDeployment', 'Reconnection: fails deployment', 'reconnection@failsDeployment', BOOLEAN),
  text('reconnectFrequency', 'Reconnection (standard): frequency (ms)', 'reconnection/reconnect@frequency'),
  text('reconnectCount', 'Reconnection (standard): reconnection attempts', 'reconnection/reconnect@count'),
  text('reconnectForever', 'Reconnection (forever): frequency (ms)', 'reconnection/reconnect-forever@frequency'),
  ...[
    ['maxPoolSize', 'Max pool size'],
    ['minPoolSize', 'Min pool size'],
    ['acquireIncrement', 'Acquire increment'],
    ['preparedStatementCacheSize', 'Prepared statement cache size'],
    ['maxWait', 'Max wait'],
    ['maxWaitUnit', 'Max wait unit', UNITS],
    ['maxIdleTime', 'Max idle time (seconds)'],
    ['testConnectionOnCheckout', 'Test connection on checkout', BOOLEAN],
  ].map(([key, label, options]) =>
    options ? select(key, `Pooling: ${label}`, `@${key}`, options) : text(key, `Pooling: ${label}`, `@${key}`),
  ).map((f) => ({ ...f, at: `db:pooling-profile${f.at}` })),
]

const config = CONNECTIONS.flatMap(([prefix, tag, kinds]) =>
  connectionFields(tag).map((f) => {
    const key = `${prefix}_${f.key}`
    return {
      ...f,
      key,
      at: f.at.startsWith('@') ? `${tag}${f.at}` : `${tag}/${f.at}`,
      // a value typed for a kind of connection that is no longer chosen is dropped, or it would add a second connection
      hide: (values) => {
        if (kinds.includes(values.kind)) return false
        values[key] = ''
        return true
      },
    }
  }),
)

export default {
  fields,
  hooks,
  globalFields: { 'db:config': config },
  globals: [],
}
