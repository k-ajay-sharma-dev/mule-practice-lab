// How a change of a Mule file is made in Studio without typing XML: the fields of the Properties view (flow/catalog.js with
// the connector families), the Mule Palette and the Global Elements forms. studioSteps(before, after) compares the two
// files element by element; stepsFor picks the differences that stand in one part of the file.
import { COMPONENTS, STREAM_BUFFERS } from '../flow/catalog.js'
import { componentElement } from '../flow/import.js'
import { parseXml } from '../flow/xml-parse.js'
import { typeOfElement } from '../studio/editor/global-types.js'

// elements that only hold the ones inside them: nothing to do for them on their own
const HOLDERS = new Set(['mule', 'error-handler', 'otherwise', 'route', 'batch:process-records', 'batch:on-complete', 'ee:transform', 'ee:message', 'ee:variables'])
const STRATEGY = /^(non-)?repeatable-/
const ROUTES = { when: ['choice', 'When'], 'batch:step': ['batch-job', 'Batch Step'] }
// the Responses page of the HTTP Listener
const RESPONSE = {
  'http:response@statusCode': 'Status code',
  'http:response@reasonPhrase': 'Reason phrase',
  'http:response/http:body': 'Body',
  'http:response/http:headers': 'Headers',
  'http:error-response@statusCode': 'Status code (Error response)',
  'http:error-response@reasonPhrase': 'Reason phrase (Error response)',
  'http:error-response/http:body': 'Body (Error response)',
  'http:error-response/http:headers': 'Headers (Error response)',
}
const OTHER_NAMES = { 'http:request': { url: 'path' }, 'apikit:router': { 'config-ref': 'config' } }

function typeOf(el) {
  if (el.name === 'ee:set-payload' || el.name === 'ee:set-variable') return 'transform'
  if (el.name === 'scheduler') return 'scheduler'
  return componentElement(el.name)?.type ?? null
}

// every element with its parent, and its attributes without doc: and namespaces
function elementsOf(text) {
  const out = []
  const walk = (el, parent) => {
    const attrs = Object.fromEntries(Object.entries(el.attrs).filter(([k]) => !/^(doc|xmlns|xsi):?/.test(k)))
    const node = { el, name: el.name, attrs, text: el.text.trim(), parent, children: [] }
    out.push(node)
    node.children = el.children.map((c) => walk(c, node))
    return node
  }
  for (const el of parseXml(text)) walk(el, null)
  return out
}

const flat = (t) => String(t).replace(/\s+/g, '')
function likeness(a, b) {
  if (a.name !== b.name) return 0
  const keys = new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)])
  const same = [...keys].filter((k) => a.attrs[k] === b.attrs[k]).length
  const above = a.parent?.name === b.parent?.name ? 0.5 : 0
  return 1 + same + (flat(a.text) === flat(b.text) ? 1 : 0) + above
}

// components, routes, flows and global elements are paired first; their parameter elements only within a pair, so the
// <db:sql> of an added Select is not read as a change of the one that was there
function pair(before, after) {
  const match = new Map()
  const taken = new Set()
  const take = (a, b) => {
    match.set(a, b)
    taken.add(b)
  }
  const partOf = (n) => {
    const owner = ownerOf(n)
    return owner && owner.node !== n ? owner : null
  }
  const own = (list) => list.map((n, i) => [n, i]).filter(([n]) => !partOf(n))
  const was = own(before)
  const all = own(after).flatMap(([a, i]) => was.map(([b, j]) => [likeness(b, a), i, j])).filter(([s]) => s > 0)
  all.sort((x, y) => y[0] - x[0] || Math.abs(x[1] - x[2]) - Math.abs(y[1] - y[2]))
  for (const [, i, j] of all) {
    if (!match.has(after[i]) && !taken.has(before[j])) take(after[i], before[j])
  }
  for (const a of after) {
    const part = partOf(a)
    const old = part && match.get(part.node)
    if (!old) continue
    const same = before.filter((b) => !taken.has(b) && b.name === a.name && partOf(b)?.node === old && partOf(b).path.join() === part.path.join())
    if (same.length) take(a, same.reduce((best, b) => (likeness(b, a) > likeness(best, a) ? b : best)))
  }
  return { match, taken }
}

