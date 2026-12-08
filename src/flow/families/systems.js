// Email, Salesforce, SAP, Workday, ServiceNow and the other business systems.
// The shape of this object is in ./index.js. The connection kinds (IMAPS, SMTPS, Salesforce OAuth JWT) and the settings of
// those connections are in editor/global-types.js.
import { parseXml } from '../xml-parse.js'
import { putAt } from '../xml-put.js'

const choice = (key, label, at, options, more = {}) => ({ key, label, at, options: ['', ...options], blank: '(default)', advanced: true, ...more })
const field = (key, label, at, more = {}) => ({ key, label, at, advanced: true, ...more })
const BOOLEAN = ['true', 'false']
const UNITS = ['MILLISECONDS', 'SECONDS', 'MINUTES', 'HOURS', 'DAYS']
const target = [field('target', 'Target Variable', '@target'), field('targetValue', 'Target Value', '@targetValue')]
const records = field('records', 'Records', 'salesforce:records', { cdata: true, advanced: false })
const parameters = field('parameters', 'Parameters', 'salesforce:parameters', { cdata: true, advanced: false })

// the Content Type of an email body can name a charset: "text/html; charset=UTF-8"
const charset = {
  write(xml, config) {
    if (!config.charset) return xml
    const type = parseXml(xml)[0].children.find((c) => c.name === 'email:body')?.attrs.contentType
    return type ? putAt(xml, 'email:body@contentType', `${type.split(';')[0]}; charset=${config.charset}`) : xml
  },
  // both are read here: the importer cannot tell which of the two the one attribute belongs to
  read(element, config) {
    const [type, rest = ''] = (element.children.find((c) => c.name === 'email:body')?.attrs.contentType ?? '').split(';')
    if (type) config.contentType = type.trim()
    config.charset = /charset=(.*)/.exec(rest)?.[1].trim() ?? ''
  },
}

const operation = (label, element, configRef, fields, more = {}) => ({ label, group: 'enterprise', kind: 'processor', element, configRef, fields, ...more })
const jobId = field('jobId', 'Job info id', '@id', { advanced: false })

const connection = (c, host, port) => [field('host', 'Host', `${c}@host`, { advanced: false, def: host }), field('port', 'Port', `${c}@port`, { advanced: false, def: port })]
const retry = (c) => [
  field('reconnectFrequency', 'Reconnection (standard): frequency (ms)', `${c}/reconnection/reconnect@frequency`),
  field('reconnectCount', 'Reconnection (standard): reconnection attempts', `${c}/reconnection/reconnect@count`),
  field('foreverFrequency', 'Reconnection (forever): frequency (ms)', `${c}/reconnection/reconnect-forever@frequency`),
]
const stores = (c) => [
  field('tlsContext', 'TLS Configuration (global TLS Context)', `${c}@tlsContext`),
  field('tlsKeyPath', 'Key store: path', `${c}/tls:context/tls:key-store@path`),
  field('tlsKeyPassword', 'Key store: key password', `${c}/tls:context/tls:key-store@keyPassword`, { secret: true }),
  field('tlsStorePassword', 'Key store: password', `${c}/tls:context/tls:key-store@password`, { secret: true }),
  field('tlsTrustPath', 'Trust store: path', `${c}/tls:context/tls:trust-store@path`),
  field('tlsTrustPassword', 'Trust store: password', `${c}/tls:context/tls:trust-store@password`, { secret: true }),
]
const OUTLOOK = 'outlook365:oauth-client-credentials-connection/outlook365:oauth-client-credentials'

