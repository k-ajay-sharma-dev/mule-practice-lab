// A failure of the Failure Lab, opened in Studio. The broken Mule XML of the failure (guide.edit.template with every box
// at its starting value) is written into a file of a project; the fix is made in that file. The check reads the values of
// the boxes back out of the file and asks each box's rule, as the Failure Lab page does. White space, comments and the
// namespace declarations of <mule> are the learner's own: none of them can fail a fix.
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
  // a template can start with a comment, and its fix with a flow of its own
  const global = [body, render(f.guide.edit.template, f.guide.edit.pass)].some((t) => GLOBAL.test(bare(t)))
  return global ? { head, tail } : { head: `${head}<flow name="${f.id}-flow">\n`, tail: `\n</flow>${tail}` }
}

export function failureFile(f, values = {}) {
  // the fragment is written as it is, not indented, so the values of its boxes read back exactly as they were written
  const { head, tail } = frame(f)
  return head + render(f.guide.edit.template, values) + tail
}

const COMMENT = /<!--[\s\S]*?-->/g
const isComment = (v) => /\S/.test(v ?? '') && !String(v).replace(COMMENT, '').trim()
// a box inside a comment (a property of config-prod.yaml) makes that comment part of the fix: the words it starts with
const keptComments = (f) => (f.guide.edit.template.match(COMMENT) ?? []).map((c) => c.split('[[')).filter((p) => p.length > 1 && !p[0].includes(']]')).map((p) => tokens(p[0]).join(' '))
const starts = (c, kept) => kept.some((k) => tokens(c).join(' ').startsWith(k))
// without the XML declaration, the namespaces and the comments
const bare = (text, kept = []) => String(text).replace(COMMENT, (c) => (starts(c, kept) ? c : ' ')).replace(/<[?]xml[^>]*>/, ' ').replace(/<mule(?![-:\w])[^>]*>/, '<mule>')

// words and single signs: two texts with the same ones differ only in white space
const tokens = (t) => String(t).match(/\w+|[^\w\s]/g) ?? []
const literal = (t) => tokens(t).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*')

// the fix of this box differs from its start in comments only
export const onlyComments = (f, id) => {
  const start = startValues(f)[id]
  const next = f.guide.edit.pass[id]
  return start !== undefined && next !== undefined && tokens(bare(start, keptComments(f))).join(' ') === tokens(bare(next, keptComments(f))).join(' ')
}

function fits(f, id, value) {
  const { fields, pass } = f.guide.edit
  if (isComment(pass[id]) || onlyComments(f, id)) return true
  const v = String(value ?? '').trim()
  if (pass[id] !== undefined && tokens(v).join(' ') === tokens(bare(pass[id], keptComments(f))).join(' ')) return true
  return Boolean(fields[id]?.accept(v) || fields[id]?.accept(v.replace(/\s+/g, ' ')))
}

// a tag, an attribute or a word: what a box can start and end with
const UNIT = /<(?:[^<>"']|"[^"]*"|'[^']*')*>|[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*')|\/?>|[^<>\s]+|[<>]/g

// The text of boxes that have only white space between them, shared out in order so that as many as possible are right.
// A box that holds its right part and something more says so, instead of saying that the part is missing.
function split(f, ids, text) {
  const units = [...text.matchAll(UNIT)].map((m) => [m.index, m.index + m[0].length])
  const n = units.length
  const run = (i, j) => (j > i ? text.slice(units[i][0], units[j - 1][1]) : '')
  const memo = new Map()
  const best = (k, i) => {
    const key = `${k}:${i}`
    if (!memo.has(key)) {
      const lastBox = k === ids.length - 1
      let top = null
      for (let j = lastBox ? n : i; j <= n; j++) {
        const rest = lastBox ? { score: 0, parts: [] } : best(k + 1, j)
        const score = rest.score + (fits(f, ids[k], run(i, j)) ? 1 : 0)
        if (!top || score > top.score) top = { score, parts: [[i, j], ...rest.parts] }
      }
      memo.set(key, top)
    }
    return memo.get(key)
  }
  const values = {}
  const extra = {}
  best(0, 0).parts.forEach(([i, j], k) => {
    const id = ids[k]
    values[id] = run(i, j)
    if (fits(f, id, values[id])) return
    for (let a = i; a < j && !extra[id]; a++) {
      for (let b = j; b > a && !extra[id]; b--) if (fits(f, id, run(a, b))) extra[id] = [run(i, a), run(b, j)].filter(Boolean).join(' ')
    }
  })
  return { values, extra }
}

// the boxes of `template` read back out of `text`, with `head` and `tail` around it -> { values, extra } or null
function readBoxes(f, text, head = '', tail = '') {
  const keep = keptComments(f)
  const template = bare(f.guide.edit.template.replace(SLOT, (_, id) => `\u0001${id}\u0001`), keep)
  const parts = template.split('\u0001') // text, id, text, id, ..., text
  const groups = []
  let source = `^\\s*${literal(bare(head, keep))}\\s*`
  for (let i = 1; i < parts.length; i += 2) {
    if (groups.length && !parts[i - 1].trim()) groups[groups.length - 1].push(parts[i])
    else {
      source += `${literal(parts[i - 1])}\\s*([\\s\\S]*?)\\s*`
      groups.push([parts[i]])
    }
  }
  source += `${literal(parts[parts.length - 1])}\\s*${literal(tail)}\\s*$`
  const m = new RegExp(source).exec(bare(text, keep))
  if (!m) return null
  const values = {}
  const extra = {}
  const left = new Set() // boxes whose broken text still stands there, taken in by a box beside them
  const start = startValues(f)
  const has = (t, part) => ` ${tokens(t).join(' ')} `.includes(` ${tokens(part).join(' ')} `)
  groups.forEach((ids, g) => {
    const held = (m[g + 1] ?? '').trim()
    if (ids.length === 1) return void (values[ids[0]] = held)
    const shared = split(f, ids, held)
    Object.assign(values, shared.values)
    Object.assign(extra, shared.extra)
    const model = ids.map((id) => bare(f.guide.edit.pass[id] ?? start[id], keep)).join(' ')
    for (const id of ids) {
      const old = bare(start[id], keep)
      if (tokens(old).length && !f.guide.edit.fields[id]?.accept(start[id].trim()) && has(held, old) && !has(model, old)) left.add(id)
    }
  })
  return { values, extra, left }
}

const MOVED = 'The file no longer holds the part that has to be fixed. Keep its structure and change only what is wrong.'

// -> { ok, notes: [{ id, ok, note }] | null, values?, error? }. `want` is the model answer; `head` and `tail` stand around the boxes.
export function checkBoxes(f, text, want, head, tail) {
  const said = (t) => tokens(bare(t, keptComments(f))).join(' ')
  if (said(text) === said(want)) return { ok: true, notes: null }
  const read = readBoxes(f, text, head, tail)
  if (!read) return { ok: false, notes: null, error: MOVED }
  const notes = Object.entries(f.guide.edit.fields).map(([id, field]) => {
    const ok = fits(f, id, read.values[id]) && !read.left.has(id)
    return { id, ok, note: !ok && read.extra[id] ? `One part is right, but this does not belong beside it, so take it out: ${read.extra[id]}` : field.note }
  })
  return { ok: notes.every((n) => n.ok), notes, values: read.values }
}

export function checkFailure(f, text) {
  const { head, tail } = frame(f)
  return checkBoxes(f, text, head + render(f.guide.edit.template, f.guide.edit.pass) + tail, head, tail)
}
