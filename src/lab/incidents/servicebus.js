// Production incidents of the servicebus failures: what is done in the consoles. The contract is in ./index.js.
import { restart, stop, sbRule, sbResubmit } from './kit.js'

export const QUICK = {
  'servicebus-listener-stays-down': restart(),
  'servicebus-dlq-resubmit-loop': stop(),
  'servicebus-subscription-filter': sbRule('orders', 'eu-warehouse', '$Default', "region = 'EU'"),
  'servicebus-dlq-unnoticed': sbResubmit('orders'),
  'servicebus-prefetch-lock-expiry': sbResubmit('orders'),
}

export const FIX = {}

export const OVERRIDES = {}
