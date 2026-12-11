// Studio for go-live part 22: data and messaging in Production, in the layers of API-led connectivity. Only a System API holds a
// connector and its credentials, a Process API calls System APIs over HTTP and an Experience API calls Process APIs:
//   notifications-sys-api  the audit row in SQL Server (a connector of its own System API)
//   order-events-sys-api   the Kafka producer of Production (the System API that owns the connector)
//   returns-queue-sys-api  the Anypoint MQ client app and queue of Production (the System API that owns the connector)
//   orders-prc-api         starts with the Kafka connector inside the Process API (the wrong design): it takes it out and calls the
//                          System APIs over HTTP, and the order feed of the web shop is a call whose failure must not fail the order
//   web-shop-exp-api       starts with an Anypoint MQ publish in the Experience API: it takes it out, the feed belongs to the Process API
import { chk } from '../../studio-project/kit.js'
import { apiFlow, apiHead, studioPart } from './gl-task-kit.js'

const SBX_URL = (name) => `https://${name}-lab1a2.internal-sbx.usa-e2.cloudhub.example/api`
const ANY_HANDLER = `      <on-error-propagate type="ANY">
        <logger level="ERROR" message="#['[' ++ correlationId ++ '] ' ++ error.description]"/>
        <set-variable variableName="httpStatus" value="500"/>
        <ee:transform doc:name="Error answer">
          <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ message: "The request could not be handled" }]]></ee:set-payload></ee:message>
        </ee:transform>
      </on-error-propagate>`
const unavailable = (types) => `      <on-error-propagate type="${types}">
        <logger level="ERROR" message="#['[' ++ correlationId ++ '] ' ++ error.description]"/>
        <set-variable variableName="httpStatus" value="503"/>
        <ee:transform doc:name="Unavailable answer">
          <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ message: "A system did not answer" }]]></ee:set-payload></ee:message>
        </ee:transform>
      </on-error-propagate>`
// the RAML of a System API that has no Studio project before this part: one resource
const ramlOf = (name, path) => `#%RAML 1.0\ntitle: ${name}\nversion: v1\n/${path}:\n  post:\n    responses:\n      202:\n        body:\n          application/json:\n            example: '{ "status": "ACCEPTED" }'\n`
const KAFKA_NS_NOTE = 'Settings the forms have no field for are typed in the Configuration XML tab.'

// ---------- notifications-sys-api: the audit table on SQL Server ----------

const NOT = 'notifications-sys-api'
const F_MAIL = apiFlow({ name: NOT }, 'post', '/emails')
const auditMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}

  <http:request-config name="Mail_Gateway_Config">
    <http:request-connection url="\${mail.gateway.url}"/>
  </http:request-config>

  <db:config name="Mail_Audit_Config">
${fixed
    ? '    <db:mssql-connection host="${db.host}" port="1433" user="${db.user}" password="${db.password}" databaseName="${db.name}">\n      <db:pooling-profile maxPoolSize="${db.pool.max}"/>\n    </db:mssql-connection>'
    : '    <db:mssql-connection host="orders-db-sbx.brightmart.lab" port="1433" user="mule_audit" password="Sbx-Audit-2026" databaseName="OrderHistory"/>'}
  </db:config>

  <flow name="${F_MAIL}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Mail request, subject: ' ++ payload.subject]"/>
    <set-variable variableName="subject" value="#[payload.subject]"/>
    <set-variable variableName="messageId" value="#[correlationId]"/>
    <http:request config-ref="Mail_Gateway_Config" method="POST" path="/send" responseTimeout="\${http.timeout}">
      <http:headers>#[{ 'Authorization': 'Bearer ' ++ p('mail.gateway.token') }]</http:headers>
    </http:request>
${fixed
    ? '    <db:insert config-ref="Mail_Audit_Config">\n      <db:sql>INSERT INTO dbo.mail_audit (message_id, subject) VALUES (:messageId, :subject)</db:sql>\n      <db:input-parameters>#[{ messageId: vars.messageId, subject: vars.subject }]</db:input-parameters>\n    </db:insert>'
    : `    <db:insert config-ref="Mail_Audit_Config">\n      <db:sql>#["INSERT INTO dbo.mail_audit (message_id, subject) VALUES ('" ++ vars.messageId ++ "', '" ++ vars.subject ++ "')"]</db:sql>\n    </db:insert>`}
    <set-variable variableName="httpStatus" value="202"/>
    <error-handler>
