// Project tasks of the messaging setup labs: Kafka, Anypoint MQ, ActiveMQ, e-mail, Azure Service Bus.
// In the model answers `@{` stands for the placeholder opener of Mule properties (it is turned into the real one by mule()).
import { chk } from './kit.js'

const uri = (p) => (p === 'ee' ? 'http://www.mulesoft.org/schema/mule/ee/core' : `http://www.mulesoft.org/schema/mule/${p}`)
const mule = (prefixes, body) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core"\n      xmlns:doc="http://www.mulesoft.org/schema/mule/documentation"\n${prefixes.map((p) => `      xmlns:${p}="${uri(p)}"`).join('\n')}>\n\n${body.trim()}\n\n</mule>\n`.replaceAll('@{', '${')
const e = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const ph = (k) => e('${' + k + '}')

// the pieces every project shares
const SECURE = `  <secure-properties:config name="Secure_Properties" file="secure.yaml" key="@{mule.key}">
    <secure-properties:encrypt algorithm="Blowfish" />
  </secure-properties:config>`
const LISTENER = `  <http:listener-config name="HTTP_Listener_config">
    <http:listener-connection host="0.0.0.0" port="@{http.port}" />
  </http:listener-config>`
const respond = (ok) => `<http:response statusCode="#[vars.httpStatus default ${ok}]" />
      <http:error-response statusCode="#[vars.httpStatus default 500]"><http:body>#[payload]</http:body></http:error-response>`
const RECONNECT = `<reconnection><reconnect frequency="@{reconnect.frequencyMs}" count="@{reconnect.attempts}" /></reconnection>`
const DB = (name) => `  <db:config name="${name}">
    <db:mssql-connection host="@{db.host}" port="@{db.port}" databaseName="@{db.database}" user="@{db.user}" password="@{secure::db.password}" />
  </db:config>`
const ERR_RESPONSE = `  <sub-flow name="build-error-response">
    <ee:transform doc:name="Error body">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ status: "error", code: vars.httpStatus, message: error.description default "unexpected error", correlationId: correlationId }]]></ee:set-payload></ee:message>
    </ee:transform>
  </sub-flow>`
const YAML_DB = `db:
  host: "sql-prod-01.corp.local"
  port: "1433"
  database: "Operations"
  user: "svc_mule"
`
const FAILURE = 'Failure scenarios'
const SETTINGS = `  <sub-flow name="log-app-settings">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] app ' ++ app.name ++ ' started']" />
  </sub-flow>`

// ---------------------------------------------------------------- Kafka
const kafka = {
  brief:
    'The warehouse takes new orders from Kafka instead of polling the order database. Build one project with both sides. The order API posts to /orders/events: reject a body without orderId or customerId with 400, log the order with the correlation id, map it to an event with orderId, customerId, status and total, and publish it to the topic from the properties, keyed by orderId, with acks ALL. A consumer in the warehouse group commits offsets by hand, only after the order is stored, and the insert must be idempotent by orderId. A database that is down is retried three times. An event that still fails goes to the dead letter topic and the offset is committed so the partition moves on. Another flow audits the dead letter topic. Brokers that are down answer 503 and the connections reconnect. Keep the work in several files, with the non secret settings in config.yaml.',
  checks: [
    chk('Project files', 'src/main/mule/global.xml holds the shared configuration: the properties file, the HTTP listener, the Kafka and database connections', { in: 'global.xml', has: '<configuration-properties' }),
    chk('Project files', 'src/main/mule/order-events.xml holds the flows of the integration', { in: 'order-events.xml', has: '<flow\\s' }),
    chk('Project files', 'src/main/mule/common.xml holds the sub-flows the flows share', { in: 'common.xml', has: '<sub-flow\\s' }),
    chk('Project files', 'src/main/mule/error-handling.xml holds the global error handler named global-error-handler', { in: 'error-handling.xml', has: '<error-handler\\s+name="global-error-handler"' }),
    chk('Global configuration', 'Load config.yaml with a configuration properties element', { has: '<configuration-properties[^>]*config\\.yaml' }),
    chk('Global configuration', 'Add a secure properties config so the ${secure::...} values resolve', { has: '<secure-properties:config' }),
    chk('Global configuration', 'An HTTP listener config for the order API, with the port from ${http.port}', { has: '<http:listener-config.*?<http:listener-connection' }),
    chk('Global configuration', 'A Kafka producer config with acks ALL, so no event is lost when a broker goes down', { has: '<kafka:producer-config.*?acks="ALL"' }),
    chk('Global configuration', 'A Kafka consumer config in the group ${kafka.groupId} (the group id is a connection attribute)', { has: `<kafka:consumer-config.*?groupId="${ph('kafka.groupId')}"` }),
    chk('Global configuration', 'A SQL Server database config for the warehouse, with the password as ${secure::db.password}', { has: '<db:config.*?<db:mssql-connection' }),
    chk('Global configuration', 'Make global-error-handler the default error handler of the app (configuration element)', { has: '<configuration[^>]*defaultErrorHandler-ref="global-error-handler"' }),
    chk('Flow publish-order-event', 'Flow publish-order-event listens for POST on /orders/events', { flow: 'publish-order-event', has: '<http:listener[^>]*path="/orders/events"' }),
    chk('Flow publish-order-event', 'In publish-order-event set the variable orderId, then log with the sub-flow log-order-event', { flow: 'publish-order-event', has: '<set-variable[^>]*variableName="orderId".*?<flow-ref[^>]*log-order-event' }),
    chk('Flow publish-order-event', 'In publish-order-event map the order with Transform Message to an event with orderId, customerId, status and total', { flow: 'publish-order-event', has: '<ee:transform.*?orderId.*?customerId.*?status.*?total' }),
    chk('Flow publish-order-event', 'In publish-order-event publish to the topic ${kafka.topic} with the key set to the orderId', { flow: 'publish-order-event', has: '<kafka:publish(?=[^>]*kafka\\.topic)(?=[^>]*key=)' }),
    chk('Global configuration', 'The consumer config subscribes to the topic ${kafka.topic} (topic pattern inside the connection), and a second consumer config subscribes to the dead letter topic ${kafka.dlt}', { has: `<kafka:topic-pattern[^>]*${ph('kafka.topic')}.*?<kafka:topic-pattern[^>]*${ph('kafka.dlt')}` }),
    chk('Flow store-order-event', 'Flow store-order-event is a Kafka message listener with manual acknowledgement (ackMode MANUAL), and keeps the ackKey of the message in a variable', { flow: 'store-order-event', has: '<kafka:message-listener(?=[^>]*ackMode="MANUAL").*?<set-variable[^>]*variableName="ackKey"' }),
    chk('Flow store-order-event', 'In store-order-event write the order to the warehouse idempotently by orderId (MERGE, or an insert guarded by NOT EXISTS)', { flow: 'store-order-event', has: '<db:(?:update|insert).*?(?:merge|not exists)' }),
    chk('Flow store-order-event', 'In store-order-event commit the offset (Kafka Commit) after the database write', { flow: 'store-order-event', has: '<db:(?:update|insert).*?<kafka:commit' }),
    chk('Flow audit-dead-letters', 'Flow audit-dead-letters listens with the consumer config of the dead letter topic ${kafka.dlt} and logs each event at WARN or ERROR', { flow: 'audit-dead-letters', has: '<kafka:message-listener[^>]*config-ref="Kafka_Dlt_Consumer_Config".*?<logger[^>]*level="(?:WARN|ERROR)"' }),
    chk('Sub-flows', 'Sub-flow log-order-event logs the order with the correlationId', { flow: 'log-order-event', has: '<logger[^>]*correlationId' }),
    chk('Sub-flows', 'Sub-flow map-event-to-row maps the event to the warehouse row with Transform Message', { flow: 'map-event-to-row', has: '<ee:transform' }),
    chk('Sub-flows', 'Sub-flow park-in-dead-letter-topic publishes the raw event to ${kafka.dlt}', { flow: 'park-in-dead-letter-topic', has: '<kafka:publish[^>]*kafka\\.dlt' }),
    chk(FAILURE, 'Failure, broker down: both Kafka connections reconnect (reconnection with frequency ${reconnect.frequencyMs} and count ${reconnect.attempts})', { has: '<reconnect[ ]' }),
    chk(FAILURE, 'Failure, bad order: publish-order-event raises APP:BAD_ORDER when orderId or customerId is missing', { flow: 'publish-order-event', has: '<raise-error[^>]*APP:BAD_ORDER' }),
    chk(FAILURE, 'Failure, bad order: the global error handler answers 400 for APP:BAD_ORDER (variable httpStatus)', { has: '<on-error-(?:continue|propagate)[^>]*APP:BAD_ORDER.*?400' }),
    chk(FAILURE, 'Failure, Kafka unreachable on publish: the global error handler answers 503 for KAFKA:CONNECTIVITY', { has: '<on-error-(?:continue|propagate)[^>]*KAFKA:CONNECTIVITY.*?503' }),
    chk(FAILURE, 'Failure, database down: store-order-event retries the write with until-successful (maxRetries from ${retry.maxAttempts})', { flow: 'store-order-event', has: '<until-successful[^>]*maxRetries' }),
    chk(FAILURE, 'Failure, poison event: an error handler of store-order-event calls park-in-dead-letter-topic', { flow: 'store-order-event', has: '<on-error-(?:continue|propagate).*?<flow-ref[^>]*park-in-dead-letter-topic' }),
    chk(FAILURE, 'Failure, poison event: park-in-dead-letter-topic commits the offset so the partition moves on', { flow: 'park-in-dead-letter-topic', has: '<kafka:commit' }),
    chk('Properties', 'config.yaml has a kafka section with bootstrapServers, topic, groupId and dlt', { in: 'config.yaml', has: '^(?=.*kafka:)(?=.*bootstrapServers:)(?=.*topic:)(?=.*groupId:)(?=.*dlt:)' }),
    chk('Properties', 'config.yaml has retry (maxAttempts, delayMs) and reconnect (frequencyMs, attempts) sections', { in: 'config.yaml', has: '^(?=.*retry:)(?=.*maxAttempts:)(?=.*delayMs:)(?=.*reconnect:)(?=.*frequencyMs:)(?=.*attempts:)' }),
    chk('Properties', 'config.yaml has a db section with host, port, database and user', { in: 'config.yaml', has: '^(?=.*db:)(?=.*host:)(?=.*port:)(?=.*database:)(?=.*user:)' }),
  ],
  fixedFiles: {
    'src/main/mule/global.xml': mule(['http', 'kafka', 'db', 'secure-properties'], `
  <configuration-properties file="config.yaml" />
${SECURE}
  <configuration defaultErrorHandler-ref="global-error-handler" />

${LISTENER}

  <kafka:producer-config name="Kafka_Producer_Config">
    <kafka:producer-sasl-scram-connection username="@{kafka.username}" password="@{secure::kafka.password}" bootstrapServers="@{kafka.bootstrapServers}" encryptionType="SHA256" acks="ALL">
      ${RECONNECT}
    </kafka:producer-sasl-scram-connection>
  </kafka:producer-config>

${DB('Warehouse_DB_Config')}
`),
    'src/main/mule/order-events.xml': mule(['http', 'kafka', 'db', 'ee'], `
  <kafka:consumer-config name="Kafka_Consumer_Config">
    <kafka:consumer-sasl-scram-connection username="@{kafka.username}" password="@{secure::kafka.password}" bootstrapServers="@{kafka.bootstrapServers}" groupId="@{kafka.groupId}" encryptionType="SHA256">
      ${RECONNECT}
      <kafka:topic-patterns><kafka:topic-pattern value="@{kafka.topic}" /></kafka:topic-patterns>
    </kafka:consumer-sasl-scram-connection>
  </kafka:consumer-config>

  <kafka:consumer-config name="Kafka_Dlt_Consumer_Config">
    <kafka:consumer-sasl-scram-connection username="@{kafka.username}" password="@{secure::kafka.password}" bootstrapServers="@{kafka.bootstrapServers}" groupId="@{kafka.groupId}-audit" encryptionType="SHA256">
      ${RECONNECT}
      <kafka:topic-patterns><kafka:topic-pattern value="@{kafka.dlt}" /></kafka:topic-patterns>
    </kafka:consumer-sasl-scram-connection>
  </kafka:consumer-config>

  <flow name="publish-order-event">
    <http:listener config-ref="HTTP_Listener_config" path="/orders/events" allowedMethods="POST">
      ${respond(202)}
    </http:listener>
    <choice>
      <when expression="#[isEmpty(payload.orderId) or isEmpty(payload.customerId)]">
        <raise-error type="APP:BAD_ORDER" description="orderId and customerId are required" />
      </when>
    </choice>
    <set-variable variableName="orderId" value="#[payload.orderId]" />
    <flow-ref name="log-order-event" />
    <ee:transform doc:name="Order to event">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  orderId: payload.orderId as String,
  customerId: payload.customerId as String,
  status: payload.status default "NEW",
  total: payload.total as Number
}]]></ee:set-payload></ee:message>
    </ee:transform>
    <kafka:publish config-ref="Kafka_Producer_Config" topic="@{kafka.topic}" key="#[vars.orderId]" />
    <set-payload value="#[output application/json --- { status: 'accepted', orderId: vars.orderId }]" />
    <set-variable variableName="httpStatus" value="202" />
  </flow>

  <flow name="store-order-event">
    <kafka:message-listener config-ref="Kafka_Consumer_Config" ackMode="MANUAL" />
    <set-variable variableName="ackKey" value="#[attributes.ackKey]" />
    <set-variable variableName="rawEvent" value="#[payload]" />
    <try>
      <set-variable variableName="orderId" value="#[payload.orderId]" />
      <flow-ref name="log-order-event" />
      <flow-ref name="map-event-to-row" />
      <until-successful maxRetries="@{retry.maxAttempts}" millisBetweenRetries="@{retry.delayMs}">
        <db:update config-ref="Warehouse_DB_Config">
          <db:sql>MERGE dbo.warehouse_orders AS t USING (SELECT :orderId AS order_id) AS s ON t.order_id = s.order_id
            WHEN MATCHED THEN UPDATE SET status = :status
            WHEN NOT MATCHED THEN INSERT (order_id, status, total) VALUES (:orderId, :status, :total);</db:sql>
          <db:input-parameters>#[payload]</db:input-parameters>
        </db:update>
      </until-successful>
      <kafka:commit config-ref="Kafka_Consumer_Config" commitKey="#[vars.ackKey]" />
      <error-handler>
        <on-error-continue type="MULE:RETRY_EXHAUSTED, EXPRESSION">
          <logger level="ERROR" message="#['[' ++ correlationId ++ '] event parked: ' ++ (error.description default '')]" />
          <flow-ref name="park-in-dead-letter-topic" />
        </on-error-continue>
      </error-handler>
    </try>
  </flow>

  <flow name="audit-dead-letters">
    <kafka:message-listener config-ref="Kafka_Dlt_Consumer_Config" />
    <logger level="WARN" message="#['[' ++ correlationId ++ '] dead letter ' ++ write(payload, 'application/json')]" />
    <db:insert config-ref="Warehouse_DB_Config">
      <db:sql>INSERT INTO dbo.dead_letter_audit (topic, body, received_at) VALUES ('@{kafka.dlt}', :body, SYSDATETIME())</db:sql>
      <db:input-parameters>#[{ body: write(payload, 'application/json') }]</db:input-parameters>
    </db:insert>
  </flow>
`),
    'src/main/mule/common.xml': mule(['kafka', 'ee'], `
  <sub-flow name="log-order-event">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] order ' ++ (vars.orderId default 'unknown')]" />
  </sub-flow>

  <sub-flow name="map-event-to-row">
    <ee:transform doc:name="Event to warehouse row">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ orderId: payload.orderId as String, status: payload.status, total: payload.total as Number }]]></ee:set-payload></ee:message>
    </ee:transform>
  </sub-flow>

  <sub-flow name="park-in-dead-letter-topic">
    <set-payload value="#[vars.rawEvent]" />
    <kafka:publish config-ref="Kafka_Producer_Config" topic="@{kafka.dlt}" key="#[vars.orderId default correlationId]" />
    <kafka:commit config-ref="Kafka_Consumer_Config" commitKey="#[vars.ackKey]" />
  </sub-flow>
`),
    'src/main/mule/error-handling.xml': mule(['ee'], `
  <error-handler name="global-error-handler">
    <on-error-continue type="APP:BAD_ORDER">
      <set-variable variableName="httpStatus" value="400" />
      <flow-ref name="build-error-response" />
    </on-error-continue>
    <on-error-continue type="KAFKA:CONNECTIVITY, MULE:RETRY_EXHAUSTED">
      <logger level="ERROR" message="#['[' ++ correlationId ++ '] Kafka is not reachable: ' ++ (error.description default '')]" />
      <set-variable variableName="httpStatus" value="503" />
      <flow-ref name="build-error-response" />
    </on-error-continue>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['[' ++ correlationId ++ '] unexpected error ' ++ (error.errorType.identifier default '')]" />
    </on-error-propagate>
  </error-handler>

${ERR_RESPONSE}
`),
    'src/main/resources/config.yaml': `http:
  port: "8081"
kafka:
  bootstrapServers: "broker1.corp.local:9093,broker2.corp.local:9093"
  username: "svc-order-api"
  topic: "order-events.v1"
  groupId: "warehouse-orders"
  dlt: "order-events.v1.DLT"
${YAML_DB.replace('Operations', 'WarehouseDB')}retry:
  maxAttempts: "3"
  delayMs: "2000"
reconnect:
  frequencyMs: "5000"
  attempts: "5"
`,
  },
}