// the component, route, flow or global element an element belongs to, and the path from there to it
function ownerOf(node) {
  const path = []
  for (let n = node; n; n = n.parent) {
    // a global element stands at the top of the file: an <ftp:matcher> inside a listener is a part of the listener
    const global = (!n.parent || n.parent.name === 'mule') && typeOfElement(n.el)
    if (global) return { kind: 'global', node: n, global, path }
    if (ROUTES[n.name]) return { kind: 'route', node: n, path }
    if (n.name === 'flow' || n.name === 'sub-flow') return { kind: 'flow', node: n, path }
    // a part such as <db:sql> or <sftp:matcher> belongs to the component around it
    const type = typeOf(n)
    if (type) return { kind: 'component', node: n, type, path }
    path.unshift(n.name)
  }
  return null
}

// a global element goes by its name
const labelOf = (owner) => (owner.kind === 'global' ? (owner.node.attrs.name ?? owner.global.label) : null)

function nameOf(node) {
  if (ROUTES[node.name]) return `${ROUTES[node.name][1]}${node.attrs.name ? ` ${node.attrs.name}` : ''}`
  if (node.name === 'flow' || node.name === 'sub-flow') return `${node.name} ${node.attrs.name ?? ''}`.trim()
  const type = typeOf(node)
  const label = type ? COMPONENTS[type].label : node.name
  const shown = node.el.attrs['doc:name']
  return shown && shown !== label ? `${label} "${shown}"` : label
}

// which page of the Properties view holds a field, split as PropertiesView does it
function pageOf(def, field) {
  const fields = def.fields.filter((f) => !f.show || f === field || f.show({}))
  const split = fields.length > 8 || fields.some((f) => f.advanced)
  const advanced = split && (field.advanced === undefined ? fields.indexOf(field) >= 8 : field.advanced)
  return advanced ? ' (Advanced page)' : ''
}

// the field of Studio behind an attribute (or the text, attr null) found at `path` below its owner -> { label, value } or null
function fieldFor(owner, path, attr, value) {
  const place = (list) => `${list.join('/')}${attr ? `@${attr}` : ''}`
  if (owner.kind === 'route') {
    const [router] = ROUTES[owner.node.name]
    const field = !path.length && COMPONENTS[router].routeFields.find((f) => f.key === attr)
    return field ? { label: field.label, value } : null
  }
  if (owner.kind === 'flow') {
    if (!path.length && attr === 'name') return { label: 'Display Name', value }
    if (!path.length && attr === 'maxConcurrency' && owner.node.name === 'flow') return { label: 'Max Concurrency', value }
    if (path.join() === 'error-handler' && attr === 'ref') return { label: 'Error handler reference', value }
    return null
  }
  if (owner.kind === 'global') {
    const { global, node } = owner
    const values = global.read(node.el)
    const atOf = (f) => (f.key === 'name' ? '@name' : global.place ? global.place(f, node.el, values) : (f.at ?? global.at?.(f.key, node.el, values)))
    const list = global.fields.find((f) => f.item && path.at(-1) === f.item && path.slice(0, -1).join('/') === atOf(f))
    if (list) return { label: list.label, value: value && (values[list.key] ?? value) }
    const field = global.fields.find((f) => {
      const at = atOf(f)
      if (!at) return false
      const [where, name] = at.split('@')
      return place(path) === `${where}${name ? `@${name}` : ''}`
    })
    return field ? { label: field.label, value } : null
  }
  const { type, node } = owner
  const def = COMPONENTS[type]
  const named = (key) => def.fields.find((f) => f.key === key)
  const found = (field, v = value) => (field ? { label: `${field.label}${pageOf(def, field)}`, value: v } : null)
  if (type === 'transform') {
    if (!path.length && !attr) return found(named('script'))
    if (!path.length && attr === 'variableName') return found(named('variableName'))
  }
  if (path.length === 1 && STRATEGY.test(path[0])) return found((STREAM_BUFFERS[path[0]] ?? []).includes(attr) ? named(attr) : null)
  if (!path.length && attr === 'config-ref' && def.kind !== 'handler') return { label: 'Connector configuration', value }
  if (type === 'http-listener' && RESPONSE[place(path)]) return { label: `${RESPONSE[place(path)]} (Responses page)`, value }
  if (!path.length && attr === 'autoDelete' && named('postAction')) return found(named('postAction'), value === 'true' ? 'delete' : 'none')
  const declared = def.fields.find((f) => f.at && f.at === (path.length ? place(path) : `@${attr}`))
  if (declared) return found(declared)
  const learned = componentElement(node.name)?.places.find((p) => p.path.join() === path.join() && p.attr === attr)
  if (learned) return found(named(learned.field))
  if (path.length) return null
  return found(named(OTHER_NAMES[node.name]?.[attr] ?? attr))
}

