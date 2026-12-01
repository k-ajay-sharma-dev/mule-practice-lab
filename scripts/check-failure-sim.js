// Checks every Failure Lab failure for every source and target: the steps point at real boxes on the diagram, the
// numbers add up, nothing is left unfilled, and the wording follows the site's rules and stays general.
// Run: node scripts/check-failure-sim.js
import { SOURCES, TARGETS, NODE_IDS, GROUPS, failuresFor } from '../src/failure-lab/failures.js'

const BANNED = /\b(simply|just|easy|easily|easier|simpler)\b|[–—]| - /i
// the lab must read as a general pipeline, not as one company's project
const SPECIFIC = /\b(inbound|outbound|job log|run log|notice|splits?|fake date|merchandising|brightmart)\b/i
const problems = []
let count = 0
for (const source of Object.keys(SOURCES)) {
  for (const target of Object.keys(TARGETS)) {
    const ids = new Set()
    for (const f of failuresFor(source, target)) {
      count++
      const where = `${f.id} (${source} to ${target})`
      if (ids.has(f.id)) problems.push(`${where}: duplicate id`)
      ids.add(f.id)
      if (f.at && !GROUPS.some(([g]) => g === f.at)) problems.push(`${where}: unknown group ${f.at}`)
      if (!f.fix?.length) problems.push(`${where}: no steps`)
      for (const st of [...f.fix, ...f.recover, ...(f.without ?? [])]) {
        if (!NODE_IDS.includes(st.node)) problems.push(`${where}: unknown box ${st.node}`)
        if (!['ok', 'warn', 'bad', 'info'].includes(st.tone)) problems.push(`${where}: unknown tone ${st.tone}`)
      }
      for (const [mode, r] of Object.entries(f.result)) {
        if (!r) continue
        const sum = r.delivered + r.rejected + r.dlq + r.lost + r.skipped + r.waiting
        if (sum !== r.received) problems.push(`${where}: ${mode} numbers add to ${sum}, not ${r.received}`)
      }
      // the numbers describe the end of the story, so one that recovers ends with everything delivered
      if (f.recover.length && f.result.fix.delivered !== f.result.fix.received) problems.push(`${where}: recovers but the result is not all delivered`)
      if (f.without && !f.result.without) problems.push(`${where}: steps without the fix but no numbers`)
      const texts = [f.title, f.breaks, f.ask, f.answer, f.pattern, ...[...f.fix, ...f.recover, ...(f.without ?? [])].map((x) => x.text)]
      for (const t of texts) {
        if (/\{\w+\}/.test(t)) problems.push(`${where}: unfilled "${t.slice(0, 60)}"`)
        if (BANNED.test(t)) problems.push(`${where}: wording "${t.slice(0, 80)}"`)
        if (SPECIFIC.test(t)) problems.push(`${where}: too specific "${t.match(SPECIFIC)[0]}" in "${t.slice(0, 60)}"`)
      }
    }
  }
}
if (problems.length) {
  console.error([...new Set(problems)].join('\n'))
  process.exit(1)
}
console.log(`All ${count} failure stories check out across ${Object.keys(SOURCES).length} sources and ${Object.keys(TARGETS).length} targets.`)