${fixed ? `${unavailable('DB:CONNECTIVITY')}\n` : ''}${ANY_HANDLER}
    </error-handler>
  </flow>`
const notifications = {
  app: NOT,
  after: 'Key vault:',
  title: 'notifications-sys-api in Studio: the audit database of Production',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: the Database Config reads the Production host and the login from properties.',
  brief: `notifications-sys-api writes one audit row for every mail it sends, in the table dbo.mail_audit of the database ${'OrderHistory'}. The team that owns the database made the Production side: the server is orders-db-prd.brightmart.lab, and the password is the secret of the key vault that the order history System API reads, in Runtime Manager as the protected property db.password.

In the project the Database Config still points at the Sandbox server with its login typed in, and the insert builds its SQL text from the request, which is open to SQL injection.

Change the project so that the host, the database name, the user and the password are the properties db.host, db.name, db.user and db.password, with a pool of db.pool.max connections, and so that the insert uses named parameters. A database that does not answer must reach the caller as 503.

How to work: Global Elements, select Mail_Audit_Config, Edit (the Connection fields take the placeholders). In the flow ${F_MAIL} open the Database Insert, keep the SQL text with :name parameters and fill Input parameters. Handlers are in the error handler of the flow. Commit when every line is ticked (Project, Team, Commit and Push).`,
  main: (p) => auditMain(p, false),
  fixedMain: (p) => auditMain(p, true),
  files: { 'src/main/resources/config.yaml': 'http:\n  port: "8081"\n  timeout: "4000"\nmail:\n  gateway:\n    url: https://mail.brightmart.lab\n' },
  checks: [
    chk('The connection', 'The host is the property db.host', { has: '<db:mssql-connection[^>]*host="\\$\\{db\\.host\\}"' }),
    chk('The connection', 'The database is the property db.name', { has: '<db:mssql-connection[^>]*databaseName="\\$\\{db\\.name\\}"' }),
    chk('The connection', 'The user is the property db.user', { has: '<db:mssql-connection[^>]*user="\\$\\{db\\.user\\}"' }),
    chk('The connection', 'The password is the property db.password', { has: '<db:mssql-connection[^>]*password="\\$\\{db\\.password\\}"' }),
    chk('The connection', 'The pool size is the property db.pool.max', { has: '<db:pooling-profile[^>]*maxPoolSize="\\$\\{db\\.pool\\.max\\}"' }),
    chk('The connection', 'No Sandbox host or password is left in a file', { not: 'orders-db-sbx|Sbx-Audit-2026' }),
    chk('The insert', 'The insert has input parameters', { flow: F_MAIL, has: '<db:insert(?:(?!</db:insert>).)*<db:input-parameters>' }),
    chk('The insert', 'The SQL text is not built with ++', { flow: F_MAIL, not: '<db:sql>[^<]*\\+\\+' }),
    chk('The failure', 'A database that is not reachable is an On Error Propagate for DB:CONNECTIVITY', { flow: F_MAIL, has: '<on-error-propagate[^>]*type="DB:CONNECTIVITY"' }),
    chk('The failure', 'That handler sets the status 503', { flow: F_MAIL, has: '<on-error-propagate[^>]*type="DB:CONNECTIVITY".*?value="503"' }),
    chk('Keep what works', 'The flow still reads the token from the property mail.gateway.token', { flow: F_MAIL, has: "p\\('mail\\.gateway\\.token'\\)" }),
  ],
}

// ---------- order-events-sys-api: the Kafka producer of Production (System layer) ----------

const EVT = 'order-events-sys-api'
const F_EVENTS = apiFlow({ name: EVT }, 'post', '/events')
const eventsMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}

  <kafka:producer-config name="Kafka_Producer_Config">
${fixed
    ? '    <kafka:producer-sasl-scram-connection username="${kafka.username}" password="${kafka.password}" encryptionType="SHA_512" acks="${kafka.acks}">\n      <kafka:bootstrap-servers>\n        <kafka:bootstrap-server value="${kafka.bootstrapServers}"/>\n      </kafka:bootstrap-servers>\n    </kafka:producer-sasl-scram-connection>'
    : '    <kafka:producer-sasl-scram-connection username="svc-order-api" password="oa-sbx-26" encryptionType="SHA_512" acks="ONE">\n      <kafka:bootstrap-servers>\n        <kafka:bootstrap-server value="kafka-1.brightmart-events.lab:9092"/>\n      </kafka:bootstrap-servers>\n    </kafka:producer-sasl-scram-connection>'}
  </kafka:producer-config>

  <flow name="${F_EVENTS}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Order event received']"/>
    <set-variable variableName="orderId" value="#[payload.orderId]"/>
    <kafka:publish config-ref="Kafka_Producer_Config" topic="${fixed ? '${kafka.topic}' : 'order-events.v1'}"${fixed ? ' key="#[vars.orderId]"' : ''}>
      <kafka:headers>#[{ correlationId: correlationId }]</kafka:headers>
    </kafka:publish>
    <set-variable variableName="httpStatus" value="202"/>
    <error-handler>
${fixed ? `${unavailable('KAFKA:CONNECTIVITY, KAFKA:TIMEOUT')}\n` : ''}${ANY_HANDLER}
    </error-handler>
  </flow>`
