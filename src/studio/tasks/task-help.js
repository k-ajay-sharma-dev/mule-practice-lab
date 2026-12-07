// "How to do it" for one line of a build task: which file and flow, which palette components, and the model XML of that part.
// Everything is read from the model answer of the task (fixedFiles), so it always agrees with what the check accepts.

import { COMPONENTS } from '../../flow/catalog.js'
import { fromXml } from '../../flow/import.js'
import { createNode, walk } from '../../flow/model.js'
import { keepGlobals, topLevelElements } from '../../flow/preserve.js'
import { nodeXml, toXml } from '../../flow/xml.js'
import { checkFix, wrapMule } from '../lab-task.js'

// XML element -> the name in the Mule Palette, taken from what the canvas writes for each component and option
let palette
function paletteNames() {
  if (palette) return palette
  palette = new Map()
  const add = (type, config) => {
    const name = /<([\w:.-]+)/.exec(nodeXml({ ...createNode(type), config }, 0))?.[1]
    if (name && !palette.has(name)) palette.set(name, COMPONENTS[type].label)
  }
  for (const type of Object.keys(COMPONENTS)) add(type, createNode(type).config)
  for (const [type, def] of Object.entries(COMPONENTS)) {
    for (const field of def.fields ?? []) for (const option of field.options ?? []) add(type, { ...createNode(type).config, [field.key]: option })
  }
  palette.set('error-handler', 'Error Handler')
  palette.set('batch:step', 'Batch Step')
  return palette
}

const short = (path) => path.split('/').pop()
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const isMule = (path) => /^src\/main\/mule\/.+\.xml$/.test(path)
const hasFlows = (text) => /<(?:sub-)?flow\s|<error-handler\s+name=/.test(text)

// takes the common indent off a block cut out of a file
function tidy(block) {
  const lines = block.replace(/\r/g, '').split('\n')
  const indents = lines.slice(1).filter((l) => l.trim()).map((l) => l.length - l.trimStart().length)
  const cut = indents.length ? Math.min(...indents) : 0
  return [lines[0].trimStart(), ...lines.slice(1).map((l) => l.slice(cut))].join('\n')
}

const flowBlock = (text, name) => new RegExp(`[ \\t]*<(sub-flow|flow)\\s+name="${esc(name)}"[\\s\\S]*?</\\1>`).exec(text)?.[0]

const componentsIn = (xml) => [...new Set([...xml.matchAll(/<([\w-]+(?::[\w-]+)?)[\s/>]/g)].map((m) => paletteNames().get(m[1])).filter(Boolean))]

// components of the snippet that the palette of this Studio does not have
function unknownIn(xml) {
  if (!/<(?:sub-)?flow\s|<on-error/.test(xml)) return []
  const body = /^\s*<on-error/.test(xml) ? `<flow name="x"><error-handler>${xml}</error-handler></flow>` : xml
  try {
    return fromXml(wrapMule(body), { includeErrorHandlers: true }).skipped.map((s) => s.name).filter((n) => n.includes(':'))
  } catch {
    return []
  }
}

// settings the line asks for as a property (${...}) whose canvas field only takes a number
function numberFields(check, xml) {
  if (!check.has || !/<(?:sub-)?flow\s/.test(xml)) return []
  const found = new Set()
  try {
    walk(fromXml(wrapMule(xml)).design, (item, ctx) => {
      for (const field of (!ctx.isFlow && COMPONENTS[item.type]?.fields) || []) {
        const value = item.config[field.key]
        if (field.type === 'number' && !field.property && typeof value === 'string' && value.includes('${') && check.has.includes(field.key)) found.add(field.label)
      }
    })
  } catch {
    // a snippet Studio cannot read has no hint
  }
  return [...found]
}

// the design with only what the canvas has fields for (see src/flow/keep.js)
const KEPT = new Set(['verbatim', 'joined', 'extra', 'kept', 'handlerAttrs', 'comment'])
const fieldsOnly = (value) =>
  Array.isArray(value) ? value.map(fieldsOnly) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([k]) => !KEPT.has(k)).map(([k, v]) => [k, fieldsOnly(v)])) : value

// the model answer as built on the canvas: what a line loses there has no field and is typed in Configuration XML
const rewritten = new WeakMap()
function fromCanvas(files) {
  if (!rewritten.has(files)) {
    const out = { ...files }
    for (const [path, text] of Object.entries(files)) {
      if (!isMule(path) || !hasFlows(text)) continue
      try {
        out[path] = keepGlobals(toXml(fieldsOnly(fromXml(text, { includeErrorHandlers: true }).design), { comment: false }), text)
      } catch {
        // a file Studio cannot read on the canvas stays as it is
      }
    }
    rewritten.set(files, out)
  }
  return rewritten.get(files)
}

