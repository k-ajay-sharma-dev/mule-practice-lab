// Project tasks of the end to end labs, part B: Kafka, Anypoint MQ, Service Bus, SFTP, FTP, Azure Blob, Oracle, mail.
// Each lab imports its API specification from Exchange, so the start is an APIkit scaffold (router + one flow per method);
// the flows written here are named per operation or stage, and the APIkit flows call them with flow-ref.
import { chk } from './kit.js'

// ---------------------------------------------------------------- helpers
const nsOf = (p) =>
  p === 'ee'
    ? ['ee', 'http://www.mulesoft.org/schema/mule/ee/core', 'http://www.mulesoft.org/schema/mule/ee/core/current/mule-ee.xsd']
    : [p, `http://www.mulesoft.org/schema/mule/${p}`, `http://www.mulesoft.org/schema/mule/${p}/current/mule-${p}.xsd`]
// `§{` stands for a property placeholder (a template string would read it as its own)
const mule = (prefixes, body) => {
  const all = prefixes.map(nsOf)
  const head = `<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="http://www.mulesoft.org/schema/mule/core"${all.map(([p, u]) => `\n      xmlns:${p}="${u}"`).join('')}
      xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
      xsi:schemaLocation="http://www.mulesoft.org/schema/mule/core http://www.mulesoft.org/schema/mule/core/current/mule.xsd${all.map(([, u, x]) => `\n        ${u} ${x}`).join('')}">
`
  // a file with no flow cannot be read by Studio: the global configuration gets one small sub-flow
  const flowless = /<(?:sub-)?flow\s/.test(body) ? '' : `\n  <sub-flow name="log-startup">\n    <logger level="INFO" message="#['Configuration loaded for ' ++ app.name]"/>\n  </sub-flow>`
  return `${head}${body}${flowless}\n</mule>\n`.replaceAll('§{', '${')
}
const dw = (code) => `<ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
${code}]]></ee:set-payload></ee:message>
  </ee:transform>`
const status = (n) => `<set-variable variableName="httpStatus" value="${n}"/>`
const logSub = (name, msg) => `<sub-flow name="${name}">
  <logger level="INFO" message="#['${msg} correlationId=' ++ correlationId]"/>
</sub-flow>`
const ERR_SUBS = `<sub-flow name="log-error">
  <logger level="ERROR" message="#['Failed with ' ++ (error.errorType.identifier default 'UNKNOWN') ++ ': ' ++ (error.description default '') ++ ' correlationId=' ++ correlationId]"/>
</sub-flow>
<sub-flow name="build-error-body">
  ${dw('{ status: vars.httpStatus, message: error.description default "Unexpected error", correlationId: correlationId }')}
</sub-flow>`
const SECURE = `<secure-properties:config name="Secure_Properties" file="secure-config.yaml" key="§{mule.key}"/>`
const P = (k) => `\\$\\{${k.replace(/\./g, '\\.')}\\}`
const S = (k) => `\\$\\{secure::${k.replace(/\./g, '\\.')}\\}`
const fr = (n) => `<flow-ref\\s+name="${n}"`
const onErr = (kind, type) => `<on-error-${kind}[^>]*type="[^"]*${type}`
const st = (n) => `variableName="httpStatus"\\s+value="${n}"`

// the checks every project shares (names differ by lab)
const shared = (impl, extra = []) => [
  chk('Project files', 'global.xml holds the properties file, the secure properties, the connector configurations and the default error handler', {
    in: 'global.xml',
    has: `<configuration-properties[^>]*config\\.yaml.*?<secure-properties:config.*?defaultErrorHandler-ref="global-error-handler"|<configuration[^>]*defaultErrorHandler-ref="global-error-handler".*?<configuration-properties[^>]*config\\.yaml`,
  }),
  chk('Project files', 'error-handling.xml holds the global error handler named global-error-handler and the sub-flows log-error and build-error-body', { in: 'error-handling.xml', has: '<error-handler\\s+name="global-error-handler".*?<sub-flow\\s+name="log-error".*?<sub-flow\\s+name="build-error-body"' }),
  chk('Project files', 'common.xml holds the sub-flow log-request that every flow calls', { in: 'common.xml', has: '<sub-flow\\s+name="log-request"' }),
  chk('Project files', `${impl}.xml holds the flows of the integration`, { in: `${impl}.xml`, has: '<flow\\s+name="' }),
  ...extra,
]
const props = (g, label, keys, file = 'config.yaml') => chk(g, label, { in: file, has: keys.map((k) => `(?=.*?${k})`).join('') })

// ---------------------------------------------------------------- Kafka
const kafka = {
  brief:
    'The web shop posts each new order to the Order Events API. Publish it as an event on the Kafka topic of the warehouse with the order id as key and the correlation id in a header, answer 202, and keep a status per order for GET /order-events/{orderId}. An order whose region nobody routes goes to the dead letter topic with a header naming the topic it came from. Split the project: global.xml, order-events.xml for the flows, common.xml for the sub-flows, error-handling.xml for the global handler, config.yaml and secure-config.yaml for the settings. The APIkit flows call your flows with flow-ref. Handle a broker that is down (503), a publish timeout (504), an unroutable region, and an unknown order (404).',
  checks: [
    ...shared('order-events'),
    chk('Global configuration', 'The Kafka producer config uses SASL SCRAM with §{kafka.bootstrapServers}, §{kafka.username} and §{secure::kafka.password}'.replace('§', '$'), {
      in: 'global.xml',
      has: `<kafka:producer-config(?=.*?${P('kafka.bootstrapServers')})(?=.*?${P('kafka.username')})(?=.*?${S('kafka.password')}).*?</kafka:producer-config>`,
    }),
    chk('Global configuration', 'The producer connection has a reconnection with a retry count and a delay from config.yaml', { in: 'global.xml', has: '<kafka:producer-config.*?<reconnection>.*?<reconnect\\s.*?</kafka:producer-config>' }),
    chk('Global configuration', 'A persistent object store keeps the status of each order (Order_Status_Store)', { in: 'global.xml', has: '<os:object-store[^>]*persistent="true"' }),
    chk('Flow post-order-events', 'Flow post-order-events keeps the order id in a variable named orderId', { flow: 'post-order-events', in: 'order-events.xml', has: '<set-variable\\s+variableName="orderId"' }),
    chk('Flow post-order-events', 'It calls the sub-flows validate-order-region, map-order-to-event and publish-order-event in a try scope', {
      flow: 'post-order-events',
      has: `<try>.*?${fr('validate-order-region')}.*?${fr('map-order-to-event')}.*?${fr('publish-order-event')}`,
    }),
    chk('Flow post-order-events', 'It stores the status ACCEPTED of the order in the object store and answers 202', { flow: 'post-order-events', has: `<os:store.*?ACCEPTED.*?${st(202)}` }),
    chk('Flow get-order-event', 'Flow get-order-event reads the status of the order from the object store with os:retrieve', { flow: 'get-order-event', has: '<os:retrieve' }),
    chk('Sub-flows', 'Sub-flow validate-order-region raises APP:UNROUTABLE_REGION from a choice when routing.regions does not hold the region', { flow: 'validate-order-region', has: '<choice>.*?<raise-error[^>]*APP:UNROUTABLE_REGION.*?routing\\.regions|routing\\.regions.*?<raise-error[^>]*APP:UNROUTABLE_REGION' }),
    chk('Sub-flows', 'Sub-flow map-order-to-event is a DataWeave transform with lower-case region, lineCount, total, status CREATED and occurredAt', { flow: 'map-order-to-event', has: '<ee:transform.*?lower\\(.*?lineCount.*?CREATED.*?occurredAt' }),
    chk('Sub-flows', 'Sub-flow publish-order-event publishes to §{kafka.topic} with the order id as key and a correlationId header inside until-successful'.replace('§', '$'), {
      flow: 'publish-order-event',
      has: `<until-successful.*?<kafka:publish(?=.*?topic="${P('kafka.topic')}")(?=.*?key=).*?<kafka:headers>.*?correlationId`,
    }),
    chk('Sub-flows', 'Sub-flow publish-dead-letter publishes to §{kafka.dlt} with an x-original-topic header'.replace('§', '$'), { flow: 'publish-dead-letter', has: `<kafka:publish[^>]*topic="${P('kafka.dlt')}".*?x-original-topic` }),
    chk('Sub-flows', 'Sub-flow log-request logs the correlation id', { flow: 'log-request', has: '<logger.*?correlationId' }),
    chk('Failure scenarios', 'Failure, broker down: the global handler turns KAFKA:CONNECTIVITY and MULE:RETRY_EXHAUSTED into 503', { in: 'error-handling.xml', has: `${onErr('propagate', 'KAFKA:CONNECTIVITY')}.*?${st(503)}` }),
    chk('Failure scenarios', 'Failure, publish timeout: KAFKA:TIMEOUT becomes 504', { in: 'error-handling.xml', has: `${onErr('propagate', 'KAFKA:TIMEOUT')}[^>]*>.*?${st(504)}` }),
    chk('Failure scenarios', 'Failure, region nobody routes: post-order-events catches APP:UNROUTABLE_REGION with on-error-continue, calls publish-dead-letter and still answers 202', {
      flow: 'post-order-events',
      has: `${onErr('continue', 'APP:UNROUTABLE_REGION')}.*?${fr('publish-dead-letter')}.*?${st(202)}`,
    }),
    chk('Failure scenarios', 'Failure, unknown order: get-order-event answers 404 on OS:KEY_NOT_FOUND', { flow: 'get-order-event', has: `${onErr('propagate', 'OS:KEY_NOT_FOUND')}.*?${st(404)}` }),
    chk('Failure scenarios', 'Failure, anything else: the handler ends with on-error-propagate type ANY, status 500, and calls log-error and build-error-body', { in: 'error-handling.xml', has: `${onErr('propagate', 'ANY')}.*?${st(500)}.*?${fr('log-error')}` }),
    props('Properties', 'config.yaml holds the kafka keys topic, dlt, groupId, bootstrapServers and username', ['topic:', 'dlt:', 'groupId:', 'bootstrapServers:', 'username:']),
    props('Properties', 'config.yaml holds the retry maxAttempts and delayMs and the routing regions', ['maxAttempts:', 'delayMs:', 'regions:']),
    props('Properties', 'secure-config.yaml holds the encrypted kafka password', ['password:\\s*"?!\\['], 'secure-config.yaml'),
  ],
  fixedFiles: {
    'src/main/mule/global.xml': mule(['kafka', 'os', 'secure-properties'], `  <configuration-properties file="config.yaml"/>
  ${SECURE}
  <configuration defaultErrorHandler-ref="global-error-handler"/>

  <kafka:producer-config name="Kafka_Producer_Config">
    <kafka:producer-sasl-scram-connection username="§{kafka.username}" password="§{secure::kafka.password}" encryptionType="SHA512" acks="ALL">
      <reconnection><reconnect frequency="§{retry.delayMs}" count="§{retry.maxAttempts}"/></reconnection>
      <kafka:bootstrap-servers>
        <kafka:bootstrap-server value="§{kafka.bootstrapServers}"/>
      </kafka:bootstrap-servers>
    </kafka:producer-sasl-scram-connection>
  </kafka:producer-config>

  <os:object-store name="Order_Status_Store" persistent="true" entryTtl="7" entryTtlUnit="DAYS"/>`),
    'src/main/mule/order-events.xml': mule(['ee', 'os'], `  <flow name="post-order-events">
    <flow-ref name="log-request"/>
    <set-variable variableName="orderId" value="#[payload.orderId]"/>
    <try>
      <flow-ref name="validate-order-region"/>
      <flow-ref name="map-order-to-event"/>
      <flow-ref name="publish-order-event"/>
      <os:store key="#[vars.orderId]" objectStore="Order_Status_Store"><os:value>#["ACCEPTED"]</os:value></os:store>
      ${status(202)}
      ${dw('{ orderId: vars.orderId, status: "ACCEPTED" }')}
      <error-handler>
        <on-error-continue type="APP:UNROUTABLE_REGION">
          <logger level="WARN" message="#['No route for the region, order ' ++ vars.orderId ++ ' goes to the dead letter topic']"/>
          <flow-ref name="publish-dead-letter"/>
          <os:store key="#[vars.orderId]" objectStore="Order_Status_Store"><os:value>#["PARKED"]</os:value></os:store>
          ${status(202)}
          ${dw('{ orderId: vars.orderId, status: "PARKED" }')}
        </on-error-continue>
      </error-handler>
    </try>
  </flow>

  <flow name="get-order-event">
    <flow-ref name="log-request"/>
    <os:retrieve key="#[attributes.uriParams.orderId]" objectStore="Order_Status_Store" target="orderStatus"/>
    ${dw('{ orderId: attributes.uriParams.orderId, status: vars.orderStatus }')}
    <error-handler>
      <on-error-propagate type="OS:KEY_NOT_FOUND">
        ${status(404)}
        <set-payload value="#[output application/json --- { status: 404, message: 'No event for this order', correlationId: correlationId }]"/>
      </on-error-propagate>
    </error-handler>
  </flow>

  <sub-flow name="validate-order-region">
    <choice>
      <when expression="#[not ((p('routing.regions') splitBy ',') contains lower(payload.shipTo.region default ''))]">
        <raise-error type="APP:UNROUTABLE_REGION" description="No route for the region of this order"/>
      </when>
    </choice>
  </sub-flow>

  <sub-flow name="map-order-to-event">
    <ee:transform>
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  orderId:    payload.orderId,
  customerId: payload.customerId,
  region:     lower(payload.shipTo.region),
  lineCount:  sizeOf(payload.lines),
  total:      payload.total,
  status:     "CREATED",
  occurredAt: now()
}]]></ee:set-payload></ee:message>
    </ee:transform>
  </sub-flow>

  <sub-flow name="publish-order-event">
    <until-successful maxRetries="§{retry.maxAttempts}" millisBetweenRetries="§{retry.delayMs}">
      <kafka:publish config-ref="Kafka_Producer_Config" topic="§{kafka.topic}" key="#[vars.orderId]">
        <kafka:headers>#[{ correlationId: correlationId }]</kafka:headers>
      </kafka:publish>
    </until-successful>
  </sub-flow>

  <sub-flow name="publish-dead-letter">
    <kafka:publish config-ref="Kafka_Producer_Config" topic="§{kafka.dlt}" key="#[vars.orderId]">
      <kafka:headers>#[{ 'x-original-topic': p('kafka.topic'), 'x-reason': error.description default 'unroutable', correlationId: correlationId }]</kafka:headers>
    </kafka:publish>
  </sub-flow>`),
    'src/main/mule/common.xml': mule(['ee'], `  ${logSub('log-request', 'Request received')}
  `),
    'src/main/mule/error-handling.xml': mule(['ee'], `  <error-handler name="global-error-handler">
    <on-error-propagate type="KAFKA:TIMEOUT">
      ${status(504)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="KAFKA:CONNECTIVITY, MULE:RETRY_EXHAUSTED">
      ${status(503)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="ANY">
      ${status(500)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
  </error-handler>\n  ${ERR_SUBS}`),
    'src/main/resources/config.yaml': `http:
  port: "8081"
kafka:
  bootstrapServers: "localhost:9092"
  username: "order-api"
  topic: "orders.created"
  dlt: "orders.created.dlt"
  groupId: "wms-order-consumer"
retry:
  maxAttempts: "3"
  delayMs: "2000"
routing:
  regions: "north,south,east,west"
`,
    'src/main/resources/secure-config.yaml': `kafka:
  password: "![encrypted value]"
`,
  },
}