// the attributes and texts of a component that is added, with what is inside its parameter elements
function settingsOf(node, owner) {
  const out = []
  let rest = false
  const read = (n, path) => {
    for (const [attr, value] of Object.entries(n.attrs)) {
      const field = fieldFor(owner, path, attr, value)
      if (field) out.push(field)
      else rest = true
    }
    if (n.text && !n.children.length) {
      const field = fieldFor(owner, path, null, n.text)
      if (field) out.push(field)
      else rest = true
    }
    for (const c of n.children) {
      if (typeOf(c) || ROUTES[c.name] || c.name === 'error-handler') continue
      const strategy = STRATEGY.test(c.name) && owner.kind === 'component' && fieldFor(owner, [], 'streamingStrategy', c.name)
      if (strategy) out.push(strategy)
      read(c, [...path, c.name])
    }
  }
  read(node, [])
  return { settings: out, rest }
}

// where on the canvas an added element goes
function whereOf(node) {
  const parent = node.parent
  if (!parent) return ''
  if (parent.name === 'flow' && COMPONENTS[typeOf(node)]?.kind === 'source') return ` as the source of the ${nameOf(parent)}`
  const before = parent.children.slice(0, parent.children.indexOf(node)).filter((c) => typeOf(c) || c.name === 'ee:transform').at(-1)
  if (before) return ` after the ${nameOf(before.name === 'ee:transform' ? (before.children[0]?.children[0] ?? before) : before)}`
  if (parent.name === 'ee:message' || parent.name === 'ee:variables') return whereOf(parent.parent)
  if (parent.name === 'ee:transform') return whereOf(parent)
  if (parent.name === 'error-handler') return parent.parent && parent.parent.name !== 'mule' ? ` in the Error handling of the ${nameOf(parent.parent)}` : ' in the global error handler'
  if (parent.name === 'otherwise') return ' in the Default route of the Choice'
  if (parent.name === 'batch:on-complete') return ' in On Complete of the Batch Job'
  if (parent.name === 'mule') return ''
  if (parent.name === 'route') return ' first in the route'
  return ` first inside the ${nameOf(parent)}`
}

// the element around a component: a Transform Message stands where its <ee:transform> does
const containerOf = (n) => (n.parent?.name === 'ee:message' || n.parent?.name === 'ee:variables' ? n.parent.parent?.parent : n.parent)

// components of the after file that stand in another place than before
function movedOf(now, match) {
  const moved = new Set()
  const inside = new Map()
  for (const node of now) {
    const old = match.get(node)
    if (!old || !typeOf(node) || node.name === 'scheduler') continue
    const around = containerOf(node)
    if (!around) continue
    if (match.get(around) !== containerOf(old)) moved.add(node)
    else inside.set(around, [...(inside.get(around) ?? []), node])
  }
  // in the same container: the ones outside the longest run that kept its order
  for (const list of inside.values()) {
    const at = list.map((n) => match.get(n).el.start)
    const runs = []
    at.forEach((x, i) => {
      const best = runs.filter((r) => at[r.at(-1)] < x).sort((a, b) => b.length - a.length)[0] ?? []
      runs.push([...best, i])
    })
    const kept = new Set(runs.sort((a, b) => b.length - a.length)[0])
    list.forEach((n, i) => kept.has(i) || moved.add(n))
  }
  return moved
}

const tagEnd = (n) => n.el.openEnd

// the range of the text of an attribute in the opening tag
function attrRange(text, node, attr) {
  const head = text.slice(node.el.start, node.el.openEnd)
  const m = new RegExp(`\\s${attr.replace(/[.-]/g, '\\$&')}\\s*=\\s*(?:"[^"]*"|'[^']*')`).exec(head)
  return m ? [node.el.start + m.index + 1, node.el.start + m.index + m[0].length] : [node.el.start, tagEnd(node)]
}

