// Studio for go-live part 03 (messaging): see index.js for the shape and golive-345-kit.js for the projects. Three small
// projects, each the System API of a console step of the day: the warehouse events System API (a Kafka consumer with manual commit and the dead letter topic), the
// refund ledger System API on ActiveMQ (the failover URL, the local transaction) and the store pickup System API on Service Bus (a Send and a Listen policy).
// Anypoint MQ has no Studio project: its client app and dead letter queue work like the ActiveMQ ones.
import { at, chk, keys, ph, studioPart } from './golive-345-kit.js'
import { BOOTSTRAP, CONSUMER, CONSUMER_USER, DLT, GROUP, TOPIC } from '../setup-kafka.pkg.js'

const AMQ_URL = 'failover:(tcp://amq1.brightmart.lab:61616,tcp://amq2.brightmart.lab:61616)?randomize=false&jms.prefetchPolicy.queuePrefetch=1'
const PROPS = 'Load config.yaml with a Configuration properties element and add a Secure Properties Config, so the ${secure::...} values resolve'
const HAS_PROPS = '<configuration-properties[^>]*config\\.yaml.*?<secure-properties:config|<secure-properties:config.*?<configuration-properties[^>]*config\\.yaml'

const kafka = {
  app: CONSUMER,
  after: 'Kafka: one ACL per need',
  title: `Studio: the warehouse events System API and its dead letter topic`,
  about: 'It is the System API of the next step: its connection, the property names it shares with the console, and what it does with an event it cannot read.',
  taskTitle: 'Build the warehouse events System API on Kafka',
  brief: `${CONSUMER}, the warehouse events System API, reads the order events of the topic ${TOPIC} in the consumer group ${GROUP}. The project has a stub flow store-order-event and a config.yaml with a fault. Build the consumer so that every setting that changes from one environment to the next is a property with the name the console step of the day sets in Runtime Manager: kafka.bootstrapServers, kafka.topic, kafka.groupId, kafka.username, kafka.dlt and the protected kafka.password. The password must not be in config.yaml. The consumer commits the offset by hand, only after it has handled the event. An event that cannot be read is logged, put on the dead letter topic ${DLT} and committed, so the partition moves on.`,
  starter: `<flow name="store-order-event">
  <logger level="INFO" message="Order event received"/>
</flow>`,
  yaml: `http:
  port: "8081"
kafka:
  bootstrapServers: "${BOOTSTRAP}"
  topic: "${TOPIC}"
  groupId: "${GROUP}"
  username: "${CONSUMER_USER}"
  password: "practice-only-password"
`,
  checks: [
    chk('Properties', 'config.yaml has the kafka settings bootstrapServers, topic, groupId, username and dlt (the dead letter topic)', { in: 'config.yaml', has: keys('kafka', 'bootstrapServers', 'topic', 'groupId', 'username', 'dlt') }),
    chk('Properties', 'The password is not in config.yaml: it is the protected property kafka.password', { in: 'config.yaml', not: 'password\\s*:' }),
    chk('Global Elements', PROPS, { has: HAS_PROPS }),
    chk('Global Elements', 'A Kafka Consumer configuration in the group ${kafka.groupId}, with the servers from ${kafka.bootstrapServers}', { has: `<kafka:consumer-config.*?groupId="${ph('kafka.groupId')}".*?${ph('kafka.bootstrapServers')}|<kafka:consumer-config.*?${ph('kafka.bootstrapServers')}.*?groupId="${ph('kafka.groupId')}"` }),
    chk('Global Elements', 'The consumer connection logs in as ${kafka.username} with the password ${secure::kafka.password}', { has: `<kafka:consumer-config.*?username="${ph('kafka.username')}".*?password="${ph('secure::kafka.password')}"|<kafka:consumer-config.*?password="${ph('secure::kafka.password')}".*?username="${ph('kafka.username')}"` }),
    chk('Global Elements', 'The consumer reads from EARLIEST when its group has no offset yet (Auto offset reset)', { has: '<kafka:consumer-config.*?autoOffsetReset="EARLIEST"' }),
    chk('Global Elements', 'A Kafka Producer configuration with the same servers and acks ALL, for the dead letter topic', { has: `<kafka:producer-config.*?acks="ALL"` }),
    chk('Flow store-order-event', 'The flow store-order-event starts with a Kafka Message listener on ${kafka.topic} with the acknowledgement mode MANUAL', { flow: 'store-order-event', has: `<kafka:message-listener[^>]*ackMode="MANUAL"` }),
    chk('Flow store-order-event', 'In it keep the ackKey of the message in a variable named ackKey, and log the order', { flow: 'store-order-event', has: '<set-variable[^>]*variableName="ackKey"' }),
    chk('Flow store-order-event', 'When the order is handled, commit the offset (Kafka Commit)', { flow: 'store-order-event', has: '<logger.*?<kafka:commit.*?<error-handler' }),
    chk('Flow store-order-event', 'In the error handler publish the event to ${kafka.dlt}, then commit the offset', { flow: 'store-order-event', has: `<on-error-(?:continue|propagate).*?<kafka:publish[^>]*${ph('kafka.dlt')}.*?<kafka:commit` }),
  ],
  fixed: {
    xml: `<configuration-properties file="config.yaml"/>
<secure-properties:config name="Secure_Properties" file="secure.yaml" key="@{mule.key}">
  <secure-properties:encrypt algorithm="Blowfish"/>
</secure-properties:config>

<kafka:consumer-config name="Kafka_Consumer_Config">
  <kafka:consumer-sasl-scram-connection username="@{kafka.username}" password="@{secure::kafka.password}" bootstrapServers="@{kafka.bootstrapServers}" groupId="@{kafka.groupId}" autoOffsetReset="EARLIEST" encryptionType="SHA256">
    <kafka:topic-patterns><kafka:topic-pattern value="@{kafka.topic}"/></kafka:topic-patterns>
  </kafka:consumer-sasl-scram-connection>
</kafka:consumer-config>

<kafka:producer-config name="Kafka_Producer_Config">
  <kafka:producer-sasl-scram-connection username="@{kafka.username}" password="@{secure::kafka.password}" bootstrapServers="@{kafka.bootstrapServers}" encryptionType="SHA256" acks="ALL"/>
</kafka:producer-config>

<flow name="store-order-event">
  <kafka:message-listener config-ref="Kafka_Consumer_Config" ackMode="MANUAL"/>
  <set-variable variableName="ackKey" value="#[attributes.ackKey]"/>
  <set-variable variableName="rawEvent" value="#[payload]"/>
  <set-variable variableName="orderId" value="#[payload.orderId]"/>
  <logger level="INFO" message="#['Order ' ++ vars.orderId ++ ' handled']"/>
  <kafka:commit config-ref="Kafka_Consumer_Config" commitKey="#[vars.ackKey]"/>
  <error-handler>
    <on-error-continue type="ANY">
      <logger level="ERROR" message="#['Event parked: ' ++ (error.description default '')]"/>
      <set-payload value="#[vars.rawEvent]"/>
      <kafka:publish config-ref="Kafka_Producer_Config" topic="@{kafka.dlt}" key="#[vars.orderId default correlationId]"/>
      <kafka:commit config-ref="Kafka_Consumer_Config" commitKey="#[vars.ackKey]"/>
    </on-error-continue>
  </error-handler>
</flow>`,
    yaml: `http:
  port: "8081"
kafka:
  bootstrapServers: "${BOOTSTRAP}"
  topic: "${TOPIC}"
  groupId: "${GROUP}"
  username: "${CONSUMER_USER}"
  dlt: "${DLT}"
`,
  },
}