// ---------------------------------------------------------------- Anypoint MQ
const mq = {
  brief:
    'Refunds for returned goods must be booked within the hour. Build the app that puts each return request on an Anypoint MQ queue and the subscriber that books the refund. The returns portal posts to /returns. A body without returnId or amount is rejected with 400. A valid one is logged with the correlation id, published to the queue from the properties and answered with 202. A second endpoint reads the booked refund of a return and answers 404 when there is none. The subscriber acknowledges by hand: it books the refund by returnId so a return that arrives twice is booked once, retries a database that is busy, and acknowledges only after the booking. When the booking fails it does not acknowledge, logs the error and lets the queue deliver again. After 3 deliveries the queue moves the message to its dead letter queue, and a watcher flow reads that queue and records the rejected return. When Anypoint MQ is unreachable the API answers 503 and the connection reconnects.',
  checks: [
    chk('Project files', 'src/main/mule/global.xml holds the shared configuration: the properties file, HTTP listener, Anypoint MQ and database connections', { in: 'global.xml', has: '<configuration-properties' }),
    chk('Project files', 'src/main/mule/returns-publisher.xml holds the flows that take return requests and read refunds', { in: 'returns-publisher.xml', has: '<flow\\s' }),
    chk('Project files', 'src/main/mule/refund-subscriber.xml holds the flows that read the queue and the dead letter queue', { in: 'refund-subscriber.xml', has: '<flow\\s' }),
    chk('Project files', 'src/main/mule/common.xml holds the sub-flows the flows share', { in: 'common.xml', has: '<sub-flow\\s' }),
    chk('Project files', 'src/main/mule/error-handling.xml holds the global error handler named global-error-handler', { in: 'error-handling.xml', has: '<error-handler\\s+name="global-error-handler"' }),
    chk('Global configuration', 'Load config.yaml with a configuration properties element and add a secure properties config for the ${secure::...} values', { has: '<configuration-properties[^>]*config\\.yaml.*?<secure-properties:config|<secure-properties:config.*?<configuration-properties[^>]*config\\.yaml' }),
    chk('Global configuration', 'An HTTP listener config for the returns API', { has: '<http:listener-config.*?<http:listener-connection' }),
    chk('Global configuration', 'An Anypoint MQ config whose url is ${mq.url} and whose client ID and client secret are secure properties', { has: `<anypoint-mq:config.*?<anypoint-mq:connection(?=[^>]*${ph('mq.url')})(?=[^>]*secure::)` }),
    chk('Global configuration', 'A SQL Server database config for the refunds database', { has: '<db:config.*?<db:mssql-connection' }),
    chk('Global configuration', 'Make global-error-handler the default error handler of the app (configuration element)', { has: '<configuration[^>]*defaultErrorHandler-ref="global-error-handler"' }),
    chk('Flow accept-return-request', 'Flow accept-return-request listens for POST on /returns', { flow: 'accept-return-request', has: '<http:listener[^>]*path="/returns"' }),
    chk('Flow accept-return-request', 'In accept-return-request log the return with the sub-flow log-return', { flow: 'accept-return-request', has: '<flow-ref[^>]*log-return' }),
    chk('Flow accept-return-request', 'In accept-return-request publish the return to the queue ${mq.queue} and answer 202', { flow: 'accept-return-request', has: '<anypoint-mq:publish[^>]*mq\\.queue.*?(?:202|accepted)' }),
    chk('Flow get-refund-status', 'Flow get-refund-status listens for GET on /returns/{returnId}/refund and reads the refund with a database select', { flow: 'get-refund-status', has: '<http:listener[^>]*path="/returns/\\{returnId\\}/refund".*?<db:select' }),
    chk('Flow book-refund', 'Flow book-refund is an Anypoint MQ subscriber on ${mq.queue} with manual acknowledgement (acknowledgementMode MANUAL)', { flow: 'book-refund', has: '<anypoint-mq:subscriber(?=[^>]*mq\\.queue)(?=[^>]*acknowledgementMode="MANUAL")' }),
    chk('Flow book-refund', 'In book-refund store the ackToken of the message in a variable named ackToken', { flow: 'book-refund', has: '<set-variable[^>]*variableName="ackToken"' }),
    chk('Flow book-refund', 'In book-refund book the refund once per returnId (insert guarded by NOT EXISTS, or MERGE)', { flow: 'book-refund', has: '<db:(?:update|insert).*?(?:not exists|merge)' }),
    chk('Flow book-refund', 'In book-refund acknowledge the message (Anypoint MQ ack) after the booking', { flow: 'book-refund', has: '<db:(?:update|insert).*?<anypoint-mq:ack' }),
    chk('Flow watch-dead-letters', 'Flow watch-dead-letters subscribes to the dead letter queue ${mq.dlq}, logs the return at ERROR and records it in a table', { flow: 'watch-dead-letters', has: '<anypoint-mq:subscriber[^>]*mq\\.dlq.*?<logger[^>]*level="ERROR".*?<db:(?:insert|update)' }),
    chk('Sub-flows', 'Sub-flow log-return logs the return with the correlationId', { flow: 'log-return', has: '<logger[^>]*correlationId' }),
    chk('Sub-flows', 'Sub-flow map-return-to-refund maps the return to the refund row with Transform Message', { flow: 'map-return-to-refund', has: '<ee:transform' }),
    chk(FAILURE, 'Failure, bad request: accept-return-request raises APP:BAD_RETURN when returnId or amount is missing', { flow: 'accept-return-request', has: '<raise-error[^>]*APP:BAD_RETURN' }),
    chk(FAILURE, 'Failure, bad request: the global error handler answers 400 for APP:BAD_RETURN', { has: '<on-error-(?:continue|propagate)[^>]*APP:BAD_RETURN.*?400' }),
    chk(FAILURE, 'Failure, no refund found: get-refund-status raises APP:NOT_FOUND and the global error handler answers 404', { has: '<raise-error[^>]*APP:NOT_FOUND.*?<on-error-(?:continue|propagate)[^>]*APP:NOT_FOUND.*?404|<on-error-(?:continue|propagate)[^>]*APP:NOT_FOUND.*?404.*?<raise-error[^>]*APP:NOT_FOUND' }),
    chk(FAILURE, 'Failure, Anypoint MQ unreachable: the global error handler answers 503 for ANYPOINT-MQ:CONNECTIVITY, and the connection reconnects (reconnect with ${reconnect.frequencyMs} and ${reconnect.attempts})', { has: '<on-error-(?:continue|propagate)[^>]*ANYPOINT-MQ:CONNECTIVITY.*?503.*?<reconnect[ ]|<reconnect[ ].*?<on-error-(?:continue|propagate)[^>]*ANYPOINT-MQ:CONNECTIVITY.*?503' }),
    chk(FAILURE, 'Failure, database busy: book-refund retries the booking with until-successful (maxRetries from ${retry.maxAttempts})', { flow: 'book-refund', has: '<until-successful[^>]*maxRetries' }),
    chk(FAILURE, 'Failure, booking fails: book-refund has an on-error-propagate that logs the error, so the message is not acknowledged and the queue delivers it again', { flow: 'book-refund', has: '<on-error-propagate.*?<logger' }),
    chk('Properties', 'config.yaml has an mq section with url, queue, dlq and maxDeliveries', { in: 'config.yaml', has: '^(?=.*mq:)(?=.*url:)(?=.*queue:)(?=.*dlq:)(?=.*maxDeliveries:)' }),
    chk('Properties', 'config.yaml has retry (maxAttempts, delayMs) and reconnect (frequencyMs, attempts) sections', { in: 'config.yaml', has: '^(?=.*retry:)(?=.*maxAttempts:)(?=.*delayMs:)(?=.*reconnect:)(?=.*frequencyMs:)(?=.*attempts:)' }),
    chk('Properties', 'config.yaml has a db section with host, port, database and user', { in: 'config.yaml', has: '^(?=.*db:)(?=.*host:)(?=.*port:)(?=.*database:)(?=.*user:)' }),
  ],
  fixedFiles: {
    'src/main/mule/global.xml': mule(['http', 'anypoint-mq', 'db', 'secure-properties'], `
  <configuration-properties file="config.yaml" />
${SECURE}
  <configuration defaultErrorHandler-ref="global-error-handler" />

${LISTENER}

  <anypoint-mq:config name="Anypoint_MQ_Config">
    <anypoint-mq:connection url="@{mq.url}" clientId="@{secure::mq.clientId}" clientSecret="@{secure::mq.clientSecret}">
      ${RECONNECT}
    </anypoint-mq:connection>
  </anypoint-mq:config>

${DB('Refund_DB_Config')}
`),
    'src/main/mule/returns-publisher.xml': mule(['http', 'anypoint-mq', 'db', 'ee'], `
  <flow name="accept-return-request">
    <http:listener config-ref="HTTP_Listener_config" path="/returns" allowedMethods="POST">
      ${respond(202)}
    </http:listener>
    <choice>
      <when expression="#[isEmpty(payload.returnId) or payload.amount == null]">
        <raise-error type="APP:BAD_RETURN" description="returnId and amount are required" />
      </when>
    </choice>
    <flow-ref name="log-return" />
    <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="@{mq.queue}">
      <anypoint-mq:body>#[payload]</anypoint-mq:body>
    </anypoint-mq:publish>
    <set-payload value="#[output application/json --- { status: 'accepted', returnId: payload.returnId }]" />
    <set-variable variableName="httpStatus" value="202" />
  </flow>

  <flow name="get-refund-status">
    <http:listener config-ref="HTTP_Listener_config" path="/returns/{returnId}/refund" allowedMethods="GET">
      ${respond(200)}
    </http:listener>
    <db:select config-ref="Refund_DB_Config">
      <db:sql>SELECT return_id, amount, booked_at FROM dbo.refunds WHERE return_id = :id</db:sql>
      <db:input-parameters>#[{ id: attributes.uriParams.returnId }]</db:input-parameters>
    </db:select>
    <choice>
      <when expression="#[isEmpty(payload)]">
        <raise-error type="APP:NOT_FOUND" description="No refund booked for this return" />
      </when>
      <otherwise>
        <set-payload value="#[output application/json --- payload[0]]" />
      </otherwise>
    </choice>
  </flow>
`),
    'src/main/mule/refund-subscriber.xml': mule(['anypoint-mq', 'db', 'ee'], `
  <flow name="book-refund">
    <anypoint-mq:subscriber config-ref="Anypoint_MQ_Config" destination="@{mq.queue}" acknowledgementMode="MANUAL" />
    <set-variable variableName="ackToken" value="#[attributes.ackToken]" />
    <flow-ref name="log-return" />
    <flow-ref name="map-return-to-refund" />
    <until-successful maxRetries="@{retry.maxAttempts}" millisBetweenRetries="@{retry.delayMs}">
      <db:update config-ref="Refund_DB_Config">
        <db:sql>INSERT INTO dbo.refunds (return_id, amount, booked_at) SELECT :returnId, :amount, SYSDATETIME()
          WHERE NOT EXISTS (SELECT 1 FROM dbo.refunds WHERE return_id = :returnId)</db:sql>
        <db:input-parameters>#[payload]</db:input-parameters>
      </db:update>
    </until-successful>
    <anypoint-mq:ack config-ref="Anypoint_MQ_Config" ackToken="#[vars.ackToken]" />
    <error-handler>
      <on-error-propagate type="ANY">
        <logger level="ERROR" message="#['[' ++ correlationId ++ '] refund not booked, the queue delivers it again: ' ++ (error.description default '')]" />
      </on-error-propagate>
    </error-handler>
  </flow>

  <flow name="watch-dead-letters">
    <anypoint-mq:subscriber config-ref="Anypoint_MQ_Config" destination="@{mq.dlq}" acknowledgementMode="MANUAL" />
    <logger level="ERROR" message="#['[' ++ correlationId ++ '] return moved to the dead letter queue after @{mq.maxDeliveries} deliveries']" />
    <db:insert config-ref="Refund_DB_Config">
      <db:sql>INSERT INTO dbo.refund_rejects (message_id, body, rejected_at) VALUES (:id, :body, SYSDATETIME())</db:sql>
      <db:input-parameters>#[{ id: attributes.messageId, body: write(payload, 'application/json') }]</db:input-parameters>
    </db:insert>
    <anypoint-mq:ack config-ref="Anypoint_MQ_Config" ackToken="#[attributes.ackToken]" />
  </flow>
`),
    'src/main/mule/common.xml': mule(['ee'], `
  <sub-flow name="log-return">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] return ' ++ (payload.returnId default 'unknown')]" />
  </sub-flow>

  <sub-flow name="map-return-to-refund">
    <ee:transform doc:name="Return to refund row">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ returnId: payload.returnId as String, amount: payload.amount as Number }]]></ee:set-payload></ee:message>
    </ee:transform>
  </sub-flow>
`),
    'src/main/mule/error-handling.xml': mule(['ee'], `
  <error-handler name="global-error-handler">
    <on-error-continue type="APP:BAD_RETURN">
      <set-variable variableName="httpStatus" value="400" />
      <flow-ref name="build-error-response" />
    </on-error-continue>
    <on-error-continue type="APP:NOT_FOUND">
      <set-variable variableName="httpStatus" value="404" />
      <flow-ref name="build-error-response" />
    </on-error-continue>
    <on-error-continue type="ANYPOINT-MQ:CONNECTIVITY, MULE:RETRY_EXHAUSTED">
      <logger level="ERROR" message="#['[' ++ correlationId ++ '] Anypoint MQ is not reachable: ' ++ (error.description default '')]" />
      <set-variable variableName="httpStatus" value="503" />
      <flow-ref name="build-error-response" />
    </on-error-continue>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['[' ++ correlationId ++ '] unexpected error ' ++ (error.errorType.identifier default '')]" />
    </on-error-propagate>
  </error-handler>

${ERR_RESPONSE}
`),
    'src/main/resources/config.yaml': `http:
  port: "8081"
mq:
  url: "https://mq-us-east-1.anypoint.mulesoft.com/api/v1"
  queue: "returns-refunds"
  dlq: "returns-refunds-dlq"
  maxDeliveries: "3"
${YAML_DB.replace('Operations', 'ReturnsDB')}retry:
  maxAttempts: "3"
  delayMs: "1000"
reconnect:
  frequencyMs: "5000"
  attempts: "5"
`,
  },
}

