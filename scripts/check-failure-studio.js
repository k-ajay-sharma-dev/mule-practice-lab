// Every failure of the Failure Lab can be opened in Studio: a file at the starting values fails the check, and a file with
// the passing values passes it, so what the learner fixes in Studio is judged exactly as the boxes of the page are.
import { SYSTEMS } from '../src/failure-lab/systems/index.js'
import { checkFailure, failureFile } from '../src/studio/failure.js'

const problems = []
let n = 0
for (const sys of SYSTEMS) {
  for (const f of sys.failures) {
    n++
    const file = failureFile(f)
    const start = checkFailure(f, file)
    if (start.error) {
      problems.push(`${f.id}: ${start.error}`)
      continue
    }
    if (start.ok) problems.push(`${f.id}: the file as it starts already passes`)
    const done = checkFailure(f, failureFile(f, f.guide.edit.pass))
    if (done.error || !done.ok) problems.push(`${f.id}: the passing values do not pass in the file${done.error ? `: ${done.error}` : `: ${done.notes.filter((x) => !x.ok).map((x) => x.id).join(',')}`}`)
  }
}
if (problems.length) {
  console.error(problems.join('\n'))
  console.error(`\n${problems.length} problems in ${n} failures.`)
  process.exit(1)
}
console.log(`All ${n} failures open in Studio and can be checked there.`)
