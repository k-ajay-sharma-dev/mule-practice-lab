// HTTP Listener and Request, APIkit, Web Service Consumer, OAuth, TLS.
// The shape of this object is in ./index.js.
const choice = (key, label, at, options, more = {}) => ({ key, label, at, options: ['', ...options], blank: '(default)', advanced: true, ...more })
const field = (key, label, at, more = {}) => ({ key, label, at, advanced: true, ...more })
const BOOLEAN = ['true', 'false']
const CORRELATION = ['AUTO', 'ALWAYS', 'NEVER']
const target = [field('target', 'Target Variable', '@target'), field('targetValue', 'Target Value', '@targetValue')]

const reconnection = (c) => [
  choice('failsDeployment', 'Fails deployment', `${c}/reconnection@failsDeployment`, BOOLEAN),
  field('reconnectFrequency', 'Reconnection (standard): frequency (ms)', `${c}/reconnection/reconnect@frequency`),
  field('reconnectCount', 'Reconnection (standard): reconnection attempts', `${c}/reconnection/reconnect@count`),
  field('foreverFrequency', 'Reconnection (forever): frequency (ms)', `${c}/reconnection/reconnect-forever@frequency`),
]

// TLS tab of a connection: a global TLS Context by name, or one defined in place
const tls = (c) => [
  field('tlsContext', 'TLS Configuration (global TLS Context)', `${c}@tlsContext`),
  field('tlsProtocols', 'TLS: enabled protocols', `${c}/tls:context@enabledProtocols`),
  field('tlsTrustPath', 'Trust store: path', `${c}/tls:context/tls:trust-store@path`),
  field('tlsTrustPassword', 'Trust store: password', `${c}/tls:context/tls:trust-store@password`, { secret: true }),
  field('tlsTrustType', 'Trust store: type', `${c}/tls:context/tls:trust-store@type`),
  choice('tlsInsecure', 'Trust store: insecure', `${c}/tls:context/tls:trust-store@insecure`, BOOLEAN),
  field('tlsKeyType', 'Key store: type', `${c}/tls:context/tls:key-store@type`),
  field('tlsKeyPath', 'Key store: path', `${c}/tls:context/tls:key-store@path`),
  field('tlsKeyAlias', 'Key store: alias', `${c}/tls:context/tls:key-store@alias`),
  field('tlsKeyPassword', 'Key store: key password', `${c}/tls:context/tls:key-store@keyPassword`, { secret: true }),
  field('tlsStorePassword', 'Key store: password', `${c}/tls:context/tls:key-store@password`, { secret: true }),
]

const REQUEST = 'http:request-connection'
const BASIC = `${REQUEST}/http:authentication/http:basic-authentication`
const OAUTH = `${REQUEST}/http:authentication/oauth:client-credentials-grant-type`
// name=value pairs with semicolons between them: one element for each pair
const defaultHeaders = (key, label, at) => field(key, label, at, { item: 'http:default-header', help: 'name=value pairs with semicolons between them' })

export default {
  fields: {
    'http-listener': [field('responseTimeout', 'Response timeout (ms)', '@responseTimeout')],
    'http-request': [
      choice('sendCorrelationId', 'Send correlation ID', '@sendCorrelationId', CORRELATION),
      choice('followRedirects', 'Follow redirects', '@followRedirects', BOOLEAN),
      field('outputMimeType', 'MIME Type', '@outputMimeType'),
      ...target,
    ],
    'wsc-consume': [
      field('messageBody', 'Message: body', 'wsc:message/wsc:body', { cdata: true, advanced: false }),
      field('messageHeaders', 'Message: headers', 'wsc:message/wsc:headers', { cdata: true }),
      ...target,
    ],
  },
  globalFields: {
    'http:listener-config': tls('http:listener-connection'),
    'http:request-config': [
      field('responseTimeout', 'Response timeout (ms)', '@responseTimeout', { advanced: false }),
      choice('sendCorrelationId', 'Send correlation ID', '@sendCorrelationId', CORRELATION),
      choice('followRedirects', 'Follow redirects', '@followRedirects', BOOLEAN),
      field('maxConnections', 'Max connections', `${REQUEST}@maxConnections`),
      field('connectionIdleTimeout', 'Connection idle timeout (ms)', `${REQUEST}@connectionIdleTimeout`),
      choice('usePersistentConnections', 'Use persistent connections', `${REQUEST}@usePersistentConnections`, BOOLEAN),
      ...reconnection(REQUEST),
      ...tls(REQUEST),
      field('basicUsername', 'Basic authentication: username', `${BASIC}@username`),
      field('basicPassword', 'Basic authentication: password', `${BASIC}@password`, { secret: true }),
      field('oauthClientId', 'OAuth client credentials: client ID', `${OAUTH}@clientId`),
      field('oauthClientSecret', 'OAuth client credentials: client secret', `${OAUTH}@clientSecret`, { secret: true }),
      field('oauthTokenUrl', 'OAuth client credentials: token URL', `${OAUTH}@tokenUrl`),
      field('oauthScopes', 'OAuth client credentials: scopes', `${OAUTH}@scopes`),
      field('oauthRefreshTokenWhen', 'OAuth client credentials: refresh token when', `${OAUTH}@refreshTokenWhen`),
      defaultHeaders('defaultHeaders', 'Default headers', 'http:default-headers'),
      defaultHeaders('connectionDefaultHeaders', 'Connection: default headers', `${REQUEST}/http:default-headers`),
    ],
    'tls:context': [
      field('enabledProtocols', 'Enabled protocols', '@enabledProtocols'),
      field('trustType', 'Trust store type', 'tls:trust-store@type'),
      choice('insecure', 'Trust store: insecure', 'tls:trust-store@insecure', BOOLEAN),
      field('keyType', 'Key store type', 'tls:key-store@type'),
      field('keyAlias', 'Key alias', 'tls:key-store@alias'),
    ],
    'ftps:config': [
      field('workingDir', 'Working directory', 'ftps:connection@workingDir', { advanced: false }),
      ...reconnection('ftps:connection'),
      ...tls('ftps:connection'),
    ],
    'wsc:config': [field('address', 'Address (endpoint URL)', 'wsc:connection@address', { advanced: false })],
  },
  globals: [],
}
