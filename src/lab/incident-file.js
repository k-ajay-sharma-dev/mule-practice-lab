// The file of a production incident in the Studio project, and the check of it. A Mule fragment is written into a Mule
// file and judged by studio/failure.js. A template that is not Mule XML (a queue in JSON, Bicep, SQL, YAML, DataWeave)
// is written as it is into a file of its kind, and its boxes are read back the same way.
import { checkEdit } from '../failure-lab/engine.js'
import { checkFailure, failureFile, render, startValues } from '../studio/failure.js'

const SLOT = /\[\[(\w+)\|(.*?)\]\]/g
const FOLDERS = { json: 'src/main/resources', yaml: 'src/main/resources', sql: 'src/main/resources/db', bicep: 'infra', dataweave: 'src/main/resources/dwl' }
const EXT = { json: 'json', yaml: 'yaml', sql: 'sql', bicep: 'bicep', dataweave: 'dwl' }

// by what the template starts with once its boxes are filled, not by the language of the model snippet
export function isMule(f) {
  return render(f.guide.edit.template, startValues(f)).trim().startsWith('<')
}

function kindOf(f) {
  const text = render(f.guide.edit.template, startValues(f)).trim()
  if (text.startsWith('%dw')) return 'dataweave'
  if (text.startsWith('{')) return 'json'
  if (text.startsWith('--')) return 'sql'
  if (text.startsWith('resource ')) return 'bicep'
  return EXT[f.permanent.lang] ? f.permanent.lang : 'yaml'
}

export const incidentPath = (f) => (isMule(f) ? `src/main/mule/${f.app}.xml` : `${FOLDERS[kindOf(f)]}/${f.id}.${EXT[kindOf(f)]}`)
export const incidentText = (f, values = {}) => (isMule(f) ? failureFile(f, values) : `${render(f.guide.edit.template, values)}\n`)
export const fixedText = (f) => incidentText(f, f.guide.edit.pass)

const collapse = (t) => String(t).replace(/\s+/g, ' ').trim()
const literal = (t) => t.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*')

// -> { ok, notes: [{ id, ok, note }] | null, error? }, the shape of checkFailure
export function checkIncident(f, text) {
  if (isMule(f)) return checkFailure(f, text ?? '')
  if (collapse(text ?? '') === collapse(fixedText(f))) return { ok: true, notes: null }
  const { template } = f.guide.edit
  const ids = []
  let source = '^\\s*'
  let last = 0
  for (const m of template.matchAll(SLOT)) {
    source += `${literal(template.slice(last, m.index))}\\s*([\\s\\S]*?)\\s*`
    ids.push(m[1])
    last = m.index + m[0].length
  }
  const found = new RegExp(`${source}${literal(template.slice(last))}\\s*$`).exec(text ?? '')
  if (!found) return { ok: false, notes: null, error: 'The file no longer holds the part that has to be fixed. Keep its structure and change only what is wrong.' }
  const notes = checkEdit(f, Object.fromEntries(ids.map((id, i) => [id, (found[i + 1] ?? '').trim()])))
  return { ok: notes.every((n) => n.ok), notes }
}
