// Pure helpers for the XML text of a Mule configuration file: find the global elements (with their place in the text),
// insert, replace and delete one, declare a namespace on <mule>, and cut XML into coloured tokens for the editor.
// Nothing here touches React, so a node script can test it.
import { dedent } from '../../flow/keep.js'
import { parseXml } from '../../flow/xml-parse.js'

const BASE = 'http://www.mulesoft.org/schema/mule'
const ns = (name, xsd = `mule-${name}.xsd`) => ({ uri: `${BASE}/${name}`, loc: `${BASE}/${name}/current/${xsd}` })

export const NAMESPACES = {
  doc: { uri: `${BASE}/documentation`, loc: null },
  http: ns('http'),
  db: ns('db'),
  file: ns('file'),
  sftp: ns('sftp'),
  vm: ns('vm'),
  jms: ns('jms'),
  email: ns('email'),
  'secure-properties': ns('secure-properties'),
}
const CORE = { uri: `${BASE}/core`, loc: `${BASE}/core/current/mule.xsd` }
const XSI = 'http://www.w3.org/2001/XMLSchema-instance'

// ---------------------------------------------------------------- scanning

// The children of <mule> with their offsets: { name, start, end } where text.slice(start, end) is the whole element.
// Also { mule: { openStart, openEnd, closeStart } } so callers can edit the root tag.
export function scanTop(text) {
  const items = []
  const mule = { openStart: -1, openEnd: -1, closeStart: -1 }
  let depth = 0
  let startAt = -1
  let startName = ''
  let i = 0
  while (i < text.length) {
    const lt = text.indexOf('<', i)
    if (lt < 0) break
    const skip = text.startsWith('<!--', lt) ? '-->' : text.startsWith('<![CDATA[', lt) ? ']]>' : text.startsWith('<?', lt) ? '?>' : text.startsWith('<!', lt) ? '>' : null
    if (skip) {
      const e = text.indexOf(skip, lt + 2)
      if (e < 0) break
      i = e + skip.length
      continue
    }
    if (text[lt + 1] === '/') {
      const e = text.indexOf('>', lt)
      if (e < 0) break
      depth--
      if (depth === 1 && startAt >= 0) {
        items.push({ name: startName, start: startAt, end: e + 1 })
        startAt = -1
      } else if (depth === 0) mule.closeStart = lt
      i = e + 1
      continue
    }
    let j = lt + 1
    let q = null
    while (j < text.length) {
      const c = text[j]
      if (q) {
        if (c === q) q = null
      } else if (c === '"' || c === "'") q = c
      else if (c === '>') break
      j++
    }
    if (j >= text.length) break
    const self = text[j - 1] === '/'
    const name = /^<([\w:.-]+)/.exec(text.slice(lt, lt + 200))?.[1] ?? ''
    if (depth === 0 && mule.openStart < 0) {
      mule.openStart = lt
      mule.openEnd = j + 1
      if (!self) depth = 1
    } else if (depth === 1) {
      if (self) items.push({ name, start: lt, end: j + 1 })
      else {
        startAt = lt
        startName = name
        depth = 2
      }
    } else if (!self) depth++
    i = j + 1
  }
  return { items, mule }
}

const isFlow = (name) => name === 'flow' || name === 'sub-flow'

// The global elements of a file: { name (tag), start, end, el (parsed element or null), key (name/file/id), description }.
export function globalsOf(text) {
  const { items } = scanTop(text)
  return items
    .filter((it) => !isFlow(it.name))
    .map((it) => {
      let el = null
      try {
        el = parseXml(text.slice(it.start, it.end))[0] ?? null
      } catch {
        el = null
      }
      const a = el?.attrs ?? {}
      return { ...it, el, key: a.name ?? a.file ?? a.id ?? '', description: a['doc:description'] ?? '' }
    })
}

// ---------------------------------------------------------------- namespaces

const hasAttr = (tag, name) => new RegExp(`[\\s]${name.replace(/[:.-]/g, '\\$&')}\\s*=`).test(tag)
const addAttr = (tag, attr) => tag.replace(/\s*(\/?>)$/, `\n       ${attr}$1`)

// Declare the prefixes on <mule>: xmlns:p and the pair in xsi:schemaLocation. Returns the new text.
export function ensureNamespaces(text, prefixes) {
  const { mule } = scanTop(text)
  if (mule.openStart < 0) return text
  let tag = text.slice(mule.openStart, mule.openEnd)
  const needed = [...new Set(prefixes)].filter((p) => NAMESPACES[p])
  if (!needed.length) return text
  if (!hasAttr(tag, 'xmlns:xsi')) tag = addAttr(tag, `xmlns:xsi="${XSI}"`)
  for (const p of needed) if (!hasAttr(tag, `xmlns:${p}`)) tag = addAttr(tag, `xmlns:${p}="${NAMESPACES[p].uri}"`)
  const pairs = [[CORE.uri, CORE.loc], ...needed.filter((p) => NAMESPACES[p].loc).map((p) => [NAMESPACES[p].uri, NAMESPACES[p].loc])]
  const found = /xsi:schemaLocation\s*=\s*"([^"]*)"/.exec(tag)
  if (!found) tag = addAttr(tag, `xsi:schemaLocation="${pairs.map((p) => p.join(' ')).join('\n        ')}"`)
  else {
    let value = found[1]
    const tokens = value.split(/\s+/)
    for (const [uri, loc] of pairs) if (!tokens.includes(uri)) value = `${value.trimEnd()}\n        ${uri} ${loc}`
    if (value !== found[1]) tag = tag.replace(found[0], () => `xsi:schemaLocation="${value}"`)
  }
  return text.slice(0, mule.openStart) + tag + text.slice(mule.openEnd)
}

