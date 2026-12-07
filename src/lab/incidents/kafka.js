// Production incidents of the kafka failures: what is done in the consoles. The contract is in ./index.js.
import { prop, kafkaReset } from './kit.js'

export const QUICK = {
  'kafka-single-bootstrap-broker': prop('kafka.bootstrap', 'kafka-1.example.com:9092', 'kafka-2.example.com:9092'),
  'kafka-poison-record': kafkaReset('orders-consumer', 'orders.v1', 6, 3, 88121, 88120, 'partition 3 to offset 88121 (past the bad record)'),
  'kafka-commit-before-write': kafkaReset('shipments-consumer', 'shipments.v1', 3, 0, 40100, 41800, 'partition 0 back to offset 40100, where 01:00 starts'),
  'kafka-offset-reset-skips': kafkaReset('stock-consumer-v2', 'stock.v1', 3, 0, 120500, 131900, 'partition 0 back to offset 120500, where the old group stopped at 00:18'),
  'kafka-compacted-tombstone': kafkaReset('price-consumer', 'prices.v1', 3, 2, 512401, 512400, 'partition 2 to offset 512401 (past the tombstone)'),
}

export const FIX = {}

export const OVERRIDES = {}