// ---------------------------------------------------------------- Anypoint MQ
const anypointMq = {
  brief:
    'The returns portal posts a return request to the Returns Experience API. Check the reason code against the supported list, refuse a return that was already queued, map the request to the message of the Process API, publish it to the Anypoint MQ queue with the correlation id and store id as properties, and answer 202 QUEUED. GET /returns/{returnId} answers the status kept for the return. A return that failed its attempts waits in the dead letter queue: a listener on it marks the return FAILED and logs it. Files: global.xml, returns.xml, common.xml, error-handling.xml, config.yaml, secure-config.yaml. The APIkit flows call your flows with flow-ref. Handle MQ down (503), an unsupported reason (422), a duplicate (409), an unknown return (404).',
  checks: [
    ...shared('returns'),
    chk('Global configuration', 'The Anypoint MQ config connects with §{mq.url}, §{secure::mq.clientId} and §{secure::mq.clientSecret}'.replace('§', '$'), {
      in: 'global.xml',
      has: `<anypoint-mq:config.*?<anypoint-mq:connection(?=[^>]*${P('mq.url')})(?=[^>]*${S('mq.clientId')})(?=[^>]*${S('mq.clientSecret')})`,
    }),
    chk('Global configuration', 'A persistent object store keeps the status of each return', { in: 'global.xml', has: '<os:object-store[^>]*persistent="true"' }),
    chk('Flow post-returns', 'Flow post-returns keeps the return id in a variable named returnId', { flow: 'post-returns', in: 'returns.xml', has: '<set-variable\\s+variableName="returnId"' }),
    chk('Flow post-returns', 'It calls check-reason-code, reject-duplicate-return, map-return-to-message and queue-return in this order', {
      flow: 'post-returns',
      has: `${fr('check-reason-code')}.*?${fr('reject-duplicate-return')}.*?${fr('map-return-to-message')}.*?${fr('queue-return')}`,
    }),
    chk('Flow post-returns', 'It stores the status QUEUED of the return and answers 202', { flow: 'post-returns', has: `<os:store.*?QUEUED.*?${st(202)}` }),
    chk('Flow get-return', 'Flow get-return reads the status of the return with os:retrieve', { flow: 'get-return', has: '<os:retrieve' }),
    chk('Flow return-dlq-watcher', 'Flow return-dlq-watcher subscribes to §{mq.dlq}, marks the return FAILED and acknowledges the message'.replace('§', '$'), {
      flow: 'return-dlq-watcher',
      has: `<anypoint-mq:subscriber[^>]*${P('mq.dlq')}.*?FAILED.*?<anypoint-mq:ack`,
    }),
    chk('Sub-flows', 'Sub-flow check-reason-code raises APP:INVALID_REASON from a choice when the reason is not in returns.reasons', { flow: 'check-reason-code', has: '<choice>.*?<raise-error[^>]*APP:INVALID_REASON' }),
    chk('Sub-flows', 'Sub-flow reject-duplicate-return raises APP:DUPLICATE_RETURN when os:contains finds the return id', { flow: 'reject-duplicate-return', has: '<os:contains.*?<raise-error[^>]*APP:DUPLICATE_RETURN' }),
    chk('Sub-flows', 'Sub-flow map-return-to-message is a DataWeave transform with refundAmount, an upper-case reasonCode and channel PORTAL', { flow: 'map-return-to-message', has: '<ee:transform.*?refundAmount.*?upper\\(.*?PORTAL' }),
    chk('Sub-flows', 'Sub-flow queue-return publishes to §{mq.queue} with correlationId and storeId properties'.replace('§', '$'), {
      flow: 'queue-return',
      has: `<anypoint-mq:publish[^>]*destination="${P('mq.queue')}".*?<anypoint-mq:properties>.*?correlationId.*?storeId`,
    }),
    chk('Failure scenarios', 'Failure, MQ down: ANYPOINT-MQ:CONNECTIVITY and ANYPOINT-MQ:RETRY_EXHAUSTED become 503 in the global handler', { in: 'error-handling.xml', has: `${onErr('propagate', 'ANYPOINT-MQ:CONNECTIVITY')}.*?${st(503)}` }),
    chk('Failure scenarios', 'Failure, unsupported reason: APP:INVALID_REASON becomes 422', { in: 'error-handling.xml', has: `${onErr('propagate', 'APP:INVALID_REASON')}[^>]*>.*?${st(422)}` }),
    chk('Failure scenarios', 'Failure, the same return twice: APP:DUPLICATE_RETURN becomes 409 and nothing is published again', { in: 'error-handling.xml', has: `${onErr('propagate', 'APP:DUPLICATE_RETURN')}[^>]*>.*?${st(409)}` }),
    chk('Failure scenarios', 'Failure, unknown return: get-return answers 404 on OS:KEY_NOT_FOUND', { flow: 'get-return', has: `${onErr('propagate', 'OS:KEY_NOT_FOUND')}.*?${st(404)}` }),
    chk('Failure scenarios', 'Failure, poison message: return-dlq-watcher logs at ERROR level with the correlation id', { flow: 'return-dlq-watcher', has: '<logger[^>]*level="ERROR".*?correlationId' }),
    props('Properties', 'config.yaml holds the mq queue, dlq and url keys and the supported returns reasons', ['queue:', 'dlq:', 'url:', 'reasons:']),
    props('Properties', 'config.yaml holds the retry maxAttempts and delayMs', ['maxAttempts:', 'delayMs:']),
    props('Properties', 'secure-config.yaml holds the encrypted clientId and clientSecret', ['clientId:\\s*"?!\\[', 'clientSecret:\\s*"?!\\['], 'secure-config.yaml'),
  ],
  fixedFiles: {
    'src/main/mule/global.xml': mule(['anypoint-mq', 'os', 'secure-properties'], `  <configuration-properties file="config.yaml"/>
  ${SECURE}
  <configuration defaultErrorHandler-ref="global-error-handler"/>

  <anypoint-mq:config name="Anypoint_MQ_Config">
    <anypoint-mq:connection url="§{mq.url}" clientId="§{secure::mq.clientId}" clientSecret="§{secure::mq.clientSecret}">
      <reconnection><reconnect frequency="§{retry.delayMs}" count="§{retry.maxAttempts}"/></reconnection>
    </anypoint-mq:connection>
  </anypoint-mq:config>

  <os:object-store name="Return_Status_Store" persistent="true" entryTtl="30" entryTtlUnit="DAYS"/>`),
    'src/main/mule/returns.xml': mule(['ee', 'os', 'anypoint-mq'], `  <flow name="post-returns">
    <flow-ref name="log-request"/>
    <set-variable variableName="returnId" value="#[payload.returnId]"/>
    <flow-ref name="check-reason-code"/>
    <flow-ref name="reject-duplicate-return"/>
    <flow-ref name="map-return-to-message"/>
    <flow-ref name="queue-return"/>
    <os:store key="#[vars.returnId]" objectStore="Return_Status_Store"><os:value>#["QUEUED"]</os:value></os:store>
    ${status(202)}
    ${dw('{ returnId: vars.returnId, status: "QUEUED" }')}
  </flow>

  <flow name="get-return">
    <flow-ref name="log-request"/>
    <os:retrieve key="#[attributes.uriParams.returnId]" objectStore="Return_Status_Store" target="returnStatus"/>
    ${dw('{ returnId: attributes.uriParams.returnId, status: vars.returnStatus }')}
    <error-handler>
      <on-error-propagate type="OS:KEY_NOT_FOUND">
        ${status(404)}
        <set-payload value="#[output application/json --- { status: 404, message: 'Unknown return', correlationId: correlationId }]"/>
      </on-error-propagate>
    </error-handler>
  </flow>

  <flow name="return-dlq-watcher">
    <anypoint-mq:subscriber config-ref="Anypoint_MQ_Config" destination="§{mq.dlq}" acknowledgementMode="MANUAL"/>
    <set-variable variableName="returnId" value="#[payload.returnId]"/>
    <logger level="ERROR" message="#['Return ' ++ vars.returnId ++ ' reached the dead letter queue, correlationId=' ++ correlationId]"/>
    <os:store key="#[vars.returnId]" objectStore="Return_Status_Store"><os:value>#["FAILED"]</os:value></os:store>
    <anypoint-mq:ack/>
  </flow>

  <sub-flow name="check-reason-code">
    <choice>
      <when expression="#[not ((p('returns.reasons') splitBy ',') contains upper(payload.reason replace ' ' with '_'))]">
        <raise-error type="APP:INVALID_REASON" description="The reason code of the return is not supported"/>
      </when>
    </choice>
  </sub-flow>

  <sub-flow name="reject-duplicate-return">
    <os:contains key="#[vars.returnId]" objectStore="Return_Status_Store" target="alreadyQueued"/>
    <choice>
      <when expression="#[vars.alreadyQueued]">
        <raise-error type="APP:DUPLICATE_RETURN" description="This return was queued before"/>
      </when>
    </choice>
  </sub-flow>

  <sub-flow name="map-return-to-message">
    <ee:transform>
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  returnId:     payload.returnId,
  orderId:      payload.orderId,
  storeId:      payload.storeId,
  sku:          payload.sku,
  qty:          payload.qty,
  refundAmount: payload.amount,
  reasonCode:   upper(payload.reason replace " " with "_"),
  channel:      "PORTAL"
}]]></ee:set-payload></ee:message>
    </ee:transform>
  </sub-flow>

  <sub-flow name="queue-return">
    <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="§{mq.queue}">
      <anypoint-mq:properties>#[{ correlationId: correlationId, storeId: payload.storeId }]</anypoint-mq:properties>
    </anypoint-mq:publish>
  </sub-flow>`),
    'src/main/mule/common.xml': mule(['ee'], `  ${logSub('log-request', 'Request received')}
  `),
    'src/main/mule/error-handling.xml': mule(['ee'], `  <error-handler name="global-error-handler">
    <on-error-propagate type="ANYPOINT-MQ:CONNECTIVITY, ANYPOINT-MQ:RETRY_EXHAUSTED">
      ${status(503)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="APP:INVALID_REASON">
      ${status(422)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="APP:DUPLICATE_RETURN">
      ${status(409)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="ANY">
      ${status(500)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
  </error-handler>\n  ${ERR_SUBS}`),
    'src/main/resources/config.yaml': `http:
  port: "8081"
mq:
  url: "https://mq-eu-central-1.anypoint.mulesoft.com/api/v1"
  queue: "return-requests"
  dlq: "return-requests-dlq"
returns:
  reasons: "DAMAGED,WRONG_ITEM,NOT_AS_DESCRIBED,CHANGED_MIND"
retry:
  maxAttempts: "3"
  delayMs: "2000"
`,
    'src/main/resources/secure-config.yaml': `mq:
  clientId: "![encrypted value]"
  clientSecret: "![encrypted value]"
`,
  },
}

