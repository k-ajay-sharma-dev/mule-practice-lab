// Go-live part 23, Merchandise Hub from requirement to Production: the Studio tasks (the starting projects tick nothing, the
// model answers tick every line and their MUnit suites pass in the simulator, and fail when the flow is wrong), and the
// behaviour the steps rely on. The walk through every step is check-platform.js.
import assert from 'node:assert/strict'
import { fromXml } from '../src/flow/import.js'
import { checkFix } from '../src/studio/lab-task.js'
import { runSuites } from '../src/studio/munit.js'
import { PLATFORM_LABS, stepDone } from '../src/lab/platform-labs.js'
import { advance, appNamed, MINUTE, newApp } from '../src/lab/platform.js'
import { sideView } from '../src/lab/platform-sides.js'
import { approveProposal } from '../src/lab/brightmart-merch.js'
import { runFeed } from '../src/lab/brightmart-merch-feeds.js'
import { deploySecrets, secretRows } from '../src/lab/brightmart-secrets.js'
import { APPS, MASTER_APP, ORDERS_APP, SALES_APP } from '../src/lab/failures/golive-26/base.js'
import { SUITE } from '../src/lab/failures/golive-26/studio.js'

const lab = PLATFORM_LABS.find((l) => l.id === 'p-golive-26')
assert.ok(lab, 'the lab p-golive-26 is registered')
const start = JSON.parse(JSON.stringify(lab.start()))

const designOf = (files) => (path) => {
  try {
    return { design: fromXml(files[path]).design }
  } catch {
    return { design: null } // a file without a flow, as Studio reads it
  }
}
const run = (files) => runSuites(files, designOf(files)).flatMap((s) => (s.error ? assert.fail(s.error) : s.tests))
for (const app of APPS) {
  const task = start.studioTasks[app]
  const project = start.studio.find((p) => p.name === app)
  const ticked = checkFix(task.checks, project.files).filter((r) => r.pass)
  assert.equal(ticked.length, 0, `${app}: ticked at the start: ${ticked.map((r) => r.label).join(' | ')}`)
  const files = { ...project.files, ...task.fixedFiles }
  const left = checkFix(task.checks, files).filter((r) => !r.pass)
  assert.equal(left.length, 0, `${app}: the model answer misses: ${left.map((r) => r.label).join(' | ')}`)
  for (const path of Object.keys(task.fixedFiles).filter((p) => p.startsWith('src/main/mule/') && !p.endsWith('global.xml'))) assert.doesNotThrow(() => fromXml(files[path]), `${app}: Studio reads ${path}`)
  if (files[SUITE(app)]) {
    const tests = run(files)
    assert.equal(tests.length, 2, `${app}: two MUnit tests`)
    for (const t of tests) assert.ok(t.pass, `${app} ${t.name}: ${t.lines.map((l) => l.text).join('; ')}`)
    // a flow that forgets what it sent (or stores before it sends) fails a test
    const main = `src/main/mule/${app}.xml`
    const broken = { ...files, [main]: files[main].replace(/<choice>\s*<when [^>]*>/, '<choice><when expression="#[true]">').replace(/<os:store [\s\S]*?<\/os:store>/, '') }
    assert.ok(run(broken).some((t) => !t.pass), `${app}: the tests notice a flow that does not store`)
  }
}

// the property sheet of the deploy steps is all a learner types: the step ticks with those lines and no more
for (const [title, env] of [['Deploy the three apps to Sandbox', 'Sandbox'], ['Deploy the same jars to Production', 'Production']]) {
  const step = lab.steps.find((x) => x.title === title)
  const s = structuredClone(start)
  for (const block of step.code.split('\n\n')) {
    const [head, ...lines] = block.split('\n')
    const name = head.replace('# ', '')
    const props = Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
    s.apps.push(newApp(name, { env, props }))
  }
  // the Production step also needs the approved change
  s.release.tickets.push({ cis: APPS, state: 'Implement' })
  assert.ok(step.done(s), `${env}: the sheet alone ticks the step`)
}

const end = lab.solve(structuredClone(start))
lab.steps.forEach((step, i) => assert.ok(stepDone(step, i, end, lab.answers), `step ${i + 1} "${step.title}" is not met by the solution`))
for (const env of ['Sandbox', 'Production']) {
  for (const app of APPS) assert.equal(appNamed(end, app, env)?.status, 'Running', `${app} runs in ${env}`)
  const v = env === 'Production' ? sideView(end, env) : end
  assert.equal(v.merch.rejects.filter((r) => r.status === 'open').length, 0, `${env}: no open reject`)
  const refs = Object.values(v.sap.pos).map((p) => p.ref).filter((r) => r?.startsWith('PR-'))
  assert.equal(new Set(refs).size, refs.length, `${env}: one purchase order for each proposal`)
  assert.ok(refs.length >= 1, `${env}: a purchase order`)
}
// the other apps of the company were not touched by the secrets of these three
assert.equal(secretRows(end).filter((r) => r.status !== 'in sync').length, 0, 'every app matches Key Vault')
const all = deploySecrets(end, { env: 'all' })
assert.equal(all.run.restarted.length, 0, 'Deploy all applications restarts nothing')
assert.equal(all.run.status, 'succeeded')
// a night more adds nothing twice
const later = advance(end, 24 * 60 * MINUTE)
assert.equal(Object.keys(later.sap.pos).length, Object.keys(end.sap.pos).length, 'no purchase order by itself')
assert.equal(later.dailyJobErrors, undefined)

// a wrong SFTP password fails and writes nothing; nothing runs before the secrets are there
{
  const s = structuredClone(end)
  appNamed(s, SALES_APP, 'Sandbox').secrets['sftp.password'] = 'typed-by-hand'
  assert.equal(runFeed(s, 'stock', 'x').ok, false, 'a wrong SFTP password is refused')
  const t = structuredClone(start)
  assert.equal(runFeed(t, 'items', 'x').ok, false, 'no app, no feed')
  assert.equal(approveProposal(t, 'PR-0001', 'x').ok, false)
  assert.ok(!appNamed(advance(t, 5 * MINUTE), MASTER_APP, 'Sandbox'))
  assert.ok(!appNamed(t, ORDERS_APP, 'Production'))
}
console.log(`Go-live part 23: ${lab.steps.length} steps, 3 Studio tasks, MUnit and the behaviour of the apps. All checks passed.`)
