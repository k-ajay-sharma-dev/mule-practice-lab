// Plays every Adapter Failure Lab scenario from start to the end of its recovery and checks where it ends.
// Also checks the text the learner reads. Run: node scripts/check-failure-sim.js
import { SCENARIOS, playAll, apply, newState, actionLabel } from '../src/adapter/failure-sim.js'

const BANNED = /\b(simply|just|easy|easily|easier|simpler)\b|[–—]| - /i
const problems = []
const ids = new Set()
for (const sc of SCENARIOS) {
  if (ids.has(sc.id)) problems.push(`${sc.id}: duplicate id`)
  ids.add(sc.id)
  let s
  try {
    s = playAll(sc)
  } catch (e) {
    problems.push(`${sc.id}: threw ${e.message}`)
    continue
  }
  const bad = sc.check(s)
  if (bad) problems.push(`${sc.id}: ${bad}`)
  // the scenario must also fail before its recovery, or it shows nothing
  if (sc.recover.length) {
    let t = newState(sc.settings)
    for (const a of [...sc.setup, ...sc.script]) t = apply(t, a)
    if (!sc.check(t) && !['out-crash'].includes(sc.id)) problems.push(`${sc.id}: already fine before the recovery`)
  }
  const texts = [sc.title, sc.question, sc.answer, ...s.events.map((e) => e.text), ...[...sc.setup, ...sc.script, ...sc.recover].map(actionLabel)]
  for (const t of texts) if (BANNED.test(t)) problems.push(`${sc.id}: wording "${t.slice(0, 80)}"`)
}
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`All ${SCENARIOS.length} failure scenarios end where they should.`)