const amq = {
  app: 'refund-ledger-sys-api',
  after: 'ActiveMQ: RETURNS.REFUNDS, its own dead letter queue',
  title: 'Studio: the refund ledger System API and its ActiveMQ settings',
  about: 'The failover URL, the transaction and the dead letter queue of the console step, as the System API uses them.',
  taskTitle: 'Connect the refund ledger System API to ActiveMQ',
  brief: `refund-ledger-sys-api, the System API of the refund ledger, books each refund of the queue RETURNS.REFUNDS in the ledger. The console step of the day made the queue, its own dead letter queue DLQ.RETURNS.REFUNDS and the user mule-refunds, and the deployment sets jms.url, jms.user, jms.queue, jms.maxRedelivery, jms.transactionalAction and the protected jms.password. Build the app so that it uses exactly those names: the connection with the failover URL of both brokers and prefetch 1, a listener that reads in a transaction and rolls back on an error so the broker redelivers, and a flow that reads the dead letter queue. The password is not in config.yaml.`,
  starter: `<flow name="book-refund">
  <logger level="INFO" message="Refund received"/>
</flow>`,
  yaml: `http:
  port: "8081"
jms:
  user: "mule-refunds"
  password: "practice-only-password"
  queue: "RETURNS.REFUNDS"
`,
  checks: [
    chk('Properties', 'config.yaml has the jms settings url, user, queue, dlq and maxRedelivery', { in: 'config.yaml', has: keys('jms', 'url', 'user', 'queue', 'dlq', 'maxRedelivery') }),
    chk('Properties', 'The url is the failover URL of amq1 and amq2 with the prefetch policy queuePrefetch=1', { in: 'config.yaml', has: 'failover:\\(.*amq1.*amq2.*queuePrefetch=1' }),
    chk('Properties', 'The password is not in config.yaml: it is the protected property jms.password', { in: 'config.yaml', not: 'password\\s*:' }),
    chk('Global Elements', PROPS, { has: HAS_PROPS }),
    chk('Global Elements', 'A JMS Config with an ActiveMQ connection: user ${jms.user}, password ${secure::jms.password}', { has: `<jms:config.*?${at('jms:active-mq-connection', { username: ph('jms.user'), password: ph('secure::jms.password') })}` }),
    chk('Global Elements', 'The factory configuration takes the broker URL from ${jms.url} and the redeliveries from ${jms.maxRedelivery}', { has: `<jms:factory-configuration(?=[^>]*brokerUrl="${ph('jms.url')}")(?=[^>]*maxRedelivery="${ph('jms.maxRedelivery')}")` }),
    chk('Flow book-refund', 'The flow book-refund starts with a JMS Listener on ${jms.queue} in a local transaction (transactionalAction ALWAYS_BEGIN)', { flow: 'book-refund', has: `<jms:listener(?=[^>]*${ph('jms.queue')})(?=[^>]*transactionalAction="ALWAYS_BEGIN")` }),
    chk('Flow book-refund', 'An error handler with on-error-propagate logs the failure and lets the error go on, so the transaction rolls back and the broker redelivers', { flow: 'book-refund', has: '<on-error-propagate.*?<logger' }),
    chk('Flow review-dead-letters', 'A second flow, review-dead-letters, listens to ${jms.dlq} and logs each refund at ERROR', { flow: 'review-dead-letters', has: `<jms:listener[^>]*${ph('jms.dlq')}.*?<logger[^>]*level="ERROR"` }),
  ],
  fixed: {
    xml: `<configuration-properties file="config.yaml"/>
<secure-properties:config name="Secure_Properties" file="secure.yaml" key="@{mule.key}">
  <secure-properties:encrypt algorithm="Blowfish"/>
</secure-properties:config>

<jms:config name="ActiveMQ_Config">
  <jms:active-mq-connection username="@{jms.user}" password="@{secure::jms.password}">
    <jms:factory-configuration brokerUrl="@{jms.url}" maxRedelivery="@{jms.maxRedelivery}"/>
  </jms:active-mq-connection>
</jms:config>

<flow name="book-refund">
  <jms:listener config-ref="ActiveMQ_Config" destination="@{jms.queue}" transactionalAction="ALWAYS_BEGIN" numberOfConsumers="1"/>
  <logger level="INFO" message="#['Refund ' ++ (payload.refundId default 'unknown') ++ ' booked']"/>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Refund not booked, the broker redelivers it: ' ++ (error.description default '')]"/>
    </on-error-propagate>
  </error-handler>
</flow>

<flow name="review-dead-letters">
  <jms:listener config-ref="ActiveMQ_Config" destination="@{jms.dlq}"/>
  <logger level="ERROR" message="Refund moved to the dead letter queue"/>
</flow>`,
    yaml: `http:
  port: "8081"
jms:
  url: "${AMQ_URL}"
  user: "mule-refunds"
  queue: "RETURNS.REFUNDS"
  dlq: "DLQ.RETURNS.REFUNDS"
  maxRedelivery: "3"
`,
  },
}

