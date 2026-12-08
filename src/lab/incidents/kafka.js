// Production incidents of the kafka failures: what is done in the consoles. The contract is in ./index.js.
import { prop, kafkaReset, running } from './kit.js'
import { props, studio, xml } from './servicebus.js'
import { createTopic, newCluster, newKafka, setTopicConfig } from '../platform-kafka.js'
import { finishDeploys, startApp } from '../platform.js'

const BROKERS = [1, 2, 3].map((n) => `kafka-${n}.brokers.example.com:9093`).join(',')

// The reset of kit.js with the names of the Kafka screen. The app is stopped for the reset, so it must be started again,
// and only the partition of the incident has lag.
const reset = (group, topic, partitions, partition, to, current, say) => {
  const base = kafkaReset(group, topic, partitions, partition, to, current, say)
  return {
    ...base,
    how: (f) => `Runtime Manager, ${f.app}: Stop, so the group has no member. Kafka, ${CLUSTER}, Consumers, ${group}, Reset offset: topic ${topic}, Reset Type OFFSET, ${say}. Then Runtime Manager, ${f.app}: Start.`,
    seed: (s, f) => {
      base.seed(s, f)
      const c = s.kafka.clusters[CLUSTER]
      for (const [i, p] of Object.entries(c.topics[topic].partitions)) if (Number(i) !== partition) c.groups[group].offsets[topic][i] = p.nextOffset
    },
    done: (s, f) => base.done(s, f) && running(s, f),
    solve: (s, f) => finishDeploys(startApp(base.solve(s, f), f.app)),
  }
}

const CLUSTER = 'brightmart-kafka'

export const QUICK = {
  'kafka-single-bootstrap-broker': prop('kafka.bootstrap', 'kafka-1.example.com:9092', 'kafka-2.example.com:9092'),
  'kafka-poison-record': reset('orders-consumer', 'orders.v1', 6, 3, 88121, 88120, 'partition 3 to offset 88121 (past the bad record)'),
  'kafka-commit-before-write': reset('shipments-consumer', 'shipments.v1', 3, 0, 40100, 41800, 'partition 0 back to offset 40100, where 01:00 starts'),
  'kafka-offset-reset-skips': reset('stock-consumer-v2', 'stock.v1', 3, 0, 120500, 131900, 'partition 0 back to offset 120500, where the old group stopped at 00:18'),
  'kafka-compacted-tombstone': reset('price-consumer', 'prices.v1', 3, 2, 512401, 512400, 'partition 2 to offset 512401 (past the tombstone)'),
  'kafka-record-too-large': props({ 'kafka.compressionType': 'gzip' }),
  'kafka-publish-blocks-http': props({ 'kafka.maxBlockMs': '3000', 'kafka.requestTimeoutMs': '5000' }),
  'kafka-hot-key-skew': props({ 'stock.onlineDc.maxPerSecond': '280' }),
}

export const FIX = {}

// ---------- the second problem ----------

const file = (path, before, after, need, not) => ({ path, before, after, need, not })
const sql = (name, before, after, need, not) => file(`src/main/resources/db/${name}.sql`, `${before}\n`, `${after}\n`, need, not)
const mule = (name, before, after, need, not) => file(`src/main/mule/${name}.xml`, xml(before), xml(after), need, not)
const alerts = (rule, need) => file('src/main/resources/monitoring/alerts.yaml', '# alerts of this application in Anypoint Monitoring\nalerts: []\n', `alerts:\n  - ${rule}\n`, need)

const CREDIT = (n, call) => `<sub-flow name="check-credit">\n  <parallel-foreach collection="#[payload]" maxConcurrency="${n}">\n${call}\n  </parallel-foreach>\n</sub-flow>`
const CALL = '    <http:request config-ref="Credit_API" method="GET" path="/v1/credit/{customerId}"/>'
const RETRY = `    <until-successful maxRetries="3" millisBetweenRetries="2000">\n      <try>\n    ${CALL}\n        <error-handler>\n          <on-error-continue type="HTTP:BAD_REQUEST, HTTP:NOT_FOUND"/>\n          <on-error-propagate type="HTTP:TOO_MANY_REQUESTS"/>\n        </error-handler>\n      </try>\n    </until-successful>`