const events = {
  app: EVT,
  after: 'Kafka: the ACLs in Production',
  create: { raml: ramlOf(EVT, 'events') },
  title: 'order-events-sys-api in Studio: the Kafka producer of Production',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project order-events-sys-api: its Kafka Producer config takes the Production cluster, user and topic from properties. Then Project, Team, Commit and Push.',
  brief: `order-events-sys-api is the System API that owns the Kafka connector of the order events: the Process APIs above it never talk to Kafka, they call POST /events and this API publishes. The Kafka cluster of Production is brightmart-events-prd with three brokers and its own SCRAM user of this System API. Its address, its user, its topic and its acknowledgement setting are properties of the deployment: kafka.bootstrapServers, kafka.username, kafka.topic and kafka.acks. The password is the protected property kafka.password.

In the project the producer still has the Sandbox cluster, the Sandbox user with its password and the Sandbox topic typed in, waits for one broker only (acks ONE) and sends no key. Without a key, the events of one order can land on different partitions and be read out of order.

Change the Kafka Producer config and the Publish so that nothing of Sandbox is typed, the acknowledgement of all in sync replicas is used, and the order id is the key. A cluster that does not answer must reach the caller as 503, so that the Process API can decide what to do.

How to work: Global Elements, select Kafka_Producer_Config, Edit. In the flow ${F_EVENTS} open the Kafka Publish: Topic and Key are fields of its Properties view. ${KAFKA_NS_NOTE} Commit when every line is ticked (Project, Team, Commit and Push).`,
  main: (p) => eventsMain(p, false),
  fixedMain: (p) => eventsMain(p, true),
  files: { 'src/main/resources/config.yaml': 'http:\n  port: "8081"\n  timeout: "6000"\napi:\n  id: "0"\n' },
  checks: [
    chk('The producer', 'The brokers are the property kafka.bootstrapServers', { has: '<kafka:bootstrap-server[^>]*value="\\$\\{kafka\\.bootstrapServers\\}"' }),
    chk('The producer', 'The user is the property kafka.username', { has: '<kafka:producer-sasl-scram-connection[^>]*username="\\$\\{kafka\\.username\\}"' }),
    chk('The producer', 'The password is the property kafka.password', { has: '<kafka:producer-sasl-scram-connection[^>]*password="\\$\\{kafka\\.password\\}"' }),
    chk('The producer', 'The acknowledgement is the property kafka.acks', { has: '<kafka:producer-sasl-scram-connection[^>]*acks="\\$\\{kafka\\.acks\\}"' }),
    chk('The producer', 'No Sandbox cluster, user or password is left in a file', { not: 'brightmart-events\\.lab|oa-sbx-26|acks="ONE"' }),
    chk('The publish', 'The topic is the property kafka.topic', { flow: F_EVENTS, has: '<kafka:publish[^>]*topic="\\$\\{kafka\\.topic\\}"' }),
    chk('The publish', 'The key is the order id', { flow: F_EVENTS, has: '<kafka:publish[^>]*key="#\\[vars\\.orderId\\]"' }),
    chk('The failure', 'A cluster that is not reachable is an On Error Propagate for KAFKA:CONNECTIVITY', { flow: F_EVENTS, has: '<on-error-propagate[^>]*type="KAFKA:CONNECTIVITY' }),
    chk('The failure', 'That handler sets the status 503', { flow: F_EVENTS, has: '<on-error-propagate[^>]*type="KAFKA:CONNECTIVITY.*?value="503"' }),
    chk('Keep what works', 'Every other error is still an On Error Propagate with the status 500', { flow: F_EVENTS, has: '<on-error-propagate[^>]*type="ANY".*?value="500"' }),
    chk('Keep what works', 'The message still carries the correlation id as a header', { flow: F_EVENTS, has: '<kafka:headers>[^<]*correlationId' }),
  ],
}

