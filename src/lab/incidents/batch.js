// Production incidents of the batch failures: what is done in the consoles. The contract is in ./index.js.
import { replicas, fileMove } from './kit.js'

export const QUICK = {
  'batch-two-replicas-two-runs': replicas(2, 1),
  'batch-blocksize-memory': fileMove('SFTP', '/upload/products_20261103.json', '/hold/products_20261103.json', '[]\n'),
}

export const FIX = {}

export const OVERRIDES = {}