const WRITE_ONE = `<flow name="shipments-writeFlow">\n  <kafka:message-listener config-ref="Shipments_Consumer" ackMode="MANUAL"/>\n  <foreach>\n    <db:insert config-ref="WMS_DB">...</db:insert>\n  </foreach>\n  <kafka:commit config-ref="Shipments_Consumer" commitKey="#[vars.commitKey]"/>\n</flow>`
const WRITE_BULK = `<flow name="shipments-writeFlow">\n  <kafka:batch-message-listener config-ref="Shipments_Consumer" ackMode="MANUAL" recordLimit="100"/>\n  <db:bulk-insert config-ref="WMS_DB">...</db:bulk-insert>\n  <kafka:commit config-ref="Shipments_Consumer" commitKey="#[vars.commitKey]"/>\n</flow>`

const REPLAY = `<flow name="orders-replayFlow">\n  <http:listener config-ref="Ops_Listener" path="/dead-letters/replay"/>\n  <kafka:publish config-ref="Orders_Producer" topic="orders.v1" key="#[payload.orderId]"/>\n</flow>`

const PRODUCER = (attrs) => `<kafka:producer-config name="Orders_Producer">\n  <kafka:producer-plaintext-connection${attrs}>\n    <kafka:bootstrap-servers>\n      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>\n    </kafka:bootstrap-servers>\n  </kafka:producer-plaintext-connection>\n</kafka:producer-config>`

const TRACK = (extra, publish) => `<kafka:producer-config name="Tracking_Producer">\n  <kafka:producer-plaintext-connection producerAck="ALL" idempotence="true"${extra}\n</kafka:producer-config>\n\n<sub-flow name="publish-scans">\n${publish}\n</sub-flow>`

const STORE = (ttl) => `<os:object-store name="invoiced-shipments" persistent="true"\n    entryTtl="${ttl}" entryTtlUnit="DAYS"/>`

const UPLOAD = (stream) => `<flow name="manifest-uploadFlow">\n  <http:listener config-ref="Api_Listener" path="/manifests/{manifestId}">${stream}\n  </http:listener>\n  <http:request config-ref="Blob_API" method="PUT" path="#[vars.blobPath]">${stream}\n  </http:request>\n</flow>`
const STREAM = '\n    <repeatable-file-store-stream inMemorySize="512" bufferUnit="KB"/>'

const TOTALS_EACH = `<flow name="store-totalsFlow">\n  <kafka:message-listener config-ref="Stock_Consumer"/>\n  <db:update config-ref="Stock_DB">\n    <db:sql>UPDATE STORE_TOTALS SET qty = qty + :delta WHERE store_id = :storeId</db:sql>\n  </db:update>\n</flow>`
const TOTALS_TIMED = `<flow name="store-totalsFlow">\n  <scheduler>\n    <scheduling-strategy><fixed-frequency frequency="1" timeUnit="MINUTES"/></scheduling-strategy>\n  </scheduler>\n  <db:update config-ref="Stock_DB">\n    <db:sql>MERGE INTO STORE_TOTALS t USING (SELECT store_id, SUM(qty) AS qty FROM STOCK_LEVEL GROUP BY store_id) s\nON (t.store_id = s.store_id) WHEN MATCHED THEN UPDATE SET t.qty = s.qty</db:sql>\n  </db:update>\n</flow>`

const CONSUMER = (reconnect) => `<kafka:consumer-config name="Price_Consumer">\n  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}">${reconnect}\n  </kafka:consumer-plaintext-connection>\n</kafka:consumer-config>`