// ---------------------------------------------------------------- Service Bus
const serviceBus = {
  brief:
    'The order service calls POST /pickups when an order is packed. Check that the order holds items and that the phone number is valid, ignore a pickup that was already sent, map the order to a pickup message, and send it to the Azure Service Bus topic with the pickup id as message id, the correlation id and the label PickupReady, then answer 202. GET /pickups/{pickupId} answers the status kept for it. Files: global.xml, pickups.xml, common.xml, error-handling.xml, config.yaml and secure-config.yaml. The APIkit flows call your flows with flow-ref. Handle Service Bus down (503), an empty order (422), a bad phone number (422), a repeated pickup (200 DUPLICATE) and an unknown pickup (404).',
  checks: [
    ...shared('pickups'),
    chk('Global configuration', 'The Service Bus send config uses a SAS connection (azure-service-bus-messaging:sas-connection) with §{sb.namespace}, §{sb.keyName} and the key §{secure::sb.sendKey}'.replaceAll('§', '$'), {
      in: 'global.xml',
      has: `<azure-service-bus-messaging:config.*?<azure-service-bus-messaging:sas-connection(?=[^>]*${P('sb.namespace')})(?=[^>]*${P('sb.keyName')})(?=[^>]*${S('sb.sendKey')})`,
    }),
    chk('Global configuration', 'A persistent object store handled-pickups feeds the idempotent validator and a second one keeps the status of each pickup', { in: 'global.xml', has: '<os:object-store[^>]*persistent="true".*?<os:object-store[^>]*persistent="true"' }),
    chk('Flow post-pickups', 'Flow post-pickups keeps the pickup id in a variable named pickupId', { flow: 'post-pickups', in: 'pickups.xml', has: '<set-variable\\s+variableName="pickupId"' }),
    chk('Flow post-pickups', 'It calls validate-pickup, map-order-to-pickup and send-pickup in a try scope', { flow: 'post-pickups', has: `<try>.*?${fr('validate-pickup')}.*?${fr('map-order-to-pickup')}.*?${fr('send-pickup')}` }),
    chk('Flow post-pickups', 'It stores the status READY of the pickup and answers 202', { flow: 'post-pickups', has: `<os:store.*?READY.*?${st(202)}` }),
    chk('Flow get-pickup', 'Flow get-pickup reads the status of the pickup with os:retrieve', { flow: 'get-pickup', has: '<os:retrieve' }),
    chk('Sub-flows', 'Sub-flow validate-pickup uses validation:is-true for the phone number and a raise-error APP:EMPTY_PICKUP for an order without items', {
      flow: 'validate-pickup',
      has: '<validation:is-true.*?APP:EMPTY_PICKUP|APP:EMPTY_PICKUP.*?<validation:is-true',
    }),
    chk('Sub-flows', 'Sub-flow ignore-repeated-pickup uses idempotent-message-validator on the pickup id', { flow: 'ignore-repeated-pickup', has: '<idempotent-message-validator[^>]*pickupId' }),
    chk('Sub-flows', 'Sub-flow map-order-to-pickup is a DataWeave transform with itemCount (sum of the quantities), phone and status READY', { flow: 'map-order-to-pickup', has: '<ee:transform.*?itemCount.*?sum\\(.*?phone.*?READY' }),
    chk('Sub-flows', 'Sub-flow send-pickup sends to §{sb.topic} with messageId, correlationId and label PickupReady inside until-successful'.replace('§', '$'), {
      flow: 'send-pickup',
      has: `<until-successful.*?<azure-service-bus-messaging:send(?=[^>]*destinationName="${P('sb.topic')}")(?=[^>]*messageId=)(?=[^>]*correlationId=)(?=[^>]*PickupReady)`,
    }),
    chk('Failure scenarios', 'Failure, Service Bus down: MULE:CONNECTIVITY and MULE:RETRY_EXHAUSTED become 503', { in: 'error-handling.xml', has: `${onErr('propagate', 'MULE:RETRY_EXHAUSTED')}.*?${st(503)}|${onErr('propagate', 'MULE:CONNECTIVITY')}.*?${st(503)}` }),
    chk('Failure scenarios', 'Failure, empty order: APP:EMPTY_PICKUP becomes 422', { in: 'error-handling.xml', has: `${onErr('propagate', 'APP:EMPTY_PICKUP')}[^>]*>.*?${st(422)}` }),
    chk('Failure scenarios', 'Failure, bad phone number: VALIDATION:INVALID_BOOLEAN becomes 422', { in: 'error-handling.xml', has: `${onErr('propagate', 'VALIDATION:INVALID_BOOLEAN')}[^>]*>.*?${st(422)}` }),
    chk('Failure scenarios', 'Failure, the same pickup twice: post-pickups catches MULE:DUPLICATE_MESSAGE with on-error-continue and answers 200', { flow: 'post-pickups', has: `${onErr('continue', 'MULE:DUPLICATE_MESSAGE')}.*?${st(200)}` }),
    chk('Failure scenarios', 'Failure, unknown pickup: get-pickup answers 404 on OS:KEY_NOT_FOUND', { flow: 'get-pickup', has: `${onErr('propagate', 'OS:KEY_NOT_FOUND')}.*?${st(404)}` }),
    props('Properties', 'config.yaml holds the sb namespace, keyName, topic and subscription keys', ['namespace:', 'keyName:', 'topic:', 'subscription:']),
    props('Properties', 'config.yaml holds the retry maxAttempts and delayMs', ['maxAttempts:', 'delayMs:']),
    props('Properties', 'secure-config.yaml holds the encrypted sendKey and listenKey', ['sendKey:\\s*"?!\\[', 'listenKey:\\s*"?!\\['], 'secure-config.yaml'),
  ],
  fixedFiles: {
    'src/main/mule/global.xml': mule(['azure-service-bus-messaging', 'os', 'secure-properties'], `  <configuration-properties file="config.yaml"/>
  ${SECURE}
  <configuration defaultErrorHandler-ref="global-error-handler"/>

  <azure-service-bus-messaging:config name="Send_Config">
    <azure-service-bus-messaging:sas-connection namespace="§{sb.namespace}" sharedAccessKeyName="§{sb.keyName}" sharedAccessKey="§{secure::sb.sendKey}">
      <reconnection><reconnect frequency="§{retry.delayMs}" count="§{retry.maxAttempts}"/></reconnection>
    </azure-service-bus-messaging:sas-connection>
  </azure-service-bus-messaging:config>

  <os:object-store name="Handled_Pickups" persistent="true" entryTtl="2" entryTtlUnit="DAYS"/>
  <os:object-store name="Pickup_Status_Store" persistent="true" entryTtl="7" entryTtlUnit="DAYS"/>`),
    'src/main/mule/pickups.xml': mule(['ee', 'os', 'validation', 'azure-service-bus-messaging'], `  <flow name="post-pickups">
    <flow-ref name="log-request"/>
    <set-variable variableName="pickupId" value="#[payload.pickupId]"/>
    <try>
      <flow-ref name="validate-pickup"/>
      <flow-ref name="ignore-repeated-pickup"/>
      <flow-ref name="map-order-to-pickup"/>
      <flow-ref name="send-pickup"/>
      <os:store key="#[vars.pickupId]" objectStore="Pickup_Status_Store"><os:value>#["READY"]</os:value></os:store>
      ${status(202)}
      ${dw('{ pickupId: vars.pickupId, status: "ACCEPTED" }')}
      <error-handler>
        <on-error-continue type="MULE:DUPLICATE_MESSAGE">
          <logger level="WARN" message="#['Pickup ' ++ vars.pickupId ++ ' was sent before, nothing is sent again']"/>
          ${status(200)}
          ${dw('{ pickupId: vars.pickupId, status: "DUPLICATE" }')}
        </on-error-continue>
      </error-handler>
    </try>
  </flow>

  <flow name="get-pickup">
    <flow-ref name="log-request"/>
    <os:retrieve key="#[attributes.uriParams.pickupId]" objectStore="Pickup_Status_Store" target="pickupStatus"/>
    ${dw('{ pickupId: attributes.uriParams.pickupId, status: vars.pickupStatus }')}
    <error-handler>
      <on-error-propagate type="OS:KEY_NOT_FOUND">
        ${status(404)}
        <set-payload value="#[output application/json --- { status: 404, message: 'Unknown pickup', correlationId: correlationId }]"/>
      </on-error-propagate>
    </error-handler>
  </flow>

  <sub-flow name="validate-pickup">
    <choice>
      <when expression="#[isEmpty(payload.items)]">
        <raise-error type="APP:EMPTY_PICKUP" description="The order holds no items"/>
      </when>
    </choice>
    <validation:is-true expression="#[payload.customer.phone matches /^\\+?[0-9]{7,15}$/]" message="The phone number is not valid"/>
  </sub-flow>

  <sub-flow name="ignore-repeated-pickup">
    <idempotent-message-validator idExpression="#[vars.pickupId]" objectStore="Handled_Pickups"/>
  </sub-flow>

  <sub-flow name="map-order-to-pickup">
    <ee:transform>
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  pickupId:  payload.pickupId,
  orderId:   payload.orderId,
  storeId:   payload.storeId,
  itemCount: sum(payload.items.qty),
  phone:     payload.customer.phone,
  status:    "READY"
}]]></ee:set-payload></ee:message>
    </ee:transform>
  </sub-flow>

  <sub-flow name="send-pickup">
    <until-successful maxRetries="§{retry.maxAttempts}" millisBetweenRetries="§{retry.delayMs}">
      <azure-service-bus-messaging:send config-ref="Send_Config" destinationName="§{sb.topic}" messageId="#[vars.pickupId]" correlationId="#[correlationId]" label="PickupReady" properties="#[{ storeId: payload.storeId }]"/>
    </until-successful>
  </sub-flow>`),
    'src/main/mule/common.xml': mule(['ee'], `  ${logSub('log-request', 'Request received')}
  `),
    'src/main/mule/error-handling.xml': mule(['ee'], `  <error-handler name="global-error-handler">
    <on-error-propagate type="MULE:RETRY_EXHAUSTED, MULE:CONNECTIVITY">
      ${status(503)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="APP:EMPTY_PICKUP">
      ${status(422)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="VALIDATION:INVALID_BOOLEAN">
      ${status(422)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="ANY">
      ${status(500)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
  </error-handler>\n  ${ERR_SUBS}`),
    'src/main/resources/config.yaml': `http:
  port: "8081"
sb:
  namespace: "brightmart-pickups"
  keyName: "RootManageSharedAccessKey"
  topic: "store-pickups"
  subscription: "store-system"
retry:
  maxAttempts: "3"
  delayMs: "2000"
`,
    'src/main/resources/secure-config.yaml': `sb:
  sendKey: "![encrypted value]"
  listenKey: "![encrypted value]"
`,
  },
}

// ---------------------------------------------------------------- SFTP
const SFTP_DB = (cfg) => `<db:config name="${cfg}">
    <db:mssql-connection host="§{db.host}" port="§{db.port}" databaseName="§{db.database}" user="§{db.user}" password="§{secure::db.password}"/>
  </db:config>`
