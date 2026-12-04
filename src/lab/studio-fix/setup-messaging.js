// Studio tasks of a group of labs. See studio-fix.js for the shape of an entry.
// Build tasks of the setup labs of the messaging, Salesforce, SAP and healthcare groups: the project is empty and `xml` is the model answer.
export const FIX = {
  'p-setup-kafka': {
    after: 'Read the request',
    app: 'order-api-kafka-producer',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project order-api-kafka-producer. Its Task tab holds the request of the architect and lists the components of the two flows the team wrote. Build them on the canvas or in Configuration XML, with a Kafka producer config and a consumer config that read their properties. Each line ticks when the project has that component. Show the model answer if you are stuck.',
    brief: `The warehouse takes new orders from Kafka instead of polling the order database. Build both sides in this one project.\n\n**Producer.** The order API calls \`POST /orders/events\`. Log the order, set a \`orderId\` variable, map the order to an event with orderId, customerId, status and total, and publish it to the topic of \`\${kafka.topic}\` keyed by orderId, so the events of one order stay in order. Acks ALL, so no event is lost when a broker goes down.\n\n**Consumer.** A message listener in the group \`\${kafka.groupId}\` reads the topic from the start the first time and commits the offset by hand, only after the order is stored in the warehouse system. Make the insert idempotent by orderId.\n\nA bad event must not block its partition: catch the error, publish the event to the dead letter topic \`\${kafka.dlt}\`, log it, and commit so the consumer moves on.\n\nPasswords are \`\${secure::...}\` properties and the hosts are properties too.`,
    xml: `<kafka:producer-config name="Kafka_Producer_Config">
  <kafka:producer-sasl-scram-connection username="\${kafka.username}" password="\${secure::kafka.password}"
      bootstrapServers="\${kafka.bootstrapServers}" scramType="SHA_256" acks="ALL" />
</kafka:producer-config>
<kafka:consumer-config name="Kafka_Consumer_Config">
  <kafka:consumer-sasl-scram-connection username="\${kafka.username}" password="\${secure::kafka.password}"
      bootstrapServers="\${kafka.bootstrapServers}" groupId="\${kafka.groupId}" scramType="SHA_256" />
</kafka:consumer-config>
<db:config name="Warehouse_DB_Config">
  <db:mssql-connection host="\${db.host}" port="\${db.port}" databaseName="\${db.database}"
      user="\${db.user}" password="\${secure::db.password}" />
</db:config>

<flow name="publish-order-event">
  <http:listener config-ref="HTTP_Listener_config" path="/orders/events" allowedMethods="POST" />
  <set-variable variableName="orderId" value="#[payload.orderId]" />
  <logger level="INFO" message="#['Publishing order ' ++ vars.orderId]" />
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
  <kafka:publish config-ref="Kafka_Producer_Config" topic="\${kafka.topic}" key="#[vars.orderId]" />
</flow>

<flow name="store-order-event">
  <kafka:message-listener config-ref="Kafka_Consumer_Config" topic="\${kafka.topic}" ackMode="MANUAL" />
  <try>
    <ee:transform doc:name="Event to warehouse row">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ orderId: payload.orderId as String, status: payload.status, total: payload.total as Number }]]></ee:set-payload></ee:message>
    </ee:transform>
    <db:update config-ref="Warehouse_DB_Config"><db:sql>MERGE dbo.warehouse_orders AS t USING (SELECT :orderId AS order_id) AS s
      ON t.order_id = s.order_id WHEN MATCHED THEN UPDATE SET status = :status
      WHEN NOT MATCHED THEN INSERT (order_id, status, total) VALUES (:orderId, :status, :total);</db:sql><db:input-parameters>#[payload]</db:input-parameters></db:update>
    <kafka:commit config-ref="Kafka_Consumer_Config" />
    <error-handler>
      <on-error-continue type="EXPRESSION, ANY">
        <logger level="ERROR" message="#['Event kept on the dead letter topic: ' ++ (error.description default '')]" />
        <kafka:publish config-ref="Kafka_Producer_Config" topic="\${kafka.dlt}" />
        <kafka:commit config-ref="Kafka_Consumer_Config" />
      </on-error-continue>
    </error-handler>
  </try>
</flow>`,
  },

  'p-setup-anypoint-mq': {
    after: 'Read the request',
    app: 'mq-returns-refund-app',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project mq-returns-refund-app. The Task tab holds the request of the returns team and lists the components of the flows they wrote. Build the publisher and the subscriber on the canvas or in Configuration XML, with the Anypoint MQ config that takes its client ID and secret from properties. Each line ticks when the project has that component. Show the model answer if you are stuck.',
    brief: `Refunds for returned goods are booked within the hour. Build the app that puts each return request on an Anypoint MQ queue and the Subscriber that books the refund.\n\n**Publisher.** The returns portal calls \`POST /returns\`. Check that the body has a returnId and an amount, log the return, publish it to the queue \`\${mq.queue}\` and answer 202.\n\n**Subscriber.** Read the queue with a Subscriber that acknowledges by hand. Book the refund by returnId, so a return that comes twice is booked once, then acknowledge the message. When the booking fails, do not acknowledge: log it and let the queue deliver it again. After 3 deliveries the message moves to the dead letter queue on its own, so nothing is dropped.\n\nThe client ID and the client secret are \`\${secure::...}\` properties of the client app of this app.`,
    xml: `<anypoint-mq:config name="Anypoint_MQ_Config">
  <anypoint-mq:connection url="\${mq.url}" clientId="\${secure::mq.clientId}" clientSecret="\${secure::mq.clientSecret}" />
</anypoint-mq:config>
<db:config name="Refund_DB_Config">
  <db:mssql-connection host="\${db.host}" port="\${db.port}" databaseName="\${db.database}"
      user="\${db.user}" password="\${secure::db.password}" />
</db:config>

<flow name="accept-return-request">
  <http:listener config-ref="HTTP_Listener_config" path="/returns" allowedMethods="POST" />
  <validation:is-true expression="#[payload.returnId != null and payload.amount != null]" message="returnId and amount are required" />
  <logger level="INFO" message="#['Return ' ++ payload.returnId]" />
  <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="\${mq.queue}">
    <anypoint-mq:body>#[payload]</anypoint-mq:body>
  </anypoint-mq:publish>
  <set-payload value="#[output application/json --- { status: 'accepted' }]" />
</flow>

<flow name="book-refund">
  <anypoint-mq:subscriber config-ref="Anypoint_MQ_Config" destination="\${mq.queue}" acknowledgementMode="MANUAL" />
  <set-variable variableName="ackToken" value="#[attributes.ackToken]" />
  <try>
    <ee:transform doc:name="Return to refund row">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ returnId: payload.returnId as String, amount: payload.amount as Number }]]></ee:set-payload></ee:message>
    </ee:transform>
    <db:update config-ref="Refund_DB_Config"><db:sql>INSERT INTO dbo.refunds (return_id, amount)
      SELECT :returnId, :amount WHERE NOT EXISTS (SELECT 1 FROM dbo.refunds WHERE return_id = :returnId)</db:sql><db:input-parameters>#[payload]</db:input-parameters></db:update>
    <anypoint-mq:ack config-ref="Anypoint_MQ_Config" ackToken="#[vars.ackToken]" />
    <error-handler>
      <on-error-propagate type="ANY">
        <logger level="ERROR" message="#['Refund failed, the queue delivers it again: ' ++ (error.description default '')]" />
      </on-error-propagate>
    </error-handler>
  </try>
</flow>`,
  },

  'p-setup-activemq': {
    after: 'Read the request',
    app: 'amq-refund-ledger-app',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project amq-refund-ledger-app. The Task tab holds the request of finance and lists the components of the two flows the team wrote. Build them on the canvas or in Configuration XML, with an ActiveMQ connection that uses the failover URL from properties. Each line ticks when the project has that component. Show the model answer if you are stuck.',
    brief: `Finance wants every refund of the returns system booked in the ledger through ActiveMQ.\n\n**Sender.** The returns system calls \`POST /refunds\`. Log the refund, map it to the ledger message with refundId and amount, and publish it to the queue \`\${jms.queue}\` as a persistent message. The broker pair amq1 and amq2 fails over, so the connection uses the \`failover:\` URL from \`\${jms.url}\`.\n\n**Listener.** A JMS listener on the same queue, in a local transaction (ALWAYS_BEGIN), books the refund in the ledger by refundId, so a refund booked already is ignored. An error rolls the message back and the broker delivers it again; after the redeliveries the broker moves it to its own dead letter queue, so the flow only logs the error and propagates it.\n\nA ledger write takes about 2 seconds: keep the consumers to one with a small prefetch. The password is a \`\${secure::...}\` property.`,
    xml: `<jms:config name="ActiveMQ_Config">
  <jms:active-mq-connection username="\${jms.user}" password="\${secure::jms.password}">
    <jms:factory-configuration brokerUrl="\${jms.url}" maxRedelivery="\${jms.maxRedelivery}" />
  </jms:active-mq-connection>
</jms:config>
<db:config name="Ledger_DB_Config">
  <db:mssql-connection host="\${db.host}" port="\${db.port}" databaseName="\${db.database}"
      user="\${db.user}" password="\${secure::db.password}" />
</db:config>

<flow name="send-refund">
  <http:listener config-ref="HTTP_Listener_config" path="/refunds" allowedMethods="POST" />
  <logger level="INFO" message="#['Refund ' ++ payload.refundId]" />
  <ee:transform doc:name="Refund to ledger message">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ refundId: payload.refundId as String, amount: payload.amount as Number }]]></ee:set-payload></ee:message>
  </ee:transform>
  <jms:publish config-ref="ActiveMQ_Config" destination="\${jms.queue}" persistentDelivery="true" />
</flow>

<flow name="book-refund">
  <jms:listener config-ref="ActiveMQ_Config" destination="\${jms.queue}" transactionalAction="ALWAYS_BEGIN" numberOfConsumers="1" />
  <ee:transform doc:name="Message to ledger row">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ refundId: payload.refundId as String, amount: payload.amount as Number }]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:update config-ref="Ledger_DB_Config"><db:sql>INSERT INTO dbo.ledger_refunds (refund_id, amount)
    SELECT :refundId, :amount WHERE NOT EXISTS (SELECT 1 FROM dbo.ledger_refunds WHERE refund_id = :refundId)</db:sql><db:input-parameters>#[payload]</db:input-parameters></db:update>
  <logger level="INFO" message="#['Booked ' ++ payload.refundId]" />
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Refund not booked, the broker redelivers it: ' ++ (error.description default '')]" />
    </on-error-propagate>
  </error-handler>
</flow>`,
  },

  'p-setup-service-bus': {
    after: 'Read the request',
    app: 'sb-store-pickup-app',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project sb-store-pickup-app. The Task tab holds the request of the stores team and lists the components of the two flows they wrote. Build them on the canvas or in Configuration XML, with one Service Bus config for sending and one for listening, each reading its connection string from a protected property. Each line ticks when the project has that component. Show the model answer if you are stuck.',
    brief: `When an order is ready at the store, the order API sends a pickup notice and the customer gets exactly one SMS.\n\n**Sender.** The order API calls \`POST /pickups\`. Log the notice, set the Service Bus MessageId from the pickupId, so a resend inside the hour is dropped by duplicate detection, and send it to the queue \`\${sb.queue}\` with the Send key.\n\n**Listener.** A receiver with the Listen key takes the notice in peek lock. Check the pickup in the store system first: if it is marked already, only complete the message. Otherwise call the SMS gateway, mark the pickup, and complete the message. The work takes up to 40 seconds.\n\nOn an error abandon the message and log it: after 5 deliveries Service Bus moves it to the dead letter queue. The two connection strings are \`\${secure::...}\` properties.`,
    xml: `<servicebus:config name="Service_Bus_Send_Config">
  <servicebus:connection connectionString="\${secure::sb.sendConnectionString}" />
</servicebus:config>
<servicebus:config name="Service_Bus_Listen_Config">
  <servicebus:connection connectionString="\${secure::sb.listenConnectionString}" />
</servicebus:config>
<http:request-config name="SMS_Gateway_Config">
  <http:request-connection host="\${sms.host}" port="443" protocol="HTTPS" />
</http:request-config>
<db:config name="Store_DB_Config">
  <db:mssql-connection host="\${db.host}" port="\${db.port}" databaseName="\${db.database}"
      user="\${db.user}" password="\${secure::db.password}" />
</db:config>

<flow name="send-pickup-notice">
  <http:listener config-ref="HTTP_Listener_config" path="/pickups" allowedMethods="POST" />
  <set-variable variableName="pickupId" value="#[payload.pickupId]" />
  <logger level="INFO" message="#['Pickup notice ' ++ vars.pickupId]" />
  <servicebus:send-message config-ref="Service_Bus_Send_Config" queueName="\${sb.queue}" messageId="#[vars.pickupId]" />
</flow>

<flow name="notify-customer">
  <servicebus:receive-message config-ref="Service_Bus_Listen_Config" queueName="\${sb.queue}" receiveMode="PEEK_LOCK" />
  <set-variable variableName="lockToken" value="#[attributes.lockToken]" />
  <try>
    <db:select config-ref="Store_DB_Config"><db:sql>SELECT notified FROM dbo.pickups WHERE pickup_id = :id</db:sql><db:input-parameters>#[{ id: payload.pickupId }]</db:input-parameters></db:select>
    <choice>
      <when expression="#[isEmpty(payload) or payload[0].notified == 0]">
        <http:request config-ref="SMS_Gateway_Config" method="POST" path="/sms" />
        <db:update config-ref="Store_DB_Config"><db:sql>UPDATE dbo.pickups SET notified = 1 WHERE pickup_id = :id</db:sql><db:input-parameters>#[{ id: vars.pickupId }]</db:input-parameters></db:update>
      </when>
    </choice>
    <servicebus:complete config-ref="Service_Bus_Listen_Config" lockToken="#[vars.lockToken]" />
    <error-handler>
      <on-error-continue type="ANY">
        <logger level="ERROR" message="#['Notice abandoned: ' ++ (error.description default '')]" />
        <servicebus:abandon config-ref="Service_Bus_Listen_Config" lockToken="#[vars.lockToken]" />
      </on-error-continue>
    </error-handler>
  </try>
</flow>`,
  },

  'p-sf-setup': {
    after: 'Pre-authorize the integration user',
    app: 'sf-loyalty-sync',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project sf-loyalty-sync. The Task tab holds the request of the loyalty team and lists the components of the flow they wrote. Build it on the canvas or in Configuration XML, with a Salesforce config that logs in with the JWT bearer flow from properties. Each line ticks when the project has that component. Show the model answer if you are stuck.',
    brief: `Brightmart starts a loyalty program. Build the sync that sends the loyalty members to the Brightmart org as Accounts.\n\n**Connection.** Salesforce logs in with the OAuth JWT bearer flow: consumer key, keystore, principal and the login URL are properties, and the keystore password is a \`\${secure::...}\` property.\n\n**Sync.** Every 5 minutes call the loyalty API for the members changed since the last run, and keep the time of the run in a variable. Map each member to an Account with Brightmart_Customer_Id__c and Loyalty_Tier__c, and upsert them on Brightmart_Customer_Id__c in one call. Log how many Accounts were created and how many failed.\n\nA failed record must not stop the run: log its error. When the whole call fails, log it and propagate the error so the alert on the error count fires. A second flow, \`sf-connection-test\`, runs a small query to prove the login.`,
    xml: `<salesforce:sfdc-config name="Salesforce_Config">
  <salesforce:jwt-connection consumerKey="\${salesforce.consumerKey}" keyStorePath="\${salesforce.keyStore}"
      storePassword="\${secure::salesforce.keyStorePassword}" principal="\${salesforce.principal}"
      audienceUrl="\${salesforce.audienceUrl}" tokenEndpoint="\${salesforce.url}/services/oauth2/token" />
</salesforce:sfdc-config>
<http:request-config name="Loyalty_API_Config">
  <http:request-connection host="\${loyalty.host}" port="443" protocol="HTTPS" />
</http:request-config>

<flow name="loyalty-customer-sync">
  <scheduler><scheduling-strategy><fixed-frequency frequency="300000" /></scheduling-strategy></scheduler>
  <http:request config-ref="Loyalty_API_Config" method="GET" path="/members">
    <http:query-params>#[{ changedSince: p('loyalty.lastRun') default '1970-01-01T00:00:00Z' }]</http:query-params>
  </http:request>
  <ee:transform doc:name="Members to Accounts">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (m) -> {
  Name: m.name,
  Brightmart_Customer_Id__c: m.customerId,
  Loyalty_Tier__c: upper(m.tier default "BRONZE")
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <try>
    <salesforce:upsert config-ref="Salesforce_Config" objectType="Account" externalIdFieldName="Brightmart_Customer_Id__c" />
    <foreach>
      <choice>
        <when expression="#[payload.successful == false]">
          <logger level="WARN" message="#['Account not saved: ' ++ write(payload.errors, 'application/json')]" />
        </when>
      </choice>
    </foreach>
    <logger level="INFO" message="#['Upserted ' ++ sizeOf(payload.items default []) ++ ' loyalty members']" />
    <error-handler>
      <on-error-propagate type="ANY">
        <logger level="ERROR" message="#['Loyalty sync failed: ' ++ (error.description default '')]" />
      </on-error-propagate>
    </error-handler>
  </try>
</flow>

<flow name="sf-connection-test">
  <scheduler><scheduling-strategy><fixed-frequency frequency="3600000" /></scheduling-strategy></scheduler>
  <salesforce:query config-ref="Salesforce_Config">
    <salesforce:salesforce-query>SELECT Id FROM Account LIMIT 1</salesforce:salesforce-query>
  </salesforce:query>
  <logger level="INFO" message="Test Connection: connection is valid" />
</flow>`,
  },

  'p-sap-setup': {
    after: 'Define the logical system and the partner profile',
    app: 'brightmart-sap-idoc-bridge',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project brightmart-sap-idoc-bridge. The Task tab holds the request and lists the components of the two flows the team wrote. Build them on the canvas or in Configuration XML, with a SAP connector config that reads its host, client, user and program ID from properties. Each line ticks when the project has that component. Show the model answer if you are stuck.',
    brief: `The web shop sends orders to SAP and gets invoices back as IDocs. Build the two directions in this project.\n\n**Orders to SAP.** The shop calls \`POST /orders\`. Log the order, map it to an ORDERS05 IDoc (customer, material, quantity), and send it with the SAP connector as partner \`\${sap.partner}\`. Answer with the IDoc number.\n\n**Invoices from SAP.** SAP is the sender of INVOIC02 IDocs for the registered program ID \`\${sap.programId}\`. The Mule app connects out to the SAP gateway and registers the program. A document listener takes each IDoc, a variable keeps its number, a choice sends a document of another type to the log, and the invoice is mapped and posted to the shop API.\n\nIf the shop API fails, log the IDoc number and propagate the error, so SAP sees the tRFC call fail and sends it again. The SAP password is a \`\${secure::...}\` property.`,
    xml: `<sap:sap-config name="SAP_Config">
  <sap:simple-connection-provider-connection applicationServerHost="\${sap.applicationServerHost}" systemNumber="\${sap.systemNumber}"
      client="\${sap.client}" username="\${sap.username}" password="\${secure::sap.password}"
      gatewayHost="\${sap.gatewayHost}" gatewayService="\${sap.gatewayService}" programId="\${sap.programId}" />
</sap:sap-config>
<http:request-config name="Shop_API_Config">
  <http:request-connection host="\${shop.host}" port="443" protocol="HTTPS" />
</http:request-config>

<flow name="send-order-idoc">
  <http:listener config-ref="HTTP_Listener_config" path="/orders" allowedMethods="POST" />
  <logger level="INFO" message="#['Order of customer ' ++ payload.customer]" />
  <ee:transform doc:name="Order to ORDERS05">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/xml
---
ORDERS05: {
  IDOC @(BEGIN: "1"): {
    E1EDK01: { CURCY: "EUR" },
    E1EDKA1 @(SEGMENT: "1"): { PARVW: "AG", PARTN: payload.customer },
    E1EDP01 @(SEGMENT: "1"): { MATNR: payload.material, MENGE: payload.qty }
  }
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <sap:send-idoc config-ref="SAP_Config" type="ORDERS05" />
  <set-payload value="#[output application/json --- { idoc: payload }]" />
</flow>

<flow name="receive-invoice-idoc">
  <sap:document-listener config-ref="SAP_Config" />
  <set-variable variableName="idocNumber" value="#[payload.IDOC.EDI_DC40.DOCNUM]" />
  <choice>
    <when expression="#[payload.IDOC.EDI_DC40.IDOCTYP == 'INVOIC02']">
      <try>
        <ee:transform doc:name="INVOIC02 to invoice">
          <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  idoc: vars.idocNumber,
  invoiceNo: payload.IDOC.E1EDK01.BELNR,
  currency: payload.IDOC.E1EDK01.CURCY
}]]></ee:set-payload></ee:message>
        </ee:transform>
        <http:request config-ref="Shop_API_Config" method="POST" path="/invoices" />
        <logger level="INFO" message="#['INVOIC02 received ' ++ vars.idocNumber]" />
        <error-handler>
          <on-error-propagate type="ANY">
            <logger level="ERROR" message="#['Invoice IDoc ' ++ vars.idocNumber ++ ' not posted: ' ++ (error.description default '')]" />
          </on-error-propagate>
        </error-handler>
      </try>
    </when>
    <otherwise>
      <logger level="WARN" message="#['Ignored IDoc type ' ++ payload.IDOC.EDI_DC40.IDOCTYP]" />
    </otherwise>
  </choice>
</flow>`,
  },

  'p-epic-setup': {
    after: 'Read the request',
    app: 'bayview-patient-sync',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project bayview-patient-sync. The Task tab holds the request of the program lead and lists the components of the flow the team wrote. Build it on the canvas or in Configuration XML, with HTTP request configs for the token endpoint and the FHIR base that read their URLs from properties. Each line ticks when the project has that component. Show the model answer if you are stuck.',
    brief: `Brightmart Care syncs the demographics and vital signs of the enrolled patients from the Epic FHIR API of Bayview Health.\n\n**Token.** Epic uses the backend services flow: sign a JWT with the key of the app (alias and kid from properties, RS384, expiry 300 seconds, a new jti each time), post it to \`\${epic.tokenUrl}\` as a client assertion and keep the access token in a variable for the run.\n\n**Sync.** On a schedule, go through the MRNs of \`\${sync.mrns}\`. For each one search the Patient by identifier. When Epic answers with total 0, log a WARN line and go on with the next MRN: a wrong MRN does not break the run. Otherwise read the vital-signs Observations, following the next links of the Bundle, map them to the sync format and log the count for the patient.\n\nA failure of one patient is caught and logged, and a failure of the token call propagates so the alert fires. The key store password is a \`\${secure::...}\` property.`,
    xml: `<http:request-config name="Epic_Token_Config">
  <http:request-connection host="\${epic.tokenHost}" port="443" protocol="HTTPS" />
</http:request-config>
<http:request-config name="Epic_FHIR_Config">
  <http:request-connection host="\${epic.fhirHost}" port="443" protocol="HTTPS" basePath="\${epic.fhirBasePath}" />
</http:request-config>

<flow name="patient-sync">
  <scheduler><scheduling-strategy><fixed-frequency frequency="900000" /></scheduling-strategy></scheduler>
  <flow-ref name="get-epic-token" />
  <foreach collection="#[p('sync.mrns') splitBy ',']">
    <set-variable variableName="mrn" value="#[payload]" />
    <try>
      <http:request config-ref="Epic_FHIR_Config" method="GET" path="/Patient">
        <http:headers>#[{ Authorization: 'Bearer ' ++ vars.token, Accept: 'application/fhir+json' }]</http:headers>
        <http:query-params>#[{ identifier: 'urn:oid:mrn|' ++ vars.mrn }]</http:query-params>
      </http:request>
      <choice>
        <when expression="#[payload.total == 0]">
          <logger level="WARN" message="#['No patient for MRN ' ++ vars.mrn]" />
        </when>
        <otherwise>
          <http:request config-ref="Epic_FHIR_Config" method="GET" path="/Observation">
            <http:query-params>#[{ patient: payload.entry[0].resource.id, category: 'vital-signs', _count: '100' }]</http:query-params>
          </http:request>
          <ee:transform doc:name="Observations to sync format">
            <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
(payload.entry default []) map (e) -> {
  code: e.resource.code.coding[0].code,
  value: e.resource.valueQuantity.value,
  at: e.resource.effectiveDateTime
}]]></ee:set-payload></ee:message>
          </ee:transform>
          <logger level="INFO" message="#['MRN ' ++ vars.mrn ++ ': ' ++ sizeOf(payload) ++ ' vital signs synced']" />
        </otherwise>
      </choice>
      <error-handler>
        <on-error-continue type="ANY">
          <logger level="ERROR" message="#['Patient ' ++ vars.mrn ++ ' failed: ' ++ (error.description default '')]" />
        </on-error-continue>
      </error-handler>
    </try>
  </foreach>
</flow>

<sub-flow name="get-epic-token">
  <ee:transform doc:name="JWT claims">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{
  iss: p('epic.clientId'),
  sub: p('epic.clientId'),
  aud: p('epic.tokenUrl'),
  jti: uuid(),
  exp: (now() as Number {unit: "seconds"}) + 300
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <java:invoke-static class="com.brightmart.care.JwtSigner" method="sign(Map,String,String)">
    <java:args>#[{ claims: payload, alias: p('epic.jwt.keyAlias'), alg: p('epic.jwt.alg') }]</java:args>
  </java:invoke-static>
  <http:request config-ref="Epic_Token_Config" method="POST" path="/oauth2/token">
    <http:body>#[{ grant_type: 'client_credentials', client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: payload }]</http:body>
  </http:request>
  <set-variable variableName="token" value="#[payload.access_token]" />
</sub-flow>`,
  },

  'p-hl7-setup': {
    after: 'Read the request',
    app: 'bvh-adt-intake',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project bvh-adt-intake. The Task tab holds the request of the integration team and lists the components of the flow they wrote. Build it on the canvas or in Configuration XML, with an MLLP listener over TLS and a sender to the LIS, both reading their ports and the keystore password from properties. Each line ticks when the project has that component. Show the model answer if you are stuck.',
    brief: `Epic sends ADT messages to MuleSoft and the Bayview LIS must get them. Build the intake.\n\n**Listener.** An MLLP listener on \`\${mllp.host}\` and \`\${mllp.port}\` with TLS. The keystore password is a \`\${secure::...}\` property. Epic is answered only after the LIS has taken the message (ACK after processing).\n\n**Flow.** Log the control ID of the message. Accept only A01, A03, A04 and A08; for any other event answer with an AR ACK. Check that PID-3 (the MRN) is there: when it is missing, answer with an AE ACK and error 101, Required field missing at PID^1^3, and keep the message in the error store. Otherwise send it to the LIS at \`\${lis.host}\` and \`\${lis.port}\` and pass the AA of the LIS back to Epic.\n\nAn error of the LIS or a timeout is logged with the MSH-10 control ID and answered with AE, so Epic holds the order and sends the message again. Make the receiver idempotent on MSH-10.`,
    xml: `<mllp:listener-config name="MLLP_Listener_Config">
  <mllp:listener-connection host="\${mllp.host}" port="\${mllp.port}" tlsContext="TLS_Config" />
</mllp:listener-config>
<mllp:sender-config name="LIS_Sender_Config">
  <mllp:sender-connection host="\${lis.host}" port="\${lis.port}" />
</mllp:sender-config>
<tls:context name="TLS_Config">
  <tls:key-store type="jks" path="\${mllp.tls.keystore}" password="\${secure::mllp.tls.keystorePassword}" />
</tls:context>

<flow name="adt-intake">
  <mllp:listener config-ref="MLLP_Listener_Config" />
  <ee:transform doc:name="Read the HL7 header">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/hl7
output application/java
---
{
  controlId: payload.root.MSH.'MSH-10',
  event: payload.root.MSH.'MSH-9'.'MSG-2',
  mrn: payload.root.PID.'PID-3'.'CX-1' default null
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <set-variable variableName="controlId" value="#[payload.controlId]" />
  <logger level="INFO" message="#['ADT ' ++ payload.event ++ ' control ID ' ++ payload.controlId]" />
  <choice>
    <when expression="#[!(['A01', 'A03', 'A04', 'A08'] contains payload.event)]">
      <set-payload value="#['MSH|^~\\\\&amp;|MULE|BVH|EPIC|BVH|||ACK|' ++ vars.controlId ++ '|P|2.5\\rMSA|AR|' ++ vars.controlId]" />
    </when>
    <when expression="#[isEmpty(payload.mrn)]">
      <logger level="WARN" message="#['Message ' ++ vars.controlId ++ ' has no PID-3']" />
      <set-payload value="#['MSH|^~\\\\&amp;|MULE|BVH|EPIC|BVH|||ACK|' ++ vars.controlId ++ '|P|2.5\\rMSA|AE|' ++ vars.controlId ++ '\\rERR||PID^1^3|101^Required field missing^HL70357']" />
    </when>
    <otherwise>
      <try>
        <mllp:send config-ref="LIS_Sender_Config" />
        <error-handler>
          <on-error-continue type="ANY">
            <logger level="ERROR" message="#['LIS did not take ' ++ vars.controlId ++ ': ' ++ (error.description default '')]" />
            <set-payload value="#['MSH|^~\\\\&amp;|MULE|BVH|EPIC|BVH|||ACK|' ++ vars.controlId ++ '|P|2.5\\rMSA|AE|' ++ vars.controlId]" />
          </on-error-continue>
        </error-handler>
      </try>
    </otherwise>
  </choice>
</flow>`,
  },
}
