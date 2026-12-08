// The canvas writes a file from its design (toXml), and the design holds flows only. A real Mule file also holds global
// elements: connector configs, configuration-properties, a global error-handler, <configuration defaultErrorHandler-ref>.
// When the canvas rewrites a file, those elements of the old text are put back, so editing a flow never wipes them.
import { dedent, indent } from './keep.js'

// the direct children of <mule> in the text: [{ name, id, raw, start, comment }] (id is the name attribute, '' when it has none)
export function topLevelElements(text) {
  const open = /<mule(?=[\s>])[^>]*>/.exec(text)
  if (!open) return []
  const out = []
  let comments = []
  let i = open.index + open[0].length
  const end = text.lastIndexOf('</mule>')
  const limit = end < 0 ? text.length : end
  while (i < limit) {
    const lt = text.indexOf('<', i)
    if (lt < 0 || lt >= limit) break
    if (text.startsWith('<!--', lt)) {
      i = text.indexOf('-->', lt) + 3
      if (i < 3) break
      comments.push(text.slice(lt, i).replace(/\r/g, ''))
      continue
    }
    if (text.startsWith('<?', lt)) {
      i = text.indexOf('?>', lt) + 2
      continue
    }
    const head = /^<([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*)>/.exec(text.slice(lt))
    if (!head) break
    const name = head[1]
    const selfClosing = head[2].trimEnd().endsWith('/')
    let stop = lt + head[0].length
    if (!selfClosing) {
      // walk to the matching close tag, counting nested tags of the same name, skipping comments and CDATA
      let depth = 1
      const re = new RegExp(`<!--[\\s\\S]*?-->|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|<(/?)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>`, 'g')
      re.lastIndex = stop
      let m
      while (depth > 0 && (m = re.exec(text))) {
        if (m[0].startsWith('<!')) continue
        if (m[1]) depth -= 1
        else if (!m[2].trimEnd().endsWith('/')) depth += 1
        stop = m.index + m[0].length
      }
    }
    const id = /\sname\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(head[2])
    out.push({ name, id: id?.[1] ?? id?.[2] ?? '', raw: text.slice(lt, stop), start: lt, comment: comments.join('\n') })
    comments = []
    i = stop
  }
  return out
}

const ROOT = /<mule(?=[\s>])[^>]*>/
// the attributes of <mule>: the namespaces and the schema locations
const rootAttributes = (text) => [...(/<mule(?=[\s>])([^>]*)>/.exec(text)?.[1] ?? '').matchAll(/\s([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], m[2] ?? m[3]])
const onCanvas = (e) => e.name === 'flow' || e.name === 'sub-flow' || e.name === 'error-handler'
const same = (a, b) => a.name === b.name && a.id === b.id && (a.id || a.raw === b.raw)

// an element of the file, moved to the left edge
const block = (text, e) => dedent(e.raw, e.start - (text.lastIndexOf('\n', e.start) + 1))

// the config of the file, with the settings the canvas holds (the API of APIkit, the group of a Kafka consumer)
function withSettings(raw, generated) {
  const head = /^<[\w:.-]+(?:[^>"']|"[^"]*"|'[^']*')*>/
  let tag = head.exec(raw)[0]
  for (const [, name, value] of head.exec(generated)[0].matchAll(/\s([\w:.-]+)="([^"]*)"/g)) {
    if (name === 'name') continue
    const typed = new RegExp(`(\\s${name}\\s*=\\s*)("[^"]*"|'[^']*')`)
    if (typed.test(tag)) tag = tag.replace(typed, (all, before, old) => (old.slice(1, -1) === value ? all : `${before}"${value}"`))
    else tag = tag.replace(/\s*\/?>$/, (close) => ` ${name}="${value}"${close}`)
  }
  return tag + raw.slice(head.exec(raw)[0].length)
}

// `next` is the text the canvas wrote, `previous` the text of the file before, `others` the other Mule files of the
// project. The global elements of `previous` (everything but flows, sub-flows and global error handlers, which the
// canvas decides about) stay as they were typed, with the namespaces they use. A config the canvas would generate is
// left out when the project already has it, or the file already pointed at it without declaring it.
export function keepGlobals(next, previous, others = []) {
  if (!previous || !ROOT.test(next) || !ROOT.test(previous)) return next
  const old = topLevelElements(previous)
  const kept = old.filter((e) => !onCanvas(e))
  const have = topLevelElements(next)
  const elsewhere = others.flatMap((text) => topLevelElements(text))
  let out = next
  for (const e of [...have].reverse()) {
    if (onCanvas(e) || !e.id) continue
    const mine = kept.find((k) => same(k, e))
    const drop = !mine && (elsewhere.some((o) => o.name === e.name && o.id === e.id) || new RegExp(`\\sconfig-ref\\s*=\\s*["']${e.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`).test(previous))
    if (!mine && !drop) continue
    const text = mine ? indent((mine.comment ? `${mine.comment}\n` : '') + withSettings(block(previous, mine), e.raw), '  ').trimStart() : ''
    const lineStart = out.lastIndexOf('\n', e.start) + 1
    const after = out.slice(e.start + e.raw.length)
    out = text ? out.slice(0, e.start) + text + after : out.slice(0, lineStart) + after.replace(/^\n+/, '')
  }
  // the root keeps the namespaces and schema locations of the file
  const was = new Map(rootAttributes(previous))
  const now = new Map(rootAttributes(out))
  const merged = new Map([...now, ...was])
  const root = ROOT.exec(out)
  const head = `<mule ${[...merged].map(([k, v]) => `${k}="${v}"`).join('\n      ')}>`
  const missing = kept.filter((e) => !have.some((h) => same(h, e)))
  const body = missing.map((e) => indent((e.comment ? `${e.comment}\n` : '') + block(previous, e), '  ')).join('\n\n')
  const written = `${out.slice(0, root.index)}${head}${body ? `\n\n${body}` : ''}${out.slice(root.index + root[0].length)}`
  return withClosingComments(written, previous, old)
}

// comments below the last element of the file (a line of a properties file, a note) stay below it
function withClosingComments(text, previous, old) {
  const last = old.at(-1)
  const end = previous.lastIndexOf('</mule>')
  const close = text.lastIndexOf('</mule>')
  if (!last || end < 0 || close < 0) return text
  const below = previous.slice(last.start + last.raw.length, end)
  const comments = (below.match(/<!--[\s\S]*?-->/g) ?? []).map((c) => c.replace(/\r/g, '')).filter((c) => !text.includes(c))
  if (!comments.length) return text
  return `${text.slice(0, close).trimEnd()}\n\n${comments.map((c) => indent(c, '  ')).join('\n')}\n\n${text.slice(close)}`
}
