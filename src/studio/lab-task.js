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

// What identifies a component in the integration: the setting a reader of the flow would name. A Set Variable is its
// variable, a listener its path, a Database Select the table it reads, a Transform Message the format it writes.
const IDENT = ['variableName', 'path', 'directoryPath', 'directory', 'destination', 'queueName', 'queueUrl', 'topic', 'container', 'containerName', 'bucket', 'table', 'jobName', 'subject', 'folder', 'objectType', 'key']
const norm = (s) => String(s).trim().toLowerCase().replace(/\s+/g, ' ').replace(/^\/+/, '')
const tableOf = (sql) => /\b(?:from|into|update|join)\s+([\w.]+)/i.exec(String(sql ?? ''))?.[1]?.toLowerCase() ?? null

// -> { value, text, sql? } or null: the identifying setting of a component, as the check compares it and as the task shows it
export function keyOf(type, cfg = {}) {
  if (type === 'transform') {
    const mime = /output\s+([\w/+.-]+)/.exec(String(cfg.script ?? ''))?.[1]
    return mime ? { value: mime.toLowerCase(), text: `to ${mime}` } : null
  }
  if (type === 'http-request' && cfg.path) return { value: `${norm(cfg.method ?? 'GET')} ${norm(cfg.path)}`, text: `${cfg.method ?? 'GET'} ${cfg.path}` }
  for (const k of ['sql', 'soql', 'query']) {
    if (cfg[k] === undefined) continue
    const table = tableOf(cfg[k])
    return table ? { value: table, text: `on ${table}`, sql: true } : null
  }
  for (const k of IDENT) {
    const v = cfg[k]
    if (v !== undefined && v !== null && String(v).trim() !== '' && String(v).length <= 60 && !/\n/.test(String(v))) {
      return { value: norm(v), text: k === 'variableName' ? `"${String(v).trim()}"` : `on ${String(v).trim()}` }
    }
  }
  return null
}

// the components the model answer has, one line for each setting that tells them apart: [{ type, count, label, key }] in
// the order of the flow
export function requirementsOf(xml) {
  const design = fromXml(wrapMule(xml)).design
  const out = []
  walk(design, (item, ctx) => {
    if (ctx.isFlow || !item.type || !COMPONENTS[item.type]) return
    const key = keyOf(item.type, item.config)
    const label = key ? `${COMPONENTS[item.type].label} ${key.text}` : COMPONENTS[item.type].label
    const same = out.find((r) => r.type === item.type && r.label === label)
    if (same) same.count += 1
    else out.push({ type: item.type, count: 1, label, key })
  })
  return out
}

// the components of every Mule file of the project, counted; the components themselves are in .items (not listed in the counts)
export function projectCounts(files, designOf) {
  const out = {}
  const items = []
  for (const path of Object.keys(files)) {
    if (!/^src\/main\/mule\/.+\.xml$/.test(path) || path.endsWith('/model-answer.xml')) continue
    const { design } = designOf(path)
    if (!design) continue
    for (const [type, n] of Object.entries(counts(design))) out[type] = (out[type] ?? 0) + n
    walk(design, (item, ctx) => {
      if (!ctx.isFlow && item.type && COMPONENTS[item.type]) items.push({ type: item.type, config: item.config ?? {} })
    })
  }
  Object.defineProperty(out, 'items', { value: items, enumerable: false })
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
// A regular expression for "inside the flow or sub-flow named `name`, this pattern": the text between its opening tag and
// its closing tag. For checks of a project task that name a flow: { has: flowHas('get-customer', '<db:select') }.
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const flowHas = (name, pattern) => `<(?:sub-)?flow\\s+name="${esc(name)}"(?:(?!</(?:sub-)?flow>).)*?(?:${pattern})`
// the flow exists at all
export const hasFlow = (name) => `<(?:sub-)?flow\\s+name="${esc(name)}"`
// The canvas writes some things its own way, with the same meaning as the hand-written XML, so a check also reads the
// text in that other form: an HTTP Request address typed in the Path field is written as path (not url), a handler for
// ANY is written without a type, and quotes and brackets inside an attribute are escaped.
const readings = (text) => {
  const same = text
    .replace(/(<http:request\b[^>]*?\s)path=(["'])(?=\$\{[^}]*(?:url|uri)|https?:\/\/)/gi, '$1url=$2')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
  const typed = same.replace(/<(on-error-(?:continue|propagate))(?![^>]*\stype=)(?=[\s>])/g, '<$1 type="ANY"')
  // Studio adds doc:name and doc:id anywhere in a tag, and may write the value of a Set Variable before its name
  const plain = typed
    .replace(/\sdoc:(?:name|id)\s*=\s*(?:"[^"<]*"|'[^'<]*')/g, '')
    .replace(/(<set-variable)(\s+value\s*=\s*(?:"[^"<]*"|'[^'<]*'))(\s+variableName\s*=\s*(?:"[^"<]*"|'[^'<]*'))/g, '$1$3$2')
  // Studio writes the value of a header or a body inside CDATA: the same text without the wrapper (when it holds no tag)
  const bare = plain.replace(/<!\[CDATA\[([^<]*?)\]\]>/g, '$1')
  return [...new Set([text, same, typed, plain, bare, ...[typed, plain, bare].map((t) => t.replace(/&gt;/g, '>').replace(/&lt;/g, '<'))])]
}
export function checkFix(checks, files) {
  const cache = new Map()
  const textsOf = (scope) => {
    if (!cache.has(scope)) cache.set(scope, readings(fixText(files, scope)))
    return cache.get(scope)
  }
  return checks.map((c) => {
    const texts = textsOf(c.in)
    const has = c.has && new RegExp(c.has, 'i')
    const not = c.not && new RegExp(c.not, 'i')
    return {
      label: c.label,
      group: c.group,
      // what must not be there must be in none of the readings
      pass: (!has || texts.some((t) => has.test(t))) && (!not || !texts.some((t) => not.test(t))),
    }
  })
}

// -> [{ label, pass, have }]: a requirement is met by components of its type that have its identifying setting; each
// component of the project meets one requirement
export function checkLabTask(requirements, have) {
  const items = have.items
  const used = new Set()
  const meets = (r, it) => {
    if (it.type !== r.type) return false
    if (!r.key) return true
    const k = keyOf(r.type, it.config)
    if (k && k.value === r.key.value) return true
    // a query may read the table among others
    return Boolean(r.key.sql) && new RegExp(`\\b${r.key.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(String(it.config.sql ?? it.config.soql ?? it.config.query ?? ''))
  }
  return requirements.map((r) => {
    let n = 0
    if (items) {
      items.forEach((it, i) => {
        if (n < r.count && !used.has(i) && meets(r, it)) {
          used.add(i)
          n += 1
        }
      })
    } else n = have[r.type] ?? 0
    return { label: r.count > 1 ? `${r.count} × ${r.label}` : r.label, pass: n >= r.count, have: n }
  })
}
