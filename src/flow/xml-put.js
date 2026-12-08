// One value of a Mule element, found by where it stands. `at` is
//   '@maxRetries'                          an attribute of the element itself
//   'db:pooling-profile@maxPoolSize'       an attribute of a child element (the path can be longer: 'a/b@attr')
//   'db:sql'                               the text of a child element
// The Properties view and the global element forms read and write their settings with these two functions, so the rest of
// the XML stays as it was typed.
import { parseXml } from './xml-parse.js'

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const empty = (v) => v === undefined || v === null || String(v) === ''

const split = (at) => {
  const [path, attr] = at.split('@')
  return { path: path.split('/').filter(Boolean), attr }
}

// `element` as parseXml gives it -> the value, or '' when it is not there
export function readAt(element, at) {
  const { path, attr } = split(at)
  const found = path.reduce((e, name) => e?.children.find((c) => c.name === name), element)
  return (attr ? found?.attrs[attr] : found?.text) ?? ''
}

const selfClosed = (xml, e) => xml.slice(e.start, e.openEnd).endsWith('/>')
const indentAt = (xml, at) => /^[ \t]*/.exec(xml.slice(xml.lastIndexOf('\n', at - 1) + 1))[0]
const atPath = (xml, path) => path.reduce((e, name) => e?.children.find((c) => c.name === name), parseXml(xml)[0])

// the content between the tags of `e` is replaced, or `child` is added as its last child
function inside(xml, e, content) {
  if (selfClosed(xml, e)) return `${xml.slice(0, e.openEnd - 2).trimEnd()}>${content}</${e.name}>${xml.slice(e.end)}`
  return xml.slice(0, e.openEnd) + content + xml.slice(xml.lastIndexOf('</', e.end - 1))
}
function append(xml, e, child) {
  const pad = indentAt(xml, e.start)
  if (selfClosed(xml, e)) return inside(xml, e, `\n${pad}  ${child}\n${pad}`)
  const close = xml.lastIndexOf('</', e.end - 1)
  const body = xml.slice(e.openEnd, close).trimEnd()
  return `${xml.slice(0, e.openEnd)}${body}\n${pad}  ${child}\n${pad}${xml.slice(close)}`
}

// an element that has nothing left to say, with its line
function drop(xml, e) {
  const line = xml.lastIndexOf('\n', e.start - 1) + 1
  const from = xml.slice(line, e.start).trim() ? e.start : Math.max(line - 1, 0)
  return xml.slice(0, from) + xml.slice(e.end)
}

// `xml` is the text of one element. An empty value takes the attribute or the text away, and with it a child element that
// then holds nothing. Missing child elements are made. `cdata` writes a text as CDATA (SQL, DataWeave).
export function putAt(xml, at, value, { cdata = false } = {}) {
  const { path, attr } = split(at)
  for (let i = 0; i < path.length; i++) {
    if (atPath(xml, path.slice(0, i + 1))) continue
    if (empty(value)) return xml
    const parent = atPath(xml, path.slice(0, i))
    // the schema has the reconnection of a connection before its other elements, such as a pooling profile
    const first = path[i] === 'reconnection' && !selfClosed(xml, parent)
    xml = first ? `${xml.slice(0, parent.openEnd)}\n${indentAt(xml, parent.start)}  <${path[i]}/>${xml.slice(parent.openEnd)}` : append(xml, parent, `<${path[i]}/>`)
  }
  const e = atPath(xml, path)
  if (!attr) {
    if (empty(value)) return path.length && !Object.keys(e.attrs).length && !e.children.length ? drop(xml, e) : e.text ? inside(xml, e, '') : xml
    return inside(xml, e, cdata ? `<![CDATA[${value}]]>` : esc(value))
  }
  const head = xml.slice(e.start, e.openEnd)
  const typed = new RegExp(`\\s+${attr.replace(/[.-]/g, '\\$&')}\\s*=\\s*(?:"[^"]*"|'[^']*')`)
  const had = typed.test(head)
  if (empty(value) && !had) return xml
  const next = empty(value)
    ? head.replace(typed, '')
    : had
      ? head.replace(typed, (all) => `${all.slice(0, all.indexOf(attr))}${attr}="${esc(value)}"`)
      : head.replace(/\s*(\/?>)$/, (all, close) => ` ${attr}="${esc(value)}"${close}`)
  const out = xml.slice(0, e.start) + next + xml.slice(e.openEnd)
  if (!empty(value) || !path.length) return out
  const left = atPath(out, path)
  return left && !Object.keys(left.attrs).length && !left.children.length && !left.text ? drop(out, left) : out
}
