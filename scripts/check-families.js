// The settings of the connector families (src/flow/families) survive the round trip: written to the XML, read back, written
// the same again. And editing a global element form changes only the settings that were changed.
// Run: node scripts/check-families.js
import { COMPONENTS } from '../src/flow/catalog.js'
import { fromXml } from '../src/flow/import.js'
import { createFlow, createNode, walk } from '../src/flow/model.js'
import { toXml } from '../src/flow/xml.js'
import { parseXml } from '../src/flow/xml-parse.js'
import { putAt, readAt } from '../src/flow/xml-put.js'
import { defaultsOf, editGlobal, GLOBAL_TYPES } from '../src/studio/editor/global-types.js'

const problems = []
const same = (what, got, want) => got === want || problems.push(`${what}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)
const sample = (f) => (f.options ? f.options.find(Boolean) : f.cdata ? 'a < "b"' : 'x1')

let fields = 0
for (const [type, def] of Object.entries(COMPONENTS)) {
  for (const f of def.fields.filter((x) => x.studio)) {
    fields++
    const node = createNode(type)
    // a field that another setting hides is filled with that setting chosen, as in the Properties view
    if (f.show && !f.show(node.config)) {
      const choice = def.fields.flatMap((x) => (x.options ?? []).map((o) => ({ [x.key]: o }))).find((c) => f.show({ ...node.config, ...c }))
      Object.assign(node.config, choice)
    }
    node.config[f.key] = sample(f)
    const flow = createFlow('flow', 'f')
    if (def.kind === 'source') flow.source = node
    else if (def.kind === 'handler') flow.errorHandlers = [node]
    else flow.steps = [node]
    const xml = toXml({ flows: [flow] })
    let found
    walk(fromXml(xml, { includeErrorHandlers: true }).design, (item) => {
      if (item.type === type) found ??= item
    })
    if (!found) problems.push(`${type}.${f.key}: the component is not read back`)
    else {
      same(`${type}.${f.key}`, found.config[f.key], sample(f))
      same(`${type}.${f.key} written again`, toXml(fromXml(xml, { includeErrorHandlers: true }).design), xml)
    }
  }
}

let globals = 0
for (const type of GLOBAL_TYPES) {
  const start = type.build(defaultsOf(type))
  for (const f of type.fields.filter((x) => x.at)) {
    globals++
    const values = { ...type.read(parseXml(start)[0]), [f.key]: sample(f) }
    same(`${type.element}.${f.key} new`, type.read(parseXml(type.build({ ...defaultsOf(type), [f.key]: sample(f) }))[0])[f.key], sample(f))
    same(`${type.element}.${f.key} edit`, type.read(parseXml(editGlobal(type, start, values))[0])[f.key], sample(f))
  }
}

// the two functions every setting goes through
const el = '<a x="1">\n  <b y="2"/>\n</a>'
same('putAt attribute', putAt(el, 'b@y', '3'), '<a x="1">\n  <b y="3"/>\n</a>')
same('putAt new child', putAt('<a/>', 'b/c@d', '1'), '<a>\n  <b>\n    <c d="1"/>\n  </b>\n</a>')
same('putAt clear', putAt(el, 'b@y', ''), '<a x="1">\n</a>')
same('putAt text', readAt(parseXml(putAt(el, 's', 'a < b', { cdata: true }))[0], 's'), 'a < b')

// what a form does not hold stays
const type = GLOBAL_TYPES.find((g) => g.element === 'db:config')
const typed = '<db:config name="DB" doc:name="Database Config">\n  <db:oracle-connection host="a" port="1521" user="u" password="p" serviceName="S">\n    <reconnection failsDeployment="true"/>\n    <db:pooling-profile maxPoolSize="5"/>\n  </db:oracle-connection>\n</db:config>'
same('global edit keeps the rest', editGlobal(type, typed, { ...type.read(parseXml(typed)[0]), host: 'b' }), typed.replace('host="a"', 'host="b"'))
same('global edit without a change', editGlobal(type, typed, type.read(parseXml(typed)[0])), typed)

if (problems.length) {
  console.error(problems.join('\n'))
  console.error(`\n${problems.length} problems.`)
  process.exit(1)
}
console.log(`All ${fields} family settings of components and ${globals} settings of global forms round trip.`)