// ---------- returns-queue-sys-api: the Anypoint MQ client app and queue of Production (System layer) ----------

const RQ = 'returns-queue-sys-api'
const F_FEED = apiFlow({ name: RQ }, 'post', '/order-feed')
const queueMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}

  <anypoint-mq:config name="Anypoint_MQ_Config">
${fixed
    ? '    <anypoint-mq:connection url="${mq.url}" clientId="${mq.clientId}" clientSecret="${mq.clientSecret}"/>'
    : '    <anypoint-mq:connection url="https://mq-us-east-1.anypoint.mulesoft.com/api/v1" clientId="lab-sbx-mq-id" clientSecret="lab-sbx-mq-secret"/>'}
  </anypoint-mq:config>

  <flow name="${F_FEED}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Order feed message']"/>
${fixed
    ? `    <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="\${mq.queue}">
      <anypoint-mq:properties>#[{ correlationId: correlationId }]</anypoint-mq:properties>
    </anypoint-mq:publish>`
    : '    <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="order-feed-sbx"/>'}
    <set-variable variableName="httpStatus" value="202"/>
    <error-handler>
${fixed ? `${unavailable('ANYPOINT-MQ:CONNECTIVITY, ANYPOINT-MQ:RETRY_EXHAUSTED')}\n` : ''}${ANY_HANDLER}
    </error-handler>
  </flow>`
const queue = {
  app: RQ,
  after: 'Anypoint MQ: the queues and the client app',
  create: { raml: ramlOf(RQ, 'order-feed') },
  title: 'returns-queue-sys-api in Studio: the Anypoint MQ client app of Production',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project returns-queue-sys-api: its Anypoint MQ config takes the client app and the queue of Production from properties. Then Project, Team, Commit and Push.',
  brief: `returns-queue-sys-api is the System API that owns the Anypoint MQ client app of Production and its queues, the ones made in the step before. Besides the returns, it takes the order feed of the web shop for the reporting team: POST /order-feed puts one message on the queue. The Process API that sends the feed never holds a client app, it calls this API over HTTP. The queue name is the property mq.queue, the region address is mq.url, and the client app of Production gives mq.clientId and the protected property mq.clientSecret. Each environment has its own queue and its own client app, so none of them is typed in the project.

The project still has the client app and the queue of Sandbox typed in, and the Publish has no correlation id for the people who follow a message through the logs. A System API does not decide what a failed feed means for the customer: when the queue cannot be reached it answers 503 and the caller decides.

Change the Anypoint MQ Config and the Publish so that nothing of Sandbox is typed, the message carries the correlation id as a property, and a queue that does not answer reaches the caller as 503.