// ---------------------------------------------------------------- ActiveMQ
const activemq = {
  brief:
    'Finance wants every refund of the returns system booked in the ledger through ActiveMQ. The returns system posts to /refunds. A body without refundId or amount is rejected with 400. A valid refund is logged with the correlation id, mapped to the ledger message and published to the queue from the properties as a persistent message. A second endpoint reads a ledger entry and answers 404 when there is none. The broker pair amq1 and amq2 fails over, so the connection uses a failover URL from the properties and reconnects. A listener on the same queue works in a local transaction with one consumer and books the refund by refundId, so a refund booked already is only logged. An error rolls the message back and the broker delivers it again. After the redeliveries the broker moves it to the dead letter queue, and a review flow reads that queue and records the rejected refund. When the broker is down at send time the API answers 503.',
  checks: [
    chk('Project files', 'src/main/mule/global.xml holds the shared configuration: the properties file, HTTP listener, ActiveMQ and ledger database connections', { in: 'global.xml', has: '<configuration-properties' }),
    chk('Project files', 'src/main/mule/refund-sender.xml holds the flows that take refunds from the returns system', { in: 'refund-sender.xml', has: '<flow\\s' }),
    chk('Project files', 'src/main/mule/refund-listener.xml holds the flows that read the queue and the dead letter queue', { in: 'refund-listener.xml', has: '<flow\\s' }),
    chk('Project files', 'src/main/mule/common.xml holds the sub-flows the flows share', { in: 'common.xml', has: '<sub-flow\\s' }),
    chk('Project files', 'src/main/mule/error-handling.xml holds the global error handler named global-error-handler', { in: 'error-handling.xml', has: '<error-handler\\s+name="global-error-handler"' }),
    chk('Global configuration', 'Load config.yaml with a configuration properties element', { has: '<configuration-properties[^>]*config\\.yaml' }),
    chk('Global configuration', 'Add a secure properties config so the ${secure::...} values resolve', { has: '<secure-properties:config' }),
    chk('Global configuration', 'An HTTP listener config for the refund API', { has: '<http:listener-config.*?<http:listener-connection' }),
    chk('Global configuration', 'A JMS config with an ActiveMQ connection whose broker URL is ${jms.url} and whose password is ${secure::jms.password}', { has: `<jms:config.*?<jms:active-mq-connection.*?<jms:factory-configuration[^>]*${ph('jms.url')}` }),
    chk('Global configuration', 'A SQL Server database config for the ledger', { has: '<db:config.*?<db:mssql-connection' }),
    chk('Global configuration', 'Make global-error-handler the default error handler of the app (configuration element)', { has: '<configuration[^>]*defaultErrorHandler-ref="global-error-handler"' }),
    chk('Flow send-refund', 'Flow send-refund listens for POST on /refunds', { flow: 'send-refund', has: '<http:listener[^>]*path="/refunds"' }),
    chk('Flow send-refund', 'In send-refund log the refund with the sub-flow log-refund and map it with the sub-flow map-refund-message', { flow: 'send-refund', has: '<flow-ref[^>]*log-refund.*?<flow-ref[^>]*map-refund-message' }),
    chk('Flow send-refund', 'In send-refund publish to the queue ${jms.queue} as a persistent message (persistentDelivery true)', { flow: 'send-refund', has: '<jms:publish(?=[^>]*jms\\.queue)(?=[^>]*persistentDelivery="true")' }),
    chk('Flow get-ledger-entry', 'Flow get-ledger-entry listens for GET on /refunds/{refundId} and reads the entry with a database select', { flow: 'get-ledger-entry', has: '<http:listener[^>]*path="/refunds/\\{refundId\\}".*?<db:select' }),
    chk('Flow book-refund', 'Flow book-refund is a JMS listener on ${jms.queue} in a local transaction (transactionalAction ALWAYS_BEGIN)', { flow: 'book-refund', has: '<jms:listener(?=[^>]*jms\\.queue)(?=[^>]*transactionalAction="ALWAYS_BEGIN")' }),
    chk('Flow book-refund', 'In book-refund use one consumer (numberOfConsumers 1), because a ledger write takes about 2 seconds', { flow: 'book-refund', has: '<jms:listener[^>]*numberOfConsumers="1"' }),
    chk('Flow book-refund', 'In book-refund book the refund once per refundId (insert guarded by NOT EXISTS, or MERGE)', { flow: 'book-refund', has: '<db:(?:update|insert).*?(?:not exists|merge)' }),
    chk('Flow review-dead-letters', 'Flow review-dead-letters listens to the broker dead letter queue ${jms.dlq}, logs at ERROR and records the refund in a table', { flow: 'review-dead-letters', has: '<jms:listener[^>]*jms\\.dlq.*?<logger[^>]*level="ERROR".*?<db:(?:insert|update)' }),
    chk('Sub-flows', 'Sub-flow log-refund logs the refund with the correlationId', { flow: 'log-refund', has: '<logger[^>]*correlationId' }),
    chk('Sub-flows', 'Sub-flow map-refund-message maps the refund to the ledger message (refundId and amount) with Transform Message', { flow: 'map-refund-message', has: '<ee:transform.*?refundId.*?amount' }),
    chk('Sub-flows', 'Sub-flow map-message-to-ledger-row maps the message to the ledger row with Transform Message', { flow: 'map-message-to-ledger-row', has: '<ee:transform' }),
    chk(FAILURE, 'Failure, broker pair fails over: the failover: URL of ${jms.url} in config.yaml lists amq1 and amq2', { in: 'config.yaml', has: 'failover:.*?amq1.*?amq2' }),
    chk(FAILURE, 'Failure, broker down: the ActiveMQ connection reconnects (reconnect with frequency ${reconnect.frequencyMs} and count ${reconnect.attempts})', { has: '<reconnect[ ]' }),
    chk(FAILURE, 'Failure, bad refund: send-refund raises APP:BAD_REFUND and the global error handler answers 400', { has: '<raise-error[^>]*APP:BAD_REFUND.*?<on-error-(?:continue|propagate)[^>]*APP:BAD_REFUND.*?400|<on-error-(?:continue|propagate)[^>]*APP:BAD_REFUND.*?400.*?<raise-error[^>]*APP:BAD_REFUND' }),
    chk(FAILURE, 'Failure, broker down at send time: the global error handler answers 503 for JMS:CONNECTIVITY', { has: '<on-error-(?:continue|propagate)[^>]*JMS:CONNECTIVITY.*?503' }),
    chk(FAILURE, 'Failure, refund booked already: book-refund checks the affected rows of the write and logs a duplicate', { flow: 'book-refund', has: '<choice>.*?affectedRows.*?<logger' }),
    chk(FAILURE, 'Failure, ledger write fails: book-refund has an on-error-propagate that logs and rolls the message back, so the broker redelivers it', { flow: 'book-refund', has: '<on-error-propagate.*?<logger' }),
    chk('Properties', 'config.yaml has a jms section with url, user, queue, dlq and maxRedelivery', { in: 'config.yaml', has: '^(?=.*jms:)(?=.*url:)(?=.*user:)(?=.*queue:)(?=.*dlq:)(?=.*maxRedelivery:)' }),
    chk('Properties', 'config.yaml has a reconnect section with frequencyMs and attempts and a db section with host, port, database and user', { in: 'config.yaml', has: '^(?=.*reconnect:)(?=.*frequencyMs:)(?=.*attempts:)(?=.*db:)(?=.*host:)(?=.*port:)(?=.*database:)(?=.*user:)' }),
  ],
  fixedFiles: {
    'src/main/mule/global.xml': mule(['http', 'jms', 'db', 'secure-properties'], `
  <configuration-properties file="config.yaml" />
${SECURE}
  <configuration defaultErrorHandler-ref="global-error-handler" />

${LISTENER}

  <jms:config name="ActiveMQ_Config">
    <jms:active-mq-connection username="@{jms.user}" password="@{secure::jms.password}">
      ${RECONNECT}
      <jms:factory-configuration brokerUrl="@{jms.url}" maxRedelivery="@{jms.maxRedelivery}" />
    </jms:active-mq-connection>
  </jms:config>

${DB('Ledger_DB_Config')}
`),
    'src/main/mule/refund-sender.xml': mule(['http', 'jms', 'db', 'ee'], `
  <flow name="send-refund">
    <http:listener config-ref="HTTP_Listener_config" path="/refunds" allowedMethods="POST">
      ${respond(202)}
    </http:listener>
    <choice>
      <when expression="#[isEmpty(payload.refundId) or payload.amount == null]">
        <raise-error type="APP:BAD_REFUND" description="refundId and amount are required" />
      </when>
    </choice>
    <flow-ref name="log-refund" />
    <flow-ref name="map-refund-message" />
    <jms:publish config-ref="ActiveMQ_Config" destination="@{jms.queue}" persistentDelivery="true" />
    <set-payload value="#[output application/json --- { status: 'accepted' }]" />
    <set-variable variableName="httpStatus" value="202" />
  </flow>

  <flow name="get-ledger-entry">
    <http:listener config-ref="HTTP_Listener_config" path="/refunds/{refundId}" allowedMethods="GET">
      ${respond(200)}
    </http:listener>
    <db:select config-ref="Ledger_DB_Config">
      <db:sql>SELECT refund_id, amount FROM dbo.ledger_refunds WHERE refund_id = :id</db:sql>
      <db:input-parameters>#[{ id: attributes.uriParams.refundId }]</db:input-parameters>
    </db:select>
    <choice>
      <when expression="#[isEmpty(payload)]">
        <raise-error type="APP:NOT_FOUND" description="No ledger entry for this refund" />
      </when>
      <otherwise>
        <set-payload value="#[output application/json --- payload[0]]" />
      </otherwise>
    </choice>
  </flow>
`),
    'src/main/mule/refund-listener.xml': mule(['jms', 'db', 'ee'], `
  <flow name="book-refund">
    <jms:listener config-ref="ActiveMQ_Config" destination="@{jms.queue}" transactionalAction="ALWAYS_BEGIN" numberOfConsumers="1" />
    <flow-ref name="log-refund" />
    <flow-ref name="map-message-to-ledger-row" />
    <db:update config-ref="Ledger_DB_Config">
      <db:sql>INSERT INTO dbo.ledger_refunds (refund_id, amount) SELECT :refundId, :amount
        WHERE NOT EXISTS (SELECT 1 FROM dbo.ledger_refunds WHERE refund_id = :refundId)</db:sql>
      <db:input-parameters>#[payload]</db:input-parameters>
    </db:update>
    <choice>
      <when expression="#[payload.affectedRows == 0]">
        <logger level="WARN" message="#['[' ++ correlationId ++ '] refund booked already, ignored']" />
      </when>
      <otherwise>
        <logger level="INFO" message="#['[' ++ correlationId ++ '] refund booked']" />
      </otherwise>
    </choice>
    <error-handler>
      <on-error-propagate type="ANY">
        <logger level="ERROR" message="#['[' ++ correlationId ++ '] refund not booked, the broker redelivers it: ' ++ (error.description default '')]" />
      </on-error-propagate>
    </error-handler>
  </flow>

  <flow name="review-dead-letters">
    <jms:listener config-ref="ActiveMQ_Config" destination="@{jms.dlq}" />
    <logger level="ERROR" message="#['[' ++ correlationId ++ '] refund moved to the dead letter queue']" />
    <db:insert config-ref="Ledger_DB_Config">
      <db:sql>INSERT INTO dbo.refund_rejects (body, rejected_at) VALUES (:body, SYSDATETIME())</db:sql>
      <db:input-parameters>#[{ body: write(payload, 'application/json') }]</db:input-parameters>
    </db:insert>
  </flow>
`),
    'src/main/mule/common.xml': mule(['ee'], `
  <sub-flow name="log-refund">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] refund ' ++ (payload.refundId default 'unknown')]" />
  </sub-flow>

  <sub-flow name="map-refund-message">
    <ee:transform doc:name="Refund to ledger message">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ refundId: payload.refundId as String, amount: payload.amount as Number }]]></ee:set-payload></ee:message>
    </ee:transform>
  </sub-flow>

  <sub-flow name="map-message-to-ledger-row">
    <ee:transform doc:name="Message to ledger row">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ refundId: payload.refundId as String, amount: payload.amount as Number }]]></ee:set-payload></ee:message>
    </ee:transform>
  </sub-flow>
`),
    'src/main/mule/error-handling.xml': mule(['ee'], `
  <error-handler name="global-error-handler">
    <on-error-continue type="APP:BAD_REFUND">
      <set-variable variableName="httpStatus" value="400" />
      <flow-ref name="build-error-response" />
    </on-error-continue>
    <on-error-continue type="APP:NOT_FOUND">
      <set-variable variableName="httpStatus" value="404" />
      <flow-ref name="build-error-response" />
    </on-error-continue>
    <on-error-continue type="JMS:CONNECTIVITY">
      <logger level="ERROR" message="#['[' ++ correlationId ++ '] the broker is not reachable: ' ++ (error.description default '')]" />
      <set-variable variableName="httpStatus" value="503" />
      <flow-ref name="build-error-response" />
    </on-error-continue>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['[' ++ correlationId ++ '] unexpected error ' ++ (error.errorType.identifier default '')]" />
    </on-error-propagate>
  </error-handler>

${ERR_RESPONSE}
`),
    'src/main/resources/config.yaml': `http:
  port: "8081"
jms:
  url: "failover:(tcp://amq1.corp.local:61616,tcp://amq2.corp.local:61616)?randomize=false&jms.prefetchPolicy.queuePrefetch=1"
  user: "mule-refunds"
  queue: "RETURNS.REFUNDS"
  dlq: "DLQ.RETURNS.REFUNDS"
  maxRedelivery: "3"
${YAML_DB.replace('Operations', 'LedgerDB')}reconnect:
  frequencyMs: "5000"
  attempts: "5"
`,
  },
}

