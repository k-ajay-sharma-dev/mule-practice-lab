import { useEffect, useState } from 'react'

// The Platform Lab and the Failure Lab on the Learning Path. Each lab group (and each Failure Lab system) goes to the
// stage whose focus it practises. The ids and titles come from store/lab-groups.js, loaded with import() after the
// page shows, so the main bundle stays without them. A new lab or a new failure lands in a stage on its own: a group or
// a system that is not named here goes to the default stage.

// Platform Lab groups (PLATFORM_GROUPS in store/lab-groups.js: the console groups, CI/CD, policies and deployments)
const PLATFORM_STAGE = {
  // 1. Foundations: one API through its whole life, and the Mule XML of a flow
  'Full life cycle': 1,
  'Mule XML': 1,
  // 2. Core Development: connectors end to end, API Manager basics, scheduled jobs and batch
  'End to end by system': 2,
  'API operations': 2,
  'Policies and quotas': 2,
  'Failed jobs': 2,
  // 3. Integration Patterns: API-led layers, files, queues and the systems they connect
  'API-led project': 3,
  'Files, SFTP and batch': 3,
  'Databases and queues': 3,
  ActiveMQ: 3,
  Kafka: 3,
  'Azure Service Bus': 3,
  Email: 3,
  'Salesforce and SAP': 3,
  'B2B and EDI': 3,
  'Epic and healthcare': 3,
  'HR, ITSM and CRM': 3,
  'Data and cloud': 3,
  // 4. Advanced Development: harder production failures
  'More production failures': 4,
  'API-led failures': 4,
  'Versioning without breaking consumers': 4,
  'Your own servers': 4,
  Networking: 4,
  Observability: 4,
  // 5. Architecture & Production: security, governance, deployment and release
  Security: 5,
  'Governance and access': 5,
  'Runtime Fabric and gateways': 5,
  'Scaling and release': 5,
  'CI/CD with GitHub Actions': 5,
  Deployments: 5,
  'Brightmart go-live': 5,
  // 6. Expert: one incident that leads to the next
  'Chained incidents': 6,
}
const PLATFORM_DEFAULT = 4

// Failure Lab systems: files, messaging and mail sit with the integration patterns (stage 3, first production
// troubleshooting); databases, HTTP, SaaS and anything else with the harder production issues (stage 4)
const FAILURE_STAGE_BY_ID = {
  sftp: 3,
  ftp: 3,
  fileshare: 3,
  blob: 3,
  batch: 3,
  activemq: 3,
  anypointmq: 3,
  kafka: 3,
  servicebus: 3,
  email: 3,
  oracle: 4,
  sqlserver: 4,
  http: 4,
  salesforce: 4,
}
const FAILURE_GROUP_STAGE3 = /file|batch|messag|queue|stream|event|mail/i
const FAILURE_DEFAULT = 4

export const LAB_AREAS = { platform: 'Platform Lab', failure: 'Failure Lab' }

const failureStage = (sys) => FAILURE_STAGE_BY_ID[sys.id] ?? (FAILURE_GROUP_STAGE3.test(`${sys.group ?? ''} ${sys.name ?? ''}`) ? 3 : FAILURE_DEFAULT)

// [{ key, id, kind, area, group, title, stage, to }] in the order the labs show on their own pages
async function loadLabs() {
  // the shared list of ids and titles per group and per system (about 26 kB), not the large lab and failure modules
  const { PLATFORM_GROUPS, FAILURE_SYSTEMS, platformLabLink, failureLink } = await import('../store/lab-groups.js')
  const seen = new Set()
  const items = []
  for (const { name: group, labs } of PLATFORM_GROUPS) {
    for (const l of labs) {
      if (seen.has(l.id)) continue
      seen.add(l.id)
      items.push({
        key: `pl:${l.id}`,
        id: l.id,
        kind: 'platform',
        area: LAB_AREAS.platform,
        group,
        title: l.title,
        stage: PLATFORM_STAGE[group] ?? PLATFORM_DEFAULT,
        to: platformLabLink(l.id),
      })
    }
  }
  const seenFailures = new Set()
  for (const sys of FAILURE_SYSTEMS) {
    for (const f of sys.failures) {
      if (seenFailures.has(f.id)) continue
      seenFailures.add(f.id)
      items.push({
        key: `fl:${f.id}`,
        id: f.id,
        kind: 'failure',
        area: LAB_AREAS.failure,
        group: sys.name,
        title: f.title,
        stage: failureStage(sys),
        to: failureLink(sys.id, f.id),
      })
    }
  }
  return items
}

let cache = null
let pending = null

// The lab items, or null while they load (and if they cannot be loaded)
export function useRoadmapLabs() {
  const [labs, setLabs] = useState(cache)
  useEffect(() => {
    if (cache) return undefined
    let live = true
    // the lab list loads once the page has painted and the browser is idle
    const idle = (fn) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 200))
    pending ??= new Promise((resolve) => idle(resolve)).then(loadLabs).then(
      (items) => (cache = items),
      () => {
        pending = null
        return null
      },
    )
    pending.then((items) => live && items && setLabs(items))
    return () => {
      live = false
    }
  }, [])
  return labs
}
