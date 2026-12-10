// The variants of three live apps that the production failures of go-live part 25 need. Each one is the package of the live
// app with one more behaviour, driven by the properties and the size of the app:
//  - orders-sys-api: every replica opens a connection pool to SQL Server, and the login allows 50 connections in all
//    (replicaFault), and a replica can sit on a node whose DNS resolver is down.
//  - availability-prc-api: a load model (platform-capacity.js): above the capacity of its replicas the requests get 503.
//  - mobile-app-exp-api: it checks the bearer token itself with properties named after the fields of the JWT Validation policy
//    (the policy of the lab console has no settings), as in the lab jwt-key-rotation.
// They are registered when this file loads. An app keeps its variant through Apply Changes.
import { ENTERPRISE_PACKAGES } from '../../platform-enterprise-packages.js'
import { registerPackages } from '../../platform-packages.js'
import { loadOf } from '../../platform-capacity.js'
import { warn } from '../../platform-log.js'
import { BAD_CLAIMS, BAD_SIGNATURE, JWKS_URL, NEW_KEY_TEXT, NEW_KID, NO_TOKEN, OLD_KEY_TEXT, OLD_KID } from '../jwt-key-rotation.pkg.js'

export const ORD_SYS = 'orders-sys-api'
export const AVAIL = 'availability-prc-api'
export const MOB = 'mobile-app-exp-api'
export const ORD_SYS_VARIANT = `${ORD_SYS}-pool`
export const AVAIL_VARIANT = `${AVAIL}-peak`
export const MOB_VARIANT = `${MOB}-jwt`
export { JWKS_URL, NEW_KEY_TEXT, OLD_KEY_TEXT, NEW_KID, OLD_KID }

const MINUTE = 60000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const at = (days, hours = 0, minutes = 0) => days * DAY + hours * HOUR + minutes * MINUTE
const BASE_T = Date.UTC(2026, 10, 2)
const iso = (t) => new Date(BASE_T + t).toISOString().replace('.000', '')
const whole = (value, fallback) => (String(value ?? '').trim() !== '' && Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : fallback)
const text = (v) => String(v ?? '').trim()

// ---------- orders-sys-api: one connection pool per replica ----------
// The login of the orders database allows this many connections in all (SQL Server error 17809 when it is reached)
export const DB_LIMIT = 50
export const POOL_MIN = 5
const ORD_BASE = ENTERPRISE_PACKAGES[ORD_SYS]
export const poolOf = (props) => whole(props['db.pool.max'], 10)
// the replicas that start first take their connections first, so the last ones find none
export const poolFits = (props, replicas) => poolOf(props) * replicas <= DB_LIMIT && poolOf(props) >= POOL_MIN

// ---------- availability-prc-api: the capacity model ----------
// lab-made: one call of the lab traffic stands for this many real requests, so a minute at peak stays a small list of events
export const SAMPLE = 300
export const PROFILE = { type: 'api', requestMs: 36, payloadKb: 6, sample: SAMPLE, path: '/availability/H-100', method: 'GET' }
export const PEAK = 1500 // requests a minute of the flash sale
export const loadAt = (app, calls) => loadOf({ replicas: app.replicas, vCores: app.vCores, perMinute: calls * SAMPLE, requestMs: PROFILE.requestMs, payloadKb: PROFILE.payloadKb })
// what the lab asks of the sizing: peak CPU under 70 percent, one replica down still under 90 percent without rejects, p95 under 500 ms
export const sized = (replicas, vCores) => {
  const up = loadOf({ replicas, vCores, perMinute: PEAK, requestMs: PROFILE.requestMs, payloadKb: PROFILE.payloadKb })
  const down = loadOf({ replicas: replicas - 1, vCores, perMinute: PEAK, requestMs: PROFILE.requestMs, payloadKb: PROFILE.payloadKb })
  return replicas >= 2 && up.cpu < 70 && up.p95 < 500 && down.cpu < 90 && down.reject === 0
}
const AVAIL_BASE = ENTERPRISE_PACKAGES[AVAIL]