How to work: Global Elements, select Anypoint_MQ_Config, Edit. In the flow ${F_FEED} select the Publish: Destination and Properties are fields in its Properties view. Handlers are in the error handler of the flow. Commit when every line is ticked (Project, Team, Commit and Push).`,
  main: (p) => queueMain(p, false),
  fixedMain: (p) => queueMain(p, true),
  files: { 'src/main/resources/config.yaml': 'http:\n  port: "8081"\n  timeout: "6000"\napi:\n  id: "0"\n' },
  checks: [
    chk('The connection', 'The address is the property mq.url', { has: '<anypoint-mq:connection[^>]*url="\\$\\{mq\\.url\\}"' }),
    chk('The connection', 'The client ID is the property mq.clientId', { has: '<anypoint-mq:connection[^>]*clientId="\\$\\{mq\\.clientId\\}"' }),
    chk('The connection', 'The client secret is the property mq.clientSecret', { has: '<anypoint-mq:connection[^>]*clientSecret="\\$\\{mq\\.clientSecret\\}"' }),
    chk('The connection', 'No client app or queue of Sandbox is left in a file', { not: 'lab-sbx-mq|order-feed-sbx' }),
    chk('The publish', 'The destination is the property mq.queue', { flow: F_FEED, has: '<anypoint-mq:publish[^>]*destination="\\$\\{mq\\.queue\\}"' }),
    chk('The publish', 'The message carries the correlation id as a property', { flow: F_FEED, has: '<anypoint-mq:properties>[^<]*correlationId' }),
    chk('The failure', 'A queue that is not reachable is an On Error Propagate for ANYPOINT-MQ:CONNECTIVITY', { flow: F_FEED, has: '<on-error-propagate[^>]*type="ANYPOINT-MQ:CONNECTIVITY' }),
    chk('The failure', 'That handler sets the status 503', { flow: F_FEED, has: '<on-error-propagate[^>]*type="ANYPOINT-MQ:CONNECTIVITY.*?value="503"' }),
    chk('Keep what works', 'Every other error is still an On Error Propagate with the status 500', { flow: F_FEED, has: '<on-error-propagate[^>]*type="ANY".*?value="500"' }),
  ],
}

// ---------- orders-prc-api: no connector in the Process layer, the System APIs are called over HTTP ----------

const ORD = 'orders-prc-api'
const F_ORDERS = apiFlow({ name: ORD }, 'post', '/orders')
const SYS_HEADERS = `#[{ 'client_id': p('client.id'), 'client_secret': p('client.secret'), 'X-Correlation-ID': correlationId }]`
const callSys = (config, path) => `    <http:request config-ref="${config}" method="POST" path="${path}" responseTimeout="\${http.timeout}">
      <http:body>#[{ orderId: vars.orderId }]</http:body>
      <http:headers>${SYS_HEADERS}</http:headers>
    </http:request>`
const ordersMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}
${fixed
    ? ''
    : `
  <kafka:producer-config name="Kafka_Producer_Config">
    <kafka:producer-sasl-scram-connection username="\${kafka.username}" password="\${kafka.password}" encryptionType="SHA_512" acks="\${kafka.acks}">
      <kafka:bootstrap-servers>
        <kafka:bootstrap-server value="\${kafka.bootstrapServers}"/>
      </kafka:bootstrap-servers>
    </kafka:producer-sasl-scram-connection>
  </kafka:producer-config>
`}
  <http:request-config name="Orders_System_Config">
    <http:request-connection url="\${orders.url}"/>
  </http:request-config>
${fixed
    ? `
  <http:request-config name="Order_Events_Config">
    <http:request-connection url="\${order-events-sys.url}"/>
  </http:request-config>

  <http:request-config name="Returns_Queue_Config">
    <http:request-connection url="\${returns-queue-sys.url}"/>
  </http:request-config>
`
    : ''}
  <flow name="${F_ORDERS}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Order received']"/>
    <set-variable variableName="orderId" value="#[payload.orderId]"/>
    <http:request config-ref="Orders_System_Config" method="POST" path="/orders" responseTimeout="\${http.timeout}"/>