const textRange = (text, node) => [tagEnd(node), Math.max(tagEnd(node), text.lastIndexOf('</', node.el.end - 1))]
const nameRange = (node) => [node.el.start, node.el.start + node.name.length + 1]

// -> [{ side: 'before' | 'after', at: [from, to], kind: 'set' | 'add' | 'remove' | 'xml', ... }]
export function studioSteps(before, after) {
  let was
  let now
  try {
    was = elementsOf(before)
    now = elementsOf(after)
  } catch {
    return []
  }
  const { match, taken } = pair(was, now)
  const out = []
  const set = (side, at, node, owner, path, attr, value) => {
    const field = owner && fieldFor(owner, path, attr, value)
    if (!field) return void out.push({ side, at, kind: 'xml' })
    out.push({ side, at, kind: 'set', where: owner.kind, name: labelOf(owner) ?? nameOf(owner.node), ...field })
  }

  const moved = movedOf(now, match)
  const adds = new Map()
  for (const node of now) {
    const old = match.get(node)
    const owner = ownerOf(node)
    if (moved.has(node)) {
      const step = { side: 'after', at: [node.el.start, node.el.end], kind: 'move', name: nameOf(node), place: whereOf(node) }
      out.push(step)
      // said with the added scope it goes into as well: the rows of that scope may not hold the component itself
      for (let n = containerOf(node); n; n = n.parent) {
        const add = adds.get(n)
        if (!add) continue
        add.moves.push(step)
        break
      }
    }
    if (!old) {
      if (HOLDERS.has(node.name)) continue
      // inside an added component, its own parameters are listed with it
      const part = owner && owner.node !== node
      if (part) {
        if (!match.get(owner.node)) {
          // listed with the added component; said on its own only for a change row that does not hold the opening tag
          const of = owner.node.el.start
          const say = (at, attr, value) => {
            const field = fieldFor(owner, owner.path, attr, value)
            if (field) out.push({ side: 'after', at, kind: 'set', of, where: owner.kind, name: labelOf(owner) ?? nameOf(owner.node), ...field })
          }
          for (const [attr, value] of Object.entries(node.attrs)) say([node.el.start, tagEnd(node)], attr, value)
          if (node.text && !node.children.length) say([node.el.start, node.el.end], null, node.text)
          continue
        }
        if (STRATEGY.test(node.name)) set('after', nameRange(node), node, { ...owner }, [], 'streamingStrategy', node.name)
        for (const [attr, value] of Object.entries(node.attrs)) set('after', [node.el.start, tagEnd(node)], node, owner, owner.path, attr, value)
        if (node.text && !node.children.length) set('after', [node.el.start, node.el.end], node, owner, owner.path, null, node.text)
        else if (!Object.keys(node.attrs).length && !STRATEGY.test(node.name) && !node.children.length) out.push({ side: 'after', at: nameRange(node), kind: 'xml' })
        continue
      }
      if (!owner) {
        out.push({ side: 'after', at: nameRange(node), kind: 'xml' })
        continue
      }
      const { settings, rest } = settingsOf(node, { ...owner, node })
      const add = { side: 'after', at: [node.el.start, tagEnd(node)], kind: 'add', id: node.el.start, where: owner.kind, name: owner.kind === 'global' ? owner.global.label : nameOf(node), place: owner.kind === 'component' ? whereOf(node) : '', settings, rest, moves: [] }
      adds.set(node, add)
      out.push(add)
      // for a row that holds only the text of the added component, not its opening tag
      const field = node.text && !node.children.length && fieldFor({ ...owner, node }, [], null, node.text)
      if (field) out.push({ side: 'after', at: textRange(after, node), kind: 'set', of: node.el.start, where: owner.kind, name: labelOf({ ...owner, node }) ?? nameOf(node), ...field })
      continue
    }
    const path = owner?.path ?? []
    const shown = node.el.attrs['doc:name']
    if (owner?.kind === 'component' && owner.node === node && shown && shown !== old.el.attrs['doc:name']) {
      out.push({ side: 'after', at: attrRange(after, node, 'doc:name'), kind: 'set', where: owner.kind, name: COMPONENTS[owner.type].label, label: 'Display Name', value: shown })
    }
    for (const [attr, value] of Object.entries(node.attrs)) {
      if (old.attrs[attr] !== value) set('after', attrRange(after, node, attr), node, owner, path, attr, value)
    }
    for (const attr of Object.keys(old.attrs)) {
      if (!(attr in node.attrs)) set('before', attrRange(before, old, attr), node, owner, path, attr, '')
    }
    if (!node.children.length && !old.children.length && flat(node.text) !== flat(old.text)) set('after', textRange(after, node), node, owner, path, null, node.text)
  }

  const gone = new Set(was.filter((n) => !taken.has(n)))
  for (const node of gone) {
    if (HOLDERS.has(node.name) || gone.has(node.parent)) continue
    const owner = ownerOf(node)
    const part = owner && owner.node !== node
    if (part) {
      if (STRATEGY.test(node.name)) {
        // picking another strategy drops the settings of the old one: nothing to clear
        const now = [...match].find(([, old]) => old === owner.node)?.[0]
        if (!now?.children.some((c) => STRATEGY.test(c.name))) set('before', nameRange(node), node, owner, [], 'streamingStrategy', '')
        continue
      }
      for (const attr of Object.keys(node.attrs)) set('before', [node.el.start, tagEnd(node)], node, owner, owner.path, attr, '')
      if (node.text && !node.children.length) set('before', [node.el.start, node.el.end], node, owner, owner.path, null, '')
      continue
    }
    if (!owner) out.push({ side: 'before', at: nameRange(node), kind: 'xml' })
    else out.push({ side: 'before', at: [node.el.start, tagEnd(node)], kind: 'remove', where: owner.kind, name: owner.kind === 'global' ? (node.attrs.name ?? owner.global.label) : nameOf(node) })
  }
  return out
}

