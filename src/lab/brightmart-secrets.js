// Secrets at Brightmart: Azure Key Vault (brightmart-kv) is the master copy of every secret of every app. The pipeline
// "Deploy secrets from Key Vault" reads them with its own identity and sets them as protected properties, and Apply
// Changes restarts the app. Nobody types them. Naming rule: <owner>-<kind>-<sbx|prd>, where the owner is the system
// that checks the secret (or the application, for the client secret of an application). Pure: state in, state out.
import { deepClone } from './clone.js'
import { deployApp, finishDeploys } from './platform.js'
import { addSecretVersion, systemsCtx } from './platform-systems.js'

export const VAULT = 'brightmart-kv'
export const PIPELINE = 'brightmart-cicd' // the identity of the pipeline in Microsoft Entra ID
export const PIPELINE_ROLE = 'Key Vault Secrets User'
const MAX_RUNS = 12
const SUFFIX = { Sandbox: 'sbx', Production: 'prd' }

// property key of the app -> <owner>-<kind>. The client secrets belong to the application itself.
const NAMES = {
  'anypoint.platform.client_secret': 'anypoint-platform-clientsecret',
  'psp.api.key': 'psp-apikey',
  'carrier.apikey': 'carrier-apikey',
  'pim.token': 'pim-token',
  'price.engine.token': 'pricing-token',
  'promo.engine.key': 'promo-apikey',
  'oms.password': 'oms-password',
  'crm.password': 'crm-password',
  'loyalty.token': 'loyalty-token',
  'erp.password': 'erp-password',
  'wms.password': 'wms-password',
  'edi.as2.password': 'edi-password',
  'pos.db.password': 'posdb-password',
  'mail.gateway.token': 'notify-token',
  'workday.password': 'workday-password',
  'sftp.password': 'sftp-password',
  'db.password': 'etldb-password',
  'process.client.secret': 'process-apps-clientsecret', // the client of the Process layer, shared by its apps
}
// the key that holds a client secret -> the property with the client ID it belongs to
const CLIENT_KEYS = { 'client.secret': 'client.id', 'papi.client_secret': 'papi.client_id', 'sapi.client_secret': 'sapi.client_id', 'merch.client.secret': 'merch.client.id' }
export const secretNameFor = (app, key, env) => {
  const stem = CLIENT_KEYS[key] ? `${app}-clientsecret` : (NAMES[key] ?? `${app}-${key.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`)
  return `${stem}-${SUFFIX[env]}`
}

// go-live part 15 (state.merchLab): its apps are deployed without any secret, and the pipeline sets the ones they need
const LAB_KEYS = {
  'merch-masterdata-sync': ['merch.client.secret', 'process.client.secret'],
  'merch-sales-inventory-job': ['merch.client.secret', 'process.client.secret', 'sftp.password'],
  'merch-orders-prc-api': ['merch.client.secret', 'process.client.secret'],
}
export const secretKeysOf = (state, app) => [...new Set([...Object.keys(app.secrets ?? {}), ...((state.merchLab && LAB_KEYS[app.name]) || [])])]

const vaultOf = (state) => state.systems?.vaults?.[VAULT]
const short = (id) => id?.slice(0, 8) ?? null

// One row per protected property of every app, with the drift indicator. No values leave this function.
//   'in sync' | 'out of date' (the vault has a newer version) | 'not from the vault' | 'missing in the vault' | 'disabled in the vault'
export function secretRows(state, { env, app } = {}) {
  const secrets = vaultOf(state)?.secrets ?? {}
  return state.apps
    .filter((a) => (!env || env === 'all' || a.env === env) && (!app || a.name === app))
    .flatMap((a) =>
      secretKeysOf(state, a).map((key) => {
        const value = a.secrets?.[key]
        const name = secretNameFor(a.name, key, a.env)
        const versions = secrets[name]?.versions
        const latest = versions?.at(-1)
        const used = versions?.findLast((v) => v.value === value)
        const status = !latest ? 'missing in the vault' : !latest.enabled ? 'disabled in the vault' : latest.value === value ? 'in sync' : value === undefined ? 'not set yet' : used ? 'out of date' : 'not from the vault'
        return { app: a.name, env: a.env, key, name, status, version: short(used?.id), latest: short(latest?.id) }
      }),
    )
}

// A new version in the vault, as the owner of a credential stores it after a rotation
export const addVersion = (state, name, value, opts = {}) => addSecretVersion(state, VAULT, name, value, { who: 'security-team@brightmart.example', ...opts })