const sftp = {
  brief:
    'The supplier Glenmore drops semicolon separated stock files into an SFTP folder. A listener picks up each CSV, maps its lines (item code to SKU, site code to warehouse, on hand to available), upserts every row into SQL Server (update first, insert when no row was updated), then moves the file to the archive folder. A file with an unknown site or a broken line goes to the error folder. The API lists files (GET /stock-files), reads one (GET /stock-files/{name}) and replays an error file (POST /stock-files/{name}/replay). Files: global.xml, stock-files.xml, common.xml, error-handling.xml, config.yaml, secure-config.yaml. The APIkit flows call your flows with flow-ref. Handle a bad record, an empty file, a missing file (404), SFTP down (503) and the database down.',
  checks: [
    ...shared('stock-files'),
    chk('Global configuration', 'The SFTP config connects with §{sftp.host}, §{sftp.port}, §{sftp.user}, the key §{secure::sftp.identityFile} and §{sftp.knownHosts}'.replaceAll('§', '$'), {
      in: 'global.xml',
      has: `<sftp:config.*?<sftp:connection(?=[^>]*${P('sftp.host')})(?=[^>]*${P('sftp.port')})(?=[^>]*${P('sftp.user')})(?=[^>]*${S('sftp.identityFile')})(?=[^>]*${P('sftp.knownHosts')})`,
    }),
    chk('Global configuration', 'The SQL Server config uses db.host, db.port, db.database, db.user and §{secure::db.password}'.replace('§', '$'), { in: 'global.xml', has: `<db:config.*?<db:mssql-connection(?=[^>]*${P('db.host')})(?=[^>]*${P('db.database')})(?=[^>]*${S('db.password')})` }),
    chk('Flow stock-file-listener', 'Flow stock-file-listener starts with sftp:listener on §{sftp.inDir}, matching *.csv, with a fixed frequency'.replace('§', '$'), {
      flow: 'stock-file-listener',
      has: `<sftp:listener[^>]*directory="${P('sftp.inDir')}".*?<fixed-frequency.*?<sftp:matcher[^>]*\\*\\.csv`,
    }),
    chk('Flow stock-file-listener', 'It calls parse-stock-lines, upsert-stock-rows and archive-stock-file in this order', { flow: 'stock-file-listener', has: `${fr('parse-stock-lines')}.*?${fr('upsert-stock-rows')}.*?${fr('archive-stock-file')}` }),
    chk('Flow list-stock-files', 'Flow list-stock-files lists the folder with sftp:list and answers the file names', { flow: 'list-stock-files', has: '<sftp:list' }),
    chk('Flow get-stock-file', 'Flow get-stock-file reads one file with sftp:read from the archive folder', { flow: 'get-stock-file', has: `<sftp:read[^>]*sftp\\.archiveDir` }),
    chk('Flow replay-stock-file', 'Flow replay-stock-file moves the file from the error folder back to the in folder with sftp:move', { flow: 'replay-stock-file', has: `<sftp:move[^>]*${P('sftp.errorDir')}.*?${P('sftp.inDir')}|<sftp:move[^>]*${P('sftp.inDir')}.*?${P('sftp.errorDir')}` }),
    chk('Sub-flows', 'Sub-flow parse-stock-lines reads the CSV with separator ";", prefixes the SKU with GLM- and raises APP:EMPTY_FILE for a file without lines', {
      flow: 'parse-stock-lines',
      has: 'application/csv separator=";".*?GLM-|APP:EMPTY_FILE',
    }),
    chk('Sub-flows', 'Sub-flow parse-stock-lines maps the site to a warehouse and fails with fail() for an unknown site', { flow: 'parse-stock-lines', has: 'fail\\(' }),
    chk('Sub-flows', 'Sub-flow upsert-stock-rows loops with foreach and calls upsert-stock-row', { flow: 'upsert-stock-rows', has: `<foreach>.*?${fr('upsert-stock-row')}` }),
    chk('Sub-flows', 'Sub-flow upsert-stock-row runs db:update first and a db:insert inside a choice when affectedRows is 0', { flow: 'upsert-stock-row', has: '<db:update.*?<choice>.*?affectedRows == 0.*?<db:insert' }),
    chk('Sub-flows', 'Sub-flows archive-stock-file and reject-stock-file move the file to §{sftp.archiveDir} and §{sftp.errorDir}'.replaceAll('§', '$'), { in: 'common.xml', has: `<sub-flow\\s+name="archive-stock-file".*?${P('sftp.archiveDir')}.*?<sub-flow\\s+name="reject-stock-file".*?${P('sftp.errorDir')}` }),
    chk('Failure scenarios', 'Failure, bad record: stock-file-listener catches EXPRESSION and CSV:PARSE with on-error-continue and calls reject-stock-file', { flow: 'stock-file-listener', has: `${onErr('continue', 'EXPRESSION')}.*?${fr('reject-stock-file')}` }),
    chk('Failure scenarios', 'Failure, empty file: APP:EMPTY_FILE is caught with on-error-continue and the file goes to the archive folder', { flow: 'stock-file-listener', has: `${onErr('continue', 'APP:EMPTY_FILE')}.*?${fr('archive-stock-file')}` }),
    chk('Failure scenarios', 'Failure, file not found: SFTP:FILE_DOESNT_EXIST becomes 404 in the global handler', { in: 'error-handling.xml', has: `${onErr('propagate', 'SFTP:FILE_DOESNT_EXIST')}.*?${st(404)}` }),
    chk('Failure scenarios', 'Failure, SFTP server down: SFTP:CONNECTIVITY becomes 503', { in: 'error-handling.xml', has: `${onErr('propagate', 'SFTP:CONNECTIVITY')}.*?${st(503)}` }),
    chk('Failure scenarios', 'Failure, database down: DB:CONNECTIVITY is logged and the file stays in the in folder for the next poll', { in: 'error-handling.xml', has: `${onErr('propagate', 'DB:CONNECTIVITY')}.*?<logger` }),
    props('Properties', 'config.yaml holds the sftp folders inDir, archiveDir and errorDir, the host, port and user and timeBetweenSizeCheck', ['inDir:', 'archiveDir:', 'errorDir:', 'host:', 'timeBetweenSizeCheck:']),
    props('Properties', 'config.yaml holds the polling frequency pollMs and the db host, port and database', ['pollMs:', 'database:']),
    props('Properties', 'secure-config.yaml holds the encrypted sftp identityFile and db password', ['identityFile:\\s*"?!\\[', 'password:\\s*"?!\\['], 'secure-config.yaml'),
  ],
  fixedFiles: {
    'src/main/mule/global.xml': mule(['sftp', 'db', 'secure-properties'], `  <configuration-properties file="config.yaml"/>
  ${SECURE}
  <configuration defaultErrorHandler-ref="global-error-handler"/>

  <sftp:config name="SFTP_Config">
    <sftp:connection host="§{sftp.host}" port="§{sftp.port}" username="§{sftp.user}" identityFile="§{secure::sftp.identityFile}" knownHostsFile="§{sftp.knownHosts}">
      <reconnection><reconnect frequency="§{retry.delayMs}" count="§{retry.maxAttempts}"/></reconnection>
    </sftp:connection>
  </sftp:config>
  ${SFTP_DB('Stock_DB_Config')}`),
    'src/main/mule/stock-files.xml': mule(['ee', 'sftp', 'db'], `  <flow name="stock-file-listener">
    <sftp:listener config-ref="SFTP_Config" directory="§{sftp.inDir}" autoDelete="false" timeBetweenSizeCheck="§{sftp.timeBetweenSizeCheck}" timeBetweenSizeCheckUnit="SECONDS">
      <scheduling-strategy><fixed-frequency frequency="§{sftp.pollMs}"/></scheduling-strategy>
      <sftp:matcher filenamePattern="*.csv"/>
    </sftp:listener>
    <set-variable variableName="filePath" value="#[attributes.path]"/>
    <set-variable variableName="fileName" value="#[attributes.fileName]"/>
    <flow-ref name="log-request"/>
    <flow-ref name="parse-stock-lines"/>
    <flow-ref name="upsert-stock-rows"/>
    <flow-ref name="archive-stock-file"/>
    <error-handler>
      <on-error-continue type="APP:EMPTY_FILE">
        <logger level="WARN" message="#['Empty stock file ' ++ vars.fileName ++ ' is archived']"/>
        <flow-ref name="archive-stock-file"/>
      </on-error-continue>
      <on-error-continue type="EXPRESSION, CSV:PARSE">
        <logger level="ERROR" message="#['Stock file ' ++ vars.fileName ++ ' rejected: ' ++ (error.description default '')]"/>
        <flow-ref name="reject-stock-file"/>
      </on-error-continue>
    </error-handler>
  </flow>

  <flow name="list-stock-files">
    <flow-ref name="log-request"/>
    <sftp:list config-ref="SFTP_Config" directoryPath="§{sftp.archiveDir}"/>
    ${dw('{ files: payload map (f) -> f.attributes.fileName }')}
  </flow>

  <flow name="get-stock-file">
    <flow-ref name="log-request"/>
    <sftp:read config-ref="SFTP_Config" path="#[p('sftp.archiveDir') ++ '/' ++ attributes.uriParams.name]"/>
  </flow>

  <flow name="replay-stock-file">
    <flow-ref name="log-request"/>
    <sftp:move config-ref="SFTP_Config" sourcePath="#[p('sftp.errorDir') ++ '/' ++ attributes.uriParams.name]" targetPath="§{sftp.inDir}" overwrite="true"/>
    ${status(202)}
    ${dw('{ name: attributes.uriParams.name, status: "REPLAY QUEUED" }')}
  </flow>

  <sub-flow name="parse-stock-lines">
    <ee:transform>
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/csv separator=";"
output application/java
var sites = { "D1": "DUB-1", "R2": "ROT-2" }
---
payload map (line) -> {
  sku: "GLM-" ++ line.item_code,
  warehouse: sites[line.site] default fail("Unknown site " ++ line.site),
  available: line.on_hand as Number,
  supplier: "GLENMORE",
  file_name: vars.fileName
}]]></ee:set-payload></ee:message>
    </ee:transform>
    <choice>
      <when expression="#[isEmpty(payload)]">
        <raise-error type="APP:EMPTY_FILE" description="The stock file holds no lines"/>
      </when>
    </choice>
  </sub-flow>

  <sub-flow name="upsert-stock-rows">
    <foreach>
      <flow-ref name="upsert-stock-row"/>
    </foreach>
  </sub-flow>

  <sub-flow name="upsert-stock-row">
    <db:update config-ref="Stock_DB_Config">
      <db:sql>UPDATE dbo.supplier_stock SET available = :available, supplier = :supplier, file_name = :file_name, updated_at = SYSDATETIME() WHERE sku = :sku AND warehouse = :warehouse</db:sql>
      <db:input-parameters>#[payload]</db:input-parameters>
    </db:update>
    <choice>
      <when expression="#[payload.affectedRows == 0]">
        <db:insert config-ref="Stock_DB_Config">
          <db:sql>INSERT INTO dbo.supplier_stock (sku, warehouse, available, supplier, file_name) VALUES (:sku, :warehouse, :available, :supplier, :file_name)</db:sql>
          <db:input-parameters>#[payload]</db:input-parameters>
        </db:insert>
      </when>
    </choice>
  </sub-flow>`),
    'src/main/mule/common.xml': mule(['ee', 'sftp'], `  ${logSub('log-request', 'Stock file or request received')}
  <sub-flow name="archive-stock-file">
    <sftp:move config-ref="SFTP_Config" sourcePath="#[vars.filePath]" targetPath="§{sftp.archiveDir}" overwrite="true"/>
  </sub-flow>
  <sub-flow name="reject-stock-file">
    <sftp:move config-ref="SFTP_Config" sourcePath="#[vars.filePath]" targetPath="§{sftp.errorDir}" overwrite="true"/>
  </sub-flow>`),
    'src/main/mule/error-handling.xml': mule(['ee'], `  <error-handler name="global-error-handler">
    <on-error-propagate type="SFTP:FILE_DOESNT_EXIST">
      ${status(404)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="SFTP:CONNECTIVITY">
      ${status(503)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="DB:CONNECTIVITY">
      <logger level="ERROR" message="#['Database is down, the file stays in the in folder for the next poll, correlationId=' ++ correlationId]"/>
      ${status(503)}
    </on-error-propagate>
    <on-error-propagate type="ANY">
      ${status(500)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
  </error-handler>\n  ${ERR_SUBS}`),
    'src/main/resources/config.yaml': `http:
  port: "8081"
sftp:
  host: "sftp.glenmore.example"
  port: "22"
  user: "stock-reader"
  knownHosts: "/opt/mule/known_hosts"
  inDir: "/stock/in"
  archiveDir: "/stock/archive"
  errorDir: "/stock/error"
  timeBetweenSizeCheck: "5"
  pollMs: "60000"
db:
  host: "stock-db.internal"
  port: "1433"
  database: "warehouse"
  user: "stock_writer"
retry:
  maxAttempts: "3"
  delayMs: "2000"
`,
    'src/main/resources/secure-config.yaml': `sftp:
  identityFile: "![encrypted value]"
db:
  password: "![encrypted value]"
`,
  },
}

