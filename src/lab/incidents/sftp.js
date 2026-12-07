// Production incidents of the sftp failures: what is done in the consoles. The contract is in ./index.js.
import { restart, replicas, fileMove } from './kit.js'

export const QUICK = {
  'sftp-no-reconnect': restart(),
  'sftp-duplicate-files': replicas(2, 1),
  'sftp-poison-file': fileMove('SFTP', '/upload/orders_0200.csv', '/error/orders_0200.csv'),
  'sftp-large-file-oom': fileMove('SFTP', '/upload/stock_20261031.csv', '/hold/stock_20261031.csv', 'sku,qty\n'),
  'sftp-partial-file': fileMove('SFTP', '/archive/orders_20261103.csv', '/upload/orders_20261103.csv', 'order_id,sku,qty\n'),
}

export const FIX = {}

export const OVERRIDES = {}