// ---------------------------------------------------------------- edit the text

const lineStart = (text, at) => text.lastIndexOf('\n', at - 1) + 1
const indentOf = (text, at) => /^[ \t]*/.exec(text.slice(lineStart(text, at), at))[0]
const onlySpaceBefore = (text, at) => /^[ \t]*$/.test(text.slice(lineStart(text, at), at))
const indentLines = (xml, pad) => xml.split('\n').map((l) => (l ? pad + l : l)).join('\n')

// Put a new global element before the first flow (or before </mule>). prefixes are the namespaces it needs.
export function insertGlobal(text, xml, prefixes = []) {
  const withNs = ensureNamespaces(text, ['doc', ...prefixes])
  let base = withNs
  let { items, mule } = scanTop(base)
  if (mule.openStart < 0) throw new Error('The file has no <mule> root element.')
  if (mule.closeStart < 0) {
    if (!/\/\s*>$/.test(base.slice(mule.openStart, mule.openEnd))) throw new Error('The file has no <mule> root element.')
    base = base.slice(0, mule.openEnd - 2).replace(/[ \t]+$/, '') + '>\n</mule>' + base.slice(mule.openEnd)
    ;({ items, mule } = scanTop(base))
  }
  const firstFlow = items.find((it) => isFlow(it.name))
  const pad = firstFlow ? indentOf(base, firstFlow.start) : '    '
  const at = firstFlow ? firstFlow.start : mule.closeStart
  const insertAt = onlySpaceBefore(base, at) ? lineStart(base, at) : at
  const block = indentLines(xml, pad) + '\n'
  const lead = onlySpaceBefore(base, at) ? '' : '\n'
  const gap = firstFlow ? '\n' : ''
  return base.slice(0, insertAt) + lead + block + gap + base.slice(insertAt)
}

// Replace the global element number index (in the order of globalsOf) with new XML.
export function replaceGlobal(text, index, xml, prefixes = []) {
  const withNs = ensureNamespaces(text, ['doc', ...prefixes])
  const target = globalsOf(withNs)[index]
  if (!target) throw new Error('That global element is not in the file any more.')
  const pad = indentOf(withNs, target.start)
  const body = indentLines(xml, pad).slice(onlySpaceBefore(withNs, target.start) ? pad.length : 0)
  return withNs.slice(0, target.start) + body + withNs.slice(target.end)
}

// Remove the global element number index, with its line.
export function deleteGlobal(text, index) {
  const target = globalsOf(text)[index]
  if (!target) return text
  let start = target.start
  let end = target.end
  if (onlySpaceBefore(text, start)) {
    const rest = /^[ \t]*\r?\n?/.exec(text.slice(end))[0]
    start = lineStart(text, start)
    end += rest.length
  }
  return text.slice(0, start) + text.slice(end)
}

// The XML text of one global element, as it stands in the file.
export const sliceOf = (text, index) => {
  const t = globalsOf(text)[index]
  return t ? text.slice(t.start, t.end) : ''
}

// the same moved to the left edge, as replaceGlobal takes it
export const rawGlobal = (text, index) => {
  const t = globalsOf(text)[index]
  return t ? dedent(text.slice(t.start, t.end), t.start - lineStart(text, t.start)) : ''
}

// ---------------------------------------------------------------- caret

export function caretPosition(text, offset) {
  const before = text.slice(0, offset)
  const line = before.split('\n').length
  return { line, col: offset - (before.lastIndexOf('\n') + 1) + 1 }
}

// ---------------------------------------------------------------- colouring

// [[kind, text], ...] where kind is text, tag, attr, value, punct, comment, cdata or pi. The texts join back to the input.
export function tokenizeXml(text) {
  const out = []
  const push = (k, s) => {
    if (s) out.push([k, s])
  }
  const TAG_PART = /(\s+)|([\w:.-]+)|(=)|("[^"]*"|'[^']*')|(\/?>)|([\s\S])/g
  let i = 0
  while (i < text.length) {
    const lt = text.indexOf('<', i)
    if (lt < 0) {
      push('text', text.slice(i))
      break
    }
    push('text', text.slice(i, lt))
    const raw = text.startsWith('<!--', lt)
      ? ['comment', '-->']
      : text.startsWith('<![CDATA[', lt)
        ? ['cdata', ']]>']
        : text.startsWith('<?', lt)
          ? ['pi', '?>']
          : text.startsWith('<!', lt)
            ? ['pi', '>']
            : null
    if (raw) {
      const e = text.indexOf(raw[1], lt + 2)
      const end = e < 0 ? text.length : e + raw[1].length
      push(raw[0], text.slice(lt, end))
      i = end
      continue
    }
    let j = lt + 1
    let q = null
    while (j < text.length) {
      const c = text[j]
      if (q) {
        if (c === q) q = null
      } else if (c === '"' || c === "'") q = c
      else if (c === '>') break
      j++
    }
    const end = Math.min(j + 1, text.length)
    const head = /^<\/?/.exec(text.slice(lt, end))[0]
    push('punct', head)
    const nameEnd = lt + head.length + (/^[\w:.-]*/.exec(text.slice(lt + head.length, end))?.[0].length ?? 0)
    push('tag', text.slice(lt + head.length, nameEnd))
    for (const m of text.slice(nameEnd, end).matchAll(TAG_PART)) {
      if (m[1]) push('text', m[1])
      else if (m[2]) push('attr', m[2])
      else if (m[3]) push('punct', m[3])
      else if (m[4]) push('value', m[4])
      else if (m[5]) push('punct', m[5])
      else push('text', m[6])
    }
    i = end
  }
  return out
}