// ---------------------------------------------------------------- FTP
const ftp = {
  brief:
    'The partner Kestrel drops zipped price lists into an FTP folder. A listener takes each *.zip, extracts the pipe separated CSV, maps net price in cents to a price and the validity date, and upserts every row into Oracle without letting an older price win: update only when the stored price is not newer, insert when the SKU is new, keep when a newer price is stored. The zip then moves to the done folder; a damaged archive (for example sent in ASCII mode) goes to the error folder. The API lists files (GET /price-files), reads one (GET /price-files/{name}) and replays an error file (POST /price-files/{name}/replay). Files: global.xml, price-files.xml, common.xml, error-handling.xml, config.yaml, secure-config.yaml. The APIkit flows call your flows with flow-ref. Handle a damaged zip, a missing file (404), FTP down (503) and Oracle down.',
  checks: [
    ...shared('price-files'),
    chk('Global configuration', 'The FTP config connects with §{ftp.host}, §{ftp.port}, §{ftp.user}, §{secure::ftp.password}, §{ftp.passive} and §{ftp.transferMode}'.replaceAll('§', '$'), {
      in: 'global.xml',
      has: `<ftp:config.*?<ftp:connection(?=[^>]*${P('ftp.host')})(?=[^>]*${S('ftp.password')})(?=[^>]*${P('ftp.passive')})(?=[^>]*${P('ftp.transferMode')})`,
    }),
    chk('Global configuration', 'The Oracle config connects with db.host, db.port, db.service, db.user and §{secure::db.password}'.replace('§', '$'), { in: 'global.xml', has: `<db:config.*?<db:oracle-connection(?=[^>]*${P('db.service')})(?=[^>]*${S('db.password')})` }),
    chk('Flow price-file-listener', 'Flow price-file-listener starts with ftp:listener on §{ftp.inDir}, matching *.zip, with a fixed frequency'.replace('§', '$'), { flow: 'price-file-listener', has: `<ftp:listener[^>]*directory="${P('ftp.inDir')}".*?<fixed-frequency.*?<ftp:matcher[^>]*\\*\\.zip` }),
    chk('Flow price-file-listener', 'It keeps the file name and path in variables and calls unzip-price-file, map-price-rows, upsert-price-rows and archive-price-file in this order', {
      flow: 'price-file-listener',
      has: `variableName="fileName".*?${fr('unzip-price-file')}.*?${fr('map-price-rows')}.*?${fr('upsert-price-rows')}.*?${fr('archive-price-file')}`,
    }),
    chk('Flow list-price-files', 'Flow list-price-files lists the done folder with ftp:list', { flow: 'list-price-files', has: '<ftp:list' }),
    chk('Flow get-price-file', 'Flow get-price-file reads one file with ftp:read', { flow: 'get-price-file', has: '<ftp:read' }),
    chk('Flow replay-price-file', 'Flow replay-price-file moves the file from the error folder back to the in folder with ftp:move', { flow: 'replay-price-file', has: `<ftp:move[^>]*${P('ftp.errorDir')}.*?${P('ftp.inDir')}|<ftp:move[^>]*${P('ftp.inDir')}.*?${P('ftp.errorDir')}` }),
    chk('Sub-flows', 'Sub-flow unzip-price-file extracts the archive with compression:extract and compression:zip-extractor', { flow: 'unzip-price-file', has: '<compression:extract.*?<compression:zip-extractor' }),
    chk('Sub-flows', 'Sub-flow map-price-rows reads the CSV with separator "|" and maps NET_PRICE_CT / 100 to price and VALID_FROM to a Date with format yyyyMMdd', { flow: 'map-price-rows', has: '<ee:transform.*?separator.*?NET_PRICE_CT.*?100.*?yyyyMMdd' }),
    chk('Sub-flows', 'Sub-flow upsert-price-rows loops with foreach and calls upsert-price-row', { flow: 'upsert-price-rows', has: `<foreach>.*?${fr('upsert-price-row')}` }),
    chk('Sub-flows', 'Sub-flow upsert-price-row updates only when VALID_FROM is not newer, then inserts the new SKU or logs that a newer price was kept', { flow: 'upsert-price-row', has: '<db:update.*?VALID_FROM &lt;= :validFrom.*?<choice>.*?<db:insert.*?<otherwise>.*?<logger' }),
    chk('Sub-flows', 'Sub-flows archive-price-file and reject-price-file move the file to §{ftp.doneDir} and §{ftp.errorDir}'.replaceAll('§', '$'), { in: 'common.xml', has: `<sub-flow\\s+name="archive-price-file".*?${P('ftp.doneDir')}.*?<sub-flow\\s+name="reject-price-file".*?${P('ftp.errorDir')}` }),
    chk('Failure scenarios', 'Failure, damaged zip: price-file-listener catches COMPRESSION:INVALID_ARCHIVE and EXPRESSION with on-error-continue and calls reject-price-file', { flow: 'price-file-listener', has: `${onErr('continue', 'COMPRESSION:INVALID_ARCHIVE')}.*?${fr('reject-price-file')}` }),
    chk('Failure scenarios', 'Failure, older price in the file: the row is skipped with a log line and the zip still moves to the done folder', { flow: 'upsert-price-row', has: '<otherwise>.*?<logger[^>]*older|<otherwise>.*?<logger[^>]*newer' }),
    chk('Failure scenarios', 'Failure, file not found: FTP:FILE_DOESNT_EXIST becomes 404 in the global handler', { in: 'error-handling.xml', has: `${onErr('propagate', 'FTP:FILE_DOESNT_EXIST')}.*?${st(404)}` }),
    chk('Failure scenarios', 'Failure, FTP server down: FTP:CONNECTIVITY becomes 503', { in: 'error-handling.xml', has: `${onErr('propagate', 'FTP:CONNECTIVITY')}.*?${st(503)}` }),
    chk('Failure scenarios', 'Failure, Oracle down: DB:CONNECTIVITY is logged and the zip stays in the in folder for the next poll', { in: 'error-handling.xml', has: `${onErr('propagate', 'DB:CONNECTIVITY')}.*?<logger` }),
    props('Properties', 'config.yaml holds the ftp folders inDir, doneDir and errorDir, host, port, passive and transferMode', ['inDir:', 'doneDir:', 'errorDir:', 'passive:', 'transferMode:']),
    props('Properties', 'config.yaml holds the polling frequency pollMs and the db service', ['pollMs:', 'service:']),
    props('Properties', 'secure-config.yaml holds the encrypted ftp and db passwords', ['ftp:.*?password:\\s*"?!\\[', 'db:.*?password:\\s*"?!\\['], 'secure-config.yaml'),
  ],
  fixedFiles: {
    'src/main/mule/global.xml': mule(['ftp', 'db', 'secure-properties'], `  <configuration-properties file="config.yaml"/>
  ${SECURE}
  <configuration defaultErrorHandler-ref="global-error-handler"/>

  <ftp:config name="FTP_Config">
    <ftp:connection host="§{ftp.host}" port="§{ftp.port}" username="§{ftp.user}" password="§{secure::ftp.password}" passive="§{ftp.passive}" transferMode="§{ftp.transferMode}">
      <reconnection><reconnect frequency="§{retry.delayMs}" count="§{retry.maxAttempts}"/></reconnection>
    </ftp:connection>
  </ftp:config>
  <db:config name="Pricing_DB_Config">
    <db:oracle-connection host="§{db.host}" port="§{db.port}" serviceName="§{db.service}" user="§{db.user}" password="§{secure::db.password}"/>
  </db:config>`),
    'src/main/mule/price-files.xml': mule(['ee', 'ftp', 'db', 'compression'], `  <flow name="price-file-listener">
    <ftp:listener config-ref="FTP_Config" directory="§{ftp.inDir}" timeBetweenSizeCheck="2" timeBetweenSizeCheckUnit="SECONDS">
      <scheduling-strategy><fixed-frequency frequency="§{ftp.pollMs}"/></scheduling-strategy>
      <ftp:matcher filenamePattern="*.zip"/>
    </ftp:listener>
    <set-variable variableName="fileName" value="#[attributes.fileName]"/>
    <set-variable variableName="filePath" value="#[attributes.path]"/>
    <flow-ref name="log-request"/>
    <flow-ref name="unzip-price-file"/>
    <flow-ref name="map-price-rows"/>
    <flow-ref name="upsert-price-rows"/>
    <flow-ref name="archive-price-file"/>
    <error-handler>
      <on-error-continue type="COMPRESSION:INVALID_ARCHIVE, EXPRESSION">
        <logger level="ERROR" message="#['Price file ' ++ vars.fileName ++ ' rejected: ' ++ (error.description default '')]"/>
        <flow-ref name="reject-price-file"/>
      </on-error-continue>
    </error-handler>
  </flow>

  <flow name="list-price-files">
    <flow-ref name="log-request"/>
    <ftp:list config-ref="FTP_Config" directoryPath="§{ftp.doneDir}"/>
    ${dw('{ files: payload map (f) -> f.attributes.fileName }')}
  </flow>

  <flow name="get-price-file">
    <flow-ref name="log-request"/>
    <ftp:read config-ref="FTP_Config" path="#[p('ftp.doneDir') ++ '/' ++ attributes.uriParams.name]"/>
  </flow>

  <flow name="replay-price-file">
    <flow-ref name="log-request"/>
    <ftp:move config-ref="FTP_Config" sourcePath="#[p('ftp.errorDir') ++ '/' ++ attributes.uriParams.name]" targetPath="§{ftp.inDir}" overwrite="true"/>
    ${status(202)}
    ${dw('{ name: attributes.uriParams.name, status: "REPLAY QUEUED" }')}
  </flow>

  <sub-flow name="unzip-price-file">
    <compression:extract>
      <compression:compressed>#[payload]</compression:compressed>
      <compression:extractor><compression:zip-extractor/></compression:extractor>
    </compression:extract>
  </sub-flow>

  <sub-flow name="map-price-rows">
    <ee:transform>
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
var prices = read(valuesOf(payload)[0], "application/csv", { separator: "|" })
---
prices map (p) -> {
  sku: "KF-" ++ p.ART_NO,
  price: (p.NET_PRICE_CT as Number) / 100,
  currency: p.CURR,
  validFrom: p.VALID_FROM as Date { format: "yyyyMMdd" },
  file: vars.fileName
}]]></ee:set-payload></ee:message>
    </ee:transform>
  </sub-flow>

  <sub-flow name="upsert-price-rows">
    <foreach>
      <flow-ref name="upsert-price-row"/>
    </foreach>
  </sub-flow>

  <sub-flow name="upsert-price-row">
    <set-variable variableName="row" value="#[payload]"/>
    <db:update config-ref="Pricing_DB_Config">
      <db:sql>UPDATE BRIGHTMART.SUPPLIER_PRICES SET PRICE = :price, CURRENCY = :currency, VALID_FROM = :validFrom, FILE_NAME = :file WHERE SKU = :sku AND VALID_FROM &lt;= :validFrom</db:sql>
      <db:input-parameters>#[vars.row]</db:input-parameters>
    </db:update>
    <choice>
      <when expression="#[payload.affectedRows == 0]">
        <db:select config-ref="Pricing_DB_Config">
          <db:sql>SELECT COUNT(*) AS N FROM BRIGHTMART.SUPPLIER_PRICES WHERE SKU = :sku</db:sql>
          <db:input-parameters>#[vars.row]</db:input-parameters>
        </db:select>
        <choice>
          <when expression="#[payload[0].N == 0]">
            <db:insert config-ref="Pricing_DB_Config">
              <db:sql>INSERT INTO BRIGHTMART.SUPPLIER_PRICES (SKU, PRICE, CURRENCY, VALID_FROM, FILE_NAME) VALUES (:sku, :price, :currency, :validFrom, :file)</db:sql>
              <db:input-parameters>#[vars.row]</db:input-parameters>
            </db:insert>
          </when>
          <otherwise>
            <logger level="WARN" message="#['A newer price is stored for ' ++ vars.row.sku ++ ', the older price of the file is skipped']"/>
          </otherwise>
        </choice>
      </when>
    </choice>
  </sub-flow>`),
    'src/main/mule/common.xml': mule(['ee', 'ftp'], `  ${logSub('log-request', 'Price file or request received')}
  <sub-flow name="archive-price-file">
    <ftp:move config-ref="FTP_Config" sourcePath="#[vars.filePath]" targetPath="§{ftp.doneDir}" overwrite="true"/>
  </sub-flow>
  <sub-flow name="reject-price-file">
    <ftp:move config-ref="FTP_Config" sourcePath="#[vars.filePath]" targetPath="§{ftp.errorDir}" overwrite="true"/>
  </sub-flow>`),
    'src/main/mule/error-handling.xml': mule(['ee'], `  <error-handler name="global-error-handler">
    <on-error-propagate type="FTP:FILE_DOESNT_EXIST">
      ${status(404)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="FTP:CONNECTIVITY">
      ${status(503)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="DB:CONNECTIVITY">
      <logger level="ERROR" message="#['Oracle is down, the zip stays in the in folder for the next poll, correlationId=' ++ correlationId]"/>
      ${status(503)}
    </on-error-propagate>
    <on-error-propagate type="ANY">
      ${status(500)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
  </error-handler>\n  ${ERR_SUBS}`),
    'src/main/resources/config.yaml': `http:
  port: "8081"
ftp:
  host: "ftp.kestrel.example"
  port: "21"
  user: "price-reader"
  passive: "true"
  transferMode: "BINARY"
  inDir: "/prices/in"
  doneDir: "/prices/done"
  errorDir: "/prices/error"
  pollMs: "300000"
db:
  host: "pricing-db.internal"
  port: "1521"
  service: "BMPRICE"
  user: "price_writer"
retry:
  maxAttempts: "3"
  delayMs: "2000"
`,
    'src/main/resources/secure-config.yaml': `ftp:
  password: "![encrypted value]"
db:
  password: "![encrypted value]"
`,
  },
}

