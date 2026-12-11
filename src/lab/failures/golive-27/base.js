// Go-live part 9, "Browsing and prices": the start state. It is the practice environment of Brightmart (openConsole)
// without the seven apps of this go-live, so the learner builds, deploys and proves each of them. Everything they call
// (SAP and the store tills behind inventory-sys-api and pos-sys-api, orders-prc-api, shipments-prc-api) runs already.
import { at, finishDeploys } from '../../platform.js'
import { openConsole } from '../../platform-project.js'
import { VAULT } from '../../brightmart-secrets.js'
import { OPS } from '../../platform-kit.js'

export const PRODUCTS = 'products-sys-api'
export const PRODUCTS_V1 = 'products-sys-api-v1' // the same Exchange asset at 1.3.0, API version v1
export const PRICES = 'prices-sys-api'
export const PROMOTIONS = 'promotions-sys-api'
export const AVAILABILITY = 'availability-prc-api'
export const CATALOG = 'catalog-prc-api'
export const SHOP = 'web-shop-exp-api'
export const SYSTEMS = [PRODUCTS, PRODUCTS_V1, PRICES, PROMOTIONS]
export const APPS = [...SYSTEMS, AVAILABILITY, CATALOG, SHOP]
export const SBX = 'Sandbox'
export const PRD = 'Production'
export const WEB_CLIENT = 'Brightmart Web Shop'
export const QA_CLIENT = 'brightmart-qa'
export const QA_ID = 'bqa-7c20'
export const QA_SECRET = 'bqa-secret-31' // a practice value of the lab
export const SPACE = 'brightmart-ps'
const LEAD = 'Lena Dorsey, integration lead'
const VERSIONS = { [PRODUCTS]: '2.0.1', [PRODUCTS_V1]: '1.3.0', [PRICES]: '1.4.0', [PROMOTIONS]: '1.1.0', [AVAILABILITY]: '1.3.0', [CATALOG]: '2.2.0', [SHOP]: '4.0.2' }
export const versionOf = (name) => VERSIONS[name]
export const SIZES = { [PRODUCTS]: [2, 0.2], [PRODUCTS_V1]: [1, 0.1], [PRICES]: [1, 0.2], [PROMOTIONS]: [1, 0.2], [AVAILABILITY]: [2, 0.2], [CATALOG]: [2, 0.5], [SHOP]: [3, 0.5] }
// the backend of each System API: [property, Sandbox, Production, the protected property, Production value of it]
const BACKEND = {
  [PRODUCTS]: ['pim.host', 'pim-test.brightmart.lab', 'pim.brightmart.lab', 'pim.token', 'pim-prd-2026'],
  [PRODUCTS_V1]: ['pim.host', 'pim-test.brightmart.lab', 'pim.brightmart.lab', 'pim.token', 'pim-prd-2026'],
  [PRICES]: ['price.engine.host', 'prices-test.brightmart.lab', 'prices.brightmart.lab', 'price.engine.token', 'pricing-prd-2026'],
  [PROMOTIONS]: ['promo.engine.url', 'https://promo-test.brightmart.lab', 'https://promo.brightmart.lab', 'promo.engine.key', 'pricing-prd-2026'],
}
export const secretKeyOf = (name) => BACKEND[name]?.[3] ?? 'client.secret'

const toPrd = (value) => String(value).replace('.internal-sbx.', '.internal-prd.')

// What the deploy sheet says, per environment and app: the plain properties, taken from the apps of the practice
// environment, so every value is the real one of Brightmart
function sheetsOf(full) {
  const sheets = { [SBX]: {}, [PRD]: {} }
  const creds = full.creds
  for (const name of APPS) {
    const app = full.apps.find((a) => a.name === name && a.env === SBX)
    const sbx = { ...app.props, ...(app.props['http.timeout'] && name === CATALOG && { 'http.timeout': '6000' }) }
    delete sbx['anypoint.platform.visualizer.layer']
    sheets[SBX][name] = sbx
    const prd = Object.fromEntries(Object.entries(sbx).map(([k, v]) => [k, toPrd(v)]))
    prd['api.id'] = `189${sbx['api.id'].slice(3)}`
    prd['anypoint.platform.client_id'] = creds[PRD].id
    const b = BACKEND[name]
    if (b) prd[b[0]] = b[2]
    const live = full.apps.find((a) => a.name === name && a.env === PRD)
    if (live?.props['client.id']) prd['client.id'] = live.props['client.id']
    sheets[PRD][name] = prd
  }
  return sheets
}

const secretValueOf = (full, name, env) => {
  const app = full.apps.find((a) => a.name === name && a.env === env) ?? full.apps.find((a) => a.name === name && a.env === SBX)
  return app.secrets['client.secret']
}

const sheetText = (sheets, env) =>
  APPS.map((name) => {
    const [replicas, vCores] = env === PRD ? SIZES[name] : [1, 0.1]
    const secret = secretKeyOf(name)
    return `${name}  (${replicas} replica${replicas > 1 ? 's' : ''} of ${vCores} vCores, ${name === SHOP ? 'public endpoint on' : 'public endpoint off'})\n${Object.entries(sheets[env][name]).map(([k, v]) => `  ${k} = ${v}`).join('\n')}\n  protected: ${secret} = set-by-pipeline, anypoint.platform.client_secret = set-by-pipeline`
  }).join('\n\n')