${fixed
    ? `${callSys('Order_Events_Config', '/events')}
    <try>
${callSys('Returns_Queue_Config', '/order-feed').replace(/^/gm, '  ')}
      <error-handler>
        <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:SERVICE_UNAVAILABLE">
          <logger level="WARN" message="#['[' ++ correlationId ++ '] The order feed is not reachable, the order goes on: ' ++ error.description]"/>
        </on-error-continue>
      </error-handler>
    </try>`
    : `    <kafka:publish config-ref="Kafka_Producer_Config" topic="\${kafka.topic}" key="#[vars.orderId]">
      <kafka:headers>#[{ correlationId: correlationId }]</kafka:headers>
    </kafka:publish>`}
    <error-handler>
${fixed ? `${unavailable('HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:SERVICE_UNAVAILABLE')}\n` : ''}${ANY_HANDLER}
    </error-handler>
  </flow>`
const ORDERS_YAML = (fixed) => `http:\n  port: "8081"\n  timeout: "6000"\nclient:\n  id: "334147a9c0d4"\norders:\n  url: ${SBX_URL('orders-sys-api')}\n${fixed ? `order-events-sys:\n  url: ${SBX_URL(EVT)}\nreturns-queue-sys:\n  url: ${SBX_URL(RQ)}\n` : ''}`
const EVENTS_CALL = '<http:request[^>]*path="/events"'
const FEED_CALL = '<http:request[^>]*path="/order-feed"'
const inCall = (call, pattern) => `${call}(?:(?!</http:request>).)*${pattern}`
const orders = {
  app: ORD,
  after: 'Anypoint MQ: returns-queue-sys-api with a test refund',
  title: 'orders-prc-api in Studio: publish the order event through the System API',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project orders-prc-api. A Process API holds no connector: the Kafka producer leaves and the order event and the order feed go through the System APIs. Then Project, Team, Commit and Push.',
  brief: `orders-prc-api books an order and then has to publish the order event. As the project stands, the Kafka Producer config is inside this Process API and the Process API publishes to Kafka itself. That breaks API-led connectivity: only a System API holds a connector and its credentials, a Process API calls System APIs over HTTP. The Kafka connector belongs to order-events-sys-api, the one you have just prepared, and the cluster user is its secret, not ours.

Take the Kafka producer out. Remove the Kafka Producer config from Global Elements and the Kafka Publish from the flow ${F_ORDERS}, so that no Kafka element is left anywhere in the project. Put an HTTP Request config on the property order-events-sys.url, and in the flow call POST /events with the order id in the body and the correlation id as the header X-Correlation-ID, with its timeout from the property http.timeout and the client_id and client_secret headers read from the properties client.id and client.secret. A System API that does not answer (HTTP:CONNECTIVITY, HTTP:TIMEOUT) must reach the caller as 503.

The order feed of the web shop for the reporting team is also published from this layer: web-shop-exp-api, an Experience API, calls only Process APIs, and returns-queue-sys-api owns the Anypoint MQ client app. After the event, call POST /order-feed of returns-queue-sys-api (an HTTP Request config on the property returns-queue-sys.url, the same headers and body). The feed is a side effect: the call goes in a Try scope with an On Error Continue for the same errors that logs at WARN, so that a feed that is down never fails a booked order. The event, in contrast, stays outside the Try: a lost order event is a failed order.

The call that creates the order and the error handler for every other error stay as they are. config.yaml has the two new addresses of Sandbox for a run on your computer, and no secret.

