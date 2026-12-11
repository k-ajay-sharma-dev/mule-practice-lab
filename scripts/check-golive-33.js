// Checks the Studio projects of go-live part 16: the model answers tick every line of their tasks, the empty projects tick
// none, and the MUnit tests of the model answers pass in the simulator. The steps themselves are checked by check-platform.
import assert from 'node:assert/strict'
import '../src/lab/platform-labs.js'
import { fromXml } from '../src/flow/import.js'
import { withProjects } from '../src/lab/failures/golive-33/studio.js'
import { checkFix } from '../src/studio/lab-task.js'
import { runSuites } from '../src/studio/munit.js'

const designOf = (files) => (path) => {
  try {
    return { design: fromXml(files[path]).design }
  } catch (e) {
    return { design: null, error: e.message }
  }
}
const state = withProjects({ studio: [], studioTasks: {} })
let tests = 0
for (const project of state.studio) {
  const task = state.studioTasks[project.name]
  const files = { ...project.files, ...task.fixedFiles }
  for (const line of checkFix(task.checks, files)) assert.ok(line.pass, `${project.name}: the model answer does not tick ${line.label}`)
  for (const line of checkFix(task.checks, project.files)) assert.ok(!line.pass, `${project.name}: the empty project already ticks ${line.label}`)
  const suites = runSuites(files, designOf(files))
  assert.ok(suites.length, `${project.name}: no MUnit suite`)
  for (const suite of suites) {
    assert.ok(!suite.error && suite.tests.length >= 2, `${project.name}: ${suite.error ?? 'fewer than two tests'}`)
    for (const test of suite.tests) {
      assert.ok(test.pass, `${project.name}, ${test.name}: ${JSON.stringify(test.lines)}`)
      tests += 1
    }
  }
}
console.log(`Go-live part 16: ${state.studio.length} Studio projects, ${tests} MUnit tests. All checks passed.`)