// ---------------------------------------------------------------- E-mail
const mail = {
  brief:
    'The service desk wants two things from one app. First, each web order gets a confirmation mail: POST /orders/{orderId}/confirmation takes the customer email and name, sends the mail from the web shop mailbox over SMTP with STARTTLS and answers 202. A body without an email is rejected with 400. When the mail server is down the order must not be lost: log it, answer 202 anyway and put the confirmation on a persistent queue, where a retry flow sends it again a few times and then gives up with a log entry. Second, customers write to the same mailbox about returns. Every minute the app reads unread mail over IMAPS. A mail with an Order line becomes a return request and is moved to the folder Processed. A mail that cannot be read as a return goes to the folder Error for the service desk. Nothing is deleted. Keep the work in several files, hosts and folder names in config.yaml, passwords as secure properties.',
  checks: [
    chk('Project files', 'src/main/mule/global.xml holds the shared configuration: the properties file, HTTP listener, SMTP, IMAP and VM connections', { in: 'global.xml', has: '<configuration-properties' }),
    chk('Project files', 'src/main/mule/order-confirmation.xml holds the flows that send the confirmation and retry it', { in: 'order-confirmation.xml', has: '<flow\\s' }),
    chk('Project files', 'src/main/mule/customer-mail.xml holds the flow that reads the customer mailbox', { in: 'customer-mail.xml', has: '<flow\\s' }),
    chk('Project files', 'src/main/mule/common.xml holds the sub-flows the flows share', { in: 'common.xml', has: '<sub-flow\\s' }),
    chk('Project files', 'src/main/mule/error-handling.xml holds the global error handler named global-error-handler', { in: 'error-handling.xml', has: '<error-handler\\s+name="global-error-handler"' }),
    chk('Global configuration', 'Load config.yaml with a configuration properties element and add a secure properties config for the passwords', { has: '<configuration-properties[^>]*config\\.yaml.*?<secure-properties:config|<secure-properties:config.*?<configuration-properties[^>]*config\\.yaml' }),
    chk('Global configuration', 'An SMTP config with host ${smtp.host}, port ${smtp.port}, user ${smtp.user}, password ${secure::smtp.password} and the property mail.smtp.starttls.enable', { has: '<email:smtp-config.*?<email:smtp-connection.*?mail\\.smtp\\.starttls\\.enable' }),
    chk('Global configuration', 'An IMAPS config with host ${imap.host}, port ${imap.port}, user ${imap.user} and password ${secure::imap.password}', { has: '<email:imap-config.*?<email:imaps-connection' }),
    chk('Global configuration', 'A VM config with a persistent queue named by ${mail.retryQueue} for mails to send again', { has: '<vm:config.*?<vm:queue[^>]*queueType="PERSISTENT"' }),
    chk('Global configuration', 'An HTTP listener config and global-error-handler as the default error handler (configuration element)', { has: '<http:listener-config.*?<http:listener-connection.*?<configuration[^>]*defaultErrorHandler-ref="global-error-handler"|<configuration[^>]*defaultErrorHandler-ref="global-error-handler".*?<http:listener-config' }),
    chk('Flow order-confirmation-flow', 'Flow order-confirmation-flow listens for POST on /orders/{orderId}/confirmation', { flow: 'order-confirmation-flow', has: '<http:listener[^>]*path="/orders/\\{orderId\\}/confirmation"' }),
    chk('Flow order-confirmation-flow', 'In order-confirmation-flow set the variable orderId from the URI parameter and call the sub-flow send-confirmation-mail', { flow: 'order-confirmation-flow', has: '<set-variable[^>]*variableName="orderId".*?<flow-ref[^>]*send-confirmation-mail' }),
    chk('Flow order-confirmation-flow', 'order-confirmation-flow answers 202 with a JSON body that holds the status and the order', { flow: 'order-confirmation-flow', has: '202.*?<ee:transform|<ee:transform.*?202|<http:response[^>]*202' }),
    chk('Flow retry-confirmation-flow', 'Flow retry-confirmation-flow is a VM listener on the retry queue and sends the mail again with send-confirmation-mail inside until-successful', { flow: 'retry-confirmation-flow', has: '<vm:listener.*?<until-successful.*?<flow-ref[^>]*send-confirmation-mail' }),
    chk('Flow customer-mail-flow', 'Flow customer-mail-flow reads unread mail with an IMAP listener on INBOX every minute (fixed-frequency from ${mail.pollMs}) and moves a mail that is a return request to ${mail.processedFolder} with Email Move To Folder', { flow: 'customer-mail-flow', has: `<email:listener-imap[^>]*INBOX.*?<fixed-frequency.*?<email:move-to-folder[^>]*${ph('mail.processedFolder')}` }),
    chk('Flow customer-mail-flow', 'In customer-mail-flow a choice looks for the Order line: with it the mail is logged as a return request, without it APP:UNREADABLE is raised', { flow: 'customer-mail-flow', has: '<choice>.*?Order:.*?<raise-error[^>]*APP:UNREADABLE' }),
    chk('Sub-flows', 'Sub-flow send-confirmation-mail sends the mail with the Email Send operation from ${smtp.user}, to the customer email', { flow: 'send-confirmation-mail', has: '<email:send.*?<email:to-addresses' }),
    chk('Sub-flows', 'Sub-flow log-mail logs the mail with the correlationId', { flow: 'log-mail', has: '<logger[^>]*correlationId' }),
    chk('Sub-flows', 'Sub-flow move-mail-to-error moves the mail to the folder ${mail.errorFolder} with Email Move To Folder', { flow: 'move-mail-to-error', has: '<email:move-to-folder[^>]*mail\\.errorFolder' }),
    chk(FAILURE, 'Failure, mail server down: the global error handler catches EMAIL:CONNECTIVITY and EMAIL:SEND, logs it and answers 202', { has: '<on-error-continue[^>]*EMAIL:CONNECTIVITY.*?EMAIL:SEND|<on-error-continue[^>]*EMAIL:SEND.*?EMAIL:CONNECTIVITY' }),
    chk(FAILURE, 'Failure, mail server down: the same handler queues the confirmation for a later retry with VM Publish', { has: '<on-error-continue[^>]*EMAIL:.*?<vm:publish' }),
    chk(FAILURE, 'Failure, mail still fails: retry-confirmation-flow retries until-successful (maxRetries from ${retry.maxAttempts}) and gives up with a log entry at ERROR', { flow: 'retry-confirmation-flow', has: '<until-successful[^>]*maxRetries.*?<on-error-continue.*?<logger[^>]*level="ERROR"' }),
    chk(FAILURE, 'Failure, no email in the request: order-confirmation-flow raises APP:BAD_REQUEST and the global error handler answers 400', { has: '<raise-error[^>]*APP:BAD_REQUEST.*?<on-error-(?:continue|propagate)[^>]*APP:BAD_REQUEST.*?400|<on-error-(?:continue|propagate)[^>]*APP:BAD_REQUEST.*?400.*?<raise-error[^>]*APP:BAD_REQUEST' }),
    chk(FAILURE, 'Failure, mail that is not a return: customer-mail-flow handles APP:UNREADABLE with on-error-continue, logs a warning and calls move-mail-to-error', { flow: 'customer-mail-flow', has: '<on-error-continue[^>]*APP:UNREADABLE.*?<logger[^>]*level="WARN".*?<flow-ref[^>]*move-mail-to-error' }),
    chk(FAILURE, 'Failure, mailbox connection lost: the IMAP connection reconnects (reconnect with frequency ${reconnect.frequencyMs} and count ${reconnect.attempts})', { has: '<email:imaps-connection.*?<reconnect[ ]' }),
    chk('Properties', 'config.yaml has smtp (host, port, user, starttls) and imap (host, port, user) sections', { in: 'config.yaml', has: '^(?=.*smtp:)(?=.*starttls:)(?=.*imap:)(?=.*host:)(?=.*port:)(?=.*user:)' }),
    chk('Properties', 'config.yaml has a mail section with pollMs, retryQueue, processedFolder and errorFolder', { in: 'config.yaml', has: '^(?=.*mail:)(?=.*pollMs:)(?=.*retryQueue:)(?=.*processedFolder:)(?=.*errorFolder:)' }),
    chk('Properties', 'config.yaml has retry (maxAttempts, delayMs) and reconnect (frequencyMs, attempts) sections', { in: 'config.yaml', has: '^(?=.*retry:)(?=.*maxAttempts:)(?=.*delayMs:)(?=.*reconnect:)(?=.*frequencyMs:)(?=.*attempts:)' }),
  ],
  fixedFiles: {
    'src/main/mule/global.xml': mule(['http', 'email', 'vm', 'secure-properties'], `
  <configuration-properties file="config.yaml" />
${SECURE}
  <configuration defaultErrorHandler-ref="global-error-handler" />

${LISTENER}

  <email:smtp-config name="Mailer_SMTP">
    <email:smtp-connection host="@{smtp.host}" port="@{smtp.port}" user="@{smtp.user}" password="@{secure::smtp.password}">
      <email:properties><email:property key="mail.smtp.starttls.enable" value="@{smtp.starttls}" /></email:properties>
    </email:smtp-connection>
  </email:smtp-config>

  <email:imap-config name="Mailer_IMAP">
    <email:imaps-connection host="@{imap.host}" port="@{imap.port}" user="@{imap.user}" password="@{secure::imap.password}">
      ${RECONNECT}
    </email:imaps-connection>
  </email:imap-config>

  <vm:config name="VM_Config">
    <vm:queues><vm:queue queueName="@{mail.retryQueue}" queueType="PERSISTENT" /></vm:queues>
  </vm:config>
`),
    'src/main/mule/order-confirmation.xml': mule(['http', 'vm', 'ee'], `
  <flow name="order-confirmation-flow">
    <http:listener config-ref="HTTP_Listener_config" path="/orders/{orderId}/confirmation" allowedMethods="POST">
      ${respond(202)}
    </http:listener>
    <choice>
      <when expression="#[isEmpty(payload.email)]">
        <raise-error type="APP:BAD_REQUEST" description="email is required" />
      </when>
    </choice>
    <set-variable variableName="orderId" value="#[attributes.uriParams.orderId]" />
    <flow-ref name="send-confirmation-mail" />
    <ee:transform doc:name="Answer 202">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ status: "sent", order: vars.orderId }]]></ee:set-payload></ee:message>
      <ee:variables><ee:set-variable variableName="httpStatus">202</ee:set-variable></ee:variables>
    </ee:transform>
  </flow>

  <flow name="retry-confirmation-flow">
    <vm:listener config-ref="VM_Config" queueName="@{mail.retryQueue}" />
    <set-variable variableName="orderId" value="#[payload.orderId]" />
    <try>
      <until-successful maxRetries="@{retry.maxAttempts}" millisBetweenRetries="@{retry.delayMs}">
        <flow-ref name="send-confirmation-mail" />
      </until-successful>
      <error-handler>
        <on-error-continue type="ANY">
          <logger level="ERROR" message="#['[' ++ correlationId ++ '] confirmation of order ' ++ (vars.orderId default '') ++ ' not sent, gave up: ' ++ (error.description default '')]" />
        </on-error-continue>
      </error-handler>
    </try>
  </flow>
`),
    'src/main/mule/customer-mail.xml': mule(['email', 'ee'], `
  <flow name="customer-mail-flow">
    <email:listener-imap config-ref="Mailer_IMAP" folder="INBOX">
      <scheduling-strategy><fixed-frequency frequency="@{mail.pollMs}" /></scheduling-strategy>
    </email:listener-imap>
    <set-variable variableName="mailId" value="#[attributes.id]" />
    <flow-ref name="log-mail" />
    <choice>
      <when expression="#[payload contains 'Order:']">
        <logger level="INFO" message="#['[' ++ correlationId ++ '] return request from ' ++ (attributes.fromAddresses[0] default '')]" />
        <email:move-to-folder config-ref="Mailer_IMAP" emailId="#[vars.mailId]" sourceFolder="INBOX" targetFolder="@{mail.processedFolder}" createTargetFolder="true" />
      </when>
      <otherwise>
        <raise-error type="APP:UNREADABLE" description="No Order line in the mail" />
      </otherwise>
    </choice>
    <error-handler>
      <on-error-continue type="APP:UNREADABLE">
        <logger level="WARN" message="#['[' ++ correlationId ++ '] mail ' ++ vars.mailId ++ ' kept for a person']" />
        <flow-ref name="move-mail-to-error" />
      </on-error-continue>
      <on-error-propagate type="ANY">
        <logger level="ERROR" message="#['[' ++ correlationId ++ '] mail ' ++ (vars.mailId default '') ++ ' failed: ' ++ (error.description default '')]" />
      </on-error-propagate>
    </error-handler>
  </flow>
`),
    'src/main/mule/common.xml': mule(['email', 'ee'], `
  <sub-flow name="send-confirmation-mail">
    <email:send config-ref="Mailer_SMTP" fromAddress="@{smtp.user}" subject="#['Your Brightmart order ' ++ vars.orderId]">
      <email:to-addresses>#[[payload.email]]</email:to-addresses>
      <email:body contentType="text/plain"><email:content>#['Hello $(payload.name), we received your order $(vars.orderId).']</email:content></email:body>
    </email:send>
  </sub-flow>

  <sub-flow name="log-mail">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] mail ' ++ (vars.mailId default 'n/a') ++ ' subject ' ++ (attributes.subject default '')]" />
  </sub-flow>

  <sub-flow name="move-mail-to-error">
    <email:move-to-folder config-ref="Mailer_IMAP" emailId="#[vars.mailId]" sourceFolder="INBOX" targetFolder="@{mail.errorFolder}" createTargetFolder="true" />
  </sub-flow>
`),
    'src/main/mule/error-handling.xml': mule(['vm', 'ee'], `
  <error-handler name="global-error-handler">
    <on-error-continue type="APP:BAD_REQUEST">
      <set-variable variableName="httpStatus" value="400" />
      <flow-ref name="build-error-response" />
    </on-error-continue>
    <on-error-continue type="EMAIL:CONNECTIVITY, EMAIL:SEND">
      <logger level="ERROR" message="#['[' ++ correlationId ++ '] mail server down, confirmation queued: ' ++ (error.description default '')]" />
      <vm:publish config-ref="VM_Config" queueName="@{mail.retryQueue}">
        <vm:content>#[{ orderId: vars.orderId, email: payload.email, name: payload.name }]</vm:content>
      </vm:publish>
      <set-variable variableName="httpStatus" value="202" />
      <set-payload value="#[output application/json --- { status: 'queued', order: vars.orderId }]" />
    </on-error-continue>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['[' ++ correlationId ++ '] unexpected error ' ++ (error.errorType.identifier default '')]" />
    </on-error-propagate>
  </error-handler>

${ERR_RESPONSE}
`),
    'src/main/resources/config.yaml': `http:
  port: "8081"
smtp:
  host: "smtp.office365.com"
  port: "587"
  user: "webshop@brightmart.example"
  starttls: "true"
imap:
  host: "outlook.office365.com"
  port: "993"
  user: "webshop@brightmart.example"
mail:
  pollMs: "60000"
  retryQueue: "confirmation-retry"
  processedFolder: "Processed"
  errorFolder: "Error"
retry:
  maxAttempts: "3"
  delayMs: "60000"
reconnect:
  frequencyMs: "10000"
  attempts: "5"
`,
  },
}

