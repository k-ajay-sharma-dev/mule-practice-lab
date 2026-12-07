// Production incidents of the http failures: what is done in the consoles. The contract is in ./index.js.
// extraStep is also used by the email and salesforce files.
import { app, apply, prop, replicas, running, stop } from './kit.js'
import { inStudio } from './second.js'

// a step in a console before the code fix: what the runbook asks of the other system, next to the code
export function extraStep(lab, f, { title, how, seed, done, solve }) {
  const at = lab.steps.findIndex((x) => x.title === 'Fix the project in Studio')
  const steps = [...lab.steps.slice(0, at), { title, how, done: (s) => done(s, f) }, ...lab.steps.slice(at)]
  return {
    ...lab,
    steps,
    answers: Object.fromEntries(steps.flatMap((x, i) => (x.ask ? [[i, x.right]] : []))),
    start: () => {
      const s = lab.start()
      seed?.(s, f)
      return s
    },
    solve: (first) => lab.settle(solve(lab.solve(first), f)),
  }
}

// the token the application keeps, deleted in Runtime Manager so that the next call fetches a new one
const dropToken = {
  where: 'Runtime Manager',
  how: (f) => `Runtime Manager, ${f.app}, Object Store: delete the key bayline.token, and only that key. The next call fetches a new token.`,
  seed: (s, f) => void (app(s, f).store['bayline.token'] = 'eyJraWQiOiJiYXlsaW5lIn0, issued 01:00, expires_in 1800'),
  done: (s, f) => Boolean(app(s, f)) && !('bayline.token' in app(s, f).store),
  solve: (s, f) => {
    const next = structuredClone(s)
    delete app(next, f).store['bayline.token']
    return next
  },
}

// the stream buffer and the worker size are changed in one Apply Changes
const BUFFER = 'rate.maxBufferKb'
const biggerBuffer = {
  where: 'Runtime Manager',
  how: (f) => `Runtime Manager, ${f.app}, Settings: on the Runtime tab set Replica Size (vCores) to 1, on the Properties tab set ${BUFFER} to 131072 (128 MB), then Apply Changes.`,
  seed: (s, f) => void (app(s, f).props = { ...app(s, f).props, [BUFFER]: '512' }),
  done: (s, f) => app(s, f)?.vCores === 1 && String(app(s, f).props[BUFFER]).trim() === '131072' && running(s, f),
  solve: (s, f) => apply(s, f, { vCores: 1, props: { ...app(s, f).props, [BUFFER]: '131072' } }),
}

export const QUICK = {
  'http-429-no-backoff': stop(),
  'http-pool-exhausted': replicas(1, 3),
  'http-post-duplicates': prop('erp.maxRetries', '3', '0'),
  'http-scatter-one-route-fails': prop('checkout.flatShippingRate', 'false', 'true'),
  'http-token-ttl-too-long': dropToken,
  'http-stream-buffer-exceeded': biggerBuffer,
}

export const FIX = {}

// the second problem is a change in the code: the file as the first fix left it, changed in Studio and deployed again
const code = (name, say, before, after, ...need) => inStudio({ name, say, before, after, need })