How to work: Global Elements, delete Kafka_Producer_Config and Create two HTTP Request configs (the Connection URL takes the property). In the flow ${F_ORDERS} delete the Kafka Publish, drag two HTTP Requests from the Mule Palette (path, method, body and headers are fields of their Properties view) and put the second in a Try scope. Handlers: the error handler of the flow and the one of the Try. config.yaml is a text file: open it from the Package Explorer. Commit when every line is ticked (Project, Team, Commit and Push).`,
  main: (p) => ordersMain(p, false),
  fixedMain: (p) => ordersMain(p, true),
  files: { 'src/main/resources/config.yaml': ORDERS_YAML(false) },
  fixedFiles: { 'src/main/resources/config.yaml': ORDERS_YAML(true) },
  checks: [
    chk('No connector in the Process API', 'No Kafka element or Kafka error is left in the project', { not: '<kafka:|KAFKA:' }),
    chk('No connector in the Process API', 'No Kafka setting is left in config.yaml', { in: 'config.yaml', not: 'kafka' }),
    chk('The order event', 'An HTTP Request config has the address of the property order-events-sys.url', { has: '<http:request-connection[^>]*url="\\$\\{order-events-sys\\.url\\}"' }),
    chk('The order event', 'The flow calls POST /events', { flow: F_ORDERS, has: '<http:request[^>]*method="POST"[^>]*path="/events"' }),
    chk('The order event', 'The call has the order id in its body', { flow: F_ORDERS, has: inCall(EVENTS_CALL, '<http:body>[^<]*orderId') }),
    chk('The order event', 'The call sends the correlation id as the header X-Correlation-ID', { flow: F_ORDERS, has: inCall(EVENTS_CALL, 'X-Correlation-ID[^<]*correlationId') }),
    chk('The order event', 'The call reads its client_id and client_secret from the properties client.id and client.secret', { flow: F_ORDERS, has: inCall(EVENTS_CALL, "'client_id': p\\(['\"]client\\.id['\"]\\).*'client_secret': p\\(['\"]client\\.secret['\"]\\)") }),
    chk('The order event', 'The call takes its timeout from the property http.timeout', { flow: F_ORDERS, has: `${EVENTS_CALL}[^>]*responseTimeout="\\$\\{http\\.timeout\\}"` }),
    chk('The failure', 'A System API that does not answer is an On Error Propagate for HTTP:CONNECTIVITY and HTTP:TIMEOUT', { flow: F_ORDERS, has: '<on-error-propagate[^>]*type="(?=[^"]*HTTP:CONNECTIVITY)(?=[^"]*HTTP:TIMEOUT)[^"]*"' }),
    chk('The failure', 'That handler sets the status 503', { flow: F_ORDERS, has: '<on-error-propagate[^>]*type="[^"]*HTTP:CONNECTIVITY[^"]*".*?value="503"' }),
    chk('The order feed', 'An HTTP Request config has the address of the property returns-queue-sys.url', { has: '<http:request-connection[^>]*url="\\$\\{returns-queue-sys\\.url\\}"' }),
    chk('The order feed', 'The flow calls POST /order-feed inside a Try scope', { flow: F_ORDERS, has: `<try[^>]*>(?:(?!</try>).)*${FEED_CALL}` }),
    chk('The order feed', 'The Try has an On Error Continue for HTTP:CONNECTIVITY and HTTP:TIMEOUT', { flow: F_ORDERS, has: '<try[^>]*>(?:(?!</try>).)*<on-error-continue[^>]*type="(?=[^"]*HTTP:CONNECTIVITY)(?=[^"]*HTTP:TIMEOUT)[^"]*"' }),
    chk('The order feed', 'It logs at WARN', { flow: F_ORDERS, has: '<on-error-continue(?:(?!</on-error-continue>).)*<logger[^>]*level="WARN"' }),
    chk('The order feed', 'config.yaml has the two new addresses of Sandbox', { in: 'config.yaml', has: '^(?=.*order-events-sys: url: "?https://)(?=.*returns-queue-sys: url: "?https://)' }),
    chk('Keep what works', 'The order event call is not inside the Try scope', { flow: F_ORDERS, not: `<try[^>]*>(?:(?!</try>).)*${EVENTS_CALL}` }),
    chk('Keep what works', 'The order is still created at the address of the property orders.url', { has: '<http:request-connection[^>]*url="\\$\\{orders\\.url\\}"' }),
    chk('Keep what works', 'The order id is still kept in the variable orderId', { flow: F_ORDERS, has: '<set-variable[^>]*variableName="orderId"' }),
    chk('Keep what works', 'Every other error is still an On Error Propagate with the status 500', { flow: F_ORDERS, has: '<on-error-propagate[^>]*type="ANY".*?value="500"' }),
    chk('Keep what works', 'config.yaml holds no secret', { in: 'config.yaml', not: 'secret|password' }),
  ],
}

// ---------- web-shop-exp-api: no queue in the Experience layer ----------

const WEB = 'web-shop-exp-api'
const F_CHECKOUT = apiFlow({ name: WEB }, 'post', '/checkout')
const webMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}
${fixed
    ? ''
    : `
  <anypoint-mq:config name="Anypoint_MQ_Config">
    <anypoint-mq:connection url="https://mq-us-east-1.anypoint.mulesoft.com/api/v1" clientId="lab-sbx-mq-id" clientSecret="lab-sbx-mq-secret"/>
  </anypoint-mq:config>
