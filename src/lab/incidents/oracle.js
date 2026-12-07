// Production incidents of the oracle failures: what is done in the consoles. The contract is in ./index.js.
import { restart, replicas, vcores, dbKill } from './kit.js'

export const QUICK = {
  'oracle-ora-04068-package-state': restart(),
  'oracle-firewall-idle-drop': restart(),
  'oracle-ora-00054-for-update-nowait': replicas(3, 1),
  'oracle-ora-12519-pool-sizing': replicas(6, 3),
  'oracle-clob-heap': vcores(0.5, 2),
  'oracle-no-query-timeout': dbKill('brightmart-ora', [141, 152]),
}

export const FIX = {}

export const OVERRIDES = {}
