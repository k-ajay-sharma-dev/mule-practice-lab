// Studio for go-live part 14: data and messaging in Production. The three projects of the order path get a connector
// configuration whose values are the Production ones of the day: notifications-sys-api writes an audit row in SQL Server,
// orders-prc-api publishes an order event to Kafka, web-shop-exp-api feeds a queue of Anypoint MQ.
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

How to work: Global Elements, select Mail_Audit_Config, Edit (the Connection fields take the placeholders). In the flow ${F_MAIL} open the Database Insert, keep the SQL text with :name parameters and fill Input parameters. Handlers are in the error handler of the flow. Commit when every line is ticked (Team, Commit and Push).`,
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

// ---------- orders-prc-api: the order event on Kafka ----------

const ORD = 'orders-prc-api'
const F_ORDERS = apiFlow({ name: ORD }, 'post', '/orders')
const kafkaMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}

  <kafka:producer-config name="Kafka_Producer_Config">
${fixed
    ? '    <kafka:producer-sasl-scram-connection username="${kafka.username}" password="${kafka.password}" encryptionType="SHA_512" acks="${kafka.acks}">\n      <kafka:bootstrap-servers>\n        <kafka:bootstrap-server value="${kafka.bootstrapServers}"/>\n      </kafka:bootstrap-servers>\n    </kafka:producer-sasl-scram-connection>'
    : '    <kafka:producer-sasl-scram-connection username="svc-order-api" password="oa-sbx-26" encryptionType="SHA_512" acks="ONE">\n      <kafka:bootstrap-servers>\n        <kafka:bootstrap-server value="kafka-1.brightmart-events.lab:9092"/>\n      </kafka:bootstrap-servers>\n    </kafka:producer-sasl-scram-connection>'}
  </kafka:producer-config>

  <http:request-config name="Orders_System_Config">
    <http:request-connection url="\${orders.url}"/>
  </http:request-config>

  <flow name="${F_ORDERS}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Order received']"/>
    <set-variable variableName="orderId" value="#[payload.orderId]"/>
    <http:request config-ref="Orders_System_Config" method="POST" path="/orders" responseTimeout="\${http.timeout}"/>
    <kafka:publish config-ref="Kafka_Producer_Config" topic="${fixed ? '${kafka.topic}' : 'order-events.v1'}"${fixed ? ' key="#[vars.orderId]"' : ''}>
      <kafka:headers>#[{ correlationId: correlationId }]</kafka:headers>
    </kafka:publish>
    <error-handler>
${fixed ? `${unavailable('KAFKA:CONNECTIVITY, KAFKA:TIMEOUT')}\n` : ''}${ANY_HANDLER}
    </error-handler>
  </flow>`
const orders = {
  app: ORD,
  after: 'Kafka: the ACLs in Production',
  title: 'orders-prc-api in Studio: the order event of Production',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: the Kafka Producer config takes the Production cluster, user and topic from properties.',
  brief: `orders-prc-api publishes an event for every order it books, to the topic of the order events. The Kafka cluster of Production is brightmart-events-prd with three brokers and its own SCRAM user of the order events System API. Its address, its user, its topic and its acknowledgement setting are properties of the deployment: kafka.bootstrapServers, kafka.username, kafka.topic and kafka.acks. The password is the protected property kafka.password.

In the project the producer still has the Sandbox cluster, the Sandbox user with its password and the Sandbox topic typed in, waits for one broker only (acks ONE) and sends no key. Without a key, the events of one order can land on different partitions and be read out of order.

Change the Kafka Producer config and the Publish so that nothing of Sandbox is typed, the acknowledgement of all in sync replicas is used, and the order id is the key. A cluster that does not answer must reach the caller as 503.

How to work: Global Elements, select Kafka_Producer_Config, Edit. In the flow ${F_ORDERS} open the Kafka Publish: Topic and Key are fields of its Properties view. Commit when every line is ticked (Team, Commit and Push).`,
  main: (p) => kafkaMain(p, false),
  fixedMain: (p) => kafkaMain(p, true),
  files: { 'src/main/resources/config.yaml': `http:\n  port: "8081"\n  timeout: "6000"\norders:\n  url: ${SBX_URL('orders-sys-api')}\n` },
  checks: [
    chk('The producer', 'The brokers are the property kafka.bootstrapServers', { has: '<kafka:bootstrap-server[^>]*value="\\$\\{kafka\\.bootstrapServers\\}"' }),
    chk('The producer', 'The user is the property kafka.username', { has: '<kafka:producer-sasl-scram-connection[^>]*username="\\$\\{kafka\\.username\\}"' }),
    chk('The producer', 'The password is the property kafka.password', { has: '<kafka:producer-sasl-scram-connection[^>]*password="\\$\\{kafka\\.password\\}"' }),
    chk('The producer', 'The acknowledgement is the property kafka.acks', { has: '<kafka:producer-sasl-scram-connection[^>]*acks="\\$\\{kafka\\.acks\\}"' }),
    chk('The producer', 'No Sandbox cluster, user or password is left in a file', { not: 'brightmart-events\\.lab|oa-sbx-26|acks="ONE"' }),
    chk('The publish', 'The topic is the property kafka.topic', { flow: F_ORDERS, has: '<kafka:publish[^>]*topic="\\$\\{kafka\\.topic\\}"' }),
    chk('The publish', 'The key is the order id', { flow: F_ORDERS, has: '<kafka:publish[^>]*key="#\\[vars\\.orderId\\]"' }),
    chk('The failure', 'A cluster that is not reachable is an On Error Propagate for KAFKA:CONNECTIVITY', { flow: F_ORDERS, has: '<on-error-propagate[^>]*type="KAFKA:CONNECTIVITY' }),
    chk('The failure', 'That handler sets the status 503', { flow: F_ORDERS, has: '<on-error-propagate[^>]*type="KAFKA:CONNECTIVITY.*?value="503"' }),
    chk('Keep what works', 'Every other error is still an On Error Propagate with the status 500', { flow: F_ORDERS, has: '<on-error-propagate[^>]*type="ANY".*?value="500"' }),
  ],
}