`}
  <http:request-config name="Orders_Process_Config">
    <http:request-connection url="\${orders-prc.url}"/>
  </http:request-config>

  <flow name="${F_CHECKOUT}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Checkout']"/>
    <http:request config-ref="Orders_Process_Config" method="POST" path="/orders" responseTimeout="\${http.timeout}"/>${fixed ? '' : '\n    <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="order-feed-sbx"/>'}
  </flow>`
const web = {
  app: WEB,
  after: 'Anypoint MQ: returns-queue-sys-api with a test refund',
  title: 'web-shop-exp-api in Studio: no queue in the Experience API',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project web-shop-exp-api. An Experience API calls Process APIs only: the Anypoint MQ publish leaves, the feed of the order is the job of orders-prc-api. Then Project, Team, Commit and Push.',
  brief: `web-shop-exp-api puts a copy of every accepted order on a queue of Anypoint MQ for the reporting team, and the project has the client app and the queue of Sandbox typed in. That breaks API-led connectivity twice: an Experience API holds no connector and no credentials of a backend, and it calls Process APIs only. Anypoint MQ belongs to the System layer (returns-queue-sys-api owns the client app and the queues of Production), and the Process API orders-prc-api, which you changed in the step before, now sends the feed through it. Whether a failed feed may fail an order is decided there: it may not, the order goes on.

Take the queue out of this project. Remove the Anypoint MQ Config from Global Elements and the Anypoint MQ Publish from the flow ${F_CHECKOUT}, so that no Anypoint MQ element and no client app or queue of Sandbox is left. The checkout then does one thing: it calls POST /orders of the Orders Process API, at the address of the property orders-prc.url and with the timeout of the property http.timeout, and answers what it gets.

How to work: Global Elements, select Anypoint_MQ_Config, Delete. In the flow ${F_CHECKOUT} select the Anypoint MQ Publish and delete it from the canvas. Commit when every line is ticked (Project, Team, Commit and Push).`,
  main: (p) => webMain(p, false),
  fixedMain: (p) => webMain(p, true),
  files: { 'src/main/resources/config.yaml': `http:\n  port: "8081"\n  timeout: "8000"\norders-prc:\n  url: ${SBX_URL('orders-prc-api')}\n` },
  checks: [
    chk('No queue in the Experience API', 'No Anypoint MQ element is left in the project', { not: '<anypoint-mq:' }),
    chk('No queue in the Experience API', 'The checkout flow does not publish to a queue', { flow: F_CHECKOUT, not: 'anypoint-mq|publish' }),
    chk('No queue in the Experience API', 'No client app or queue of Sandbox is left in a file', { not: 'lab-sbx-mq|order-feed-sbx|mq-us-east' }),
    chk('Keep what works', 'The order still goes to the Orders Process API at the property orders-prc.url', { has: '<http:request-connection[^>]*url="\\$\\{orders-prc\\.url\\}"' }),
    chk('Keep what works', 'The call takes its timeout from the property http.timeout', { flow: F_CHECKOUT, has: '<http:request[^>]*path="/orders"[^>]*responseTimeout="\\$\\{http\\.timeout\\}"' }),
    chk('Keep what works', 'The flow still logs the correlation id', { flow: F_CHECKOUT, has: '<logger[^>]*correlationId' }),
  ],
}

export default studioPart([notifications, events, queue, orders, web])
