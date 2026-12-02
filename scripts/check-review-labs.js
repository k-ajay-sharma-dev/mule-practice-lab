// Builds the Review cards of the Platform Lab and the Failure Lab from the lab data, as the Review page does, and checks
// that every card can be shown and answered. Also plays the schedule of pl.lab.review on an in-memory storage.
// Run: node scripts/check-review-labs.js
const mem = new Map()
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
}
globalThis.window = globalThis.window ?? { addEventListener() {}, removeEventListener() {} }

const { SYSTEMS } = await import('../src/failure-lab/systems/index.js')
const { PLATFORM_LABS } = await import('../src/lab/platform-labs.js')
const { askFor, failureCards, platformCards } = await import('../src/pages/review/lab-cards.js')
const { LAB_REVIEW_KEY, addDays, labReviewOutcome, readLabReview, removeLabReview, scheduleSolved } = await import('../src/store/lab-review.js')
const { REVIEW_INTERVALS, todayKey } = await import('../src/store/progress.js')

const problems = []
const fail = (msg) => problems.push(msg)

// every failure and every lab solved
const allFailures = SYSTEMS.flatMap((s) => s.failures.map((f) => f.id))
const fCards = failureCards(SYSTEMS, allFailures)
if (fCards.length !== allFailures.length) fail(`failure cards: ${fCards.length} of ${allFailures.length} built`)
for (const c of fCards) {
  if (!c.symptom || !c.error) fail(`${c.key}: no symptom or error`)
  if (c.options.filter((o) => o.ok).length !== 1) fail(`${c.key}: not one right permanent option`)
  if (!c.runbook.permanent) fail(`${c.key}: no runbook.permanent`)
  if (!c.where && !c.runbook.where.length) fail(`${c.key}: no where`)
  const sys = SYSTEMS.find((s) => s.id === c.sysId)
  if (!sys?.failures.some((f) => f.id === c.id)) fail(`${c.key}: its system does not hold the failure, so the link misses`)
}
const keys = new Set(fCards.map((c) => c.key))
if (keys.size !== fCards.length) fail('two failures share an id')

const solvedLabs = Object.fromEntries(PLATFORM_LABS.map((l) => [l.id, '2026-11-20T10:00:00.000Z']))
const pCards = platformCards(PLATFORM_LABS, solvedLabs)
if (pCards.length !== PLATFORM_LABS.length) fail(`lab cards: ${pCards.length} of ${PLATFORM_LABS.length} built`)
for (const c of pCards) {
  if (!c.title || !c.scenario) fail(`${c.key}: no title or scenario`)
  if (!c.why) fail(`${c.key}: no why`)
  for (let step = 0; step < REVIEW_INTERVALS.length; step++) {
    const ask = askFor(c, step)
    if (ask && !ask.options[ask.right]) fail(`${c.key}: question without its right option`)
    if (!ask && !c.steps.length) fail(`${c.key}: nothing to recall`)
  }
}
// only solved ones
if (platformCards(PLATFORM_LABS, {}).length || failureCards(SYSTEMS, []).length) fail('cards built for unsolved labs')

// schedule
const today = todayKey()
const f = fCards[0]
const p = pCards[0]
scheduleSolved([
  { key: f.key, day: null },
  { key: p.key, day: '2026-01-01' },
])
let r = readLabReview()
if (r[f.key]?.due !== addDays(1)) fail(`new failure due ${r[f.key]?.due}, not tomorrow`)
if (r[p.key]?.due !== today) fail(`lab solved long ago due ${r[p.key]?.due}, not today`)
scheduleSolved([{ key: p.key, day: null }])
if (readLabReview()[p.key].due !== today) fail('a second scheduleSolved changed the entry')
for (let i = 0; i < REVIEW_INTERVALS.length; i++) labReviewOutcome(p.key, true)
r = readLabReview()
if (!r[p.key]?.done) fail('lab not done after the last step')
scheduleSolved([{ key: p.key, day: null }])
if (!readLabReview()[p.key].done) fail('a done lab joined again')
labReviewOutcome(f.key, true)
if (readLabReview()[f.key].due !== addDays(REVIEW_INTERVALS[1])) fail('success did not move to the next interval')
labReviewOutcome(f.key, false)
if (readLabReview()[f.key].step !== 0 || readLabReview()[f.key].due !== addDays(1)) fail('a miss did not start over')
removeLabReview(f.key)
if (!readLabReview()[f.key].done) fail('remove did not take it off')
if (!mem.has(LAB_REVIEW_KEY)) fail('nothing written to the key')

const sample = fCards[0]
console.log(`Failure cards: ${fCards.length} from ${SYSTEMS.length} systems. Lab cards: ${pCards.length}, ${pCards.filter((c) => c.asks.length).length} with questions.`)
console.log(`Sample: ${sample.system} / ${sample.title}\n  ${sample.symptom}\n  ${sample.error}\n  options: ${sample.options.map((o) => (o.ok ? '[right] ' : '') + o.label).join(' | ')}\n  sys=${sample.sysId} f=${sample.id}`)
const lab = pCards.find((c) => c.asks.length)
const ask = askFor(lab, 0)
console.log(`Sample: ${lab.title}\n  ${ask.title}: ${ask.ask}\n  right: ${ask.options[ask.right]}\n  lab=${lab.id}`)

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log('Review lab cards OK')