const mails = (sheets, t) => [
  {
    t, to: OPS, source: LEAD,
    subject: 'Go-live part 9: customers can browse the web shop and see prices',
    body: [
      'Hello,',
      'The mobile app has its own team and its own releases. Our area is the web shop, and its first piece is browsing: a customer opens a product page and sees the name of the product, the price and whether it can be bought. Nothing of this area runs yet in your environment. You build it, you deploy it to Sandbox, then to Production.',
      'The seven apps, from the bottom up:',
      '1. products-sys-api (System API): asks the product information system (PIM) for the name, brand, pictures and attributes of a product. This is version 2 of its API.',
      '2. products-sys-api-v1 (System API): version 1 of the same API, over the same PIM. It answers only sku, name and category. The store dashboard (store-ops-prc-api) still calls it, so it goes live too. The stores move to version 2 this quarter, then version 1 is retired.',
      '3. prices-sys-api (System API): asks the price engine for the list price and the sale price.',
      '4. promotions-sys-api (System API): asks the promotion engine which discount a cart gets. The cart of phase 3 will call it, so you build it now and test it on its own.',
      '5. availability-prc-api (Process API): how many we can sell. It asks inventory-sys-api (the stock in SAP) and pos-sys-api (the count on the shelf of store S-12).',
      '6. catalog-prc-api (Process API): one product with everything: it joins products, prices and availability.',
      '7. web-shop-exp-api (Experience API): what the web shop calls. It asks catalog-prc-api and gives back only what the page needs.',
      'Why three layers: a System API knows one system, a Process API joins systems, an Experience API shapes the answer for one channel. When the PIM is replaced, only products-sys-api changes.',
      'Rules: no password, key or token is typed into a project or into Runtime Manager. Azure Key Vault (brightmart-kv) holds them and the pipeline "Deploy secrets from Key Vault" sets them (GitHub, Secrets pipeline). Every flow logs the correlation ID. Every project has an MUnit test.',
      'Done means: GET /products/H-100 on the web shop answers with name, price and availability in Production, an unknown product answers 404, and we are told when it breaks.',
      'Lena',
    ].join('\n\n'),
  },
  {
    t: t + 60000, to: OPS, source: LEAD,
    subject: 'Go-live part 9: deploy sheet, Sandbox',
    body: `Sandbox. Target: Private Space ${SPACE}. Type the plain properties as they are. For a protected property type the placeholder set-by-pipeline: the pipeline replaces it with the value of Key Vault.\n\n${sheetText(sheets, SBX)}`,
  },
  {
    t: t + 120000, to: OPS, source: LEAD,
    subject: 'Go-live part 9: deploy sheet, Production',
    body: `Production, only after QA signed Sandbox off. Target: Private Space ${SPACE}. The jar is the same one: only the properties differ.\n\n${sheetText(sheets, PRD)}`,
  },
]

const addSecret = (s, name, value) => {
  const v = s.systems.vaults[VAULT]
  if (v.secrets[name]) return
  v.secrets[name] = { versions: [{ id: [...name].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, '0').repeat(4), value, created: s.clock - 30 * 86400000, enabled: true, contentType: 'secret' }] }
}

let BASE = null
function build() {
  const full = openConsole()
  const sheets = sheetsOf(full)
  const s = structuredClone(full)
  s.apps = s.apps.filter((a) => !APPS.includes(a.name) && !(a.name === 'mobile-app-exp-api' && a.env === PRD))
  // the only jars of the seven apps are the ones the learner's commits build
  s.jars = (s.jars ?? []).filter((j) => !APPS.includes(typeof j === 'string' ? j : j.pkg))
  s.traffic = []
  s.monAlerts = []
  s.seen = {}
  s.lastCalls = []
  s.events = []
  s.env = SBX
  // the Production API instances the platform team made ready for the two apps that were never in Production
  for (const name of APPS) {
    const sbx = s.apis.find((a) => a.env === SBX && a.label === `${name}-sbx`)
    if (!s.apis.some((a) => a.env === PRD && a.label === `${name}-prd`)) s.apis.push({ ...structuredClone(sbx), id: sheets[PRD][name]['api.id'], env: PRD, label: `${name}-prd`, alerts: [] })
  }
  // the QA client, for the calls of the testers
  s.clients.push({ name: QA_CLIENT, clientId: QA_ID, clientSecret: QA_SECRET })
  for (const api of s.apis) if ([`${SHOP}-sbx`, `${PRODUCTS_V1}-sbx`, `${PROMOTIONS}-sbx`, `${SHOP}-prd`].includes(api.label)) api.contracts.push({ client: QA_CLIENT, tier: '', status: 'approved', t: s.clock })
  // every secret of the seven apps is in Key Vault, in both environments
  for (const [env, suffix] of [[SBX, 'sbx'], [PRD, 'prd']]) {
    addSecret(s, `anypoint-platform-clientsecret-${suffix}`, full.creds[env].secret)
    for (const name of [AVAILABILITY, CATALOG, SHOP]) addSecret(s, `${name}-clientsecret-${suffix}`, secretValueOf(full, name, env))
    addSecret(s, `pim-token-${suffix}`, `pim-${suffix}-2026`)
    addSecret(s, `pricing-token-${suffix}`, `pricing-${suffix}-2026`)
    addSecret(s, `promo-apikey-${suffix}`, `pricing-${suffix}-2026`)
  }
  s.mail = mails(sheets, s.clock)
  return { state: finishDeploys(s), sheets }
}

const base = () => (BASE ??= build())
export const startState = () => structuredClone(base().state)
export const sheetOf = (env, name) => base().sheets[env][name]
export const nowOf = (day, h, m) => at(day, h, m)