const sb = {
  app: 'store-pickup-sys-api',
  after: 'Service Bus: pickup-ready with a Send and a Listen policy',
  title: 'Studio: the store pickup System API with one connection for each policy',
  about: 'Sending and listening use two different shared access policies, as on the queue in the console.',
  taskTitle: 'Connect the store pickup System API to Service Bus',
  brief: `store-pickup-sys-api sends a notice to the queue pickup-ready when an order is ready at the store, and reads the queue to send the customer an SMS. On the queue the console step made two shared access policies: pickup-send with only Send and pickup-listen with only Listen. The deployment sets sb.queue and the protected sb.sendConnectionString and sb.listenConnectionString. Build the app with two Service Bus configurations, one for each policy, each with its connection string as a secure property. The sender sets the message ID to the pickupId, so Service Bus drops a notice that is sent twice inside the duplicate detection window. The listener acknowledges by hand: it completes the message when the work is done and abandons it when the work fails, so Service Bus delivers it again and after 5 deliveries moves it to the dead letter queue.`,
  starter: `<flow name="send-pickup-notice">
  <logger level="INFO" message="Pickup notice received"/>
</flow>`,
  yaml: `http:
  port: "8081"
`,
  checks: [
    chk('Properties', 'config.yaml has the queue name sb.queue, and no connection string', { in: 'config.yaml', has: keys('sb', 'queue'), not: 'Endpoint=|SharedAccessKey' }),
    chk('Global Elements', PROPS, { has: HAS_PROPS }),
    chk('Global Elements', 'A Service Bus configuration for sending, whose connection string is ${secure::sb.sendConnectionString}', { has: `<azure-service-bus-messaging:config.*?${ph('secure::sb.sendConnectionString')}` }),
    chk('Global Elements', 'A second Service Bus configuration for listening, whose connection string is ${secure::sb.listenConnectionString}', { has: `<azure-service-bus-messaging:config.*?${ph('secure::sb.listenConnectionString')}` }),
    chk('Flow send-pickup-notice', 'The flow send-pickup-notice keeps the pickupId in a variable and sends to ${sb.queue} with the message ID set from it', { flow: 'send-pickup-notice', has: `<set-variable[^>]*variableName="pickupId".*?<azure-service-bus-messaging:send(?=[^>]*${ph('sb.queue')})(?=[^>]*messageId=)` }),
    chk('Flow notify-customer', 'The flow notify-customer starts with a Service Bus Message listener on ${sb.queue} with the acknowledgement mode MANUAL', { flow: 'notify-customer', has: `<azure-service-bus-messaging:message-listener(?=[^>]*${ph('sb.queue')})(?=[^>]*ackMode="MANUAL")` }),
    chk('Flow notify-customer', 'In it keep the lockToken of the message in a variable lockToken, and complete the message with it when the work is done', { flow: 'notify-customer', has: '<set-variable[^>]*variableName="lockToken".*?<azure-service-bus-messaging:complete-message[^>]*lockToken' }),
    chk('Flow notify-customer', 'When the work fails, an on-error-continue logs the error and abandons the message (Service Bus Abandon with the lockToken)', { flow: 'notify-customer', has: '<on-error-continue.*?<logger.*?<azure-service-bus-messaging:abandon-message[^>]*lockToken' }),
  ],
  fixed: {
    xml: `<configuration-properties file="config.yaml"/>
<secure-properties:config name="Secure_Properties" file="secure.yaml" key="@{mule.key}">
  <secure-properties:encrypt algorithm="Blowfish"/>
</secure-properties:config>

<azure-service-bus-messaging:config name="Service_Bus_Send_Config">
  <azure-service-bus-messaging:connection connectionString="@{secure::sb.sendConnectionString}"/>
</azure-service-bus-messaging:config>

<azure-service-bus-messaging:config name="Service_Bus_Listen_Config">
  <azure-service-bus-messaging:connection connectionString="@{secure::sb.listenConnectionString}"/>
</azure-service-bus-messaging:config>

<flow name="send-pickup-notice">
  <set-variable variableName="pickupId" value="#[payload.pickupId]"/>
  <logger level="INFO" message="#['Pickup notice ' ++ vars.pickupId]"/>
  <azure-service-bus-messaging:send config-ref="Service_Bus_Send_Config" destinationName="@{sb.queue}" messageId="#[vars.pickupId]"/>
</flow>

<flow name="notify-customer">
  <azure-service-bus-messaging:message-listener config-ref="Service_Bus_Listen_Config" destinationName="@{sb.queue}" ackMode="MANUAL"/>
  <set-variable variableName="lockToken" value="#[attributes.lockToken]"/>
  <logger level="INFO" message="#['SMS for pickup ' ++ payload.pickupId]"/>
  <azure-service-bus-messaging:complete-message config-ref="Service_Bus_Listen_Config" lockToken="#[vars.lockToken]"/>
  <error-handler>
    <on-error-continue type="ANY">
      <logger level="ERROR" message="#['Notice abandoned: ' ++ (error.description default '')]"/>
      <azure-service-bus-messaging:abandon-message config-ref="Service_Bus_Listen_Config" lockToken="#[vars.lockToken]"/>
    </on-error-continue>
  </error-handler>
</flow>`,
    yaml: `http:
  port: "8081"
sb:
  queue: "pickup-ready"
`,
  },
}

export default studioPart([kafka, amq, sb])
