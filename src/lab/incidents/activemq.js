// Production incidents of the activemq failures: what is done in the consoles. The contract is in ./index.js.
import { restart, stop, prop, jmsMove, jmsPurge } from './kit.js'

export const QUICK = {
  'activemq-manual-ack-never-sent': restart(),
  'activemq-prefetch-starvation': restart(),
  'activemq-ack-before-insert': stop(),
  'activemq-request-reply-timeout': prop('quote.flatRate.enabled', 'false', 'true'),
  'activemq-poison-redelivered-forever': jmsMove('SHIPMENT.EVENTS', 'DLQ.SHIPMENT.EVENTS'),
  'activemq-giant-message-flow-control': jmsPurge('CATALOG.EXPORT'),
}

export const FIX = {}

export const OVERRIDES = {}