export default {
  components: {
    'sf-subscribe-channel': {
      label: 'Salesforce Subscribe Channel Listener',
      group: 'sources',
      kind: 'source',
      element: 'salesforce:subscribe-channel-listener',
      configRef: 'Salesforce_Config',
      fields: [
        field('streamingChannel', 'Streaming channel', '@streamingChannel', { advanced: false }),
        choice('replayOption', 'Replay option', '@replayOption', ['ONLY_NEW', 'ALL', 'FROM_REPLAY_ID', 'FROM_LAST_REPLAY_ID'], { advanced: false }),
        field('replayId', 'Replay ID', '@replayId'),
      ],
    },
    'sf-get-job-info-v2': operation('Salesforce Get Job Info Bulk Api V2', 'salesforce:get-job-info-bulk-api-v2', 'Salesforce_Config', [jobId, ...target]),
    'sf-upload-job-data-v2': operation('Salesforce Upload Job Data Bulk Api V2', 'salesforce:upload-job-data-bulk-api-v2', 'Salesforce_Config', [
      jobId,
      field('content', 'Content', 'salesforce:content', { cdata: true, advanced: false }),
    ]),
    'sf-upload-job-complete-v2': operation('Salesforce Upload Job Complete Bulk Api V2', 'salesforce:upload-job-complete-bulk-api-v2', 'Salesforce_Config', [jobId, ...target]),
    'outlook365-send': operation('Outlook 365 Send Message', 'outlook365:send-message', 'Outlook_365_Config', [
      field('message', 'Message', 'outlook365:message', { cdata: true, advanced: false }),
      ...target,
    ], { group: 'connectors' }),
    'mllp-listener': { label: 'MLLP Listener', group: 'sources', kind: 'source', element: 'mllp:mllp-listener', configRef: 'MLLP_Listener_Config', fields: [] },
    'mllp-send': operation('MLLP Send', 'mllp:send', 'LIS_Sender_Config', [...target], { group: 'connectors' }),
    'hl7-read': operation('HL7 Read', 'hl7:read', 'HL7_EDI_Config', [...target], { group: 'connectors' }),
    'java-invoke-static': operation('Java Invoke static', 'java:invoke-static', undefined, [
      field('class', 'Class', '@class', { advanced: false }),
      field('method', 'Method', '@method', { advanced: false }),
      field('args', 'Args', 'java:args', { cdata: true, advanced: false }),
      ...target,
    ], { group: 'modules', summary: (c) => c.method ?? '' }),
  },
  fields: {
    'email-listener': [
      choice('watermarkEnabled', 'Watermark enabled (watermarkEnabled)', '@watermarkEnabled', BOOLEAN, { advanced: false }),
      field('limit', 'Limit', '@limit'),
      field('pollFrequency', 'Frequency', 'scheduling-strategy/fixed-frequency@frequency', { advanced: false }),
      choice('pollTimeUnit', 'Frequency time unit', 'scheduling-strategy/fixed-frequency@timeUnit', UNITS),
      choice('seen', 'Matcher: seen', 'email:imap-matcher@seen', ['REQUIRE', 'INCLUDE', 'EXCLUDE']),
      field('fromRegex', 'Matcher: from (regex)', 'email:imap-matcher@fromRegex'),
      field('outputMimeType', 'MIME Type', '@outputMimeType'),
    ],
    'email-send': [
      field('fromAddress', 'From Address', '@fromAddress', { advanced: false }),
      field('ccAddress', 'CC Address', 'email:cc-addresses/email:cc-address@value'),
      field('bccAddress', 'BCC Address', 'email:bcc-addresses/email:bcc-address@value'),
      field('headers', 'Headers', 'email:headers', { cdata: true }),
      { key: 'charset', label: 'Body charset', advanced: true },
      field('encoding', 'Body encoding', 'email:body@encoding'),
    ],
    'email-move': [field('sourceFolder', 'Source folder', '@sourceFolder', { advanced: false }), field('mailboxFolder', 'Mailbox folder', '@mailboxFolder')],
    'email-mark-read': [field('folder', 'Folder', '@folder')],
    'email-delete': [field('folder', 'Folder', '@folder')],
    'sf-query': [parameters, ...target],
    'sf-query-all': [parameters, ...target],
    'sf-create': [records, ...target],
    'sf-update': [records, ...target],
    'sf-upsert': [records, ...target],
    'sf-delete': [field('ids', 'Records to delete IDs', 'salesforce:records-to-delete-ids', { cdata: true, advanced: false })],
    'sap-document-listener': [field('connectionCount', 'Connection count', '@connectionCount')],
  },
  hooks: { 'email-send': charset },
  globalFields: {
    'sap:sap-config': [
      field('systemNumber', 'System number', 'sap:simple-connection-provider-connection@systemNumber', { advanced: false }),
      ...retry('sap:simple-connection-provider-connection'),
    ],
  },
  globals: [
    {
      element: 'outlook365:outlook365-config',
      label: 'Outlook 365 Config',
      module: 'Outlook 365',
      name: 'Outlook_365_Config',
      fields: [
        field('clientId', 'OAuth client credentials: client ID', `${OUTLOOK}@clientId`, { advanced: false }),
        field('clientSecret', 'OAuth client credentials: client secret', `${OUTLOOK}@clientSecret`, { advanced: false, secret: true }),
        field('tokenUrl', 'OAuth client credentials: token URL', `${OUTLOOK}@tokenUrl`, { advanced: false }),
        field('scopes', 'OAuth client credentials: scopes', `${OUTLOOK}@scopes`, { advanced: false }),
      ],
    },
    {
      element: 'mllp:mllp-listener-config',
      label: 'MLLP Listener Config',
      module: 'MLLP',
      name: 'MLLP_Listener_Config',
      fields: [...connection('mllp:mllp-listener-connection', '0.0.0.0', '2575'), ...retry('mllp:mllp-listener-connection'), ...stores('mllp:mllp-listener-connection')],
    },
    {
      element: 'mllp:request-config',
      label: 'MLLP Requester Config',
      module: 'MLLP',
      name: 'LIS_Sender_Config',
      fields: [...connection('mllp:mllp-requester-connection', 'localhost', '2575'), ...retry('mllp:mllp-requester-connection'), ...stores('mllp:mllp-requester-connection')],
    },
    {
      element: 'hl7:config',
      label: 'HL7 EDI Config',
      module: 'HL7',
      name: 'HL7_EDI_Config',
      fields: [field('schema', 'Schema', 'hl7:schemas/hl7:schema@value', { advanced: false })],
    },
  ],
}