// the elements inside an element, as [{ name, id, raw }]
function childrenOf(raw) {
  const open = /^<[\w:.-]+(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(raw)?.[0]
  if (!open || open.endsWith('/>')) return []
  return topLevelElements(`<mule>${raw.slice(open.length, raw.lastIndexOf('</'))}</mule>`)
}
const descendants = (raw) => childrenOf(raw).flatMap((c) => [c, ...descendants(c.raw)])

// the smallest parts of one Mule file that still tick the line (the other files of the line stay as they are)
function narrow(check, files, path) {
  const text = files[path]
  const passes = (parts) => checkFix([check], { ...files, [path]: `<mule>\n${parts.map((p) => p.raw).join('\n')}\n</mule>` })[0].pass
  let parts = topLevelElements(text).map((e) => ({ name: e.name, id: e.id, raw: e.raw, flow: /flow$/.test(e.name) ? e.id : undefined }))
  if (!passes(parts)) return null
  for (const part of [...parts].sort((a, b) => b.raw.length - a.raw.length)) {
    const rest = parts.filter((p) => p !== part)
    if (passes(rest)) parts = rest
  }
  parts.forEach((part, i) => {
    const swap = (raw) => parts.map((p, j) => (j === i ? { ...p, raw } : p))
    // a line that only asks for the flow shows the flow without its content
    if (part.flow) {
      const empty = `<${part.name} name="${part.id}">\n    ...\n  </${part.name}>`
      if (passes(swap(empty))) {
        parts = swap(empty)
        return
      }
    }
    const smaller = descendants(part.raw)
      .sort((a, b) => a.raw.length - b.raw.length)
      .find((d) => passes(swap(d.raw)))
    if (smaller) parts = swap(smaller.raw)
  })
  return parts
}

// check: { label, in?, flow?, has?, not? } of the task; files: the model answer.
// -> [{ file, flow?, xml, components, unknown, xmlOnly, kind: 'flow' | 'global' | 'text', address?, numbers }]
export function helpFor(check, files) {
  if (!check || !files) return []
  const all = Object.entries(files)
  const out = []
  const xmlOnly = !checkFix([check], fromCanvas(files))[0].pass
  const add = (path, xml, flow) => {
    const block = tidy(xml)
    if (out.some((p) => p.file === short(path) && p.xml === block)) return
    const kind = !isMule(path) ? 'text' : hasFlows(files[path]) ? 'flow' : 'global'
    const address = /url=/.test(check.has ?? '') ? /<http:request\b[^>]*?\surl="([^"]*)"/.exec(block)?.[1] : undefined
    out.push({ file: short(path), flow, xml: block, components: componentsIn(xml), unknown: unknownIn(xml), xmlOnly: xmlOnly && kind === 'flow', kind, address, numbers: numberFields(check, block) })
  }

  if (check.flow) {
    for (const [path, text] of all) {
      const block = flowBlock(text, check.flow)
      if (block) add(path, block, check.flow)
    }
    return out
  }
  // a failure case names its error type: show where it is raised and where it is handled
  const type = !check.in && /\b[A-Z][A-Z-]*:[A-Z_]+/.exec(check.label)?.[0]
  if (type) {
    for (const [path, text] of all) {
      for (const m of text.matchAll(/[ \t]*<(sub-flow|flow)\s+name="([^"]+)"[\s\S]*?<\/\1>/g)) {
        if (new RegExp(`<raise-error[^>]*"${esc(type)}"`).test(m[0])) add(path, m[0], m[2])
      }
      for (const m of text.matchAll(/[ \t]*<(on-error-continue|on-error-propagate)\b[^>]*>[\s\S]*?<\/\1>/g)) {
        if (m[0].slice(0, m[0].indexOf('>')).includes(type)) add(path, m[0])
      }
    }
    if (out.length) return out
  }
  // otherwise the fewest files of the model that tick the line, cut down to the elements that matter
  const inScope = ([path]) => (check.in ? path.includes(check.in) : isMule(path))
  let pool = Object.fromEntries(all.filter(inScope))
  if (!checkFix([check], pool)[0].pass) return out
  const alone = Object.keys(pool).find((path) => checkFix([check], { [path]: pool[path] })[0].pass)
  if (alone) pool = { [alone]: pool[alone] }
  else {
    for (const path of Object.keys(pool)) {
      const rest = Object.fromEntries(Object.entries(pool).filter(([p]) => p !== path))
      if (checkFix([check], rest)[0].pass) pool = rest
    }
  }
  for (const [path, text] of Object.entries(pool)) {
    const parts = isMule(path) && check.has ? narrow(check, pool, path) : null
    if (parts?.length) for (const p of parts) add(path, p.raw, p.flow)
    else add(path, text.trim())
  }
  return out
}