// ---------------------------------------------------------------- Azure Blob
const azureBlob = {
  brief:
    'Billing posts each invoice to the Invoice Documents API. Validate it, build the blob path container/invoices/yyyy/MM/dd/invoiceId.pdf, upload the PDF with Put Blob that never overwrites (If-None-Match *), then add one line to the daily manifest with Append Block, and answer 201. A blob that is already there (409) answers 200. When storage is down or the SAS is refused, park the invoice in an object store and answer 202; a scheduled flow writes the parked invoices later. GET /invoices/{invoiceId} answers the blob properties. Files: global.xml, invoices.xml, common.xml, error-handling.xml, config.yaml, secure-config.yaml. The APIkit flows call your flows with flow-ref. Handle storage down, a repeated invoice, an expired SAS, a bad invoice (400) and an unknown invoice (404).',
  checks: [
    ...shared('invoices'),
    chk('Global configuration', 'The HTTP request config reaches §{blob.account}.blob.core.windows.net over HTTPS on port 443'.replace('§', '$'), { in: 'global.xml', has: `<http:request-config.*?<http:request-connection(?=[^>]*HTTPS)(?=[^>]*${P('blob.account')}\\.blob\\.core\\.windows\\.net)` }),
    chk('Global configuration', 'Two persistent object stores: invoice-retry for parked invoices and one for the status of invoices', { in: 'global.xml', has: '<os:object-store[^>]*persistent="true".*?<os:object-store[^>]*persistent="true"' }),
    chk('Flow post-invoices', 'Flow post-invoices calls validate-invoice, build-blob-path, put-invoice-blob and append-manifest-line in a try scope', { flow: 'post-invoices', in: 'invoices.xml', has: `<try>.*?${fr('validate-invoice')}.*?${fr('build-blob-path')}.*?${fr('put-invoice-blob')}.*?${fr('append-manifest-line')}` }),
    chk('Flow post-invoices', 'It answers 201 with the blob path after the manifest line is added', { flow: 'post-invoices', has: `${fr('append-manifest-line')}.*?${st(201)}` }),
    chk('Flow get-invoice', 'Flow get-invoice asks the blob with an http:request using the method HEAD', { flow: 'get-invoice', has: '<http:request[^>]*method="HEAD"' }),
    chk('Flow invoice-retry-flow', 'Flow invoice-retry-flow starts with a scheduler and reads the parked keys with os:retrieve-all-keys', { flow: 'invoice-retry-flow', has: '<scheduler>.*?<os:retrieve-all-keys' }),
    chk('Flow invoice-retry-flow', 'It loops with foreach over the parked invoices, writes each one with put-invoice-blob and removes it with os:remove', { flow: 'invoice-retry-flow', has: `<foreach>.*?${fr('put-invoice-blob')}.*?<os:remove` }),
    chk('Sub-flows', 'Sub-flow validate-invoice raises APP:INVALID_INVOICE from a choice when invoiceId, amount or pdf is missing', { flow: 'validate-invoice', has: '<choice>.*?<raise-error[^>]*APP:INVALID_INVOICE' }),
    chk('Sub-flows', 'Sub-flow build-blob-path sets blobPath with the container, invoices, the yyyy/MM/dd date and the invoice id with .pdf, and manifestLine as CSV', { flow: 'build-blob-path', has: 'blobPath.*?§{blob\\.container}|blobPath.*?p\\(.blob\\.container.'.replace('§', '\\$') + '.*?yyyy/MM/dd.*?\\.pdf.*?manifestLine' }),
    chk('Sub-flows', 'Sub-flow put-invoice-blob does a PUT with x-ms-blob-type BlockBlob, If-None-Match *, and the SAS from §{secure::blob.sas}'.replace('§', '$'), { flow: 'put-invoice-blob', has: '<http:request[^>]*method="PUT".*?x-ms-blob-type.*?BlockBlob.*?If-None-Match.*?secure::blob\\.sas' }),
    chk('Sub-flows', 'Sub-flow append-manifest-line does a PUT with comp=appendblock', { flow: 'append-manifest-line', has: '<http:request[^>]*method="PUT"[^>]*appendblock' }),
    chk('Sub-flows', 'Sub-flow park-invoice-for-retry stores the invoice in the retry object store with os:store', { flow: 'park-invoice-for-retry', has: '<os:store[^>]*retry' }),
    chk('Failure scenarios', 'Failure, storage down: post-invoices catches HTTP:SERVICE_UNAVAILABLE and HTTP:CONNECTIVITY with on-error-continue, calls park-invoice-for-retry and answers 202', { flow: 'post-invoices', has: `${onErr('continue', 'HTTP:SERVICE_UNAVAILABLE')}.*?${fr('park-invoice-for-retry')}.*?${st(202)}` }),
    chk('Failure scenarios', 'Failure, the same invoice twice: HTTP:CONFLICT (409 BlobAlreadyExists) is treated as done and answers 200', { flow: 'post-invoices', has: `${onErr('continue', 'HTTP:CONFLICT')}.*?${st(200)}` }),
    chk('Failure scenarios', 'Failure, SAS refused: HTTP:FORBIDDEN is logged at ERROR level and the invoice is parked', { flow: 'post-invoices', has: `${onErr('continue', 'HTTP:FORBIDDEN')}.*?<logger[^>]*level="ERROR".*?${fr('park-invoice-for-retry')}` }),
    chk('Failure scenarios', 'Failure, bad invoice: APP:INVALID_INVOICE becomes 400 in the global handler', { in: 'error-handling.xml', has: `${onErr('propagate', 'APP:INVALID_INVOICE')}.*?${st(400)}` }),
    chk('Failure scenarios', 'Failure, unknown invoice: HTTP:NOT_FOUND becomes 404', { in: 'error-handling.xml', has: `${onErr('propagate', 'HTTP:NOT_FOUND')}.*?${st(404)}` }),
    props('Properties', 'config.yaml holds the blob account, container and manifestDir', ['account:', 'container:', 'manifestDir:']),
    props('Properties', 'config.yaml holds the retry minutes, maxAttempts and delayMs', ['retryMinutes:', 'maxAttempts:', 'delayMs:']),
    props('Properties', 'secure-config.yaml holds the encrypted blob sas', ['sas:\\s*"?!\\['], 'secure-config.yaml'),
  ],
  fixedFiles: {
    'src/main/mule/global.xml': mule(['http', 'os', 'secure-properties'], `  <configuration-properties file="config.yaml"/>
  ${SECURE}
  <configuration defaultErrorHandler-ref="global-error-handler"/>

  <http:request-config name="Blob_Config">
    <http:request-connection protocol="HTTPS" host="§{blob.account}.blob.core.windows.net" port="443">
      <reconnection><reconnect frequency="§{retry.delayMs}" count="§{retry.maxAttempts}"/></reconnection>
    </http:request-connection>
  </http:request-config>

  <os:object-store name="Invoice_Retry_Store" persistent="true" entryTtl="3" entryTtlUnit="DAYS"/>
  <os:object-store name="Invoice_Status_Store" persistent="true" entryTtl="30" entryTtlUnit="DAYS"/>`),
    'src/main/mule/invoices.xml': mule(['ee', 'http', 'os'], `  <flow name="post-invoices">
    <flow-ref name="log-request"/>
    <set-variable variableName="invoice" value="#[payload]"/>
    <try>
      <flow-ref name="validate-invoice"/>
      <flow-ref name="build-blob-path"/>
      <flow-ref name="put-invoice-blob"/>
      <flow-ref name="append-manifest-line"/>
      ${status(201)}
      ${dw('{ invoiceId: vars.invoice.invoiceId, blob: vars.blobPath, status: "STORED" }')}
      <error-handler>
        <on-error-continue type="HTTP:CONFLICT">
          <logger level="INFO" message="#['Invoice ' ++ vars.invoice.invoiceId ++ ' is in the container already']"/>
          ${status(200)}
          ${dw('{ invoiceId: vars.invoice.invoiceId, blob: vars.blobPath, status: "ALREADY STORED" }')}
        </on-error-continue>
        <on-error-continue type="HTTP:FORBIDDEN">
          <logger level="ERROR" message="#['The SAS was refused, the invoice is parked, correlationId=' ++ correlationId]"/>
          <flow-ref name="park-invoice-for-retry"/>
          ${status(202)}
          ${dw('{ invoiceId: vars.invoice.invoiceId, status: "WAITING" }')}
        </on-error-continue>
        <on-error-continue type="HTTP:SERVICE_UNAVAILABLE, HTTP:CONNECTIVITY">
          <logger level="WARN" message="#['Storage is not available, the invoice is parked, correlationId=' ++ correlationId]"/>
          <flow-ref name="park-invoice-for-retry"/>
          ${status(202)}
          ${dw('{ invoiceId: vars.invoice.invoiceId, status: "WAITING" }')}
        </on-error-continue>
      </error-handler>
    </try>
  </flow>

  <flow name="get-invoice">
    <flow-ref name="log-request"/>
    <http:request method="HEAD" config-ref="Blob_Config" path="#['/' ++ p('blob.container') ++ '/invoices/' ++ attributes.uriParams.invoiceId ++ '.pdf?' ++ p('secure::blob.sas')]"/>
    ${dw('{ invoiceId: attributes.uriParams.invoiceId, size: attributes.headers."content-length", modified: attributes.headers."last-modified" }')}
  </flow>

  <flow name="invoice-retry-flow">
    <scheduler><scheduling-strategy><fixed-frequency frequency="§{blob.retryMinutes}" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
    <os:retrieve-all-keys objectStore="Invoice_Retry_Store"/>
    <foreach>
      <set-variable variableName="parkedKey" value="#[payload]"/>
      <os:retrieve key="#[vars.parkedKey]" objectStore="Invoice_Retry_Store" target="invoice"/>
      <flow-ref name="build-blob-path"/>
      <flow-ref name="put-invoice-blob"/>
      <flow-ref name="append-manifest-line"/>
      <os:remove key="#[vars.parkedKey]" objectStore="Invoice_Retry_Store"/>
    </foreach>
  </flow>

  <sub-flow name="validate-invoice">
    <choice>
      <when expression="#[isEmpty(payload.invoiceId) or isEmpty(payload.amount) or isEmpty(payload.pdf)]">
        <raise-error type="APP:INVALID_INVOICE" description="invoiceId, amount and pdf are required"/>
      </when>
    </choice>
  </sub-flow>

  <sub-flow name="build-blob-path">
    <ee:transform>
      <ee:variables>
        <ee:set-variable variableName="blobPath"><![CDATA[%dw 2.0
output application/java
---
"/" ++ p("blob.container") ++ "/invoices/" ++ (vars.invoice.issuedAt as Date as String { format: "yyyy/MM/dd" }) ++ "/" ++ vars.invoice.invoiceId ++ ".pdf"]]></ee:set-variable>
        <ee:set-variable variableName="manifestLine"><![CDATA[%dw 2.0
output application/csv header=false
---
[{ invoice_id: vars.invoice.invoiceId, customer_id: vars.invoice.customerId,
   amount: vars.invoice.amount as String { format: "0.00" }, currency: vars.invoice.currency,
   issued_at: vars.invoice.issuedAt, blob: vars.blobPath }]]]></ee:set-variable>
      </ee:variables>
    </ee:transform>
  </sub-flow>

  <sub-flow name="put-invoice-blob">
    <!-- Put Blob that never overwrites: a second upload of the same invoice answers 409 -->
    <http:request method="PUT" config-ref="Blob_Config" path="#[vars.blobPath ++ '?' ++ p('secure::blob.sas')]">
      <http:body>#[fromBase64(vars.invoice.pdf)]</http:body>
      <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob', 'If-None-Match': '*', 'Content-Type': 'application/pdf' }]</http:headers>
    </http:request>
  </sub-flow>

  <sub-flow name="append-manifest-line">
    <http:request method="PUT" config-ref="Blob_Config" path="#['/' ++ p('blob.container') ++ '/' ++ p('blob.manifestDir') ++ '/' ++ (now() as String { format: 'yyyy-MM-dd' }) ++ '.csv?comp=appendblock&amp;' ++ p('secure::blob.sas')]">
      <http:body>#[vars.manifestLine]</http:body>
    </http:request>
  </sub-flow>

  <sub-flow name="park-invoice-for-retry">
    <os:store key="#[vars.invoice.invoiceId]" objectStore="Invoice_Retry_Store"><os:value>#[vars.invoice]</os:value></os:store>
  </sub-flow>`),
    'src/main/mule/common.xml': mule(['ee'], `  ${logSub('log-request', 'Request received')}
  `),
    'src/main/mule/error-handling.xml': mule(['ee'], `  <error-handler name="global-error-handler">
    <on-error-propagate type="APP:INVALID_INVOICE">
      ${status(400)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="HTTP:NOT_FOUND">
      ${status(404)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="ANY">
      ${status(500)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
  </error-handler>\n  ${ERR_SUBS}`),
    'src/main/resources/config.yaml': `http:
  port: "8081"
blob:
  account: "brightmartinvoices"
  container: "invoices"
  manifestDir: "manifests"
  retryMinutes: "5"
retry:
  maxAttempts: "3"
  delayMs: "2000"
`,
    'src/main/resources/secure-config.yaml': `blob:
  sas: "![encrypted value]"
`,
  },
}

