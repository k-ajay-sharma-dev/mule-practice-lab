// Production incidents of the ftp failures: what is done in the consoles. The contract is in ./index.js.
import { restart, replicas, fileMove } from './kit.js'

export const QUICK = {
  'ftp-reconnect-gives-up': restart(),
  'ftp-two-workers-duplicate': replicas(2, 1),
  'ftp-partial-upload': fileMove('FTP', '/error/orders_20261102.csv', '/upload/orders_20261102.csv'),
  'ftp-too-many-connections': fileMove('FTP', '/error/stock_WH07.csv', '/upload/stock_WH07.csv', 'sku,qty\n'),
}

export const FIX = {}

export const OVERRIDES = {}
