// The variants of five live apps that the production failures of go-live part 23 need. Each one is the package of the live
// app with one more behaviour: a nightly style job that fails for a real reason of the console (heap, DNS, a route, an IP
// allowlist), a listener that plays a TLS handshake from its properties, or a release that breaks one route.
// They are registered when this file loads. An app keeps its variant through Apply Changes, because the console sends the
// package of the app again unless another file is chosen.
import { ENTERPRISE_PACKAGES } from '../../platform-enterprise-packages.js'
import { registerPackages } from '../../platform-packages.js'
import { sizeOf } from '../../platform-capacity.js'
import { info, line, muleError, needs, warn } from '../../platform-log.js'

export const CAT = 'catalog-prc-api'
export const PO = 'purchase-orders-sys-api'
export const CARR = 'carriers-sys-api'
export const PARTNER = 'partner-b2b-exp-api'
export const SHIP = 'shipments-prc-api'

export const CAT_VARIANT = `${CAT}-cache`
export const PO_VARIANT = `${PO}-erp`
export const CARR_VARIANT = `${CARR}-bayline`
export const PARTNER_VARIANT = `${PARTNER}-tls`
export const SHIP_BAD = `${SHIP}-1.6.0`
export const SHIP_BAD_JAR = `${SHIP}-1.6.0-mule-application.jar`

export const CAT_FLOW = 'catalog-cache-flow'
export const PO_FLOW = 'erp-price-export-flow'
export const CARR_FLOW = 'label-push-flow'

const whole = (value, fallback) => (String(value ?? '').trim() !== '' && Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : fallback)
const text = (v) => String(v ?? '').trim()
const number = (n) => Math.round(n).toLocaleString('en-US')
const json = (v) => JSON.stringify(v)

// ---------- catalog-prc-api: the cache refresh that loads the whole catalog ----------
export const PRODUCTS = 1150000
const KB_EACH = 0.6 // one product as an object in the heap
const BASE_MB = 300 // the runtime, the connectors and the app itself
// the heap a refresh needs: everything at once, or one page
export const refreshMb = (props) => {
  const page = whole(props['catalog.refresh.pageSize'], 0)
  return BASE_MB + (page ? (page * KB_EACH) / 1024 : (PRODUCTS * KB_EACH) / 1024)
}
export const pagedOk = (props) => {
  const page = whole(props['catalog.refresh.pageSize'], 0)
  return page >= 100 && page <= 5000
}