// ---------------------------------------------------------------- Service Bus
const serviceBus = {
  brief:
    'When an order is ready at the store, the order API sends a pickup notice and the customer must get exactly one SMS. The order API posts to /pickups. A body without pickupId is rejected with 400. A valid notice is logged with the correlation id and sent to the queue from the properties with the Service Bus MessageId set from the pickupId, so a resend inside the hour is dropped by duplicate detection. The sender connects with the shared access policy that has the Send right, the receiver with the one that has the Listen right. The receiver takes the notice with manual acknowledgement, so the message stays locked and checks the pickup in the store database first: when it is marked already, it only completes the message. Otherwise it calls the SMS gateway, with a timeout and a few retries, marks the pickup and completes the message. On an error it abandons the message and logs it, so Service Bus delivers again and after 5 deliveries moves it to the dead letter sub-queue of the same queue, where a review flow records it. When Service Bus is unreachable at send time the API answers 503.',
  checks: [
    chk('Project files', 'src/main/mule/global.xml holds the shared configuration: the properties file, HTTP listener, both Service Bus connections, the SMS gateway and the store database', { in: 'global.xml', has: '<configuration-properties' }),
    chk('Project files', 'src/main/mule/pickup-sender.xml holds the flow that takes the pickup notices', { in: 'pickup-sender.xml', has: '<flow\\s' }),
    chk('Project files', 'src/main/mule/pickup-listener.xml holds the flows that read the queue and the dead letter queue', { in: 'pickup-listener.xml', has: '<flow\\s' }),
    chk('Project files', 'src/main/mule/common.xml holds the sub-flows the flows share', { in: 'common.xml', has: '<sub-flow\\s' }),
    chk('Project files', 'src/main/mule/error-handling.xml holds the global error handler named global-error-handler', { in: 'error-handling.xml', has: '<error-handler\\s+name="global-error-handler"' }),
    chk('Global configuration', 'Load config.yaml with a configuration properties element and add a secure properties config for the connection strings', { has: '<configuration-properties[^>]*config\\.yaml.*?<secure-properties:config|<secure-properties:config.*?<configuration-properties[^>]*config\\.yaml' }),
    chk('Global configuration', 'A Service Bus config for sending with a SAS connection on the namespace ${sb.namespace} and the Send key ${secure::sb.sendKey}', { has: '<azure-service-bus-messaging:config.*?<azure-service-bus-messaging:sas-connection(?=[^>]*sb\\.namespace)(?=[^>]*sb\\.sendKey)' }),
    chk('Global configuration', 'A Service Bus config for listening with a SAS connection on the namespace ${sb.namespace} and the Listen key ${secure::sb.listenKey}', { has: '<azure-service-bus-messaging:config.*?<azure-service-bus-messaging:sas-connection(?=[^>]*sb\\.namespace)(?=[^>]*sb\\.listenKey)' }),
    chk('Global configuration', 'An HTTP request config for the SMS gateway on ${sms.host} over HTTPS', { has: '<http:request-config.*?<http:request-connection[^>]*sms\\.host' }),
    chk('Global configuration', 'A SQL Server database config for the store system and an HTTP listener config', { has: '<db:config.*?<db:mssql-connection.*?<http:listener-config|<http:listener-config.*?<db:config.*?<db:mssql-connection' }),
    chk('Global configuration', 'Make global-error-handler the default error handler of the app (configuration element)', { has: '<configuration[^>]*defaultErrorHandler-ref="global-error-handler"' }),
    chk('Flow send-pickup-notice', 'Flow send-pickup-notice listens for POST on /pickups', { flow: 'send-pickup-notice', has: '<http:listener[^>]*path="/pickups"' }),
    chk('Flow send-pickup-notice', 'In send-pickup-notice set the variable pickupId and log with the sub-flow log-pickup', { flow: 'send-pickup-notice', has: '<set-variable[^>]*variableName="pickupId".*?<flow-ref[^>]*log-pickup' }),
    chk('Flow send-pickup-notice', 'In send-pickup-notice send to the queue ${sb.queue} with the messageId set from the pickupId variable', { flow: 'send-pickup-notice', has: '<azure-service-bus-messaging:send(?=[^>]*sb\\.queue)(?=[^>]*messageId=)' }),
    chk('Flow notify-customer', 'Flow notify-customer is a Service Bus message listener on ${sb.queue} with manual acknowledgement (ackMode MANUAL, the message stays locked) and keeps the lockToken in a variable', { flow: 'notify-customer', has: '<azure-service-bus-messaging:message-listener(?=[^>]*sb\\.queue)(?=[^>]*ackMode="MANUAL").*?<set-variable[^>]*variableName="lockToken"' }),
    chk('Flow notify-customer', 'In notify-customer read the pickup in the store database first and use a choice: only when it is not marked, call the SMS sub-flow and mark it', { flow: 'notify-customer', has: '<db:select.*?<choice>.*?<flow-ref[^>]*call-sms-gateway.*?<db:update' }),
    chk('Flow notify-customer', 'In notify-customer complete the message (Service Bus Complete) with the lockToken', { flow: 'notify-customer', has: '<azure-service-bus-messaging:complete-message[^>]*lockToken' }),
    chk('Flow review-dead-notices', 'Flow review-dead-notices listens to the dead letter queue of ${sb.dlq} (consumeFromDeadLetterQueue true), logs at ERROR and records the notice in a table', { flow: 'review-dead-notices', has: '<azure-service-bus-messaging:message-listener(?=[^>]*sb\\.dlq)(?=[^>]*consumeFromDeadLetterQueue="true").*?<logger[^>]*level="ERROR".*?<db:(?:insert|update)' }),
    chk('Sub-flows', 'Sub-flow log-pickup logs the notice with the correlationId', { flow: 'log-pickup', has: '<logger[^>]*correlationId' }),
    chk('Sub-flows', 'Sub-flow call-sms-gateway calls the SMS gateway with POST on ${sms.path}, using a response timeout from ${sms.timeoutMs}', { flow: 'call-sms-gateway', has: '<http:request(?=[^>]*method="POST")(?=[^>]*sms\\.path)(?=[^>]*responseTimeout)' }),
    chk(FAILURE, 'Failure, bad notice: send-pickup-notice raises APP:BAD_PICKUP when pickupId is missing and the global error handler answers 400', { has: '<raise-error[^>]*APP:BAD_PICKUP.*?<on-error-(?:continue|propagate)[^>]*APP:BAD_PICKUP.*?400|<on-error-(?:continue|propagate)[^>]*APP:BAD_PICKUP.*?400.*?<raise-error[^>]*APP:BAD_PICKUP' }),
    chk(FAILURE, 'Failure, Service Bus unreachable at send time: the global error handler answers 503 for AZURE-SERVICE-BUS-MESSAGING:CONNECTIVITY', { has: '<on-error-(?:continue|propagate)[^>]*AZURE-SERVICE-BUS-MESSAGING:CONNECTIVITY.*?503' }),
    chk(FAILURE, 'Failure, SMS gateway slow or down: call-sms-gateway retries with until-successful (maxRetries from ${retry.maxAttempts})', { flow: 'call-sms-gateway', has: '<until-successful[^>]*maxRetries' }),
    chk(FAILURE, 'Failure, SMS still fails: notify-customer handles the error with on-error-continue, logs it and abandons the message (Service Bus Abandon with the lockToken)', { flow: 'notify-customer', has: '<on-error-continue.*?<logger.*?<azure-service-bus-messaging:abandon-message[^>]*lockToken' }),
    chk(FAILURE, 'Failure, notice delivered twice: when the pickup is marked already, notify-customer skips the SMS and only completes the message', { flow: 'notify-customer', has: '<choice>.*?<when[^>]*notified.*?</choice>.*?<azure-service-bus-messaging:complete-message' }),
    chk('Properties', 'config.yaml has an sb section with queue, dlq and maxDeliveryCount', { in: 'config.yaml', has: '^(?=.*sb:)(?=.*queue:)(?=.*dlq:)(?=.*maxDeliveryCount:)' }),
    chk('Properties', 'config.yaml has an sms section with host, path and timeoutMs and a retry section with maxAttempts and delayMs', { in: 'config.yaml', has: '^(?=.*sms:)(?=.*host:)(?=.*path:)(?=.*timeoutMs:)(?=.*retry:)(?=.*maxAttempts:)(?=.*delayMs:)' }),
    chk('Properties', 'config.yaml has a db section with host, port, database and user', { in: 'config.yaml', has: '^(?=.*db:)(?=.*host:)(?=.*port:)(?=.*database:)(?=.*user:)' }),
  ],
  fixedFiles: {
    'src/main/mule/global.xml': mule(['http', 'azure-service-bus-messaging', 'db', 'secure-properties'], `
  <configuration-properties file="config.yaml" />
${SECURE}
  <configuration defaultErrorHandler-ref="global-error-handler" />

${LISTENER}

  <azure-service-bus-messaging:config name="Service_Bus_Send_Config">
    <azure-service-bus-messaging:sas-connection namespace="@{sb.namespace}" sharedAccessKeyName="@{sb.sendKeyName}" sharedAccessKey="@{secure::sb.sendKey}">
      ${RECONNECT}
    </azure-service-bus-messaging:sas-connection>
  </azure-service-bus-messaging:config>

  <azure-service-bus-messaging:config name="Service_Bus_Listen_Config">
    <azure-service-bus-messaging:sas-connection namespace="@{sb.namespace}" sharedAccessKeyName="@{sb.listenKeyName}" sharedAccessKey="@{secure::sb.listenKey}">
      ${RECONNECT}
    </azure-service-bus-messaging:sas-connection>
  </azure-service-bus-messaging:config>

  <http:request-config name="SMS_Gateway_Config">
    <http:request-connection host="@{sms.host}" port="443" protocol="HTTPS" />
  </http:request-config>

${DB('Store_DB_Config')}
`),
    'src/main/mule/pickup-sender.xml': mule(['http', 'azure-service-bus-messaging', 'ee'], `
  <flow name="send-pickup-notice">
    <http:listener config-ref="HTTP_Listener_config" path="/pickups" allowedMethods="POST">
      ${respond(202)}
    </http:listener>
    <choice>
      <when expression="#[isEmpty(payload.pickupId)]">
        <raise-error type="APP:BAD_PICKUP" description="pickupId is required" />
      </when>
    </choice>
    <set-variable variableName="pickupId" value="#[payload.pickupId]" />
    <flow-ref name="log-pickup" />
    <azure-service-bus-messaging:send config-ref="Service_Bus_Send_Config" destinationName="@{sb.queue}" messageId="#[vars.pickupId]" />
    <set-payload value="#[output application/json --- { status: 'accepted', pickupId: vars.pickupId }]" />
    <set-variable variableName="httpStatus" value="202" />
  </flow>
`),
    'src/main/mule/pickup-listener.xml': mule(['azure-service-bus-messaging', 'db', 'ee'], `
  <flow name="notify-customer">
    <azure-service-bus-messaging:message-listener config-ref="Service_Bus_Listen_Config" destinationName="@{sb.queue}" ackMode="MANUAL" numberOfConsumers="1" />
    <set-variable variableName="lockToken" value="#[attributes.lockToken]" />
    <set-variable variableName="pickupId" value="#[payload.pickupId]" />
    <flow-ref name="log-pickup" />
    <try>
      <db:select config-ref="Store_DB_Config">
        <db:sql>SELECT notified FROM dbo.pickups WHERE pickup_id = :id</db:sql>
        <db:input-parameters>#[{ id: vars.pickupId }]</db:input-parameters>
      </db:select>
      <choice>
        <when expression="#[isEmpty(payload) or payload[0].notified == 0]">
          <flow-ref name="call-sms-gateway" />
          <db:update config-ref="Store_DB_Config">
            <db:sql>UPDATE dbo.pickups SET notified = 1 WHERE pickup_id = :id</db:sql>
            <db:input-parameters>#[{ id: vars.pickupId }]</db:input-parameters>
          </db:update>
        </when>
        <otherwise>
          <logger level="INFO" message="#['[' ++ correlationId ++ '] pickup ' ++ vars.pickupId ++ ' notified already, only completing']" />
        </otherwise>
      </choice>
      <azure-service-bus-messaging:complete-message config-ref="Service_Bus_Listen_Config" lockToken="#[vars.lockToken]" />
      <error-handler>
        <on-error-continue type="ANY">
          <logger level="ERROR" message="#['[' ++ correlationId ++ '] notice abandoned: ' ++ (error.description default '')]" />
          <azure-service-bus-messaging:abandon-message config-ref="Service_Bus_Listen_Config" lockToken="#[vars.lockToken]" />
        </on-error-continue>
      </error-handler>
    </try>
  </flow>

  <flow name="review-dead-notices">
    <azure-service-bus-messaging:message-listener config-ref="Service_Bus_Listen_Config" destinationName="@{sb.dlq}" consumeFromDeadLetterQueue="true" ackMode="MANUAL" />
    <logger level="ERROR" message="#['[' ++ correlationId ++ '] pickup notice moved to the dead letter queue after @{sb.maxDeliveryCount} deliveries']" />
    <db:insert config-ref="Store_DB_Config">
      <db:sql>INSERT INTO dbo.pickup_rejects (body, rejected_at) VALUES (:body, SYSDATETIME())</db:sql>
      <db:input-parameters>#[{ body: write(payload, 'application/json') }]</db:input-parameters>
    </db:insert>
    <azure-service-bus-messaging:complete-message config-ref="Service_Bus_Listen_Config" lockToken="#[attributes.lockToken]" />
  </flow>
`),
    'src/main/mule/common.xml': mule(['http'], `
  <sub-flow name="log-pickup">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] pickup notice ' ++ (vars.pickupId default 'unknown')]" />
  </sub-flow>

  <sub-flow name="call-sms-gateway">
    <until-successful maxRetries="@{retry.maxAttempts}" millisBetweenRetries="@{retry.delayMs}">
      <http:request config-ref="SMS_Gateway_Config" method="POST" path="@{sms.path}" responseTimeout="@{sms.timeoutMs}" />
    </until-successful>
  </sub-flow>
`),
    'src/main/mule/error-handling.xml': mule(['ee'], `
  <error-handler name="global-error-handler">
    <on-error-continue type="APP:BAD_PICKUP">
      <set-variable variableName="httpStatus" value="400" />
      <flow-ref name="build-error-response" />
    </on-error-continue>
    <on-error-continue type="AZURE-SERVICE-BUS-MESSAGING:CONNECTIVITY">
      <logger level="ERROR" message="#['[' ++ correlationId ++ '] Service Bus is not reachable: ' ++ (error.description default '')]" />
      <set-variable variableName="httpStatus" value="503" />
      <flow-ref name="build-error-response" />
    </on-error-continue>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['[' ++ correlationId ++ '] unexpected error ' ++ (error.errorType.identifier default '')]" />
    </on-error-propagate>
  </error-handler>

${ERR_RESPONSE}
`),
    'src/main/resources/config.yaml': `http:
  port: "8081"
sb:
  namespace: "brightmart-bus"
  sendKeyName: "pickup-send"
  listenKeyName: "pickup-listen"
  queue: "pickup-ready"
  dlq: "pickup-ready"
  maxDeliveryCount: "5"
sms:
  host: "sms-gateway.corp.local"
  path: "/sms"
  timeoutMs: "10000"
${YAML_DB.replace('Operations', 'StoreDB')}retry:
  maxAttempts: "3"
  delayMs: "2000"
reconnect:
  frequencyMs: "5000"
  attempts: "5"
`,
  },
}