// ---------- web-shop-exp-api: the order feed on Anypoint MQ ----------

const WEB = 'web-shop-exp-api'
const F_CHECKOUT = apiFlow({ name: WEB }, 'post', '/checkout')
const mqMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}

  <anypoint-mq:config name="Anypoint_MQ_Config">
${fixed
    ? '    <anypoint-mq:connection url="${mq.url}" clientId="${mq.clientId}" clientSecret="${mq.clientSecret}"/>'
    : '    <anypoint-mq:connection url="https://mq-us-east-1.anypoint.mulesoft.com/api/v1" clientId="lab-sbx-mq-id" clientSecret="lab-sbx-mq-secret"/>'}
  </anypoint-mq:config>

  <http:request-config name="Orders_Process_Config">
    <http:request-connection url="\${orders-prc.url}"/>
  </http:request-config>

  <flow name="${F_CHECKOUT}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Checkout']"/>
    <http:request config-ref="Orders_Process_Config" method="POST" path="/orders" responseTimeout="\${http.timeout}"/>
${fixed
    ? `    <try>
      <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="\${mq.queue}">
        <anypoint-mq:properties>#[{ correlationId: correlationId }]</anypoint-mq:properties>
      </anypoint-mq:publish>
      <error-handler>
        <on-error-continue type="ANYPOINT-MQ:CONNECTIVITY, ANYPOINT-MQ:RETRY_EXHAUSTED">
          <logger level="WARN" message="#['[' ++ correlationId ++ '] The order feed is not reachable, the order goes on: ' ++ error.description]"/>
        </on-error-continue>
      </error-handler>
    </try>`
    : '    <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="order-feed-sbx"/>'}
  </flow>`
const web = {
  app: WEB,
  after: 'Anypoint MQ: the queues and the client app',
  title: 'web-shop-exp-api in Studio: the order feed on the queue of Production',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: the Anypoint MQ config takes the client app and the queue of Production from properties.',
  brief: `web-shop-exp-api puts a copy of every accepted order on a queue of Anypoint MQ, a feed for the reporting team. The queue and its client app of Production are the ones made in the step before: the queue name is the property mq.queue, the region address is mq.url, and the client app of Production gives mq.clientId and the protected property mq.clientSecret. Each environment has its own queue and its own client app, so none of them is typed in the project.

The project still has the client app and the queue of Sandbox typed in. The feed is a side effect: when the queue cannot be reached, the customer's order must still go through, and the failure is logged as a warning.

Change the Anypoint MQ Config and the Publish so that nothing of Sandbox is typed, the message carries the correlation id as a property, and a failure of the queue is handled without failing the checkout.

How to work: Global Elements, select Anypoint_MQ_Config, Edit. In the flow ${F_CHECKOUT} select the Publish: Destination and Properties are fields in its Properties view. Put it in a Try scope (drag it from the Mule Palette) and give the scope an error handler that continues. Commit when every line is ticked (Team, Commit and Push).`,
  main: (p) => mqMain(p, false),
  fixedMain: (p) => mqMain(p, true),
  files: { 'src/main/resources/config.yaml': `http:\n  port: "8081"\n  timeout: "8000"\norders-prc:\n  url: ${SBX_URL('orders-prc-api')}\n` },
  checks: [
    chk('The connection', 'The address is the property mq.url', { has: '<anypoint-mq:connection[^>]*url="\\$\\{mq\\.url\\}"' }),
    chk('The connection', 'The client ID is the property mq.clientId', { has: '<anypoint-mq:connection[^>]*clientId="\\$\\{mq\\.clientId\\}"' }),
    chk('The connection', 'The client secret is the property mq.clientSecret', { has: '<anypoint-mq:connection[^>]*clientSecret="\\$\\{mq\\.clientSecret\\}"' }),
    chk('The connection', 'No client app or queue of Sandbox is left in a file', { not: 'lab-sbx-mq|order-feed-sbx' }),
    chk('The publish', 'The destination is the property mq.queue', { flow: F_CHECKOUT, has: '<anypoint-mq:publish[^>]*destination="\\$\\{mq\\.queue\\}"' }),
    chk('The publish', 'The message carries the correlation id as a property', { flow: F_CHECKOUT, has: '<anypoint-mq:properties>[^<]*correlationId' }),
    chk('The failure', 'The publish is inside a Try scope', { flow: F_CHECKOUT, has: '<try[^>]*>(?:(?!</try>).)*<anypoint-mq:publish' }),
    chk('The failure', 'The scope has an On Error Continue for ANYPOINT-MQ:CONNECTIVITY', { flow: F_CHECKOUT, has: '<on-error-continue[^>]*type="ANYPOINT-MQ:CONNECTIVITY' }),
    chk('The failure', 'It logs a warning', { flow: F_CHECKOUT, has: '<on-error-continue(?:(?!</on-error-continue>).)*<logger[^>]*level="WARN"' }),
    chk('Keep what works', 'The order still goes to the Orders Process API at the property orders-prc.url', { has: '<http:request-connection[^>]*url="\\$\\{orders-prc\\.url\\}"' }),
  ],
}

export default studioPart([notifications, orders, web])
