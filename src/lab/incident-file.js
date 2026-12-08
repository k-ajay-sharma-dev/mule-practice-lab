// The file of a production incident in the Studio project, and the check of it. A Mule fragment is written into a Mule
// file and judged by studio/failure.js. A template that is not Mule XML (a queue in JSON, Bicep, SQL, YAML, DataWeave)
// is written as it is into a file of its kind, and its boxes are read back the same way.
import { checkBoxes, checkFailure, failureFile, KEEPS, onlyComments, render, startValues } from '../studio/failure.js'
import { inWords, stepsFor, studioSteps } from './studio-steps.js'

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

// -> { ok, notes: [{ id, ok, note }] | null, error? }, the shape of checkFailure
export function checkIncident(f, text) {
  return isMule(f) ? checkFailure(f, text ?? '') : checkBoxes(f, text ?? '', fixedText(f))
}

// ---------- the changes, one by one, as the Anypoint Task view lists them ----------

const SLOT = /\[\[(\w+)\|(.*?)\]\]/g
const lines = (v) => String(v ?? '').trim().replace(/>[ \t]+</g, '>\n<')
const codeless = (v) => !String(v ?? '').replace(/<!--[\s\S]*?-->/g, '').trim()
const onlyComment = (v) => /\S/.test(v ?? '') && codeless(v)

// the parts written from the start: a comment the learner cannot guess, where no code has to go for it
export function givenComments(f) {
  const start = startValues(f)
  return Object.fromEntries(Object.entries(f.guide.edit.pass).filter(([id, v]) => onlyComment(v) && codeless(start[id])))
}
const tags = (t) => [...String(t).matchAll(/<([A-Za-z][\w:.-]*)/g)].map((m) => m[1])

const ACTION = /^(On|In|After|Before|Inside|Set|Add|Change|Replace|Delete|Remove|Keep|Use|Write|Make|Put|Take|Move|Wrap|Give|Turn)\b/

// -> [{ id, say, path, component, find, put, after }]: one for each part of the file that the fix changes
export function studioChanges(f) {
  const rows = boxChanges(f)
  if (!KEEPS[f.id]) return rows
  // what the page replaces but Studio keeps is added beside it: the matcher after the configuration, and a new flow whole
  const added = rows.map((c) => (c.id === 'cfg' ? { ...c, find: '', after: '</file:config>', inside: false } : c))
  if (!KEEPS[f.id].some(([tag]) => tag === 'flow')) return added
  const flow = /<flow [\s\S]*<\/flow>/.exec(f.permanent.options.find((o) => o.ok).after)[0]
  const name = /name="([^"]+)"/.exec(flow)[1]
  // it is ticked by the part that says what the new flow does to each file
  return [added[0], { id: 'op', say: `Add the flow ${name} and leave the other flow as it is.`, path: incidentPath(f), component: 'flow', find: '', put: flow, after: '</flow>', inside: false }]
}

function boxChanges(f) {
  const { template, pass, fields } = f.guide.edit
  return [...template.matchAll(SLOT)].flatMap((m) => {
    const [slot, id, start] = m
    const next = pass[id] ?? start
    // code that the fix turns into a comment is a deletion, though the check takes any text for a comment
    const drops = onlyComment(next) && !codeless(start)
    const put = drops ? '' : next
    if (!fields[id] || (!drops && (onlyComment(next) || onlyComments(f, id) || next.trim() === start.trim() || (start.trim() && fields[id].accept(start.trim()))))) return []
    // the changes are made from the top down, so the line to add after is the one as it is by then
    const before = render(template.slice(0, m.index), pass)
    const after = before.split('\n').map((x) => x.trim()).filter(Boolean).at(-1) ?? ''
    // the element that is changed, or for new text the one it is written in or after
    const closing = start.trim().match(/^<(\/[\w:.-]+)>/)?.[1]
    const component = closing ?? (start.trim() ? tags(start)[0] : undefined) ?? tags(before).at(-1) ?? ''
    // the rest of a line that starts before the part
    const inside = !template.slice(0, m.index).endsWith('\n') && m.index > 0
    // the note is the title when it says what to do; one that says what is wrong leaves the title to the view
    const note = fields[id].note.replace(/\b(Clear|Empty) this box\b/g, 'Delete it').replace(/\bbox\b/g, 'part')
    return [{ id: id ?? slot, say: ACTION.test(note) ? note : null,path: incidentPath(f), component, find: lines(start), put: lines(put), after, inside, ...(drops && { drops, kept: count(fixedText(f), start) }) }]
  })
}

