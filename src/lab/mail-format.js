// Turns the plain text of a lab mail into blocks a reader can scan: the greeting and the sign off stay as paragraphs, a
// paragraph of three or more sentences becomes a section with its first sentence as the title and one bullet per
// sentence, and a sentence that lists three or more values after a colon gets them as sub bullets. Lines that start
// with "- " are a list already. Nothing is rewritten: every word of the mail is kept, in its order.

const ABBREV = /(?:\b(?:e\.g|i\.e|etc|vs|approx|no|Mr|Ms|Dr|St))\.$/i

// split a paragraph into sentences at ". ", "? " or "! ", never inside brackets or after a short form such as e.g.
export function sentences(text) {
  const out = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '(' || c === '[') depth++
    else if ((c === ')' || c === ']') && depth > 0) depth--
    else if (depth === 0 && /[.!?]/.test(c) && /\s/.test(text[i + 1] ?? '') ) {
      const piece = text.slice(start, i + 1).trim()
      // "1." on its own is the number of a step, not a sentence
      if (ABBREV.test(piece) || /^\d{1,2}\.$/.test(piece)) continue
      out.push(piece)
      start = i + 1
    }
  }
  const rest = text.slice(start).trim()
  if (rest) out.push(rest)
  return out
}

// split at commas outside brackets
function commaParts(text) {
  const parts = []
  let quoted = false
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') quoted = !quoted
    else if (c === '(' || c === '[') depth++
    else if ((c === ')' || c === ']') && depth > 0) depth--
    else if (c === ',' && depth === 0 && !quoted) {
      parts.push(text.slice(start, i).trim())
      start = i + 1
    }
  }
  parts.push(text.slice(start).trim())
  return parts.filter(Boolean)
}

// "Bayside Foods sends purchase orders as X12 850 over AS2: ISA qualifier 01, ISA ID 987654321, ..." gives the lead
// and the values. A sentence with fewer than three values stays one line.
export function listOf(sentence) {
  let depth = 0
  let quoted = false
  for (let i = 0; i < sentence.length; i++) {
    const c = sentence[i]
    if (c === '"') quoted = !quoted
    else if (c === '(' || c === '[') depth++
    else if ((c === ')' || c === ']') && depth > 0) depth--
    // a colon that starts a list, not one inside a time (08:30), a URL (https://) or a key such as mail:read
    else if (c === ':' && depth === 0 && !quoted && sentence[i + 1] === ' ') {
      const items = commaParts(sentence.slice(i + 1).replace(/\.$/, ''))
      if (items.length < 3) return null
      const last = items.length - 1
      items[last] = items[last].replace(/^and /, '')
      return { lead: sentence.slice(0, i + 1), items }
    }
  }
  return null
}

const item = (text) => {
  const list = listOf(text)
  return list ? { text: list.lead, sub: list.items } : { text }
}

const NUMBERED = /^\d+(?: (?:and|to) \d+)?\. /
// a paragraph that opens with a short label, "Database: the DBA made ..." or "Test plan: ...", is a section of that name
const LABEL = /^([A-Z][A-Za-z0-9 ]{0,30}?): (?=\S)/
const GREETING = /^(?:hello|hi|good (?:morning|afternoon|evening)|dear|thanks|thank you|team|welcome)\b/i
const noStop = (t) => t.replace(/[.:]$/, '')

// one paragraph of prose: a heading and one bullet per sentence once it says three or more things
function prose(p, edge) {
  const label = p.match(LABEL)
  if (label && label[1].split(' ').length <= 4) {
    const rest = sentences(p.slice(label[0].length))
    // the text after the label starts a sentence of its own
    rest[0] = rest[0].charAt(0).toUpperCase() + rest[0].slice(1)
    return [{ type: 'section', title: label[1], items: rest.map(item) }]
  }
  const said = sentences(p)
  if (said.length === 1) {
    const one = listOf(said[0])
    return [one ? { type: 'section', title: null, items: [{ text: one.lead, sub: one.items }] } : { type: 'p', text: p }]
  }
  // the greeting stays a line of its own, and the paragraph it opens is read as bullets once it says three things
  if (edge) {
    if (said.length < 3) return [{ type: 'p', text: p }]
    const greet = GREETING.test(said[0]) && said[0].length <= 40 ? [{ type: 'p', text: said[0] }] : []
    return [...greet, { type: 'section', title: null, items: said.slice(greet.length).map(item) }]
  }
  if (said.length === 2) return p.length > 160 ? [{ type: 'section', title: null, items: said.map(item) }] : [{ type: 'p', text: p }]
  const [first, ...rest] = said
  return first.length <= 110 && !listOf(first) ? [{ type: 'section', title: noStop(first), items: rest.map(item) }] : [{ type: 'section', title: null, items: said.map(item) }]
}