// ---------------------------------------------------------------- Run and Debug: the backend, failure cases, requests and runs
const post = (path, body) => ({ http: { method: 'POST', path, query: {}, headers: {}, body } })
const get = (path) => ({ http: { method: 'GET', path, query: {}, headers: {}, body: null } })
const msg = (kind, destination, payload, extra = {}) => ({ message: { kind, destination, payload, ...extra } })

Object.assign(kafka, {
  scenario: {
    systems: {
      db: {
        tables: {
          warehouse_orders: { key: 'order_id', columns: ['order_id', 'status', 'total'], rows: [{ order_id: 'SO-1001', status: 'NEW', total: 120 }] },
          dead_letter_audit: { columns: ['topic', 'body', 'received_at'], rows: [] },
        },
      },
    },
    properties: { 'secure::kafka.password': 'changeme', 'secure::db.password': 'changeme', 'mule.key': 'demo-key' },
  },
  cases: [
    { label: 'The Kafka brokers are down', patch: { systems: { queues: { 'order-events.v1': { fault: true } } } } },
    { label: 'The warehouse database is down', patch: { systems: { db: { failWhen: [{ match: 'MERGE', fault: 'CONNECTIVITY' }] } } } },
    { label: 'The order is already stored', patch: { systems: { db: { tables: { warehouse_orders: { rows: [{ order_id: 'SO-3001', status: 'NEW', total: 40 }] } } } } } },
  ],
  requests: [
    { label: 'A valid order', http: { method: 'POST', path: '/orders/events', body: { orderId: 'SO-2001', customerId: 'C-17', status: 'NEW', total: 89.5 } } },
    { label: 'An order without customerId', http: { method: 'POST', path: '/orders/events', body: { orderId: 'SO-2002', total: 12 } } },
    { label: 'An event on the orders topic', trigger: msg('kafka', '${kafka.topic}', { orderId: 'SO-3001', customerId: 'C-21', status: 'NEW', total: 40 }) },
    { label: 'A poison event (total is not a number)', trigger: msg('kafka', '${kafka.topic}', { orderId: 'SO-3002', customerId: 'C-21', status: 'NEW', total: 'abc' }) },
  ],
  runs: [
    { label: 'A valid order is published', trigger: post('/orders/events', { orderId: 'SO-2001', customerId: 'C-17', status: 'NEW', total: 89.5 }), expect: { status: 202, bodyHas: 'accepted', logHas: 'order SO-2001' } },
    { label: 'An order without customerId answers 400', trigger: post('/orders/events', { orderId: 'SO-2002', total: 12 }), expect: { status: 400, bodyHas: 'customerId', handled: 'APP:BAD_ORDER' } },
    { label: 'Brokers down answer 503', case: 'The Kafka brokers are down', trigger: post('/orders/events', { orderId: 'SO-2003', customerId: 'C-17', status: 'NEW', total: 10 }), expect: { status: 503, handled: 'KAFKA:CONNECTIVITY' } },
    { label: 'The consumer stores an event', trigger: msg('kafka', '${kafka.topic}', { orderId: 'SO-3001', customerId: 'C-21', status: 'NEW', total: 40 }), expect: { logHas: 'order SO-3001' } },
    { label: 'A database that is down parks the event', case: 'The warehouse database is down', trigger: msg('kafka', '${kafka.topic}', { orderId: 'SO-3003', customerId: 'C-21', status: 'NEW', total: 15 }), expect: { logHas: 'event parked' } },
    { label: 'A poison event is parked', trigger: msg('kafka', '${kafka.topic}', { orderId: 'SO-3002', customerId: 'C-21', status: 'NEW', total: 'abc' }), expect: { logHas: 'event parked' } },
    { label: 'The same order again is stored once', case: 'The order is already stored', trigger: msg('kafka', '${kafka.topic}', { orderId: 'SO-3001', customerId: 'C-21', status: 'NEW', total: 40 }), expect: { logHas: 'order SO-3001' } },
    { label: 'The audit flow logs a dead letter', trigger: msg('kafka', '${kafka.dlt}', { orderId: 'SO-3002', total: 'abc' }), expect: { logHas: 'dead letter' } },
  ],
})

