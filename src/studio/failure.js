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
  if (pass[id] !== undefined && tokens(v).join(' ') === tokens(noDoc(bare(pass[id], keptComments(f)))).join(' ')) return true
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

// ---------- the same XML written another way ----------
// Quotes, the order of attributes, doc: attributes, the order of the elements directly in <mule> and of the parameter
// elements of an operation, and a setting written with its default value or left out, mean nothing to Mule.

const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\/[\w:.-]+\s*>|<[A-Za-z](?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+|</g
const OPEN = /^<([A-Za-z][\w:.-]*)([\s\S]*?)(\/?)>$/
const ATTR = /([\w:.-]+)\s*=\s*("[^"]*"|'[^']*')/g
// without the doc: attributes and the namespaces an element declares for itself
const noDoc = (t) => t.replace(/\s(?:doc:\w+|xmlns(?::[\w-]+)?)\s*=\s*(?:"[^"]*"|'[^']*')/g, '')

// double quotes in every start tag
const quoted = (text) =>
  text.replace(TOKEN, (x) => (OPEN.test(x) ? x.replace(ATTR, (all, k, v) => (v.includes('"', 1) && v[0] === "'" ? all : `${k}="${v.slice(1, -1)}"`)) : x))

// -> the root of a tree of { name, attrs, closed, kids } and { text }, or null when the tags do not pair up
function parse(text) {
  const root = { kids: [] }
  const stack = [root]
  for (const [x] of text.matchAll(TOKEN)) {
    const top = stack[stack.length - 1]
    const open = OPEN.exec(x)
    if (open) {
      const el = { name: open[1], attrs: [...open[2].matchAll(ATTR)].map((m) => [m[1], m[2]]), closed: Boolean(open[3]), kids: [] }
      top.kids.push(el)
      if (!el.closed) stack.push(el)
    } else if (x.startsWith('</')) {
      if (x.slice(2, -1).trim() !== top.name) return null
      stack.pop()
    } else top.kids.push({ text: x })
  }
  return stack.length === 1 ? root : null
}

const write = (n) => {
  if (n.text !== undefined) return n.text
  const inner = n.kids.map(write).join('')
  if (!n.name) return inner
  const tag = `<${n.name}${n.attrs.map(([k, v]) => ` ${k}=${v}`).join('')}`
  return n.closed ? `${tag}/>` : `${tag}>${inner}</${n.name}>`
}
const elements = (n) => n.kids.flatMap((k) => (k.name ? [k, ...elements(k)] : []))
const attr = (el, name) => el.attrs?.find(([k]) => k === name)?.[1].slice(1, -1)
const items = (root) => root.kids.find((k) => k.name === 'mule')?.kids.filter((k) => k.name || k.text.trim())

// how much two elements are the same one: the tag, then the name, then the words they share
function alike(a, b) {
  if (a.name !== b.name) return 0
  if (!a.name) return 1
  const one = new Set(tokens(write(a)))
  const two = new Set(tokens(write(b)))
  const shared = [...one].filter((w) => two.has(w)).length
  return 1 + (attr(a, 'name') !== undefined && attr(a, 'name') === attr(b, 'name') ? 2 : 0) + shared / (one.size + two.size - shared)
}

// attribute values that Mule uses when the attribute is not there
const DEFAULTS = {
  'on-error-propagate': { type: 'ANY' },
  'on-error-continue': { type: 'ANY' },
  'batch:job': { blockSize: '100', maxFailedRecords: '0' },
  foreach: { batchSize: '1' },
  'jms:listener': { ackMode: 'AUTO' },
  'file:listener': { watermarkMode: 'DISABLED' },
  'salesforce:create-job-bulk-api-v2': { lineEnding: 'LF', columnDelimiter: 'COMMA' },
  'file:write': { mode: 'OVERWRITE' },
  'ftp:write': { mode: 'OVERWRITE' },
  'sftp:write': { mode: 'OVERWRITE' },
}
// elements of Mule that say nothing when they hold nothing
const EMPTY = new Set(['otherwise', 'batch:on-complete'])
// parameter elements of an operation can stand in any order, and so can a streaming strategy among them
const ANY_ORDER = new Set(['http:request', 'http:response', 'http:error-response'])
// and so can those of a database operation or of a connection (the parameter types, the reconnection)
const ANY_ORDER_TOO = /^db:|[-:]connection$/
const STRATEGY = /^(non-)?repeatable-/

// a default the model writes and the file leaves out, or the other way round, is written as the model has it
function asModel(el, model) {
  for (const [name, value] of Object.entries(DEFAULTS[el.name] ?? {})) {
    const mine = attr(el, name)
    const theirs = attr(model, name)
    if (mine === undefined && theirs === value) el.attrs.push([name, `"${value}"`])
    else if (mine === value && theirs === undefined) el.attrs = el.attrs.filter(([k]) => k !== name)
  }
  const blank = (k) => EMPTY.has(k.name) && !k.kids.some((c) => c.name || c.text.trim())
  if (el.kids.some(blank) && !model.kids.some((k) => EMPTY.has(k.name))) el.kids = el.kids.filter((k) => !blank(k))
}

function ordered(el, model) {
  const held = el.kids.filter((k) => k.name || k.text.trim())
  if (held.some((k) => !k.name) || !(ANY_ORDER.has(el.name) || ANY_ORDER_TOO.test(el.name) || held.some((k) => STRATEGY.test(k.name)))) return
  const names = model.kids.filter((k) => k.name).map((k) => k.name)
  const at = (k) => (names.indexOf(k.name) + 1 || names.length + 1)
  el.kids = [...held].sort((a, b) => at(a) - at(b))
}

// CDATA and escaped characters are two ways to write one value
const ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }
const decode = (t) => t.replace(/&(lt|gt|quot|apos|amp);/g, (_, c) => ENTITIES[c])
const CDATA = /^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/

// the value of an element that holds text only
function content(el) {
  if (!el.kids.length || el.kids.some((k) => k.name)) return null
  const raw = el.kids.map((k) => k.text).join('')
  const cdata = CDATA.exec(raw)
  if (cdata) return { raw, cdata: true, value: cdata[1].trim() }
  return /<!/.test(raw) ? null : { raw, cdata: false, value: decode(raw).trim() }
}

// the text of `el` and its attributes written as the model writes them
function written(el, model, models) {
  el.attrs = el.attrs.map(([k, v]) => {
    const theirs = model.attrs.find(([n]) => n === k)?.[1]
    if (theirs && decode(v.slice(1, -1)) === decode(theirs.slice(1, -1))) return [k, theirs]
    return [k, theirs?.includes('&gt;') ? v : v.replace(/&gt;/g, '>')]
  })
  const mine = content(el)
  if (!mine?.value) return
  const words = new Set(tokens(mine.value))
  const near = (c) => tokens(c.value).filter((w) => words.has(w)).length / (tokens(c.value).length + words.size)
  const like = models.filter((m) => m.name === el.name).map(content).filter((c) => c?.value).sort((a, b) => near(b) - near(a))[0]
  // only taken away, never added: the canvas writes CDATA itself, and some fixes are about putting it there
  if (!like || like.cdata) return
  const plain = mine.value.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  el.kids = [{ text: like.raw.includes('&gt;') ? plain.replace(/>/g, '&gt;') : plain }]
}

// `text` with its attributes, parameter elements and the elements of <mule> in the order, and its values in the form, of `ref`
function align(text, ref) {
  const doc = parse(text)
  const like = parse(ref)
  if (!doc || !like) return text
  const models = elements(like)
  for (const el of elements(doc)) {
    const same = (m) => m.attrs.filter(([k, v]) => attr(el, k) === v.slice(1, -1)).length * 10 + m.attrs.filter(([k]) => attr(el, k) !== undefined).length
    const model = models.filter((m) => m.name === el.name).sort((a, b) => same(b) - same(a))[0]
    if (!model) continue
    asModel(el, model)
    ordered(el, model)
    written(el, model, models)
    const at = (k) => (model.attrs.findIndex(([n]) => n === k) + 1 || model.attrs.length + 1)
    el.attrs.sort((a, b) => at(a[0]) - at(b[0]))
  }
  const mine = items(doc)
  const theirs = items(like)
  if (!mine || !theirs) return write(doc)
  const pairs = mine.flatMap((a, i) => theirs.map((b, j) => [alike(a, b), i, j])).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0])
  const place = new Map()
  const taken = new Set()
  for (const [, i, j] of pairs) {
    if (place.has(i) || taken.has(j)) continue
    place.set(i, j)
    taken.add(j)
  }
  const mule = doc.kids.find((k) => k.name === 'mule')
  mule.kids = mine.map((k, i) => [place.get(i) ?? theirs.length + i, k]).sort((a, b) => a[0] - b[0]).flatMap(([, k]) => [{ text: '\n' }, k])
  return write(doc)
}