const overlaps = (a, b) => Boolean(b) && a[0] < b[1] && b[0] < a[1]

// the steps that stand in one part of the file: ranges of the text before and after the change
export const stepsFor = (steps, rangeBefore, rangeAfter) => steps.filter((s) => overlaps(s.at, s.side === 'before' ? rangeBefore : rangeAfter))

// -> [{ say, values: [[label, value]] }] and whether something is left that only the XML can say
export function inWords(steps) {
  const lines = []
  const byName = new Map()
  let rest = false
  const added = new Set(steps.filter((s) => s.kind === 'add').map((s) => s.id))
  const dragged = new Set()
  const drag = (s) => {
    if (dragged.has(s)) return
    dragged.add(s)
    // two of a kind read as one: a Try that goes into a new Try
    const place = s.place.endsWith(`the ${s.name}`) ? s.place.replace(new RegExp(`the (?=[^]{${s.name.length}}$)`), 'the other ') : s.place
    lines.push({ say: `On the canvas, drag the ${s.name}${place.replace(/^ (after|first)/, ' to be $1').replace(/^ in /, ' into ')}`, values: [] })
  }
  for (const s of steps) {
    if (added.has(s.of)) continue
    if (s.kind === 'xml') {
      rest = true
      continue
    }
    if (s.kind === 'set') {
      const lead = s.where === 'global' ? `In Global Elements, edit ${s.name}` : `In Properties of the ${s.name}`
      if (!byName.has(lead)) {
        byName.set(lead, { say: lead, values: [] })
        lines.push(byName.get(lead))
      }
      const { values } = byName.get(lead)
      if (!values.some(([l, v]) => l === s.label && v === s.value)) values.push([s.label, s.value])
      continue
    }
    if (s.kind === 'move') {
      drag(s)
      continue
    }
    if (s.kind === 'remove') {
      lines.push({ say: s.where === 'global' ? `In Global Elements, delete ${s.name}` : `On the canvas, delete the ${s.name}`, values: [] })
      continue
    }
    rest ||= s.rest
    const say =
      s.where === 'global'
        ? `In Global Elements, click Create and choose ${s.name}`
        : s.where === 'flow'
          ? `Add a ${s.name} from the Mule Palette (Flow scope)`
          : s.where === 'route'
            ? `Add a ${s.name} to the ${s.name.startsWith('When') ? 'Choice' : 'Batch Job'}`
            : `From the Mule Palette, add ${s.name}${s.place}`
    lines.push({ say, values: [...new Map(s.settings.map((x) => [x.label, x.value]))] })
    s.moves.forEach(drag)
  }
  return { lines, rest }
}
