// Production incidents of the http failures: what is done in the consoles. The contract is in ./index.js.
import { stop, replicas, prop } from './kit.js'

export const QUICK = {
  'http-429-no-backoff': stop(),
  'http-pool-exhausted': replicas(1, 3),
  'http-post-duplicates': prop('erp.maxRetries', '3', '0'),
}

export const FIX = {}

export const OVERRIDES = {}