// A mail saved as one line, with its steps written inline ("... this week. 1. Pelican ... 2. Northwind ..."), gets a
// paragraph per step and its sign off ("Lena Dorsey, integration lead") on a line of its own, as it was written.
function unfold(text) {
  if (/\n/.test(text) || !/[.!?:] 1\. \S/.test(text) || !/[.!?] 2\. \S/.test(text)) return text
  // the steps go 1, 2, 3 in order, so a number in the text ("version 2. ") is not taken for one
  let out = text
  for (let n = 1; ; n++) {
    const next = out.replace(new RegExp(`([.!?:]) ${n}\\. (?=\\S)`), `$1\n\n${n}. `)
    if (next === out) break
    out = next
  }
  return out.replace(/([.!?]) ([A-Z][a-z]+ [A-Z][a-z]+, [a-z][a-z ]+)$/, '$1\n\n$2')
}

export function formatMail(body) {
  const paras = unfold(String(body ?? '').trim())
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
  const blocks = []
  paras.forEach((p, i) => {
    const lines = p.split('\n').map((l) => l.trim())
    // a numbered plan written one step a paragraph is one numbered list
    if (lines.length === 1 && NUMBERED.test(p)) {
      const prev = blocks.at(-1)
      const step = { n: p.match(NUMBERED)[0].slice(0, -2), ...item(p.replace(NUMBERED, '')) }
      if (prev?.type === 'steps') prev.items.push(step)
      else blocks.push({ type: 'steps', items: [step] })
      return
    }
    // a list written as lines that start with "- "
    if (lines.length > 1 && lines.slice(1).every((l) => /^[-•] /.test(l))) {
      blocks.push({ type: 'section', title: /^[-•] /.test(lines[0]) ? null : noStop(lines[0]), items: lines.filter((l) => /^[-•] /.test(l)).map((l) => item(l.slice(2))) })
      return
    }
    if (lines.length > 1) {
      blocks.push({ type: 'lines', lines })
      return
    }
    // the sign off (a name, "Thanks, Lena") stays as written
    if (i === paras.length - 1 && sentences(p).length < 3) {
      blocks.push({ type: 'p', text: p })
      return
    }
    blocks.push(...prose(p, i === 0))
  })
  return blocks
}

// The values a reader types somewhere: mail addresses, URLs, host and file names, a domain ending such as .uat, keys
// with an underscore, and hyphenated names such as an app (loyalty-crm-sys-api) or a password (Rfc-Brightmart-2611).
// Hyphenated English words (end-to-end, read-only) stay text. They show as code.
const PLAIN = new Set(['built-in', 'read-only', 'write-only', 'sign-up', 'sign-in', 'log-in', 'follow-up', 'set-up', 'long-running', 'real-time', 'one-way', 'two-way', 're-run', 're-send', 'e-mail', 'day-to-day', 'end-to-end', 'point-to-point', 'up-to-date', 'step-by-step', 'well-known', 'so-called', 'on-call', 'on-premises', 'non-production', 'self-managed', 'self-hosted', 'client-side', 'server-side', 'third-party', 'high-priority', 'low-priority', 'api-led', 'back-end', 'front-end', 'go-live', 'cut-over', 'half-day', 'full-time', 'part-time', 'year-end', 'month-end', 'day-one', 'non-zero', 'at-least-once', 'exactly-once', 'at-most-once', 'first-in', 'pre-production', 'opt-in', 'opt-out', 'check-in', 'check-out', 'click-and-collect', 'hand-off', 'roll-back', 'drop-down', 'make-up', 'look-up', 'pick-up', 'pick-ups', 'clean-up', 'x12', 'b2b'])
const TOKEN = /(https?:\/\/[^\s,;()]*[^\s,;().:]|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<=\s|\()\.[a-z]{2,4}\b(?=[\s,).;]|$)|\b[\w-]+(?:\.[\w-]+)+\b|\b\w*_\w+\b|\b[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+\b)/g
function isCode(t) {
  // a number such as 1.5 or a version such as 2.4.0 reads as text
  if (/^\d+(\.\d+)+$/.test(t)) return false
  if (/-/.test(t) && !/[@./_:]/.test(t)) {
    if (/\d/.test(t)) return true
    if (PLAIN.has(t.toLowerCase())) return false
    // a capitalised English pair such as Follow-up reads as text; names are lower case or carry a digit
    return t === t.toLowerCase()
  }
  return true
}
export function tokens(text) {
  const out = []
  let last = 0
  for (const m of text.matchAll(TOKEN)) {
    const t = m[0]
    if (!isCode(t)) continue
    if (m.index > last) out.push(text.slice(last, m.index))
    out.push({ code: t })
    last = m.index + t.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}