Object.assign(mq, {
  scenario: {
    systems: {
      db: {
        tables: {
          refunds: { key: 'return_id', columns: ['return_id', 'amount', 'booked_at'], rows: [{ return_id: 'R-5001', amount: 42, booked_at: '2026-11-10T09:00:00Z' }] },
          refund_rejects: { columns: ['message_id', 'body', 'rejected_at'], rows: [] },
        },
      },
    },
    properties: { 'secure::mq.clientId': 'client', 'secure::mq.clientSecret': 'secret', 'secure::db.password': 'changeme', 'mule.key': 'demo-key' },
  },
  cases: [
    { label: 'Anypoint MQ is unreachable', patch: { systems: { queues: { 'returns-refunds': { fault: true } } } } },
    { label: 'The refunds database is busy', patch: { systems: { db: { failWhen: [{ match: 'INSERT INTO dbo.refunds', fault: 'CONNECTIVITY' }] } } } },
    { label: 'No refund is booked yet', patch: { systems: { db: { tables: { refunds: { rows: [] } } } } } },
  ],
  requests: [
    { label: 'A valid return', http: { method: 'POST', path: '/returns', body: { returnId: 'R-6001', amount: 30 } } },
    { label: 'A return without amount', http: { method: 'POST', path: '/returns', body: { returnId: 'R-6002' } } },
    { label: 'The refund of R-5001', http: { method: 'GET', path: '/returns/R-5001/refund' } },
    { label: 'A message on the queue', trigger: msg('mq', '${mq.queue}', { returnId: 'R-6003', amount: 18 }) },
  ],
  runs: [
    { label: 'A valid return is published', trigger: post('/returns', { returnId: 'R-6001', amount: 30 }), expect: { status: 202, bodyHas: 'accepted', logHas: 'return R-6001' } },
    { label: 'A return without amount answers 400', trigger: post('/returns', { returnId: 'R-6002' }), expect: { status: 400, handled: 'APP:BAD_RETURN' } },
    { label: 'The refund of a return is read', trigger: get('/returns/R-5001/refund'), expect: { status: 200, bodyHas: '42' } },
    { label: 'No refund answers 404', case: 'No refund is booked yet', trigger: get('/returns/R-5001/refund'), expect: { status: 404, handled: 'APP:NOT_FOUND' } },
    { label: 'Anypoint MQ down answers 503', case: 'Anypoint MQ is unreachable', trigger: post('/returns', { returnId: 'R-6004', amount: 20 }), expect: { status: 503, handled: 'ANYPOINT-MQ:CONNECTIVITY' } },
    { label: 'The subscriber books a refund', trigger: msg('mq', '${mq.queue}', { returnId: 'R-6003', amount: 18 }), expect: { logHas: 'return R-6003' } },
    { label: 'A busy database leaves the message unacknowledged', case: 'The refunds database is busy', trigger: msg('mq', '${mq.queue}', { returnId: 'R-6005', amount: 18 }), expect: { logHas: 'refund not booked' } },
    { label: 'The watcher records a dead letter', trigger: msg('mq', '${mq.dlq}', { returnId: 'R-6006', amount: 55 }, { deliveryCount: 3 }), expect: { logHas: 'dead letter queue' } },
  ],
})