// ---------------------------------------------------------------- Oracle
const oracle = {
  brief:
    'Every 5 minutes the product sync reads the products of Oracle changed after a watermark (UPDATED_AT, then PRODUCT_ID) and writes them to the web shop catalog on SQL Server: update by sku, insert when no row was updated. It reads one page of sync.pageSize rows at a time and repeats until a page is not full, then keeps the last row as the new watermark in a persistent object store. A product the catalog refuses goes to catalog_sync_errors and the run goes on. The API answers GET /sync/status and PUT /sync/watermark to reset it. Files: global.xml, product-sync.xml, common.xml, error-handling.xml, config.yaml, secure-config.yaml. The APIkit flows call your flows with flow-ref. Handle a refused product, an empty page, Oracle down, a bad watermark (400).',
  checks: [
    ...shared('product-sync'),
    chk('Global configuration', 'The Oracle config uses §{db.url}, the Oracle driver class and §{secure::db.password}'.replace('§', '$'), { in: 'global.xml', has: `<db:config.*?<db:generic-connection(?=[^>]*${P('db.url')})(?=[^>]*oracle\\.jdbc\\.OracleDriver)(?=[^>]*${S('db.password')})` }),
    chk('Global configuration', 'The catalog config uses db:mssql-connection with catalog.db.host, catalog.db.database and §{secure::catalog.db.password}'.replace('§', '$'), { in: 'global.xml', has: `<db:mssql-connection(?=[^>]*${P('catalog.db.host')})(?=[^>]*${P('catalog.db.database')})(?=[^>]*${S('catalog.db.password')})` }),
    chk('Global configuration', 'A persistent object store Sync_Store keeps the watermark', { in: 'global.xml', has: '<os:object-store[^>]*persistent="true"' }),
    chk('Flow product-sync-flow', 'Flow product-sync-flow starts with a scheduler fixed to 5 minutes', { flow: 'product-sync-flow', in: 'product-sync.xml', has: '<scheduler>.*?<fixed-frequency[^>]*MINUTES' }),
    chk('Flow product-sync-flow', 'It calls load-watermark, sync-one-page and log-run in this order', { flow: 'product-sync-flow', has: `${fr('load-watermark')}.*?${fr('sync-one-page')}.*?${fr('log-run')}` }),
    chk('Flow get-sync-status', 'Flow get-sync-status calls load-watermark and answers the watermark and the page size with a transform', { flow: 'get-sync-status', has: `${fr('load-watermark')}.*?<ee:transform` }),
    chk('Flow put-sync-watermark', 'Flow put-sync-watermark validates the body and stores the new watermark with os:store', { flow: 'put-sync-watermark', has: '<os:store' }),
    chk('Sub-flows', 'Sub-flow load-watermark retrieves productWatermark with a default value of 1900-01-01', { flow: 'load-watermark', has: '<os:retrieve[^>]*productWatermark.*?<os:default-value>.*?1900-01-01' }),
    chk('Sub-flows', 'Sub-flow read-product-page selects from BRIGHTMART.PRODUCTS after the watermark ordered by UPDATED_AT and PRODUCT_ID, limited to §{sync.pageSize} rows'.replace('§', '$'), { flow: 'read-product-page', has: `<db:select.*?BRIGHTMART\\.PRODUCTS.*?:wmAt.*?ORDER BY UPDATED_AT, PRODUCT_ID.*?${P('sync.pageSize')}` }),
    chk('Sub-flows', 'Sub-flow map-product-rows is a DataWeave transform that trims sku and name and maps ACTIVE to live and DISCONTINUED to hidden', { flow: 'map-product-rows', has: '<ee:transform.*?trim\\(.*?ACTIVE.*?live.*?DISCONTINUED.*?hidden' }),
    chk('Sub-flows', 'Sub-flow sync-one-page reads a page, maps it, calls upsert-catalog-rows and stores the watermark, then repeats itself while the page is full', {
      flow: 'sync-one-page',
      has: `${fr('read-product-page')}.*?${fr('map-product-rows')}.*?${fr('upsert-catalog-rows')}.*?${fr('store-watermark')}.*?<choice>.*?${fr('sync-one-page')}`,
    }),
    chk('Sub-flows', 'Sub-flow upsert-catalog-rows loops with foreach and a try scope around db:update, with db:insert in a choice when affectedRows is 0', { flow: 'upsert-catalog-rows', has: '<foreach>.*?<try>.*?<db:update.*?affectedRows == 0.*?<db:insert' }),
    chk('Sub-flows', 'Sub-flow store-watermark stores the UPDATED_AT and PRODUCT_ID of the last row with os:store', { flow: 'store-watermark', has: '<os:store[^>]*productWatermark.*?payload\\[-1\\]' }),
    chk('Failure scenarios', 'Failure, a product the catalog refuses: on-error-continue DB:QUERY_EXECUTION inserts it into dbo.catalog_sync_errors and the run goes on', { flow: 'upsert-catalog-rows', has: `${onErr('continue', 'DB:QUERY_EXECUTION')}.*?<db:insert.*?catalog_sync_errors` }),
    chk('Failure scenarios', 'Failure, empty page: sync-one-page leaves the watermark alone when the page has no rows', { flow: 'sync-one-page', has: '<choice>.*?isEmpty\\(payload\\)|<choice>.*?sizeOf\\(payload\\) *(==|>) *0' }),
    chk('Failure scenarios', 'Failure, Oracle down: DB:CONNECTIVITY is logged and the run ends without touching the watermark', { in: 'error-handling.xml', has: `${onErr('propagate', 'DB:CONNECTIVITY')}.*?<logger` }),
    chk('Failure scenarios', 'Failure, bad watermark: APP:INVALID_WATERMARK becomes 400', { in: 'error-handling.xml', has: `${onErr('propagate', 'APP:INVALID_WATERMARK')}.*?${st(400)}` }),
    props('Properties', 'config.yaml holds sync pageSize, the db url and the catalog.db host, port and database', ['pageSize:', 'url:', 'host:', 'database:']),
    props('Properties', 'config.yaml holds the retry maxAttempts and delayMs', ['maxAttempts:', 'delayMs:']),
    props('Properties', 'secure-config.yaml holds the encrypted db password and catalog db password', ['password:\\s*"?!\\['], 'secure-config.yaml'),
  ],
  fixedFiles: {
    'src/main/mule/global.xml': mule(['db', 'os', 'secure-properties'], `  <configuration-properties file="config.yaml"/>
  ${SECURE}
  <configuration defaultErrorHandler-ref="global-error-handler"/>

  <db:config name="Oracle_Config">
    <db:generic-connection url="§{db.url}" driverClassName="oracle.jdbc.OracleDriver" user="§{db.user}" password="§{secure::db.password}"/>
  </db:config>
  <db:config name="Catalog_DB">
    <db:mssql-connection host="§{catalog.db.host}" port="§{catalog.db.port}" databaseName="§{catalog.db.database}" user="§{catalog.db.user}" password="§{secure::catalog.db.password}"/>
  </db:config>
  <os:object-store name="Sync_Store" persistent="true"/>`),
    'src/main/mule/product-sync.xml': mule(['ee', 'db', 'os'], `  <flow name="product-sync-flow">
    <scheduler>
      <scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy>
    </scheduler>
    <flow-ref name="log-run"/>
    <flow-ref name="load-watermark"/>
    <flow-ref name="sync-one-page"/>
    <flow-ref name="log-run"/>
  </flow>

  <flow name="get-sync-status">
    <flow-ref name="load-watermark"/>
    ${dw('{ watermark: vars.wm, pageSize: p("sync.pageSize") as Number }')}
  </flow>

  <flow name="put-sync-watermark">
    <choice>
      <when expression="#[isEmpty(payload.at) or isEmpty(payload.id)]">
        <raise-error type="APP:INVALID_WATERMARK" description="The watermark needs at and id"/>
      </when>
    </choice>
    <os:store key="productWatermark" objectStore="Sync_Store"><os:value>#[{ at: payload.at, id: payload.id }]</os:value></os:store>
    ${dw('{ watermark: payload }')}
  </flow>

  <sub-flow name="load-watermark">
    <os:retrieve key="productWatermark" objectStore="Sync_Store" target="wm">
      <os:default-value>#[{ at: "1900-01-01 00:00:00", id: 0 }]</os:default-value>
    </os:retrieve>
  </sub-flow>

  <sub-flow name="read-product-page">
    <db:select config-ref="Oracle_Config" fetchSize="§{sync.pageSize}">
      <db:sql>SELECT PRODUCT_ID, SKU, NAME, PRICE, STATUS, UPDATED_AT FROM BRIGHTMART.PRODUCTS WHERE UPDATED_AT &gt; :wmAt OR (UPDATED_AT = :wmAt AND PRODUCT_ID &gt; :wmId) ORDER BY UPDATED_AT, PRODUCT_ID FETCH FIRST §{sync.pageSize} ROWS ONLY</db:sql>
      <db:input-parameters>#[{ wmAt: vars.wm.at, wmId: vars.wm.id }]</db:input-parameters>
    </db:select>
  </sub-flow>

  <sub-flow name="map-product-rows">
    <ee:transform>
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map {
  productId: $.PRODUCT_ID,
  sku: trim($.SKU),
  name: trim($.NAME),
  price: $.PRICE,
  status: { ACTIVE: "live", DISCONTINUED: "hidden" }[$.STATUS] default "hidden",
  updatedAt: $.UPDATED_AT
}]]></ee:set-payload></ee:message>
    </ee:transform>
  </sub-flow>

  <sub-flow name="sync-one-page">
    <flow-ref name="read-product-page"/>
    <choice>
      <when expression="#[isEmpty(payload)]">
        <logger level="INFO" message="No product changed after the watermark"/>
      </when>
      <otherwise>
        <set-variable variableName="pageSize" value="#[sizeOf(payload)]"/>
        <flow-ref name="map-product-rows"/>
        <flow-ref name="upsert-catalog-rows"/>
        <flow-ref name="store-watermark"/>
        <choice>
          <when expression="#[vars.pageSize >= (p('sync.pageSize') as Number)]">
            <flow-ref name="load-watermark"/>
            <flow-ref name="sync-one-page"/>
          </when>
        </choice>
      </otherwise>
    </choice>
  </sub-flow>

  <sub-flow name="upsert-catalog-rows">
    <foreach>
      <try>
        <db:update config-ref="Catalog_DB">
          <db:sql>UPDATE dbo.web_catalog SET name = :name, price = :price, status = :status, source_updated_at = :updatedAt, synced_at = SYSDATETIME() WHERE sku = :sku</db:sql>
          <db:input-parameters>#[payload]</db:input-parameters>
        </db:update>
        <choice>
          <when expression="#[payload.affectedRows == 0]">
            <db:insert config-ref="Catalog_DB">
              <db:sql>INSERT INTO dbo.web_catalog (sku, name, price, status, source_updated_at) VALUES (:sku, :name, :price, :status, :updatedAt)</db:sql>
              <db:input-parameters>#[payload]</db:input-parameters>
            </db:insert>
          </when>
        </choice>
        <error-handler>
          <on-error-continue type="DB:QUERY_EXECUTION, DB:BAD_SQL_SYNTAX">
            <db:insert config-ref="Catalog_DB">
              <db:sql>INSERT INTO dbo.catalog_sync_errors (sku, error, source_updated_at) VALUES (:sku, :error, :updatedAt)</db:sql>
              <db:input-parameters>#[{ sku: vars.rootMessage.payload.sku default '', error: error.description, updatedAt: vars.rootMessage.payload.updatedAt }]</db:input-parameters>
            </db:insert>
          </on-error-continue>
        </error-handler>
      </try>
    </foreach>
  </sub-flow>

  <sub-flow name="store-watermark">
    <os:store key="productWatermark" objectStore="Sync_Store">
      <os:value>#[{ at: payload[-1].updatedAt, id: payload[-1].productId }]</os:value>
    </os:store>
  </sub-flow>`),
    'src/main/mule/common.xml': mule(['ee'], `  ${logSub('log-request', 'Request received')}
  ${logSub('log-run', 'Product sync run step')}
  `),
    'src/main/mule/error-handling.xml': mule(['ee'], `  <error-handler name="global-error-handler">
    <on-error-propagate type="DB:CONNECTIVITY">
      <logger level="ERROR" message="#['Oracle is not reachable, the run ends and the watermark stays, correlationId=' ++ correlationId]"/>
      ${status(503)}
    </on-error-propagate>
    <on-error-propagate type="APP:INVALID_WATERMARK">
      ${status(400)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
    <on-error-propagate type="ANY">
      ${status(500)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
  </error-handler>\n  ${ERR_SUBS}`),
    'src/main/resources/config.yaml': `http:
  port: "8081"
db:
  url: "jdbc:oracle:thin:@//oracle.internal:1521/BMPDB"
  user: "sync_reader"
catalog:
  db:
    host: "catalog-db.internal"
    port: "1433"
    database: "webshop"
    user: "catalog_writer"
sync:
  pageSize: "500"
retry:
  maxAttempts: "3"
  delayMs: "2000"
`,
    'src/main/resources/secure-config.yaml': `db:
  password: "![encrypted value]"
catalog:
  db:
    password: "![encrypted value]"
`,
  },
}

