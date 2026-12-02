// Checks that every guided lab runs through its Jira ticket: nothing counts before the ticket is In Progress, the lab's
// own solution then finishes every sub-task, the reviewer comments, and closing the ticket solves the lab.
// Run: node scripts/check-jira.js
import { labDone, PLATFORM_LABS, stepDone } from '../src/lab/platform-labs.js'
import { addComment, close, closeError, review, startWork, statusOf, withTicket } from '../src/lab/jira.js'

const BANNED = /\b(simply|just|easy|easily|easier|simpler)\b|[–—]| - /i
const problems = []
const keys = new Set()
PLATFORM_LABS.forEach((base, index) => {
  const lab = withTicket(base, index)
  const t = lab.jira
  const where = `${base.id} (${t.key})`
  if (keys.has(t.key)) problems.push(`${where}: key used twice`)
  keys.add(t.key)
  for (const text of [t.summary, ...t.description, ...t.acceptance, lab.steps[0].how, lab.steps.at(-1).how]) if (BANNED.test(text)) problems.push(`${where}: wording "${text.slice(0, 60)}"`)
  // the answers of the questions, one step later than in the lab, as the step that picks up the ticket comes first
  const answers = Object.fromEntries(Object.entries(base.answers ?? {}).map(([i, v]) => [Number(i) + 1, v]))
  const subs = (s) => lab.steps.map((st, i) => (st.ticket ? null : stepDone(st, i, s, answers))).filter((x) => x !== null)
  let s = lab.start()
  if (!s.mail.some((m) => m.source === 'Jira' && m.subject.includes(t.key))) problems.push(`${where}: no assignment mail`)
  // the solution played before the ticket is picked up must not count
  const early = base.solve(s)
  if (subs(early).some((d, i) => d && !lab.steps.filter((x) => !x.ticket)[i].ask)) problems.push(`${where}: work counts before the ticket is In Progress`)
  s = base.solve(startWork(s))
  if (!s.jira?.started) problems.push(`${where}: the solution dropped the ticket state`)
  const done = subs(s)
  if (statusOf(s.jira, done) !== 'In Review') problems.push(`${where}: not In Review after the solution (${done.filter(Boolean).length} of ${done.length} sub-tasks)`)
  s = review(s, t)
  if (!closeError(s, 'In Review', t)) problems.push(`${where}: closes without a comment`)
  s = addComment(s, t, 'Root cause and fix written here.')
  if (closeError(s, 'In Review', t)) problems.push(`${where}: does not close after the comment`)
  s = close(s, t)
  if (!labDone(lab, s, answers)) problems.push(`${where}: lab not done after the ticket is closed`)
})
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`All ${PLATFORM_LABS.length} guided labs run through their Jira ticket.`)
