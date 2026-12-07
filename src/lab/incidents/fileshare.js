// Production incidents of the fileshare failures: what is done in the consoles. The contract is in ./index.js.
import { replicas, vcores, shareDelete } from './kit.js'

export const QUICK = {
  'fileshare-two-workers-poll': replicas(2, 1),
  'fileshare-big-csv-heap': vcores(0.2, 2),
  'fileshare-stale-lock': shareDelete('publish', 'locks/prices.lock'),
}

export const FIX = {}

export const OVERRIDES = {}
