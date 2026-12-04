// What a Transform Message script maps: for the first object the script builds, each output field and the payload fields
// its expression reads. The reader is not a DataWeave parser: it follows braces, brackets and strings, which is enough to
// draw the lines the real editor draws between the Input and the Output.
//
//   mappingsOf(script) -> [{ from: 'payload.customer.name', to: 'buyer.name' }]
//
// `to` is the path of the output field (dotted, from the root of the object); `from` is a reference to the payload.

const OPEN = '([{'
const CLOSE = ')]}'

// the text of the script after the header (---)
function bodyOf(script) {
  const m = /^\s*---\s*$/m.exec(script)
  return m ? script.slice(m.index + m[0].length) : script
}

// index of the end of a string that starts at i, or i when there is none
function skipString(s, i) {
  const q = s[i]
  if (q !== '"' && q !== "'" && q !== '`') return i
  let j = i + 1
  while (j < s.length && s[j] !== q) j += s[j] === '\\' ? 2 : 1
  return j
}

// split the inside of an object at the commas of its own level: [{ text, at }]
function entriesOf(s, open) {
  const out = []
  let depth = 0
  let from = open + 1
  for (let i = open + 1; i < s.length; i++) {
    const c = s[i]
    if (c === '"' || c === "'" || c === '`') i = skipString(s, i)
    else if (OPEN.includes(c)) depth++
    else if (CLOSE.includes(c)) {
      if (depth === 0) {
        out.push(s.slice(from, i))
        return { entries: out, end: i }
      }
      depth--
    } else if (c === ',' && depth === 0) {
      out.push(s.slice(from, i))
      from = i + 1
    }
  }
  return { entries: out, end: s.length }
}

// the first ':' of an entry at its own level
function colonOf(s) {
  let depth = 0
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '"' || c === "'" || c === '`') i = skipString(s, i)
    else if (OPEN.includes(c)) depth++
    else if (CLOSE.includes(c)) depth--
    else if (c === ':' && depth === 0) return i
  }
  return -1
}

// the payload references in a piece of script: payload.a.b[0].c
export function refsOf(source) {
  // a string is not a reference, but "$(payload.name)" inside it is
  const text = source.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, (s) => [...s.matchAll(/\$\(([^)]*)\)/g)].map((m) => ` ${m[1]} `).join(''))
  const out = []
  for (const m of text.matchAll(/\bpayload((?:\s*\.\s*[A-Za-z_$][\w$]*|\[\d+\])*)/g)) out.push(`payload${m[1].replace(/\s+/g, '')}`)
  return [...new Set(out)]
}

function walk(text, prefix, out) {
  const open = text.indexOf('{')
  if (open < 0) return
  const { entries } = entriesOf(text, open)
  for (const entry of entries) {
    const at = colonOf(entry)
    if (at < 0) continue
    const key = entry
      .slice(0, at)
      .trim()
      .replace(/^["'`]|["'`]$/g, '')
    if (!/^[\w$@ .-]+$/.test(key)) continue // a dynamic key or a spread: nothing to draw
    const value = entry.slice(at + 1).trim()
    const to = prefix ? `${prefix}.${key}` : key
    if (value.startsWith('{')) walk(value, to, out)
    else for (const from of refsOf(value)) out.push({ from, to })
  }
}

export function mappingsOf(script) {
  const out = []
  const body = bodyOf(String(script ?? '')).trim()
  // only a script that builds an object is drawn
  if (body.startsWith('{')) walk(body, '', out)
  return out
}