// ---------- mobile-app-exp-api: the bearer token ----------
export const JWT_DAY0 = 24
export const PUBLISHED = at(JWT_DAY0 - 1, 14)
export const ROTATED = at(JWT_DAY0, 7)
export const MOB_CLIENT = 'Brightmart Mobile App'
export const TABLET_CLIENT = 'Store Tablet'
export const OLD_CLIENT = 'Old Test Script'
export const FORGED_CLIENT = 'Unknown Signer'
const kidAt = (iat) => (iat >= ROTATED ? NEW_KID : OLD_KID)
// the token each caller sends at a time; signer is the key that really signed it
export function tokenOf(client, now) {
  switch (client) {
    case MOB_CLIENT: {
      // a new token every hour, valid for one hour
      const iat = Math.floor(now / HOUR) * HOUR
      return { kid: kidAt(iat), signer: kidAt(iat), iat, exp: iat + HOUR }
    }
    case TABLET_CLIENT: {
      // the tablets keep a token for four hours: 02:30, 06:30, 10:30 and so on
      const iat = Math.floor((now - 2.5 * HOUR) / (4 * HOUR)) * 4 * HOUR + 2.5 * HOUR
      return { kid: kidAt(iat), signer: kidAt(iat), iat, exp: iat + 4 * HOUR }
    }
    case OLD_CLIENT:
      return { kid: OLD_KID, signer: OLD_KID, iat: at(JWT_DAY0 - 3, 9), exp: at(JWT_DAY0 - 3, 10) }
    case FORGED_CLIENT: {
      const iat = Math.floor(now / HOUR) * HOUR
      return { kid: NEW_KID, signer: 'not-brightmart', iat, exp: iat + HOUR }
    }
    default:
      return null
  }
}
const jwks = (props) => text(props['jwt.keyOrigin']).toUpperCase() === 'JWKS'
const ttlOf = (props) => Number(props['jwt.jwksTtl'])
// the key set of the provider at a time: the new key is in it from the day before the rotation
const keySetAt = (t) => (t >= PUBLISHED ? [OLD_KID, NEW_KID] : [OLD_KID])
export const jwtOk = (props) => text(props['jwt.signingMethod']).toUpperCase() === 'RSA' && text(props['jwt.keyLength']) === '256' && jwks(props) && text(props['jwt.jwksUrl']) === JWKS_URL && ttlOf(props) >= 1 && ttlOf(props) <= 1440
const MOB_BASE = ENTERPRISE_PACKAGES[MOB]
const LOGGER = 'brightmart.security.jwt'

