// The sample project of the Studio screen ships an MUnit suite. Every test of it must pass in the runner, and the runner
// must fail what it should: a wrong assertion, a call count that is off, an error nobody expected.
import { fromXml } from '../src/flow/import.js'
import { runSuites } from '../src/studio/munit.js'
import { sampleProject } from '../src/studio/sample.js'

const files = sampleProject().files
const designOf = (path) => ({ design: fromXml(files[path]).design, error: null })
const problems = []

const suites = runSuites(files, designOf)
const tests = suites.flatMap((s) => s.tests)
if (!tests.length) problems.push('the sample suite has no tests')
for (const t of tests) if (!t.pass) problems.push(`sample test "${t.name}" fails: ${t.lines.filter((l) => !l.ok).map((l) => l.text).join(' | ')}`)

// the same suite with things broken must report failures
const broken = (from, to, why) => {
  const copy = { ...files, 'src/test/munit/orders-test-suite.xml': files['src/test/munit/orders-test-suite.xml'].replace(from, to) }
  const r = runSuites(copy, designOf).flatMap((s) => s.tests)
  if (r.every((t) => t.pass)) problems.push(`the runner passes a broken suite: ${why}`)
}
broken('equalTo(2)', 'equalTo(3)', 'a wrong expected count')
broken('times="1"', 'times="2"', 'a wrong call count')
broken('expectedErrorType="DB:CONNECTIVITY"', 'expectedErrorType="HTTP:TIMEOUT"', 'the wrong error type')
broken('<flow-ref name="post-order-flow"/>', '<flow-ref name="no-such-flow"/>', 'a flow that does not exist')

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`MUnit: ${tests.length} sample tests pass and four broken suites fail as they should.`)
