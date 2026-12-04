// A failure of the Failure Lab, opened in Studio. The broken Mule XML of the failure (guide.edit.template with every box
// at its starting value) is written into a file of a project; the fix is made in that file. The check reads the values of
// the boxes back out of the file and asks the Failure Lab engine, the same way the page does with its boxes.
import { checkEdit } from '../failure-lab/engine.js'

const SLOT = /\[\[(\w+)\|(.*?)\]\]/g
const URIS = { ee: 'http://www.mulesoft.org/schema/mule/ee/core', http: 'http://www.mulesoft.org/schema/mule/http', db: 'http://www.mulesoft.org/schema/mule/db' }
const uri = (p) => URIS[p] ?? `http://www.mulesoft.org/schema/mule/${p}`

export const failurePath = (f, sys) => `src/main/mule/${sys.id}-${f.id}.xml`

export const startValues = (f) => Object.fromEntries([...f.guide.edit.template.matchAll(SLOT)].map((m) => [m[1], m[2]]))
export const render = (template, values) => template.replace(SLOT, (_, id, start) => values[id] ?? start)

// a fragment that is a global element or a handler stands in <mule>; anything else goes in a flow
const GLOBAL = /^\s*<([\w-]+:)?(config|connection|[\w-]*-config|error-handler|flow|sub-flow|configuration-properties|global-property)\b/

// what is written around the fragment: { head, tail }. It depends on the template only, never on what is in the boxes.
function frame(f) {
  const body = render(f.guide.edit.template, startValues(f))
  const prefixes = [...new Set([...f.guide.edit.template.matchAll(/<(\w[\w-]*):/g)].map((m) => m[1]))].filter((p) => p !== 'xml')
  const ns = ['xmlns="http://www.mulesoft.org/schema/mule/core"', ...prefixes.map((p) => `xmlns:${p}="${uri(p)}"`)].join('\n      ')
  const head = `<?xml version="1.0" encoding="UTF-8"?>\n<mule ${ns}>\n\n`
  const tail = '\n\n</mule>\n'
  return GLOBAL.test(body) ? { head, tail } : { head: `${head}<flow name="${f.id}-flow">\n`, tail: `\n</flow>${tail}` }
}

export function failureFile(f, values = {}) {
  // the fragment is written as it is, not indented, so the values of its boxes read back exactly as they were written
  const { head, tail } = frame(f)
  return head + render(f.guide.edit.template, values) + tail
}

// the template as a pattern: its text must stay as it is (whitespace may differ), its boxes hold what the learner wrote
function patternOf(f) {
  const template = f.guide.edit.template
  const { head, tail } = frame(f)
  const ids = []
  let last = 0
  const lit = (t) => t.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*')
  let source = `^\\s*${lit(head)}\\s*`
  for (const m of template.matchAll(SLOT)) {
    source += lit(template.slice(last, m.index)) + '\\s*([\\s\\S]*?)\\s*'
    ids.push(m[1])
    last = m.index + m[0].length
  }
  source += `${lit(template.slice(last))}\\s*${lit(tail)}\\s*$`
  return { re: new RegExp(source), ids }
}

// -> { values } or { error }
export function readValues(f, text) {
  const { re, ids } = patternOf(f)
  const m = re.exec(text)
  if (!m) return { error: 'The file no longer holds the part of the failure that has to be fixed. Keep the structure of the XML and change only what is wrong.' }
  return { values: Object.fromEntries(ids.map((id, i) => [id, (m[i + 1] ?? '').trim()])) }
}

const collapse = (t) => String(t).replace(/\s+/g, ' ').trim()

// The file is right when it holds the passing rendering of the template (whitespace aside). Otherwise the boxes are read
// back out of it when they can be told apart (two boxes with only a line break between them cannot), and each is judged
// by the Failure Lab, which also says what is wrong with it.
// -> { ok, notes: [{ id, ok, note }] | null, error? }
export function checkFailure(f, text) {
  const { head, tail } = frame(f)
  const want = collapse(head + render(f.guide.edit.template, f.guide.edit.pass) + tail)
  if (collapse(text) === want) return { ok: true, notes: null }
  const read = readValues(f, text)
  if (read.error) return { ok: false, notes: null, error: read.error }
  const notes = checkEdit(f, read.values)
  // every box accepted yet the text is not the model rendering: the boxes held different but equal values
  return { ok: notes.every((n) => n.ok), notes, values: read.values }
}