// Puts into the vault every secret an app has and the vault does not, and gives the pipeline get and list. A client
// secret comes from Exchange and the Anypoint credentials from the environment, which issued them; the rest from
// `known` (the vault of a fresh console) or the app. A secret that is there stays. Changes `state` in place.
export function seedVaultSecrets(state, known = {}) {
  const v = vaultOf(state)
  if (!v) return state
  v.access[PIPELINE] ??= ['get', 'list']
  v.roles[PIPELINE] ??= [PIPELINE_ROLE] // the same rights, should the vault switch to role-based access control
  for (const a of state.apps) {
    for (const [key, own] of Object.entries(a.secrets ?? {})) {
      const name = secretNameFor(a.name, key, a.env)
      if (v.secrets[name]) continue
      const issued = CLIENT_KEYS[key]
        ? state.clients?.find((c) => c.clientId === a.props?.[CLIENT_KEYS[key]])?.clientSecret
        : key === 'anypoint.platform.client_secret' ? state.creds?.[a.env]?.secret : undefined
      const value = issued ?? known[name]?.versions.at(-1)?.value ?? own
      const id = [...`${name}/1`].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 2166136261).toString(16).padStart(8, '0')
      const contentType = CLIENT_KEYS[key] || key === 'anypoint.platform.client_secret' ? 'client secret' : /password/i.test(key) ? 'password' : 'API key'
      v.secrets[name] = { versions: [{ id: id.repeat(4), value: String(value), created: (state.clock ?? 0) - 30 * 86400000, enabled: true, contentType }] }
    }
  }
  return state
}

// Apply Changes with the new protected properties, in the environment of the app
function applySecrets(state, app, changes) {
  const form = {
    name: app.name, pkg: app.pkg, jar: app.jar, editing: true, replicas: app.replicas, vCores: app.vCores,
    ...(app.targetType && { target: app.target, targetType: app.targetType }),
    ...(app.xml && { xml: app.xml }),
    secrets: { ...app.secrets, ...changes },
  }
  const r = deployApp({ ...state, env: app.env }, form)
  if (r.errors.length) return { state, errors: r.errors }
  return { state: { ...finishDeploys(r.state), env: state.env }, errors: [] }
}

// The pipeline run. { env: 'Sandbox' | 'Production' | 'all', app? } -> { state, run }
// run = { id, t, env, app, status: 'succeeded' | 'failed', restarted: ['env app'], lines: [{ level, text }] }
export function deploySecrets(state, { env = 'all', app } = {}) {
  let s = deepClone(finishDeploys(state))
  const lines = []
  const say = (text, level = 'INFO') => lines.push({ level, text })
  const restarted = []
  let failed = false
  say(`Run "Deploy secrets from Key Vault": ${app ?? 'all applications'}, ${env === 'all' ? 'Sandbox and Production' : env}`)
  say(`Sign in to Azure as ${PIPELINE} with OpenID Connect (federated credential). The pipeline stores no password.`)
  const targets = s.apps.filter((a) => (env === 'all' || a.env === env) && (!app || a.name === app) && secretKeysOf(s, a).length)
  if (!targets.length) {
    say(app ? `No application ${app} with protected properties in ${env === 'all' ? 'any environment' : env}.` : 'No application has protected properties.', 'ERROR')
    failed = true
  }
  const read = new Map() // one get per secret and run
  for (const target of targets) {
    const label = `${target.name} (${target.env})`
    // a deployment gives a new state, so the app is looked up again
    const a = s.apps.find((x) => x.name === target.name && x.env === target.env)
    const changes = {}
    let broken = false
    for (const key of secretKeysOf(s, a)) {
      const name = secretNameFor(a.name, key, a.env)
      if (!read.has(name)) {
        const got = systemsCtx(s, { name: PIPELINE }).secret(VAULT, name, undefined, { principal: PIPELINE })
        read.set(name, got)
        if (got.ok) say(`Get ${VAULT}/${name}: version ${short(got.version)}, value ***`)
        else say(`Get ${VAULT}/${name}: ${got.status ?? ''} ${got.code ?? ''}. ${got.error ?? got.text ?? got.message ?? ''}`, 'ERROR')
      }
      const got = read.get(name)
      if (!got.ok) broken = true
      else if (got.value !== a.secrets?.[key]) changes[key] = got.value
    }
    if (broken) {
      failed = true
      say(`${label}: not changed, a secret could not be read.`, 'ERROR')
      continue
    }
    const keys = Object.keys(changes)
    if (!keys.length) {
      say(`${label}: already uses the current versions, no restart.`)
      continue
    }
    if (a.status === 'Stopped') {
      say(`${label}: the application is stopped, so it was not deployed. Start it, then run this again.`, 'WARN')
      continue
    }
    for (const key of keys) say(`${label}: set protected property ${key}=***`)
    const r = applySecrets(s, a, changes)
    if (r.errors.length) {
      failed = true
      say(`${label}: Apply Changes failed. ${r.errors.join(' ')}`, 'ERROR')
      continue
    }
    s = r.state
    const now = s.apps.find((x) => x.name === a.name && x.env === a.env)
    if (now.status === 'Running' && !now.updateFailed) {
      restarted.push(`${a.env} ${a.name}`)
      say(`${label}: restarted, running configuration ${now.config}.`)
    } else {
      failed = true
      say(`${label}: the configuration did not start (${now.status}). Open its logs in Runtime Manager.`, 'ERROR')
    }
  }
  say(`${failed ? 'Failed' : 'Done'}: ${read.size} secrets read, ${restarted.length} application${restarted.length === 1 ? '' : 's'} restarted.`, failed ? 'ERROR' : 'INFO')
  const run = { id: (s.secretRuns?.[0]?.id ?? 0) + 1, t: s.clock, env, app: app ?? null, status: failed ? 'failed' : 'succeeded', restarted, lines }
  return { state: { ...s, secretRuns: [run, ...(s.secretRuns ?? [])].slice(0, MAX_RUNS) }, run }
}