// Parts of the starting file that the fix of the page replaces, because a box cannot add beside them. In Studio the
// learner may keep them: [tag, name]. A connector configuration has to stay as it was.
export const KEEPS = {
  'fileshare-listing-slow': [['file:config', 'Orders_Share']],
  'fileshare-quota-full': [['file:config', 'Invoice_Share'], ['flow', 'invoice-exportFlow']],
}

function without(text, list, start) {
  const doc = parse(text)
  const mule = doc?.kids.find((k) => k.name === 'mule')
  const first = parse(start)
  if (!mule || !first) return null
  const words = (el) => tokens(write(el)).join(' ')
  const before = elements(first)
  const kept = (k) => list.some(([tag, name]) => k.name === tag && attr(k, 'name') === name && (tag === 'flow' || before.some((b) => words(b) === words(k))))
  const rest = mule.kids.filter((k) => !kept(k))
  if (rest.length === mule.kids.length) return null
  mule.kids = rest
  return write(doc)
}

// every way to read the learner's file that means the same to Mule
function readings(f, text, want, start) {
  const keep = keptComments(f)
  const clean = (t) => quoted(noDoc(bare(t, keep)))
  let own = clean(text)
  // a comment is never required: when the file no longer holds one with a part in it, that part is not asked for
  for (const c of clean(want).match(COMMENT) ?? []) {
    if (!(own.match(COMMENT) ?? []).some((o) => starts(o, keep))) own = own.replace('</mule>', () => `${c}\n</mule>`)
  }
  const refs = [clean(want), clean(start)]
  const keeps = KEEPS[f.id] ?? []
  // all of them, or the configurations alone while the new flow is not written yet
  const bases = [own, ...[keeps, keeps.filter(([tag]) => tag !== 'flow')].map((list) => list.length && without(own, list, refs[1]))].filter(Boolean)
  return [...new Set(bases.flatMap((t) => [t, ...refs.map((r) => align(t, r))]))]
}