// where each part of a Mule file stands in the text written with these values -> { id: [from, to] }
function partRanges(f, values) {
  const { template } = f.guide.edit
  let at = incidentText(f, values).indexOf(render(template, values))
  let last = 0
  const out = {}
  for (const m of template.matchAll(SLOT)) {
    at += m.index - last
    const value = values[m[1]] ?? m[2]
    out[m[1]] = [at, at + value.length]
    at += value.length
    last = m.index + m[0].length
  }
  return out
}

// How each change of studioChanges is made without typing XML -> { id: { lines, rest } }, only for those that have a
// field, a palette component or a Global Elements form
export function studioHow(f) {
  if (!isMule(f)) return {}
  const given = givenComments(f)
  const steps = studioSteps(incidentText(f, given), fixedText(f))
  const before = partRanges(f, given)
  const after = partRanges(f, f.guide.edit.pass)
  const rows = studioChanges(f).filter((c) => !(KEEPS[f.id] && c.id === 'op'))
  return Object.fromEntries(rows.map((c) => [c.id, inWords(stepsFor(steps, before[c.id], after[c.id]))]).filter(([, how]) => how.lines.length))
}

// the same for the changes of textChanges for one file
export function textHow(path, before, after) {
  if (!/\.xml$/.test(path)) return {}
  const steps = studioSteps(bare(before), bare(after))
  return Object.fromEntries(textChanges(path, before, after).map((c) => [c.id, inWords(stepsFor(steps, c.rangeBefore, c.rangeAfter))]).filter(([, how]) => how.lines.length))
}

// the same for a change between two texts of a file, hunk by hunk
// comments explain the model answer: no task asks for them (XML comments, and # lines of YAML; #[ ] is DataWeave)
const bare = (t) => String(t).replace(/\r/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*#(?!\[).*$/gm, '')

export function textChanges(path, before, after) {
  // the lines that say something, each with its place in the text without comments
  const placed = (t) => [...bare(t).matchAll(/[^\n]+/g)].filter((m) => m[0].trim())
  const one = placed(before)
  const two = placed(after)
  const a = one.map((m) => m[0])
  const b = two.map((m) => m[0])
  const range = (list, at) => (at.length ? [list[at[0]].index, list[at.at(-1)].index + list[at.at(-1)][0].length] : null)
  const same = (i, j) => a[i].trim() === b[j].trim()
  const len = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) len[i][j] = same(i, j) ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1])
  const out = []
  let hunk = null
  let i = 0
  let j = 0
  const close = () => {
    if (!hunk) return
    const find = hunk.find.join('\n').trim()
    const put = hunk.put.join('\n').trim()
    if (find || put) out.push({ id: `${path}:${out.length}`, path, component: tags(put)[0] ?? tags(find)[0] ?? '', all: [...new Set(tags(put))], find, put, after: hunk.after, rangeBefore: range(one, hunk.i), rangeAfter: range(two, hunk.j) })
    hunk = null
  }
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(i, j)) {
      close()
      i++
      j++
      continue
    }
    hunk ??= { find: [], put: [], i: [], j: [], after: a.slice(0, i).map((x) => x.trim()).filter(Boolean).at(-1) ?? '' }
    if (j >= b.length || (i < a.length && len[i + 1][j] >= len[i][j + 1])) {
      hunk.i.push(i)
      hunk.find.push(a[i++])
    } else {
      hunk.j.push(j)
      hunk.put.push(b[j++])
    }
  }
  close()
  // lines taken out in one place and put in another are one change, a move: neither half can be ticked on its own
  const gone = (c) => !c.find && out.find((x) => !x.put && said(x.find) === said(c.put))
  const joined = out.flatMap((c) => {
    if (!c.put && out.some((x) => gone(x) === c)) return []
    const from = gone(c)
    return from ? [{ ...c, find: from.find, move: true }] : [c]
  })
  // a hunk that only moves lines cannot be told apart on its own: it ticks with the whole change
  return joined.map((c) => ({ ...c, want: c.put ? count(after, c.put) : 0, kept: c.find ? count(after, c.find) : 0 })).map((c) => ({ ...c, moved: c.move || holds(before, c) }))
}

const said = (t) => (String(t).match(/\w+|[^\w\s]/g) ?? []).join(' ')
const count = (text, part) => ` ${said(text)} `.split(` ${said(part)} `).length - 1
// is this hunk in the file? As often as in the changed file, and the old text no more often than there.
export function holds(text, { find, put, want, kept }) {
  text = bare(text)
  if (put && count(text, put) < want) return false
  return !find || count(text, find) <= kept
}
