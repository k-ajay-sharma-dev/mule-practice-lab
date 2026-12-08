// What the canvas cannot show is kept with the design and written back when the file is saved. A design read from XML
// (import.js) carries, only where the file says more than the canvas writes:
//   node.verbatim { gen, raw }  a component as it was typed: written back as it was while its settings are unchanged
//   node.joined   { id, size, gens, raw }  the same for one Transform that sets several values (one node for each)
//   item.extra    { attrs, text, kids, sub }  attributes, text and child elements without a field (node, route, flow)
//   owner.kept    [{ slot, raw, after, before, index }]  whole components the canvas does not have (flow, scope, route)
//   owner.handlerAttrs  the attributes of its <error-handler>
//   item.comment  the comments above it
import { parseXml } from './xml-parse.js'

// an element cut out of a file, moved to the left edge; the lines inside CDATA stay as they are
export function dedent(raw, column) {
  let inCdata = false
  return raw
    .replace(/\r/g, '')
    .split('\n')
    .map((line, i) => {
      const cut = i && !inCdata ? line.slice(Math.min(column, line.length - line.trimStart().length)) : line
      const open = line.lastIndexOf('<![CDATA[')
      const close = line.lastIndexOf(']]>')
      if (open >= 0 || close >= 0) inCdata = open > close
      return cut
    })
    .join('\n')
}

export function indent(block, pad) {
  let inCdata = false
  return block
    .split('\n')
    .map((line) => {
      const out = !inCdata && line.trim() ? pad + line : line
      const open = line.lastIndexOf('<![CDATA[')
      const close = line.lastIndexOf(']]>')
      if (open >= 0 || close >= 0) inCdata = open > close
      return out
    })
    .join('\n')
}

export const rawOf = (xml, element) => dedent(xml.slice(element.start, element.end), element.column)