// The texts between fixed parts that stand in this order: `first` at the start of `text`, `last` at its end, each of the
// others at its first place after the one before. One search for each, so a file that does not match is told apart at once
// (one expression with all of them takes minutes to say no).
function heldBetween(text, first, others, last) {
  const open = new RegExp(first, 'y')
  if (!open.exec(text)) return null
  let from = open.lastIndex
  const held = []
  for (const [i, source] of [...others, last].entries()) {
    const next = new RegExp(source, 'g')
    next.lastIndex = from
    const found = next.exec(text)
    if (!found) return null
    held[i] = text.slice(from, found.index)
    from = next.lastIndex
  }
  return held
}

// the boxes of `template` read back out of `text`, with `head` and `tail` around it -> { values, extra } or null
function readBoxes(f, text, head = '', tail = '') {
  const keep = keptComments(f)
  const template = noDoc(bare(f.guide.edit.template.replace(SLOT, (_, id) => `\u0001${id}\u0001`), keep))
  const parts = template.split('\u0001') // text, id, text, id, ..., text
  const groups = []
  const between = [] // the fixed text before each group of boxes
  for (let i = 1; i < parts.length; i += 2) {
    if (groups.length && !parts[i - 1].trim()) groups[groups.length - 1].push(parts[i])
    else {
      between.push(literal(parts[i - 1]))
      groups.push([parts[i]])
    }
  }
  const last = `${literal(parts[parts.length - 1])}\\s*${literal(tail)}\\s*$`
  const held = heldBetween(bare(text, keep), `\\s*${literal(bare(head, keep))}\\s*${between[0] ?? ''}`, between.slice(1), last)
  if (!held) return null
  const values = {}
  const extra = {}
  const left = new Set() // boxes whose broken text still stands there, taken in by a box beside them
  const start = startValues(f)
  const has = (t, part) => ` ${tokens(t).join(' ')} `.includes(` ${tokens(part).join(' ')} `)
  groups.forEach((ids, g) => {
    const mine = (held[g] ?? '').trim()
    if (ids.length === 1) return void (values[ids[0]] = mine)
    const shared = split(f, ids, mine)
    Object.assign(values, shared.values)
    Object.assign(extra, shared.extra)
    const model = ids.map((id) => noDoc(bare(f.guide.edit.pass[id] ?? start[id], keep))).join(' ')
    for (const id of ids) {
      const old = noDoc(bare(start[id], keep))
      if (tokens(old).length && !f.guide.edit.fields[id]?.accept(start[id].trim()) && has(mine, old) && !has(model, old)) left.add(id)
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
  const want = head + render(f.guide.edit.template, f.guide.edit.pass) + tail
  const model = quoted(noDoc(bare(want, keptComments(f))))
  // the first reading that passes, or else the one with the most right
  const score = (r) => (r.notes ? r.notes.filter((n) => n.ok).length : -1)
  let best = null
  for (const t of readings(f, text, want, failureFile(f))) {
    const r = checkBoxes(f, t, model, head, tail)
    if (r.ok) return r
    if (!best || score(r) > score(best)) best = r
  }
  return best
}
