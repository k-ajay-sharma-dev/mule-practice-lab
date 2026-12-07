// Production incidents of the blob failures: what is done in the consoles. The contract is in ./index.js.
import { rehydrate } from './kit.js'

export const QUICK = {
  'blob-archived-tier': rehydrate('price-archive', '2026/07/prices_20260714.csv'),
}

export const FIX = {}

export const OVERRIDES = {}
