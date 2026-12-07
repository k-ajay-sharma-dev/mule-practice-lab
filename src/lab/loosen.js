// The checks are written the way the model answer is written. Valid XML can differ from it: attributes in another order,
// single quotes, a doc:name or doc:id on an element, <x></x> for <x/>. loosen() rewrites a pattern so that all of these pass.
const ATTR_AT = /^( |\\s\+|\\s\*|\[\^>\]\*\??)?([A-Za-z][\w:-]*)(=|\\s\*=\\s\*)/

// the rest of a tag up to its ">": quoted values are read whole, so there is one way to match and a failing line stays
// fast (\x22 and \x27 are the two quotes)
const REST = String.raw`(?:\x22[^\x22<]*\x22|\x27[^\x27<]*\x27|[^<>\x22\x27])*`

// the quoted value at the start of s, up to its closing quote: [value, length with the quotes], or null when it stays open
function valueAt(s) {
  if (s[0] !== '"') return null
  let depth = 0
  let inClass = false
  for (let i = 1; i < s.length && depth >= 0; i++) {
    const c = s[i]
    if (c === '\\') i++
    else if (inClass) inClass = c !== ']'
    // an attribute value holds no bare < or |: the pattern left it open, and the quote found later belongs elsewhere
    else if (!depth && (c === '<' || c === '|')) return null
    else if (c === '[') inClass = true
    else if (c === '(') depth++
    else if (c === ')') depth--
    // a quote right after name= opens the next attribute, it does not close this value
    else if (c === '"' && !depth) return /[\w-](=|\\s\*=\\s\*)$/.test(s.slice(1, i)) ? null : [s.slice(1, i), i + 1]
  }
  return null
}

// the attributes written one after the other at the start of s, as lookaheads: [pattern, how many, length read]
function attributesAt(s) {
  let out = ''
  let n = 0
  let at = 0
  for (let m; (m = ATTR_AT.exec(s.slice(at))) && (n || m[1] !== undefined);) {
    n++
    at += m[0].length
    const v = valueAt(s.slice(at))
    const named = `[^<]*?\\s${m[2]}\\s*=\\s*`
    // a value the pattern does not close is read from its place in the tag
    if (!v) {
      out += named
      break
    }
    out += `(?=${named}"${v[0]}")`
    at += v[1]
  }
  return [out, n, at]
}

export function loosen(pattern) {
  let s = pattern
    .replace(/(^|\?:)cron expression=/g, '$1<cron expression=')
    // the opening tag of a flow as flowHas() writes it
    .replace(/<\(\?:sub-\)\?flow\\s\+name="((?:\\.|[^"\\])*)"/g, (_, name) => `<(?:sub-)?flow(?![\\w.-])(?=[^<]*?\\sname\\s*=\\s*"${name}")${REST}>`)
  let out = ''
  while (s) {
    const tag = /^<([A-Za-z][\w:.-]*)/.exec(s)
    // two or more attributes written without their element
    const bare = !tag && /^[A-Za-z][\w-]*="/.test(s) && !/[\w:<-]$/.test(out)
    const [looks, n, len] = tag ? attributesAt(s.slice(tag[0].length)) : bare ? attributesAt(` ${s}`) : ['', 0, 0]
    if (tag ? n : n > 1) {
      s = s.slice(tag ? tag[0].length + len : len - 1)
      out += (tag ? `${tag[0]}(?![\\w.-])` : '<[\\w:.-]+') + looks
      // what follows is the end of the tag: read over its attributes to reach it
      if (/^( ?\/?>| <|\\s\*\/?>)/.test(s)) out += REST
    } else {
      out += s[0]
      s = s.slice(1)
    }
  }
  // escapes and character classes are read whole, so nothing is changed inside them
  return out.replace(/(<[A-Za-z][\w:.-]*)\[\^>\]\*>/g, (_, tagName) => `${tagName}${REST}>`).replace(/\\.|\[(?:\\.|[^\]\\])*\]|<[A-Za-z][\w:.-]*>|\/>|["']/g, (m) => {
    // an element the pattern writes without attributes may have a doc:name
    if (m.length > 2 && m[0] === '<') return `${m.slice(0, -1)}(?![\\w.-])${REST}>`
    if (m === '"' || m === "'") return `["']` // either quote, in XML and in DataWeave
    if (m === '/>') return '(?:/>|>\\s*</[\\w:.-]+>)' // a self-closed element may be written with a closing tag
    if (m === '[^>]') return '[^<]' // another attribute may hold a ">"
    return m === '[^"]' ? '[^"<]' : m
  })
}

// the checks of a task with their patterns loosened
export const loosened = (checks) => checks.map((c) => ({ ...c, ...(c.has && { has: loosen(c.has) }), ...(c.not && { not: loosen(c.not) }) }))