export const SECOND = {
  'kafka-rebalance-loop': studio([mule('credit-check', CREDIT(5, CALL), CREDIT(3, RETRY), [/maxConcurrency="3"/, /<until-successful[^>]*millisBetweenRetries="2000"/, /TOO_MANY_REQUESTS/])], 'set maxConcurrency to 3, and wrap the credit call in until-successful with millisBetweenRetries 2000 that retries HTTP:TOO_MANY_REQUESTS only (a try that continues on the other HTTP errors).'),
  'kafka-commit-before-write': studio([mule('shipments-write', WRITE_ONE, WRITE_BULK, [/<kafka:batch-message-listener/, /recordLimit="100"/, /<db:bulk-insert/, /<kafka:commit/], [/<foreach/])], 'use kafka:batch-message-listener with recordLimit="100", replace the loop of inserts with one db:bulk-insert, and keep one commit after it.'),
  'kafka-poison-record': studio(
    [mule('orders-replay', '<!-- no flow publishes a corrected dead letter again -->', REPLAY, [/<http:listener/, /<kafka:publish[^>]*topic="orders\.v1"/]), alerts('name: dlt-oldest-record-age\n    topic: orders.v1.dlt\n    maxAgeMinutes: 60', [/orders\.v1\.dlt/, /age/i])],
    'add a flow with an HTTP listener that publishes a corrected record to topic orders.v1, and in alerts.yaml an alert on the age of the oldest record of orders.v1.dlt (name, topic, maxAgeMinutes).',
  ),
  'kafka-no-key-order': studio([mule('kafka-producer', PRODUCER(''), PRODUCER(' producerAck="ALL" idempotence="true" maxInFlightRequests="5"'), [/producerAck="ALL"/, /idempotence="true"/])], 'on the Orders_Producer connection set producerAck="ALL", idempotence="true" and maxInFlightRequests="5".'),
  'kafka-acks-one-loss': studio(
    [
      mule(
        'tracking-publish',
        TRACK('/>', '  <foreach>\n    <kafka:publish config-ref="Tracking_Producer" topic="tracking.v1"/>\n  </foreach>'),
        TRACK(' compressionType="LZ4">\n    <kafka:producer-properties>\n      <kafka:producer-property key="linger.ms" value="5"/>\n    </kafka:producer-properties>\n  </kafka:producer-plaintext-connection>', '  <kafka:bulk-publish config-ref="Tracking_Producer" topic="tracking.v1"/>'),
        [/<kafka:bulk-publish/, /key="linger\.ms"\s+value="5"/, /lz4/i],
        [/<foreach/],
      ),
    ],
    'publish the events of a call with one kafka:bulk-publish instead of the loop, and on the connection set compressionType="LZ4" and the producer property linger.ms to 5.',
  ),
  'kafka-rebalance-duplicates': studio([mule('invoice-store', STORE(1), STORE(8), [/entryTtl="([89]|1\d)"/, /entryTtlUnit="DAYS"/])], 'keep a shipment id for 8 days (entryTtl), longer than the 7 days the topic keeps its records.'),
  'kafka-tls-truststore-expired-ca': {
    ...props({ 'kafka.bootstrap': BROKERS }),
    seed: (s) => void (s.apps[0].props = { ...s.apps[0].props, 'kafka.bootstrap': BROKERS.replaceAll('.brokers', '') }),
  },
  'kafka-record-too-large': studio([mule('manifest-upload', UPLOAD(''), UPLOAD(STREAM), [/<http:listener[\s\S]*repeatable-file-store-stream[\s\S]*<http:request[\s\S]*repeatable-file-store-stream/, /inMemorySize="512"/])], 'put <repeatable-file-store-stream inMemorySize="512" bufferUnit="KB"/> inside the HTTP listener and inside the HTTP request.'),
  'kafka-offset-reset-skips': studio(
    [sql('stock-merge', 'MERGE INTO STOCK_LEVEL t USING (SELECT :sku AS sku, :qty AS qty, :updatedAt AS updated_at) s ON (t.sku = s.sku)\nWHEN MATCHED THEN UPDATE SET t.qty = s.qty, t.updated_at = s.updated_at WHERE t.updated_at < s.updated_at', 'MERGE INTO STOCK_LEVEL t USING (SELECT :sku AS sku, :qty AS qty, :partition AS kafka_partition, :offset AS kafka_offset) s ON (t.sku = s.sku)\nWHEN MATCHED THEN UPDATE SET t.qty = s.qty, t.kafka_partition = s.kafka_partition, t.kafka_offset = s.kafka_offset WHERE t.kafka_offset < s.kafka_offset', [/kafka_partition/i, /t\.kafka_offset\s*<\s*s\.kafka_offset/i], [/updated_at\s*<\s*s\.updated_at/i])],
    'save kafka_partition and kafka_offset in the row (from :partition and :offset), and accept an event only when t.kafka_offset < s.kafka_offset instead of comparing times.',
  ),
  'kafka-publish-blocks-http': studio(
    [sql('outbox-claim', "SELECT order_id, payload FROM ORDER_OUTBOX WHERE status = 'NEW'", "SELECT order_id, payload FROM ORDER_OUTBOX WHERE status = 'NEW' FOR UPDATE SKIP LOCKED;\nUPDATE ORDER_OUTBOX SET status = 'CLAIMED', claimed_by = :workerId WHERE order_id = :orderId", [/for\s+update\s+skip\s+locked/i, /CLAIMED/])],
    "claim the rows: select FOR UPDATE SKIP LOCKED, then UPDATE ORDER_OUTBOX SET status = 'CLAIMED', claimed_by = :workerId.",
  ),
  'kafka-hot-key-skew': studio([mule('store-totals', TOTALS_EACH, TOTALS_TIMED, [/<scheduler/, /MERGE\s+INTO\s+STORE_TOTALS/i, /STOCK_LEVEL/i], [/<kafka:message-listener/])], 'replace the update per event with a flow on a 1 minute scheduler that runs MERGE INTO STORE_TOTALS from the sums of STOCK_LEVEL per store.'),
  'kafka-compacted-tombstone': studio([sql('price-remove', 'DELETE FROM PRICE_LIST WHERE sku = :sku', "UPDATE PRICE_LIST SET active = 'N', removed_at = SYSDATE WHERE sku = :sku", [/UPDATE\s+PRICE_LIST\s+SET[^;]*active\s*=\s*'N'/i, /removed_at/i], [/DELETE\s+FROM/i])], "mark the row inactive (active = 'N' and removed_at) instead of deleting it."),
  'kafka-read-uncommitted-aborted': studio(
    [sql('shipment-insert', 'INSERT INTO SHIPMENT (manifest_id, parcel_id, store_id) VALUES (:manifestId, :parcelId, :storeId)', 'MERGE INTO SHIPMENT t USING (SELECT :manifestId AS manifest_id, :parcelId AS parcel_id, :storeId AS store_id FROM dual) s\nON (t.manifest_id = s.manifest_id AND t.parcel_id = s.parcel_id)\nWHEN MATCHED THEN UPDATE SET t.store_id = s.store_id\nWHEN NOT MATCHED THEN INSERT (manifest_id, parcel_id, store_id) VALUES (s.manifest_id, s.parcel_id, s.store_id)', [/MERGE\s+INTO\s+SHIPMENT/i, /manifest_id\s*=/i, /parcel_id\s*=/i])],
    'turn the insert into a MERGE on manifest_id and parcel_id.',
  ),
  'kafka-single-bootstrap-broker': studio(
    [mule('kafka-consumer-config', CONSUMER(''), CONSUMER('\n    <reconnection failsDeployment="false">\n      <reconnect frequency="15000" count="20" blocking="false"/>\n    </reconnection>'), [/<reconnect\b(?=[^>]*frequency="15000")(?=[^>]*count="20")(?=[^>]*blocking="false")/]), alerts('name: price-consumer-lag\n    group: price-consumer\n    maxLag: 5000', [/price-consumer/, /lag/i])],
    'give the connection <reconnection><reconnect frequency="15000" count="20" blocking="false"/></reconnection>, and in alerts.yaml add an alert on the lag of the group price-consumer (name, group, maxLag).',
  ),
}