// ---------- the ERP price export of purchase-orders-sys-api ----------
const PO_EL = { at: 2, name: 'Get price lists from the ERP', dsl: '<http:request method="GET" config-ref="ERP_Export_HTTPS" path="/api/price-lists"/>' }
// ---------- the label push of carriers-sys-api ----------
const CARR_EL = { at: 3, name: 'Post labels to Bayline', dsl: '<http:request method="POST" config-ref="Bayline_HTTPS" path="/v3/labels"/>' }
export const hostOf = (url) => text(url).replace(/^[a-z]+:\/\//i, '').replace(/[/:].*$/, '')

// ---------- partner-b2b-exp-api: mutual TLS from properties ----------
const store = (password, entries) => ({ password, entries })
export const STORES = {
  'partners-2025.jks': store('Partners-Lab-25', ['Brightmart Partner CA']),
  'partners-2026.jks': store('Partners-Lab-26', ['Brightmart Partner CA', 'Driftwood Root CA']),
  'partners-2027.jks': store('Partners-Lab-27', ['Brightmart Partner CA', 'Driftwood Root CA', 'Driftwood Trust Root 2026']),
}
export const PARTNER_CERTS = { 'Driftwood Cafes': { cn: 'driftwood-orders', chain: ['Driftwood Issuing CA G3', 'Driftwood Trust Root 2026'] } }
const trusted = (file, chain) => chain.some((c) => STORES[file].entries.includes(c))
const LOGGER = 'brightmart.lab.tls'
const storeError = (props, key) => {
  const file = text(props[key])
  if (!file) return null
  if (!STORES[file]) return `Could not initialize TLS context: resource ${file} could not be found (property ${key}).`
  if (text(props[`${key}.password`]) !== STORES[file].password) return `Could not initialize TLS context: Keystore was tampered with, or password was incorrect (${file}, property ${key}.password).`
  return null
}

const SHIP_BASE = ENTERPRISE_PACKAGES[SHIP]
const CAT_BASE = ENTERPRISE_PACKAGES[CAT]
const PO_BASE = ENTERPRISE_PACKAGES[PO]
const CARR_BASE = ENTERPRISE_PACKAGES[CARR]
const PARTNER_BASE = ENTERPRISE_PACKAGES[PARTNER]

export const PACKAGES = {
  [SHIP_BAD]: {
    ...SHIP_BASE,
    note: 'Release 1.6.0 of the shipments Process API. It reads the tracking number of the carrier answer from a field that the carriers System API does not send.',
    handle(ctx, req) {
      const out = SHIP_BASE.handle(ctx, req)
      if (req.method !== 'GET' || out.status !== 200) return out
      const flow = 'get:\\shipments\\(orderId)'
      return {
        status: 500,
        ms: out.ms + 12,
        flow,
        error: 'MULE:EXPRESSION',
        body: json({ message: 'Internal server error' }),
        log: [muleError({ message: '"Cannot coerce Null (null) to String while trying to evaluate the expression payload.carrier.trackingNumber" evaluating expression: "payload.carrier.trackingNumber". carriers-sys-api answered 200 with the field trackingId.', type: 'MULE:EXPRESSION', flow, file: SHIP, at: 3, name: 'Map the carrier answer', dsl: '<ee:transform doc:name="Map the carrier answer">' })],
      }
    },
  },
  [CAT_VARIANT]: {
    ...CAT_BASE,
    note: 'The catalog Process API with a cache refresh every 10 minutes. catalog.refresh.pageSize is the number of products read at once: 0 reads the whole catalog in one list.',
    schedules: [{ flow: CAT_FLOW, type: 'fixed', value: '10', unit: 'minutes', enabled: true }],
    run: {
      [CAT_FLOW]: ({ props, app, store }) => {
        const heap = sizeOf(app.vCores).heap
        const need = refreshMb(props)
        const page = whole(props['catalog.refresh.pageSize'], 0)
        const log = [info(`Refreshing the catalog cache: ${number(PRODUCTS)} products, page size ${page || 0}${page ? '' : ' (all at once)'}. Heap of this replica: ${heap} MB.`)]
        if (need > heap) {
          log.push(line('ERROR', `java.lang.OutOfMemoryError: Java heap space\n  at java.base/java.util.ArrayList.grow(ArrayList.java:237)\n  at com.brightmart.catalog.CacheLoader.readAll(CacheLoader.java:88)\nThe list of ${number(PRODUCTS)} products needs about ${number(need)} MB of heap.`, 'org.mule.runtime.core.internal.exception.OnErrorPropagateHandler'))
          return { ok: false, ms: 41000, errorType: 'JAVA:OUT_OF_MEMORY', heap: 100, restart: true, log }
        }
        const pct = Math.round((need / heap) * 100)
        log.push(info(`Cache refreshed: ${number(PRODUCTS)} products in ${page ? Math.ceil(PRODUCTS / page) : 1} read${page ? 's' : ''}. Peak heap ${pct} percent.`))
        return { ok: true, ms: 52000, heap: pct, log, store: { refreshed: (store.refreshed ?? 0) + 1 } }
      },
    },
  },
  [PO_VARIANT]: {
    ...PO_BASE,
    note: 'The purchase orders System API with a price list export every 10 minutes. It reads the ERP over the name erp.export.host and the port erp.export.port, from the private space.',
    boot: (ctx) => PO_BASE.boot(ctx) ?? needs('erp.export.host', 'erp.export.port')(ctx),
    schedules: [{ flow: PO_FLOW, type: 'fixed', value: '10', unit: 'minutes', enabled: true }],
    run: {
      [PO_FLOW]: (ctx) => {
        const { props, store } = ctx
        const port = Number(props['erp.export.port'])
        const r = ctx.network.request(props['erp.export.host'], { port, method: 'GET', path: '/api/price-lists' })
        const log = [info(`Reading the price lists from ${props['erp.export.host']}:${port}`)]
        if (!r.ok) {
          log.push(muleError({ flow: PO_FLOW, file: PO, ...PO_EL, type: r.type, message: r.message }))
          return { ok: false, ms: r.kind === 'dns' ? 200 : 30000, errorType: r.type, log }
        }
        log.push(info('ERP answered 200 with 318 price list lines. The export file is written.'))
        return { ok: true, ms: 1400, log, store: { exported: (store.exported ?? 0) + 1 } }
      },
    },
  },
  [CARR_VARIANT]: {
    ...CARR_BASE,
    note: 'The carriers System API with a label push every 5 minutes to the API of Bayline Logistics at carrier.url. Bayline lets in only the addresses on its allowlist.',
    schedules: [{ flow: CARR_FLOW, type: 'fixed', value: '5', unit: 'minutes', enabled: true }],
    run: {
      [CARR_FLOW]: (ctx) => {
        const { props, store } = ctx
        const host = hostOf(props['carrier.url'])
        const waiting = (store.waiting ?? 0) + 4 // four new labels every 5 minutes
        const r = ctx.network.request(host, { method: 'POST', path: '/v3/labels' })
        const log = [info(`Posting ${waiting} labels to ${host}`)]
        if (!r.ok) {
          log.push(muleError({ flow: CARR_FLOW, file: CARR, ...CARR_EL, type: r.type, message: r.message }))
          log.push(warn(`${waiting} labels wait for Bayline. They are sent again on the next run.`))
          return { ok: false, ms: r.kind === 'forbidden' ? 300 : 30000, errorType: r.type, log, store: { waiting } }
        }
        log.push(info(`Bayline answered ${r.status} Created for ${waiting} labels`))
        return { ok: true, ms: 420, log, store: { waiting: 0, sent: (store.sent ?? 0) + waiting } }
      },
    },
  },
  [PARTNER_VARIANT]: {
    ...PARTNER_BASE,
    note: 'The partner Experience API with a TLS listener. A client certificate is checked against the trust store in the property tls.truststore.',
    boot: (ctx) => PARTNER_BASE.boot(ctx) ?? storeError(ctx.props, 'tls.truststore'),
    handle(ctx, req) {
      const trust = text(ctx.props['tls.truststore'])
      const cert = PARTNER_CERTS[req.client] ?? null
      if (trust && cert && STORES[trust] && !trusted(trust, cert.chain)) {
        return {
          status: 0,
          ms: 15,
          error: 'TLS:HANDSHAKE',
          flow: 'https-listener',
          body: '',
          log: [warn(`TLS handshake with ${req.client} failed on listener partner-listener-tls: javax.net.ssl.SSLHandshakeException: PKIX path building failed: unable to find valid certification path to requested target. Client certificate CN=${cert.cn}, chain ${cert.chain.map((c) => `CN=${c}`).join(' > ')}. Trust store ${trust} holds ${STORES[trust].entries.map((c) => `CN=${c}`).join(', ')}.`, LOGGER)],
        }
      }
      const out = PARTNER_BASE.handle(ctx, req)
      return req.traced && cert ? { ...out, log: [...(out.log ?? []), info(`Handshake with ${req.client} done: client certificate CN=${cert.cn}, trust store ${trust}.`, LOGGER)] } : out
    },
  },
}

registerPackages(PACKAGES)
