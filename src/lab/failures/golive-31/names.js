// Names shared by the files of go-live part 21 (stores: till, stock, replenishment and end-of-day money)
export const POS = 'pos-sys-api'
export const OPS_API = 'store-ops-prc-api'
export const TAB = 'store-tablet-exp-api'
export const STOCK = 'stock-file-poll'
export const REPL = 'replenishment-nightly-job'
export const SETTLE = 'settlement-nightly-job'
export const SIX = [POS, OPS_API, TAB, STOCK, REPL, SETTLE]
export const APIS = [POS, OPS_API, TAB]
// the API Manager instances of the two store APIs in Production (pos-sys-api has one already)
export const PRD_API_ID = { [OPS_API]: '18963904', [TAB]: '18995580' }
export const SBX = 'Sandbox'
export const PRD = 'Production'
export const VAULT = 'brightmart-kv'
export const SFTP_HOST = 'sftp.brightmart.lab'
export const DB = 'brightmart-sql'
export const DB_HOST = 'sql.brightmart.lab'
export const ETL_PASSWORD = 'Etl-Lab-2026' // a made-up lab value, the login mule_etl of brightmart-sql
export const SAP_PASSWORD = { Sandbox: 'sap-rfc-sbx-2026', Production: 'sap-rfc-prd-2026' } // made-up lab values
export const FORECAST = '/planning/outbound/forecast_export.csv'
export const STOCK_VARIANT = 'stock-file-poll-stores'
export const urlOf = (app, env) => 'https://' + app + '-lab1a2.internal-' + (env === PRD ? 'prd' : 'sbx') + '.usa-e2.cloudhub.example/api'
