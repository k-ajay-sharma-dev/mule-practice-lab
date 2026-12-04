// A Studio task of a Platform Lab: the lab holds the Mule XML the team wrote for the integration (state.studioTasks[assetId]).
// The learner builds it in the Studio project; the task lists the components that XML has and ticks each one when the
// project has it. The XML itself stays hidden until "Show the model answer".
import { COMPONENTS } from '../flow/catalog.js'
import { fromXml } from '../flow/import.js'
import { walk } from '../flow/model.js'

const URIS = { ee: 'http://www.mulesoft.org/schema/mule/ee/core', http: 'http://www.mulesoft.org/schema/mule/http', db: 'http://www.mulesoft.org/schema/mule/db', doc: 'http://www.mulesoft.org/schema/mule/documentation' }
const uri = (p) => URIS[p] ?? `http://www.mulesoft.org/schema/mule/${p}`

// a fragment of Mule XML (the elements of a project, without <mule>) as a whole file
export function wrapMule(body) {
  if (/<mule[\s>]/.test(body)) return body
  const prefixes = [...new Set([...body.matchAll(/<(\w[\w-]*):/g)].map((m) => m[1]))].filter((p) => p !== 'xml')
  const ns = ['xmlns="http://www.mulesoft.org/schema/mule/core"', ...prefixes.map((p) => `xmlns:${p}="${uri(p)}"`)].join('\n      ')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<mule ${ns}>\n\n${body}\n\n</mule>\n`
}

const counts = (design) => {
  const out = {}
  walk(design, (item, ctx) => {
    if (ctx.isFlow || !item.type || !COMPONENTS[item.type]) return
    out[item.type] = (out[item.type] ?? 0) + 1
  })
  return out
}

// the components the model answer has: [{ type, count, label }] in the order of the flow
export function requirementsOf(xml) {
  const design = fromXml(wrapMule(xml)).design
  const order = []
  walk(design, (item, ctx) => {
    if (!ctx.isFlow && item.type && COMPONENTS[item.type] && !order.includes(item.type)) order.push(item.type)
  })
  const have = counts(design)
  return order.map((type) => ({ type, count: have[type], label: COMPONENTS[type].label }))
}

// the components of every Mule file of the project, counted
export function projectCounts(files, designOf) {
  const out = {}
  for (const path of Object.keys(files)) {
    if (!/^src\/main\/mule\/.+\.xml$/.test(path) || path.endsWith('/model-answer.xml')) continue
    const { design } = designOf(path)
    if (!design) continue
    for (const [type, n] of Object.entries(counts(design))) out[type] = (out[type] ?? 0) + n
  }
  return out
}

// A fix task (a troubleshooting lab): the project holds a flow with a fault, and the checks say what the Mule files must
// look like once it is fixed. A check is { label, has?, not? }: regular expressions tested on the text of all Mule files of
// the project, with the comments taken out and the white space made one space. `has` must match, `not` must not.
// A check with `in` reads the other files of the project (config.yaml, log4j2.xml, pom.xml) whose path contains it.
export function fixText(files, scope) {
  const wanted = scope
    ? ([path]) => path.includes(scope) && !path.startsWith('model-answer/')
    : ([path]) => /^src\/main\/mule\/.+\.xml$/.test(path) && !path.endsWith('/model-answer.xml')
  return Object.entries(files)
    .filter(wanted)
    .map(([, text]) => text)
    .join('\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*#.*$/gm, '')
    .replace(/\s+/g, ' ')
}
export function checkFix(checks, files) {
  const cache = new Map()
  const textOf = (scope) => {
    if (!cache.has(scope)) cache.set(scope, fixText(files, scope))
    return cache.get(scope)
  }
  return checks.map((c) => {
    const text = textOf(c.in)
    return {
      label: c.label,
      pass: (!c.has || new RegExp(c.has, 'i').test(text)) && (!c.not || !new RegExp(c.not, 'i').test(text)),
    }
  })
}

// -> [{ label, pass, have }]
export function checkLabTask(requirements, have) {
  return requirements.map((r) => ({
    label: r.count > 1 ? `${r.count} × ${r.label}` : r.label,
    pass: (have[r.type] ?? 0) >= r.count,
    have: have[r.type] ?? 0,
  }))
}
