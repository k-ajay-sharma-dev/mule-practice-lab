// The canvas writes a file from its design (toXml), and the design holds flows only. A real Mule file also holds global
// elements: connector configs, configuration-properties, a global error-handler, <configuration defaultErrorHandler-ref>.
// When the canvas rewrites a file, those elements of the old text are put back, so editing a flow never wipes them.

// the direct children of <mule> in the text: [{ name, id, raw }] (id is the name attribute, '' when it has none)
export function topLevelElements(text) {
  const open = /<mule(?=[\s>])[^>]*>/.exec(text)
  if (!open) return []
  const out = []
  let i = open.index + open[0].length
  const end = text.lastIndexOf('</mule>')
  const limit = end < 0 ? text.length : end
  while (i < limit) {
    const lt = text.indexOf('<', i)
    if (lt < 0 || lt >= limit) break
    if (text.startsWith('<!--', lt)) {
      i = text.indexOf('-->', lt) + 3
      if (i < 3) break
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
    out.push({ name, id: /\sname="([^"]*)"/.exec(head[2])?.[1] ?? '', raw: text.slice(lt, stop) })
    i = stop
  }
  return out
}

const xmlnsOf = (text) => [...(/<mule(?=[\s>])([^>]*)>/.exec(text)?.[1] ?? '').matchAll(/\sxmlns(?::([\w-]+))?="([^"]*)"/g)].map((m) => ({ prefix: m[1] ?? '', uri: m[2] }))

// `next` is the text the canvas wrote, `previous` the text of the file before: the global elements of `previous` (everything
// but flows and sub-flows) that `next` does not have come back, with the namespaces they use
export function keepGlobals(next, previous) {
  if (!previous) return next
  // flows, sub-flows and global error handlers are on the canvas, so the canvas decides whether they stay
  const kept = topLevelElements(previous).filter((e) => e.name !== 'flow' && e.name !== 'sub-flow' && e.name !== 'error-handler')
  if (!kept.length) return next
  const have = topLevelElements(next)
  const missing = kept.filter((e) => !have.some((h) => h.name === e.name && h.id === e.id && (e.id || h.raw === e.raw)))
  if (!missing.length) return next
  const open = /<mule(?=[\s>])[^>]*>/.exec(next)
  if (!open) return next
  // the namespaces of the old file that the new one lacks
  const nsHave = new Set(xmlnsOf(next).map((n) => n.prefix))
  const add = xmlnsOf(previous).filter((n) => !nsHave.has(n.prefix))
  let head = open[0]
  if (add.length) head = head.replace(/\s*\/?>$/, '') + add.map((n) => `\n      xmlns${n.prefix ? `:${n.prefix}` : ''}="${n.uri}"`).join('') + '>'
  const body = missing.map((e) => `  ${e.raw.replace(/\n/g, '\n  ')}`).join('\n\n')
  return `${next.slice(0, open.index)}${head}\n\n${body}\n${next.slice(open.index + open[0].length)}`
}