// the attributes of an opening tag as typed: [[name, 'name="value"']]
export function typedAttributes(xml, element) {
  const head = xml.slice(element.start + element.name.length + 1, element.openEnd)
  return [...head.matchAll(/([\w:.-]+)\s*=\s*(?:"[^"]*"|'[^']*')/g)].map((m) => [m[1], m[0].replace(/\r?\n\s*/g, ' ')])
}

const selfClosed = (xml, element) => xml.slice(element.start, element.openEnd).endsWith('/>')
const named = (children, name) => children.filter((c) => c.name === name)

// What `element` of the file `xml` says that `written` (the same element as the canvas writes it) does not.
// Elements in `handled` are read elsewhere. Returns null when nothing is left.
export function extraOf(xml, element, written, handled = new Set()) {
  const extra = {}
  const attrs = typedAttributes(xml, element).filter(([name]) => !(name in written.attrs) && !name.startsWith('xmlns'))
  if (attrs.length) extra.attrs = attrs
  if (element.text && !written.text && !written.children.length && !element.children.length && !handled.has(element)) {
    extra.text = dedent(xml.slice(element.openEnd, xml.lastIndexOf('</', element.end - 1)).trim(), element.column + 2)
  }
  // the same value typed another way (without CDATA, other quotes in a headers object) stays as typed
  if (element.text && written.text && !element.children.length && !written.children.length && !handled.has(element)) {
    const now = written.text.trim()
    const typed = element.text.trim()
    const rows = element.name === 'http:headers' && headerRows(typed)
    if (typed === now || (rows && headersScript(rows) === now)) {
      extra.same = { text: now, inner: dedent(xml.slice(element.openEnd, xml.lastIndexOf('</', element.end - 1)), element.column) }
    }
  }
  const kids = []
  const sub = []
  const seen = {}
  let after = null
  for (const child of element.children) {
    if (handled.has(child)) continue
    const nth = (seen[child.name] = (seen[child.name] ?? -1) + 1)
    const match = named(written.children, child.name)[nth]
    if (!match) {
      const comment = child.comment ? `${child.comment}\n` : ''
      kids.push({ name: child.name, had: named(written.children, child.name).length, raw: comment + rawOf(xml, child), after })
      continue
    }
    after = [child.name, nth]
    const inner = extraOf(xml, child, match, handled)
    if (inner) sub.push({ name: child.name, nth, extra: inner })
  }
  if (kids.length) extra.kids = kids
  if (sub.length) extra.sub = sub
  return Object.keys(extra).length ? extra : null
}

const STRATEGY = /^(non-)?repeatable-/

// puts what extraOf found back into the XML the canvas wrote for one element at `depth`
export function withExtra(xml, extra, depth) {
  if (!extra) return xml
  let element
  try {
    element = parseXml(xml)[0]
  } catch {
    return xml
  }
  const edits = [] // [from, to, text]
  const apply = (e, x, level) => {
    const closed = selfClosed(xml, e)
    const added = (x.attrs ?? []).filter(([name]) => !(name in e.attrs)).map(([, typed]) => ` ${typed}`).join('')
    // a child the canvas now writes itself (or a second streaming strategy) is not added again
    const kids = (x.kids ?? []).filter((k) => named(e.children, k.name).length <= k.had && !(STRATEGY.test(k.name) && e.children.some((c) => STRATEGY.test(c.name))))
    const pad = '  '.repeat(level + 1)
    const text = x.text && !e.text && !e.children.length ? x.text : ''
    if (closed) {
      const inner = text || (kids.length ? `\n${kids.map((k) => indent(k.raw, pad)).join('\n')}\n${'  '.repeat(level)}` : '')
      edits.push([e.openEnd - 2, e.openEnd, inner ? `${added}>${inner}</${e.name}>` : `${added}/>`])
      return
    }
    if (added) edits.push([e.openEnd - 1, e.openEnd - 1, added])
    if (x.same && !e.children.length && e.text.trim() === x.same.text) edits.push([e.openEnd, xml.lastIndexOf('</', e.end - 1), x.same.inner])
    if (text) edits.push([e.openEnd, e.openEnd, text])
    for (const k of kids) {
      const anchor = k.after && named(e.children, k.after[0])[k.after[1]]
      const at = anchor ? anchor.end : e.openEnd
      edits.push([at, at, `\n${indent(k.raw, pad)}`])
    }
    for (const s of x.sub ?? []) {
      const child = named(e.children, s.name)[s.nth]
      if (child) apply(child, s.extra, level + 1)
    }
    // a child that was only in the file, and now has a setting the canvas writes: what else it said goes onto that one
    for (const k of x.kids ?? []) {
      const child = !k.had && !STRATEGY.test(k.name) && named(e.children, k.name)[0]
      if (!child || kids.includes(k)) continue
      const raw = k.raw.slice(k.raw.indexOf(`<${k.name}`))
      const more = extraOf(raw, parseXml(raw)[0], child)
      if (more) apply(child, more, level + 1)
    }
  }
  apply(element, extra, depth)
  // from the end, and edits at one place keep their order
  return edits
    .map((edit, i) => [...edit, i])
    .sort((a, b) => b[0] - a[0] || b[3] - a[3])
    .reduce((out, [from, to, text]) => out.slice(0, from) + text + out.slice(to), xml)
}

// ---------- Headers of the HTTP Listener responses: rows of the table <-> a DataWeave object ----------

export function headersScript(rows) {
  const value = (v) => {
    const t = String(v ?? '').trim()
    const expression = /^#\[([\s\S]*)\]$/.exec(t)
    if (expression) return expression[1].trim()
    return /^(['"])[\s\S]*\1$/.test(t) ? t : JSON.stringify(t)
  }
  const used = rows.filter((r) => String(r.name ?? '').trim())
  return used.length ? `#[{ ${used.map((r) => `${JSON.stringify(r.name.trim())}: ${value(r.value)}`).join(', ')} }]` : ''
}

// -> [{ name, value }], or null when the script is more than a plain object (it then stays as typed)
export function headerRows(script) {
  const m = /^#\[\s*(?:output\s+application\/java\s*---\s*)?\{([\s\S]*)\}\s*\]$/.exec(String(script ?? '').trim())
  if (!m) return null
  const parts = []
  let depth = 0
  let quote = ''
  let current = ''
  for (const c of m[1]) {
    if (quote) quote = c === quote ? '' : quote
    else if (c === '"' || c === "'") quote = c
    else if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth--
    else if (c === ',' && !depth) {
      parts.push(current)
      current = ''
      continue
    }
    current += c
  }
  if (current.trim()) parts.push(current)
  const rows = parts.map((p) => /^\s*(?:"([^"]+)"|'([^']+)'|([\w.]+))\s*:\s*([\s\S]*?)\s*$/.exec(p))
  if (!rows.every(Boolean)) return null
  return rows.map((r) => {
    const literal = /^"([^"\\]*)"$/.exec(r[4])
    return { name: r[1] ?? r[2] ?? r[3], value: literal ? literal[1] : `#[${r[4]}]` }
  })
}