Object.assign(activemq, {
  scenario: {
    systems: {
      db: {
        tables: {
          ledger_refunds: { key: 'refund_id', columns: ['refund_id', 'amount'], rows: [{ refund_id: 'RF-3001', amount: 25 }] },
          refund_rejects: { columns: ['body', 'rejected_at'], rows: [] },
        },
      },
    },
    properties: { 'secure::jms.password': 'changeme', 'secure::db.password': 'changeme', 'mule.key': 'demo-key' },
  },
  cases: [
    { label: 'The broker is down', patch: { systems: { queues: { 'RETURNS.REFUNDS': { fault: true } } } } },
    { label: 'The ledger database is down', patch: { systems: { db: { failWhen: [{ match: 'INSERT INTO dbo.ledger_refunds', fault: 'CONNECTIVITY' }] } } } },
    { label: 'No ledger entry yet', patch: { systems: { db: { tables: { ledger_refunds: { rows: [] } } } } } },
  ],
  requests: [
    { label: 'A valid refund', http: { method: 'POST', path: '/refunds', body: { refundId: 'RF-4001', amount: 60 } } },
    { label: 'A refund without amount', http: { method: 'POST', path: '/refunds', body: { refundId: 'RF-4002' } } },
    { label: 'The ledger entry RF-3001', http: { method: 'GET', path: '/refunds/RF-3001' } },
    { label: 'A message on the queue', trigger: msg('jms', '${jms.queue}', { refundId: 'RF-4003', amount: 15 }) },
  ],
  runs: [
    { label: 'A valid refund is sent', trigger: post('/refunds', { refundId: 'RF-4001', amount: 60 }), expect: { status: 202, bodyHas: 'accepted', logHas: 'refund RF-4001' } },
    { label: 'A refund without amount answers 400', trigger: post('/refunds', { refundId: 'RF-4002' }), expect: { status: 400, handled: 'APP:BAD_REFUND' } },
    { label: 'A ledger entry is read', trigger: get('/refunds/RF-3001'), expect: { status: 200, bodyHas: '25' } },
    { label: 'No ledger entry answers 404', case: 'No ledger entry yet', trigger: get('/refunds/RF-3001'), expect: { status: 404, handled: 'APP:NOT_FOUND' } },
    { label: 'A broker that is down answers 503', case: 'The broker is down', trigger: post('/refunds', { refundId: 'RF-4004', amount: 5 }), expect: { status: 503, handled: 'JMS:CONNECTIVITY' } },
    { label: 'The listener books a refund', trigger: msg('jms', '${jms.queue}', { refundId: 'RF-4003', amount: 15 }), expect: { logHas: 'refund booked' } },
    { label: 'A refund booked already is only logged', trigger: msg('jms', '${jms.queue}', { refundId: 'RF-3001', amount: 25 }), expect: { logHas: 'booked already' } },
    { label: 'A ledger that fails leaves the message for redelivery', case: 'The ledger database is down', trigger: msg('jms', '${jms.queue}', { refundId: 'RF-4005', amount: 9 }, { deliveryCount: 2 }), expect: { logHas: 'broker redelivers' } },
    { label: 'The review flow records a dead letter', trigger: msg('jms', '${jms.dlq}', { refundId: 'RF-4006', amount: 9 }, { deliveryCount: 4 }), expect: { logHas: 'dead letter queue' } },
  ],
})

const RETURN_MAIL = { source: 'email-listener', payload: 'Hello,\nOrder: W-1001\nThe lamp arrived broken.', attributes: { id: 'M-1', subject: 'Return of my lamp', fromAddresses: ['mia@example.com'] } }
const OTHER_MAIL = { source: 'email-listener', payload: 'Hello, is the shop open on Sunday?', attributes: { id: 'M-2', subject: 'Question', fromAddresses: ['leo@example.com'] } }
Object.assign(mail, {
  scenario: {
    systems: { email: {} },
    properties: { 'secure::smtp.password': 'changeme', 'secure::imap.password': 'changeme', 'mule.key': 'demo-key' },
  },
  cases: [
    { label: 'The mail server is down', patch: { systems: { email: { fault: true } } } },
    { label: 'The retry queue is down too', patch: { systems: { email: { fault: true }, queues: { 'confirmation-retry': { fault: true } } } } },
    { label: 'The mailbox refuses to move a mail', patch: { systems: { calls: { 'email-move': { fault: { type: 'EMAIL:CONNECTIVITY', description: 'The mailbox connection was lost.' } } } } } },
  ],
  requests: [
    { label: 'A confirmation', http: { method: 'POST', path: '/orders/W-1001/confirmation', body: { email: 'mia@example.com', name: 'Mia' } } },
    { label: 'A confirmation without email', http: { method: 'POST', path: '/orders/W-1002/confirmation', body: { name: 'Leo' } } },
    { label: 'A return mail', trigger: RETURN_MAIL },
    { label: 'A mail without an Order line', trigger: OTHER_MAIL },
  ],
  runs: [
    { label: 'A confirmation mail is sent', trigger: post('/orders/W-1001/confirmation', { email: 'mia@example.com', name: 'Mia' }), expect: { status: 202, bodyHas: 'sent' } },
    { label: 'A body without email answers 400', trigger: post('/orders/W-1002/confirmation', { name: 'Leo' }), expect: { status: 400, handled: 'APP:BAD_REQUEST' } },
    { label: 'A mail server that is down still answers 202 and queues the mail', case: 'The mail server is down', trigger: post('/orders/W-1003/confirmation', { email: 'mia@example.com', name: 'Mia' }), expect: { status: 202, bodyHas: 'queued', handled: 'EMAIL:' } },
    { label: 'The retry flow gives up with a log entry', case: 'The mail server is down', trigger: msg('vm', '${mail.retryQueue}', { orderId: 'W-1003', email: 'mia@example.com', name: 'Mia' }), expect: { logHas: 'gave up' } },
    { label: 'A mail with an Order line is a return request', trigger: RETURN_MAIL, expect: { logHas: 'return request' } },
    { label: 'A mail without an Order line is kept for a person', trigger: OTHER_MAIL, expect: { logHas: 'kept for a person', handled: 'APP:UNREADABLE' } },
    { label: 'A retry queue that is down fails the request', case: 'The retry queue is down too', trigger: post('/orders/W-1004/confirmation', { email: 'mia@example.com', name: 'Mia' }), expect: { status: 500 } },
    { label: 'A mail that cannot be moved is logged and stays in INBOX', case: 'The mailbox refuses to move a mail', trigger: RETURN_MAIL, expect: { logHas: 'mail M-1 failed' } },
  ],
})

// The simulator has no Service Bus component: send, complete and abandon are passed over, and the listeners cannot start
// a flow. The listener flows are run directly (flowRef) with the notice and its lockToken, so the store database and the
// SMS gateway behave as they would after a delivery.
const notice = (pickupId, name = 'notify-customer') => ({ flowRef: { name, payload: { pickupId, phone: '+49 151 5550101' }, attributes: { lockToken: 'lock-1' } } })
Object.assign(serviceBus, {
  scenario: {
    systems: {
      db: {
        tables: {
          pickups: { key: 'pickup_id', columns: ['pickup_id', 'notified'], rows: [{ pickup_id: 'PK-2001', notified: 0 }, { pickup_id: 'PK-2002', notified: 1 }] },
          pickup_rejects: { columns: ['body', 'rejected_at'], rows: [] },
        },
      },
      http: [{ method: 'POST', path: '/sms', respond: { status: 200, body: { sent: true } } }],
    },
    properties: { 'secure::sb.sendKey': 'send-key', 'secure::sb.listenKey': 'listen-key', 'secure::db.password': 'changeme', 'mule.key': 'demo-key' },
  },
  cases: [
    { label: 'The SMS gateway answers 503', patch: { systems: { http: [{ method: 'POST', path: '/sms', respond: { status: 503, body: { message: 'unavailable' } } }] } } },
    { label: 'The SMS gateway is slow', patch: { systems: { http: [{ method: 'POST', path: '/sms', latencyMs: 15000, respond: { status: 200, body: { sent: true } } }] } } },
    { label: 'The SMS gateway fails twice, then answers', patch: { systems: { http: [{ method: 'POST', path: '/sms', responses: [{ status: 503 }, { status: 503 }, { status: 200, body: { sent: true } }] }] } } },
    { label: 'The store database is down', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } },
  ],
  requests: [
    { label: 'A pickup notice', http: { method: 'POST', path: '/pickups', body: { pickupId: 'PK-2001', phone: '+49 151 5550101' } } },
    { label: 'A notice without pickupId', http: { method: 'POST', path: '/pickups', body: { phone: '+49 151 5550101' } } },
    { label: 'Deliver the notice PK-2001 to notify-customer', trigger: notice('PK-2001') },
    { label: 'Deliver PK-2002, which is notified already', trigger: notice('PK-2002') },
    { label: 'Deliver a dead letter to review-dead-notices', trigger: notice('PK-2001', 'review-dead-notices') },
  ],
  runs: [
    { label: 'A valid notice is accepted', trigger: post('/pickups', { pickupId: 'PK-2001', phone: '+49 151 5550101' }), expect: { status: 202, bodyHas: 'accepted', logHas: 'pickup notice PK-2001' } },
    { label: 'A notice without pickupId answers 400', trigger: post('/pickups', { phone: '+49 151 5550101' }), expect: { status: 400, handled: 'APP:BAD_PICKUP' } },
    { label: 'A notice marked already is only completed', trigger: notice('PK-2002'), expect: { logHas: 'notified already' } },
    { label: 'A gateway that answers 503 abandons the notice', case: 'The SMS gateway answers 503', trigger: notice('PK-2001'), expect: { logHas: 'notice abandoned' } },
    { label: 'A slow gateway abandons the notice', case: 'The SMS gateway is slow', trigger: notice('PK-2001'), expect: { logHas: 'notice abandoned' } },
    { label: 'The third try reaches the gateway', case: 'The SMS gateway fails twice, then answers', trigger: notice('PK-2001'), expect: { logHas: '^(?![\\s\\S]*abandoned)[\\s\\S]*pickup notice PK-2001' } },
    { label: 'A database that is down abandons the notice', case: 'The store database is down', trigger: notice('PK-2001'), expect: { logHas: 'notice abandoned' } },
    { label: 'The review flow records a dead letter', trigger: notice('PK-2001', 'review-dead-notices'), expect: { logHas: 'dead letter queue' } },
  ],
})

// a settings sub-flow in each global.xml (Studio reads a file only when it holds a flow)
for (const t of [kafka, mq, activemq, mail, serviceBus]) {
  const g = 'src/main/mule/global.xml'
  t.fixedFiles[g] = t.fixedFiles[g].replace('\n</mule>', `\n${SETTINGS}\n\n</mule>`)
}

export const PROJECT = {
  'p-setup-kafka': kafka,
  'p-setup-anypoint-mq': mq,
  'p-setup-activemq': activemq,
  'p-setup-mail': mail,
  'p-setup-service-bus': serviceBus,
}