export const PACKAGES = {
  [ORD_SYS_VARIANT]: {
    ...ORD_BASE,
    note: 'The orders System API. Every replica opens a connection pool of db.pool.max connections to the orders database, and the login of the database allows 50 connections in all.',
    replicaFault({ props, replica, replicas, app, id, podConfig }) {
      const pool = poolOf(props)
      if (pool * replica > DB_LIMIT) {
        return {
          state: 'CrashLoopBackOff',
          ready: false,
          reason: `HikariPool-1 failed at start: Could not connect because the maximum number of '${DB_LIMIT}' user connections has already been reached (SQL Server error 17809). The ${replica - 1} replicas before it hold ${pool * (replica - 1)} of them, its pool of ${pool} needs ${pool}.`,
        }
      }
      const bad = app.badNode
      // the node is taken by the replicas of the first start in which the pools fit; the next redeploy places them again
      if (bad && !bad.podConfig && poolFits(props, replicas)) bad.podConfig = podConfig
      if (bad && bad.podConfig === podConfig && bad.replica === replica) {
        return {
          state: 'Running',
          node: bad.node,
          fails: {
            status: 502,
            ms: 5030,
            error: 'HTTP:CONNECTIVITY',
            flow: 'get:\\orders\\(orderId):orders-sys-api-config',
            text: 'Bad Gateway',
            logger: 'org.mule.extension.http.internal.request.HttpRequestFactoryImpl',
            log: `HTTP:CONNECTIVITY. Couldn't connect to oms.brightmart.lab:443. java.net.UnknownHostException: oms.brightmart.lab. Replica ${id} runs on node ${bad.node}: the resolver of this node (10.110.0.2) does not answer, the other replicas resolve the name.`,
          },
        }
      }
      return null
    },
  },
  [AVAIL_VARIANT]: {
    ...AVAIL_BASE,
    note: 'The availability Process API. About 36 ms of CPU per request on one vCore and 6 KB of JSON. Above the capacity of its replicas the listener applies backpressure and the requests it cannot take get 503.',
    profile: PROFILE,
    // what the replicas use at this many lab calls a minute, read by the CPU and Memory charts of Runtime Manager
    load: (app, calls) => loadAt(app, calls),
    handle(ctx, req) {
      const { app, now, perMinute } = ctx
      const L = loadAt(app, Math.max(1, perMinute))
      // lab-made: the share of the requests that the listener refuses, spread over the minutes and the calls
      const i = Math.round((req.offset ?? 0) / 1000) + Math.floor(now / MINUTE) * 13 + [...String(req.client ?? '')].reduce((n, c) => n + c.charCodeAt(0), 0)
      const share = ((i * 37) % 100) / 100
      if (share < L.reject) {
        const first = share < 0.1
        return {
          status: 503,
          ms: 8,
          flow: 'get:\\availability\\(sku):availability-prc-api-config',
          body: '{"error":"Service Unavailable"}',
          log: first ? [warn(`Flow 'get:\\availability\\(sku):availability-prc-api-config' is unable to accept new events at this time. Error type MULE:FLOW_BACK_PRESSURE. ${app.replicas} replica of ${app.vCores} vCores at ${L.cpu} percent CPU, about ${Math.round(L.reject * 100)} percent of the requests of this minute got 503.`, 'org.mule.runtime.core.internal.construct.FlowBackPressureHandler')] : undefined,
        }
      }
      const out = AVAIL_BASE.handle(ctx, req)
      if (out.status !== 200) return out
      // lab-made spread of the response times around the median and the 95th percentile of the load model
      const q = ((i * 7 + Math.floor(now / MINUTE) * 3) % 20) / 20
      const ms = q < 0.5 ? L.p50 * (0.7 + 0.6 * q) : q < 0.95 ? L.p50 + ((L.p95 - L.p50) * (q - 0.5)) / 0.45 : L.p95 * (1 + (q - 0.95) * 4)
      return { ...out, ms: Math.round(ms) }
    },
  },
  [MOB_VARIANT]: {
    ...MOB_BASE,
    note: 'The mobile Experience API. It checks the bearer token itself, with properties named after the fields of the JWT Validation policy: JWT Signing Method, Key Length, Key Origin (Text or JWKS), JWT Key, JWKS URL and JWKS Caching Time To Live.',
    boot(ctx) {
      const base = MOB_BASE.boot(ctx)
      if (base) return base
      const { props } = ctx
      const missing = ['jwt.signingMethod', 'jwt.keyLength', 'jwt.keyOrigin'].find((k) => !text(props[k]))
      if (missing) return `Couldn't find configuration property value for key \${${missing}} from properties provider "Environment properties"`
      if (!jwks(props)) return text(props['jwt.key']) ? null : 'JWT Key Origin is Text, but jwt.key is empty.'
      if (!(ttlOf(props) > 0)) return 'JWKS Caching Time To Live (jwt.jwksTtl) must be a number of minutes above 0.'
      const url = text(props['jwt.jwksUrl'])
      return url === JWKS_URL ? null : `Could not read the JWKS from '${url || '(empty)'}'. The lab provider serves its key set at one address only.`
    },
    handle(ctx, req) {
      const { app, props, now } = ctx
      const token = tokenOf(req.client, now)
      // a rejected call of the steady traffic is written about every half hour, the calls of the API client every time
      const reject = (status, message, detail) => ({
        status,
        ms: 4,
        error: 'JWT:REJECTED',
        flow: 'mobile-app-exp-api-main',
        body: JSON.stringify({ error: message }),
        log: req.traced || Math.floor(now / MINUTE) % 30 === 0 ? [warn(`JWT rejected with ${status}: ${message} ${detail}`, LOGGER)] : undefined,
      })
      if (!token) return reject(400, NO_TOKEN, `Caller ${req.client || '(none)'} sent no Authorization header.`)
      const header = `Token header {"alg":"RS256","typ":"JWT","kid":"${token.kid}"}.`
      const rs256 = text(props['jwt.signingMethod']).toUpperCase() === 'RSA' && text(props['jwt.keyLength']) === '256'
      let signed
      let origin
      if (jwks(props)) {
        // the key set is read at start and again each time the cache time to live has passed
        const ttl = ttlOf(props) * MINUTE
        const fetched = app.updated + Math.floor(Math.max(0, now - app.updated) / ttl) * ttl
        const set = keySetAt(fetched)
        signed = rs256 && set.includes(token.kid) && token.signer === token.kid
        origin = `Key origin JWKS: kid ${token.kid} ${set.includes(token.kid) ? 'is in' : 'not found in'} the key set read at ${iso(fetched)} (kid ${set.join(', ')}).`
      } else {
        const kid = text(props['jwt.key']) === OLD_KEY_TEXT ? OLD_KID : text(props['jwt.key']) === NEW_KEY_TEXT ? NEW_KID : null
        signed = rs256 && Boolean(kid) && token.signer === kid
        origin = `Key origin Text: kid ${token.kid} not found, the one pasted key in jwt.key is kid ${kid ?? 'unknown'} and the kid of the token is not used to choose a key.`
      }
      if (!signed) return reject(401, BAD_SIGNATURE, `Caller ${req.client}. ${header} ${origin}`)
      if (now >= token.exp) return reject(401, BAD_CLAIMS, `Caller ${req.client}. ${header} Claim exp ${iso(token.exp)} is before the time of the request ${iso(now)}.`)
      return MOB_BASE.handle(ctx, req)
    },
  },
}

registerPackages(PACKAGES)
