// Every failure of the Failure Lab can be opened in Studio: a file at the starting values fails the check, and a file with
// the passing values passes it, so what the learner fixes in Studio is judged exactly as the boxes of the page are.
import { SYSTEMS } from '../src/failure-lab/systems/index.js'
import { checkFailure, failureFile } from '../src/studio/failure.js'
import { checkIncident, fixedText, holds, incidentText, studioChanges, textChanges } from '../src/lab/incident-file.js'
import { SECOND } from '../src/lab/incidents/index.js'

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
// the fix written another way: spaces, line breaks, indentation, comments and namespaces are the learner's own
const WAYS = {
  'one line': (t) => t.replace(/\n\s*/g, ' '),
  'indented again': (t) => t.replace(/\n[ \t]*/g, '\n\t\t'),
  'spaces around signs': (t) => t.replace(/([{}()[\],])/g, ' $1 '),
  'a line before every tag': (t) => t.replace(/<(?!\?|!)/g, '\n  <'),
  'a comment and a namespace more': (t) => t.replace(/<mule /, '<mule xmlns:doc="http://www.mulesoft.org/schema/mule/documentation" ').replace(/\n<\/mule>/, '\n<!-- fixed -->\n</mule>'),
  'comments removed': (t) => t.replace(/<!--[\s\S]*?-->/g, ''),
}
for (const sys of SYSTEMS) {
  for (const f of sys.failures) {
    for (const [way, change] of Object.entries(WAYS)) {
      // a property that stands in a comment of the file is part of the fix
      if (way === 'comments removed' && f.id === 'sqlserver-ag-failover') continue
      const done = checkIncident(f, change(fixedText(f)))
      if (!done.ok) problems.push(`${f.id}: the fix with ${way} does not pass${done.notes ? `: ${done.notes.filter((x) => !x.ok).map((x) => x.id).join(',')}` : ''}`)
    }
  }
}
// the Anypoint Task view: every listed change starts unticked and the fix ticks it; the same for the second change
const comments = (f) => Object.fromEntries(Object.entries(f.guide.edit.pass).filter(([, v]) => /^\s*<!--(?:(?!-->)[\s\S])*-->\s*$/.test(v)))
for (const sys of SYSTEMS) {
  for (const f of sys.failures) {
    const changes = studioChanges(f)
    if (!changes.length) problems.push(`${f.id}: the task view lists no change`)
    const first = checkIncident(f, incidentText(f, comments(f)))
    for (const c of changes) if (first.notes?.find((x) => x.id === c.id)?.ok) problems.push(`${f.id}: the change ${c.id} is ticked at the start`)
    const later = SECOND[f.id]
    if (!later?.built) continue
    const rows = (later.files ?? []).flatMap((x) => textChanges(x.path, x.before, x.after).map((c) => [x, c]))
    if (!rows.length) problems.push(`${f.id}: the task view lists no second change`)
    for (const [x, c] of rows) {
      if (!c.moved && holds(x.before, c)) problems.push(`${f.id}: a second change is ticked at the start`)
      if (!holds(x.after, c)) problems.push(`${f.id}: a second change is not ticked by its fix`)
    }
  }
}
if (problems.length) {
  console.error(problems.join('\n'))
  console.error(`\n${problems.length} problems in ${n} failures.`)
  process.exit(1)
}
console.log(`All ${n} failures open in Studio and can be checked there.`)