// ---------------------------------------------------------------- mail
const mail = {
  brief:
    'Customers mail purchase orders to the order desk mailbox with a CSV attachment. Read each unread mail from INBOX every minute, accept only senders listed in orders.senders, ignore a mail whose Message-ID was handled before, read the CSV (po, item, qty), store the order, send a confirmation by SMTP and move the mail to Processed. A mail that fails goes to the Error folder. GET /orders/{po} answers a stored order and GET /status the service state. Files: global.xml, po-mail.xml, common.xml, error-handling.xml, config.yaml, secure-config.yaml. The APIkit flows call your flows with flow-ref. Handle an unknown sender, a mail without a usable CSV, a repeated mail, SMTP down (the mail stays in INBOX) and an unknown PO (404).',
  checks: [
    ...shared('po-mail'),
    chk('Global configuration', 'The IMAP config connects with §{imap.host}, §{imap.port}, §{imap.user} and §{secure::imap.password}'.replaceAll('§', '$'), { in: 'global.xml', has: `<email:imap-config.*?<email:imaps-connection(?=[^>]*${P('imap.host')})(?=[^>]*${P('imap.port')})(?=[^>]*${S('imap.password')})` }),
    chk('Global configuration', 'The SMTP config connects with §{smtp.host}, §{smtp.port}, §{smtp.user} and §{secure::smtp.password}, with the starttls property'.replaceAll('§', '$'), { in: 'global.xml', has: `<email:smtp-config.*?<email:smtp-connection(?=[^>]*${P('smtp.host')})(?=[^>]*${S('smtp.password')}).*?mail\\.smtp\\.starttls\\.enable` }),
    chk('Global configuration', 'Two persistent object stores: handled-mails for the idempotent validator and one for the stored orders', { in: 'global.xml', has: '<os:object-store[^>]*persistent="true".*?<os:object-store[^>]*persistent="true"' }),
    chk('Flow po-mail-flow', 'Flow po-mail-flow starts with email:listener-imap on INBOX, every minute, only unread mail (seen EXCLUDE)', { flow: 'po-mail-flow', in: 'po-mail.xml', has: '<email:listener-imap[^>]*INBOX.*?<fixed-frequency.*?<email:imap-matcher[^>]*seen="EXCLUDE"' }),
    chk('Flow po-mail-flow', 'It keeps the mail number and the sender in variables, then calls check-known-customer, read-order-attachment, send-confirmation and move-mail-processed in a try scope', {
      flow: 'po-mail-flow',
      has: `variableName="mailNumber".*?<try>.*?${fr('check-known-customer')}.*?<idempotent-message-validator.*?${fr('read-order-attachment')}.*?${fr('send-confirmation')}.*?${fr('move-mail-processed')}`,
    }),
    chk('Flow get-order', 'Flow get-order reads the order with os:retrieve', { flow: 'get-order', has: '<os:retrieve' }),
    chk('Flow get-status', 'Flow get-status answers a status UP with now()', { flow: 'get-status', has: '<ee:transform.*?UP.*?now\\(\\)' }),
    chk('Sub-flows', 'Sub-flow check-known-customer uses validation:is-true to find the sender in orders.senders', { flow: 'check-known-customer', has: '<validation:is-true.*?orders\\.senders' }),
    chk('Sub-flows', 'Sub-flow read-order-attachment reads the text/csv attachment into po, lines and totalQty and raises APP:ORDER_REJECTED when there is none', { flow: 'read-order-attachment', has: '<ee:transform.*?text/csv.*?totalQty|APP:ORDER_REJECTED.*?<ee:transform' }),
    chk('Sub-flows', 'Sub-flow send-confirmation sends with email:send from §{smtp.user} to the sender, subject with the PO'.replace('§', '$'), { flow: 'send-confirmation', has: `<email:send[^>]*fromAddress="${P('smtp.user')}"[^>]*subject=` }),
    chk('Sub-flows', 'Sub-flow store-order stores the order under its PO with os:store', { flow: 'store-order', has: '<os:store' }),
    chk('Sub-flows', 'Sub-flows move-mail-processed and park-mail-in-error move the mail with email:move-to-folder to Processed and to Error', { in: 'common.xml', has: '<sub-flow\\s+name="move-mail-processed".*?targetFolder="Processed".*?<sub-flow\\s+name="park-mail-in-error".*?targetFolder="Error"' }),
    chk('Failure scenarios', 'Failure, unknown sender: po-mail-flow catches VALIDATION:INVALID_BOOLEAN with on-error-continue and calls park-mail-in-error', { flow: 'po-mail-flow', has: `${onErr('continue', 'VALIDATION:INVALID_BOOLEAN')}.*?${fr('park-mail-in-error')}` }),
    chk('Failure scenarios', 'Failure, no usable CSV or a bad quantity: MULE:EXPRESSION and APP:ORDER_REJECTED also go to park-mail-in-error', { flow: 'po-mail-flow', has: `${onErr('continue', 'MULE:EXPRESSION')}|${onErr('continue', 'APP:ORDER_REJECTED')}` }),
    chk('Failure scenarios', 'Failure, the same mail twice: MULE:DUPLICATE_MESSAGE is caught with on-error-continue and the mail is only moved to Processed', { flow: 'po-mail-flow', has: `${onErr('continue', 'MULE:DUPLICATE_MESSAGE')}.*?${fr('move-mail-processed')}` }),
    chk('Failure scenarios', 'Failure, SMTP down: EMAIL:CONNECTIVITY is logged at ERROR level in the global handler and the mail stays unread in INBOX for the next poll', { in: 'error-handling.xml', has: `${onErr('propagate', 'EMAIL:CONNECTIVITY')}.*?<logger[^>]*level="ERROR"` }),
    chk('Failure scenarios', 'Failure, unknown PO: get-order answers 404 on OS:KEY_NOT_FOUND', { flow: 'get-order', has: `${onErr('propagate', 'OS:KEY_NOT_FOUND')}.*?${st(404)}` }),
    props('Properties', 'config.yaml holds the imap host, port and user, the smtp host, port, user and starttls', ['imap:', 'smtp:', 'starttls:', 'port:']),
    props('Properties', 'config.yaml holds the known senders in orders.senders', ['senders:']),
    props('Properties', 'secure-config.yaml holds the encrypted imap and smtp passwords', ['imap:.*?password:\\s*"?!\\[', 'smtp:.*?password:\\s*"?!\\['], 'secure-config.yaml'),
  ],
  fixedFiles: {
    'src/main/mule/global.xml': mule(['email', 'os', 'secure-properties'], `  <configuration-properties file="config.yaml"/>
  ${SECURE}
  <configuration defaultErrorHandler-ref="global-error-handler"/>

  <email:imap-config name="Email_IMAP">
    <email:imaps-connection host="§{imap.host}" port="§{imap.port}" user="§{imap.user}" password="§{secure::imap.password}"/>
  </email:imap-config>
  <email:smtp-config name="Email_SMTP">
    <email:smtp-connection host="§{smtp.host}" port="§{smtp.port}" user="§{smtp.user}" password="§{secure::smtp.password}">
      <email:properties><email:property key="mail.smtp.starttls.enable" value="§{smtp.starttls}"/></email:properties>
    </email:smtp-connection>
  </email:smtp-config>

  <os:object-store name="handled-mails" persistent="true" entryTtl="14" entryTtlUnit="DAYS"/>
  <os:object-store name="Orders_Store" persistent="true" entryTtl="90" entryTtlUnit="DAYS"/>`),
    'src/main/mule/po-mail.xml': mule(['ee', 'email', 'os', 'validation'], `  <flow name="po-mail-flow">
    <email:listener-imap config-ref="Email_IMAP" folder="INBOX">
      <scheduling-strategy><fixed-frequency frequency="1" timeUnit="MINUTES"/></scheduling-strategy>
      <email:imap-matcher seen="EXCLUDE"/>
    </email:listener-imap>
    <set-variable variableName="mailNumber" value="#[attributes.number]"/>
    <set-variable variableName="sender" value="#[lower(attributes.fromAddresses[0])]"/>
    <set-variable variableName="messageId" value="#[attributes.headers.'Message-ID']"/>
    <logger level="INFO" message="#['Mail from ' ++ vars.sender ++ ' correlationId=' ++ correlationId]"/>
    <try>
      <flow-ref name="check-known-customer"/>
      <idempotent-message-validator idExpression="#[vars.messageId]" objectStore="handled-mails"/>
      <flow-ref name="read-order-attachment"/>
      <flow-ref name="store-order"/>
      <flow-ref name="send-confirmation"/>
      <flow-ref name="move-mail-processed"/>
      <error-handler>
        <on-error-continue type="MULE:DUPLICATE_MESSAGE">
          <logger level="INFO" message="#['Mail ' ++ vars.messageId ++ ' was handled before, it is only moved']"/>
          <flow-ref name="move-mail-processed"/>
        </on-error-continue>
        <on-error-continue type="VALIDATION:INVALID_BOOLEAN">
          <logger level="WARN" message="#['Unknown customer ' ++ vars.sender ++ ', mail parked']"/>
          <flow-ref name="park-mail-in-error"/>
        </on-error-continue>
        <on-error-continue type="MULE:EXPRESSION, APP:ORDER_REJECTED">
          <logger level="WARN" message="#['Order mail parked: ' ++ (error.description default '')]"/>
          <flow-ref name="park-mail-in-error"/>
        </on-error-continue>
      </error-handler>
    </try>
  </flow>

  <flow name="get-order">
    <flow-ref name="log-request"/>
    <os:retrieve key="#[attributes.uriParams.po]" objectStore="Orders_Store"/>
    <error-handler>
      <on-error-propagate type="OS:KEY_NOT_FOUND">
        ${status(404)}
        <set-payload value="#[output application/json --- { status: 404, message: 'Unknown purchase order', correlationId: correlationId }]"/>
      </on-error-propagate>
    </error-handler>
  </flow>

  <flow name="get-status">
    <flow-ref name="log-request"/>
    ${dw('{ status: "UP", checkedAt: now() }')}
  </flow>

  <sub-flow name="check-known-customer">
    <validation:is-true expression="#[(p('orders.senders') splitBy ',') contains vars.sender]" message="Not a known customer"/>
  </sub-flow>

  <sub-flow name="read-order-attachment">
    <ee:transform>
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
var csv = (payload.attachments pluck $ filter ($.^mimeType startsWith "text/csv"))[0]
var lines = read(csv, "application/csv", { header: true })
---
{
  po: lines[0].po,
  lines: lines map { item: $.item, qty: $.qty as Number },
  totalQty: sum(lines map ($.qty as Number))
}]]></ee:set-payload></ee:message>
    </ee:transform>
    <choice>
      <when expression="#[isEmpty(payload.po)]">
        <raise-error type="APP:ORDER_REJECTED" description="The CSV holds no purchase order number"/>
      </when>
    </choice>
  </sub-flow>

  <sub-flow name="store-order">
    <os:store key="#[payload.po]" objectStore="Orders_Store"><os:value>#[payload]</os:value></os:store>
  </sub-flow>

  <sub-flow name="send-confirmation">
    <email:send config-ref="Email_SMTP" fromAddress="§{smtp.user}" subject="#['Brightmart order confirmation ' ++ payload.po]">
      <email:to-addresses>
        <email:to-address value="#[vars.sender]"/>
      </email:to-addresses>
    </email:send>
  </sub-flow>`),
    'src/main/mule/common.xml': mule(['ee', 'email'], `  ${logSub('log-request', 'Request received')}
  <sub-flow name="move-mail-processed">
    <email:move-to-folder config-ref="Email_IMAP" emailId="#[vars.mailNumber]" mailboxFolder="INBOX" targetFolder="Processed"/>
  </sub-flow>
  <sub-flow name="park-mail-in-error">
    <email:move-to-folder config-ref="Email_IMAP" emailId="#[vars.mailNumber]" mailboxFolder="INBOX" targetFolder="Error"/>
  </sub-flow>`),
    'src/main/mule/error-handling.xml': mule(['ee'], `  <error-handler name="global-error-handler">
    <on-error-propagate type="EMAIL:CONNECTIVITY">
      <logger level="ERROR" message="#['SMTP or IMAP is not reachable, the mail stays unread in INBOX, correlationId=' ++ correlationId]"/>
      ${status(503)}
    </on-error-propagate>
    <on-error-propagate type="ANY">
      ${status(500)}
      <flow-ref name="log-error"/>
      <flow-ref name="build-error-body"/>
    </on-error-propagate>
  </error-handler>\n  ${ERR_SUBS}`),
    'src/main/resources/config.yaml': `http:
  port: "8081"
imap:
  host: "imap.brightmart.example"
  port: "993"
  user: "orders@brightmart.example"
smtp:
  host: "smtp.brightmart.example"
  port: "587"
  user: "orders@brightmart.example"
  starttls: "true"
orders:
  senders: "buyer@quaydeli.example,orders@tidepool.example"
`,
    'src/main/resources/secure-config.yaml': `imap:
  password: "![encrypted value]"
smtp:
  password: "![encrypted value]"
`,
  },
}

export const PROJECT = {
  'p-e2e-kafka': kafka,
  'p-e2e-anypoint-mq': anypointMq,
  'p-e2e-service-bus': serviceBus,
  'p-e2e-sftp': sftp,
  'p-e2e-ftp': ftp,
  'p-e2e-azure-blob': azureBlob,
  'p-e2e-oracle': oracle,
  'p-e2e-mail': mail,
}
