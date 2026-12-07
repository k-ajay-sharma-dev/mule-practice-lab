// Production incidents of the sqlserver failures: what is done in the consoles. The contract is in ./index.js.
import { prop, dbKill } from './kit.js'

export const QUICK = {
  'sqlserver-pool-exhausted': prop('mq.concurrency', '32', '4'),
  'sqlserver-ag-failover': prop('mssql.host', 'sqlnode-a', 'sqlnode-b'),
  'sqlserver-no-query-timeout': dbKill('brightmart-sql', [62, 65, 68]),
  'sqlserver-manual-begin-transaction': dbKill('brightmart-sql', [118, 131]),
}

export const FIX = {}

export const OVERRIDES = {}