export const SECOND = {
  'http-tls-truststore': {
    ...prop('bayline.tracking.host', 'api.bayline.example.com', 'partners.bayline.example.com'),
    how: (f) => `The tracking configuration reads its host from the property bayline.tracking.host. Runtime Manager, ${f.app}, Settings, Properties: set it to the host name that the new certificate lists, then Apply Changes.`,
  },
  'http-response-timeout': code(
    'quote-cache',
    'put a Cache scope (ee:cache) around the rate request, keyed on origin, destination and weight.',
    `<http:request method="POST" config-ref="Bayline_API" path="/v2/rates" responseTimeout="\${bayline.responseTimeout}"/>`,
    `<ee:cache cachingStrategy-ref="rateCache">
  <http:request method="POST" config-ref="Bayline_API" path="/v2/rates" responseTimeout="\${bayline.responseTimeout}"/>
</ee:cache>`,
    /<ee:cache\b[\s\S]*<http:request/,
  ),
  'http-pool-exhausted': code(
    'stock-lookup',
    'replace the For Each over the order lines with one GET /api/stock that sends all SKUs of the order.',
    `<foreach collection="#[payload.lines]">
  <http:request method="GET" config-ref="Inventory_API" path="/api/stock">
    <http:query-params>#[{ sku: payload.sku }]</http:query-params>
  </http:request>
</foreach>`,
    `<http:request method="GET" config-ref="Inventory_API" path="/api/stock">
  <http:query-params>#[{ skus: payload.lines.sku joinBy ',' }]</http:query-params>
</http:request>`,
    /^(?![\s\S]*<foreach)[\s\S]*<http:request[\s\S]*(joinBy|skus)/,
  ),
  'http-429-no-backoff': code(
    'tracking-batches',
    'group the rows by 100 (divideBy) and post each group to /v1/tracking-events/batch.',
    `<parallel-foreach collection="#[payload]" maxConcurrency="4">
  <http:request method="POST" config-ref="Bayline_API" path="/v1/tracking-events"/>
</parallel-foreach>`,
    `<parallel-foreach collection="#[payload divideBy 100]" maxConcurrency="4">
  <http:request method="POST" config-ref="Bayline_API" path="/v1/tracking-events/batch"/>
</parallel-foreach>`,
    /divideBy\s*\(?\s*100|batchSize="100"/,
    /\/v1\/tracking-events\/batch/,
  ),
  'http-post-duplicates': code(
    'po-key',
    'build the Idempotency-Key from the PO number and the revision number (vars.revision).',
    `<http:request method="POST" config-ref="ERP_API" path="/orders">
  <http:headers>#[{ 'Idempotency-Key': vars.poNumber }]</http:headers>
</http:request>`,
    `<http:request method="POST" config-ref="ERP_API" path="/orders">
  <http:headers>#[{ 'Idempotency-Key': vars.poNumber ++ '-' ++ vars.revision }]</http:headers>
</http:request>`,
    /Idempotency-Key[^}]*(poNumber[^}]*revision|revision[^}]*poNumber)/,
  ),
  'http-validator-off': code(
    'refund-rejection',
    'read the reason with a default, so that a 400 with no errors list (an HTML page) still gets a reason such as HTTP 400.',
    `<set-variable variableName="reason" value="#[error.errorMessage.payload.errors[0].code]"/>`,
    `<set-variable variableName="reason" value="#[error.errorMessage.payload.errors[0].code default 'HTTP 400']"/>`,
    /errors[\s\S]*default\s/,
  ),
  'http-text-plain-json': code(
    'tracking-history',
    'use an empty events list when the body is empty, and read it only when it has content (isEmpty).',
    `<set-variable variableName="events" value='#[read(payload, "application/json").events]'/>`,
    `<set-variable variableName="events" value='#[if (isEmpty(payload)) [] else read(payload, "application/json").events]'/>`,
    /isEmpty\s*\(\s*payload[\s\S]*read\s*\(/,
  ),
  'http-stream-buffer-exceeded': code(
    'rate-card-load',
    'write the response to a temporary file first (File Write), then read the file (File Read) for the insert.',
    `<http:request method="GET" config-ref="Bayline_API" path="/v2/rate-cards"/>
<db:bulk-insert config-ref="Rates_DB"/>`,
    `<http:request method="GET" config-ref="Bayline_API" path="/v2/rate-cards"/>
<file:write path="work/rate-card.json"/>
<file:read path="work/rate-card.json"/>
<db:bulk-insert config-ref="Rates_DB"/>`,
    /<file:write\b[\s\S]*<file:read\b[\s\S]*<db:bulk-insert/,
  ),
  'http-correlation-lost': code(
    'order-publish',
    'send the correlation id with the message, as a property of the Publish named correlationId. The subscriber of fulfilment reads that property.',
    `<anypoint-mq:publish config-ref="MQ" destination="fulfilment-orders"/>`,
    `<anypoint-mq:publish config-ref="MQ" destination="fulfilment-orders">
  <anypoint-mq:properties>#[{ correlationId: correlationId }]</anypoint-mq:properties>
</anypoint-mq:publish>`,
    /<anypoint-mq:publish\b[\s\S]*properties[\s\S]*correlationId/,
  ),
  'http-stale-keepalive': code(
    'pickup-connection',
    'open at most 4 connections: set maxConnections to 4 (a property is fine) on the Bayline_API connection.',
    `<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS" host="\${bayline.host}" connectionIdleTimeout="30000"/>
</http:request-config>`,
    `<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS" host="\${bayline.host}" connectionIdleTimeout="30000" maxConnections="4"/>
</http:request-config>`,
    /maxConnections="([1-4]|\$\{[^}]+\})"/,
  ),
  'http-token-ttl-too-long': code(
    'token-renew',
    'renew the token in one flow: a Scheduler every 20 minutes, the token request, and os:store of the key bayline.token. The label requests only read it.',
    `<flow name="renew-tokenFlow">
  <logger level="DEBUG" message="every request fetches its own token"/>
</flow>`,
    `<flow name="renew-tokenFlow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="20" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <http:request method="POST" config-ref="Bayline_API" path="/oauth/token"/>
  <os:store key="bayline.token"><os:value>#[payload.access_token]</os:value></os:store>
</flow>`,
    /<scheduler\b[\s\S]*<http:request[\s\S]*<os:store\b[^>]*bayline\.token/,
  ),
  'http-payload-logged': code(
    'decline-logger',
    'the error handler logs the whole body of the partner. Log the order id, the HTTP status and the partner code instead.',
    `<error-handler>
  <on-error-continue type="HTTP:BAD_REQUEST">
    <logger level="ERROR" message="#[error.errorMessage.payload]"/>
  </on-error-continue>
</error-handler>`,
    `<error-handler>
  <on-error-continue type="HTTP:BAD_REQUEST">
    <logger level="ERROR" message="#['Order ' ++ vars.orderId ++ ' declined: 400 ' ++ error.errorMessage.payload.code]"/>
  </on-error-continue>
</error-handler>`,
    /<logger\b[^>]*orderId/,
    /^(?![\s\S]*errorMessage\.payload\s*(\]|as\s))/,
  ),
  'http-content-length-copied': code(
    'bayline-headers',
    'add the header X-Region, from the region of the shipment, to the headers you build.',
    `<http:request method="POST" config-ref="Bayline_API" path="/v2/shipments">
  <http:headers>#[{ 'Content-Type': 'application/json', 'X-Correlation-Id': correlationId }]</http:headers>
</http:request>`,
    `<http:request method="POST" config-ref="Bayline_API" path="/v2/shipments">
  <http:headers>#[{ 'Content-Type': 'application/json', 'X-Correlation-Id': correlationId, 'X-Region': payload.region }]</http:headers>
</http:request>`,
    /X-Region['"]\s*:\s*(payload|vars)/,
  ),
  'http-scatter-one-route-fails': code(
    'route-failures',
    'make a failed route visible: log it at WARN with the error type in the On Error Continue of the route, so that an alert can count it.',
    `<on-error-continue type="HTTP:TIMEOUT, HTTP:CONNECTIVITY">
  <set-payload value="#[[]]"/>
</on-error-continue>`,
    `<on-error-continue type="HTTP:TIMEOUT, HTTP:CONNECTIVITY">
  <logger level="WARN" message="#['Bayline route failed: ' ++ error.errorType.identifier]"/>
  <set-payload value="#[[]]"/>
</on-error-continue>`,
    /<on-error-continue\b[\s\S]*<logger\b[^>]*level="WARN"/,
  ),
}

export const OVERRIDES = {}
