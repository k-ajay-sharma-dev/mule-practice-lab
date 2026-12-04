// The Studio screen keeps a Mule file as XML. A design built in Studio is written to XML and read back, so the XML must keep
// everything a flow problem checks. This runs the model answer of every flow problem through toXml and fromXml and runs the
// problem's checks on what comes back: they must pass exactly as they do on the model answer itself.
import { readdirSync } from 'node:fs'
import { toXml } from '../src/flow/xml.js'
import { fromXml } from '../src/flow/import.js'
import { designChecks, runChecks } from '../src/flow/checks.js'

let n = 0
const problems = []
for (const f of readdirSync(new URL('../src/content/flows/', import.meta.url))) {
  const p = (await import(new URL('../src/content/flows/' + f, import.meta.url))).default
  if (!p.referenceFlow) continue
  n++
  const checks = designChecks(p)
  const direct = runChecks(p.referenceFlow, checks)
  if (!direct.every((c) => c.pass)) {
    problems.push(`${p.id}: the model answer itself fails ${direct.filter((c) => !c.pass).length} check(s)`)
    continue
  }
  try {
    const back = fromXml(toXml(p.referenceFlow)).design
    const r = runChecks(back, checks)
    const lost = checks.filter((c, i) => !r[i].pass).map((c) => c.label.slice(0, 70))
    if (lost.length) problems.push(`${p.id}: ${lost.length} of ${checks.length} checks fail after XML: ${lost.slice(0, 2).join(' | ')}`)
  } catch (e) {
    problems.push(`${p.id}: ${e.message.slice(0, 90)}`)
  }
}
if (problems.length) {
  console.error(problems.join('\n'))
  console.error(`\n${problems.length} of ${n} flow problems do not survive the XML round trip.`)
  process.exit(1)
}
console.log(`All ${n} model answers pass their checks after the XML round trip.`)