// ---------- a permanent fix that is also a setting of the topic ----------

const minIsr = (s) => s.kafka?.clusters?.[CLUSTER]?.topics?.['tracking.v1']?.config['min.insync.replicas']
export const OVERRIDES = {
  'kafka-acks-one-loss': (lab) => {
    const at = lab.steps.findIndex((x) => x.title === 'Prove that it recovered')
    const steps = lab.steps.toSpliced(at, 0, {
      title: 'Set min.insync.replicas on the topic',
      how: `Kafka, ${CLUSTER}, Topics, tracking.v1, Settings: edit min.insync.replicas to 2. acks=all only protects the events when two replicas must have them.`,
      done: (s) => String(minIsr(s)) === '2',
    })
    return {
      ...lab,
      steps,
      answers: Object.fromEntries(steps.flatMap((x, i) => (x.ask ? [[i, x.right]] : []))),
      start: () => {
        const s = lab.start()
        s.kafka = createTopic({ clock: s.clock, kafka: newKafka({ clusters: { [CLUSTER]: newCluster(CLUSTER) } }) }, CLUSTER, { name: 'tracking.v1', partitions: 6, replicationFactor: 3, config: {} }).state.kafka
        return s
      },
      solve: (first) => setTopicConfig(lab.solve(first), CLUSTER, 'tracking.v1', 'min.insync.replicas', '2').state,
    }
  },
}
