// Go-live part 17, browsing and prices: the six Studio tasks (nothing but the kept line ticks at the start, the model
// answers tick every line and their MUnit suites pass in the simulator, and fail when a flow is wrong), and the state the
// steps rely on. The walk through every step is also part of check-platform.js.
import assert from 'node:assert/strict'
import { fromXml } from '../src/flow/import.js'
import { checkFix } from '../src/studio/lab-task.js'
import { PLATFORM_LABS, stepDone } from '../src/lab/platform-labs.js'
import { secretRows } from '../src/lab/brightmart-secrets.js'
import { APPS, PRD, SBX, SHOP } from '../src/lab/failures/golive-27/base.js'
import { munitOf } from '../src/lab/failures/golive-27/studio.js'

const lab = PLATFORM_LABS.find((l) => l.id === 'p-golive-27')
assert.ok(lab, 'the lab p-golive-27 is registered')
const start = JSON.parse(JSON.stringify(lab.start()))
for (const env of [SBX, PRD]) assert.ok(!start.apps.some((a) => a.env === env && APPS.includes(a.name)), `no app of the lab runs in ${env} at the start`)

for (const app of APPS) {
  const task = start.studioTasks[app]
  const project = start.studio.find((p) => p.name === app)
  const ticked = checkFix(task.checks, project.files).filter((r) => r.pass && r.group !== 'Keep what works')
  assert.equal(ticked.length, 0, `${app}: ticked at the start: ${ticked.map((r) => r.label).join(' | ')}`)
  const files = { ...project.files, ...task.fixedFiles }
  const left = checkFix(task.checks, files).filter((r) => !r.pass)
  assert.equal(left.length, 0, `${app}: the model answer misses: ${left.map((r) => r.label).join(' | ')}`)
  for (const path of Object.keys(files).filter((p) => p.startsWith('src/main/mule/') && !p.endsWith('global.xml'))) assert.doesNotThrow(() => fromXml(files[path]), `${app}: Studio reads ${path}`)
  const result = munitOf({ files })
  assert.ok(result.total > 0, `${app}: has an MUnit test`)
  assert.deepEqual(result.failed, [], `${app}: its MUnit tests pass`)
  // without the global error handler or with the transform gone, a test notices
  const main = `src/main/mule/${app}.xml`
  const broken = { ...files, [main]: files[main].replace(/<ee:transform[\s\S]*?<\/ee:transform>/g, '') }
  assert.ok(munitOf({ files: broken }).failed.length > 0, `${app}: the tests notice a flow without its mapping`)
}

const end = lab.solve(structuredClone(start))
lab.steps.forEach((step, i) => {
  assert.ok(stepDone(step, i, end, lab.answers), `step ${i + 1} is not ticked after the solution: ${step.title}`)
})
for (const env of [SBX, PRD]) {
  const rows = secretRows(end, { env }).filter((r) => APPS.includes(r.app))
  assert.ok(rows.length >= APPS.length * 2, `${env}: every app has its protected properties`)
  assert.deepEqual(rows.filter((r) => r.status !== 'in sync'), [], `${env}: every secret is the one of Key Vault`)
}
assert.equal(end.apps.find((a) => a.env === PRD && a.name === SHOP).status, 'Running')

console.log('check-golive-27: ok')
