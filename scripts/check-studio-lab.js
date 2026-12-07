// Studio inside the Platform Lab: a project imported from Exchange gets the APIkit scaffold, its flows read in the Studio
// reader, and what the learner does in Studio (API Autodiscovery in the main file, then Commit and push) moves the steps of
// the guide: "Import the specification into Studio" and "Add API Autodiscovery and commit it".
import { readdirSync } from 'node:fs'
import { fromXml } from '../src/flow/import.js'
import { commitStudio } from '../src/lab/github.js'
import { importSpec, newPlatform, saveStudioFiles, setStudio } from '../src/lab/platform.js'
import { e2eKit } from '../src/lab/platform-e2e-kit.js'
import { autodiscoveryOf, scaffoldXml, studioFiles } from '../src/studio/scaffold.js'
import { checkLabTask, projectCounts, requirementsOf, wrapMule } from '../src/studio/lab-task.js'

const problems = []
const ASSET = 'supplier-stock-api'
const RAML = `#%RAML 1.0
title: Supplier Stock API
version: v1
mediaType: application/json
/stock-files:
  get:
    description: The files
    responses:
      200:
        body:
          example: |
            [{"file":"a.csv","status":"loaded"}]
/stock-files/{name}:
  get:
    description: One file
    responses:
      200:
        body:
          example: |
            {"file":"a.csv","status":"loaded"}
`
const kit = e2eKit({ title: 'Supplier Stock API', assetId: ASSET, raml: RAML, calls: [['GET', '/stock-files']], mock: 'GET /stock-files', pkg: 'stock-pkg', name: 'supplier-stock', client: { name: 'Supply Ops Portal' }, label: 'stock' })

const base = kit.solve.design(newPlatform({ studioPkgs: { [ASSET]: 'stock-pkg' } }))
let s = base
if (!kit.check.published(s)) problems.push('the test setup did not publish the API')

// File > Import > API specification from Exchange
s = importSpec(s, ASSET)
const step = kit.steps.studio()
if (!step.done(s)) problems.push('importing the API does not finish the step "Import the specification into Studio"')
let project = s.studio.find((p) => p.name === ASSET)
const files = studioFiles(project)
const main = `src/main/mule/${ASSET}.xml`
const xml = files[main]
try {
  const d = fromXml(xml).design
  const names = d.flows.map((f) => f.name)
  if (!names.includes(`${ASSET}-main`)) problems.push(`the scaffold has no main flow (${names.join(', ')})`)
  if (d.flows.length < 3) problems.push(`the scaffold has ${d.flows.length} flows, expected the main flow and one per method`)
} catch (e) {
  problems.push(`the Studio reader cannot read the scaffold: ${e.message}`)
}
if (scaffoldXml(project) !== xml) problems.push('studioFiles does not use the scaffold')

// without autodiscovery the export step is not done; the learner adds the element in Studio, then Commit and push
if (kit.steps.export('', '').done(s)) problems.push('the export step is done before anything was added')
const edited = { ...files, [main]: xml.replace(`  <flow name="${ASSET}-main">`, `  <api-gateway:autodiscovery apiId="\${api.id}" flowRef="${ASSET}-main" doc:name="API Autodiscovery"/>\n\n  <flow name="${ASSET}-main">`) }
const found = autodiscoveryOf(edited, ASSET)
if (!found || found.apiId !== '${api.id}' || found.flowRef !== `${ASSET}-main`) problems.push(`the autodiscovery is not read back from the file: ${JSON.stringify(found)}`)
s = setStudio(saveStudioFiles(s, ASSET, edited), ASSET, { autodiscovery: found })
s = commitStudio(s, ASSET)
if (!kit.steps.export('', '').done(s)) problems.push('Commit and push after API Autodiscovery does not finish the export step')

// a wrong flow name must not finish it
let t = importSpec(base, ASSET)
t = commitStudio(setStudio(t, ASSET, { autodiscovery: { apiId: '${api.id}', flowRef: 'wrong-flow' } }), ASSET)
if (kit.steps.export('', '').done(t)) problems.push('a wrong flow name finishes the export step')

// the Studio task of the labs: the scaffold alone does not tick it, the model answer in the project does, and the lab
// accepts a project that carries the finished task (the solve of the guide marks it)
let labTasks = 0
for (const file of readdirSync(new URL('../src/lab/failures/', import.meta.url)).filter((f) => /^e2e-.*\.lab\.js$/.test(f))) {
  const lab = file.replace('.lab.js', '')
  const mod = await import(`../src/lab/failures/${file}`)
  const l = mod.LABS[0]
  const st = l.start()
  const entry = Object.entries(st.studioTasks ?? {})[0]
  if (!entry) continue
  labTasks++
  const [assetId, task] = entry
  let reqs
  try {
    reqs = requirementsOf(task.xml)
  } catch (e) {
    problems.push(`${lab}: the model answer does not read in Studio: ${e.message}`)
    continue
  }
  const designOf = (text) => ({ design: fromXml(text).design })
  const model = { 'src/main/mule/x.xml': wrapMule(task.xml) }
  const have = projectCounts(model, (p) => designOf(model[p]))
  if (!checkLabTask(reqs, have).every((r) => r.pass)) problems.push(`${lab}: the model answer does not tick its own task`)
  const scaffold = { 'src/main/mule/x.xml': scaffoldXml({ name: assetId, version: '1.0.0', raml: `#%RAML 1.0\ntitle: t\n/x:\n  get:\n    responses:\n      200:\n        body:\n          example: |\n            {"a":1}\n` }) }
  const bare = projectCounts(scaffold, (p) => designOf(scaffold[p]))
  if (checkLabTask(reqs, bare).every((r) => r.pass)) problems.push(`${lab}: the scaffold alone already ticks the task`)
  const task2 = l.steps.find((x) => /Task tab/.test(x.how ?? '') && !x.code)
  if (!task2) problems.push(`${lab}: no step tells the learner about the Task tab, or the step still shows the code`)
  else if (task2.done(st)) problems.push(`${lab}: the Studio step is done at the start`)
  const exportStep = l.steps.find((x) => /Autodiscovery/.test(x.title ?? ''))
  if (exportStep?.code) problems.push(`${lab}: the autodiscovery step still shows the finished code`)
}
if (labTasks < 3) problems.push(`only ${labTasks} labs have a Studio task`)

// the API-led build lab: ten APIs, each with a Studio task folded into its "Import it into Studio" step
{
  const { LABS } = await import('../src/lab/failures/led-build.lab.js')
  const l = LABS[0]
  const st = l.start()
  const tasks = Object.entries(st.studioTasks ?? {})
  if (tasks.length !== 10) problems.push(`led-build: ${tasks.length} Studio tasks, expected 10`)
  const designOf = (files) => (path) => ({ design: fromXml(files[path]).design })
  for (const [assetId, task] of tasks) {
    const reqs = requirementsOf(task.xml)
    const model = { 'src/main/mule/x.xml': wrapMule(task.xml) }
    if (!checkLabTask(reqs, projectCounts(model, designOf(model))).every((r) => r.pass)) problems.push(`led-build ${assetId}: the model answer does not tick its own task`)
    const scaffold = { 'src/main/mule/x.xml': scaffoldXml({ name: assetId, version: '1.0.0', raml: `#%RAML 1.0\ntitle: t\n/x:\n  get:\n    responses:\n      200:\n        body:\n          example: |\n            {"a":1}\n` }) }
    if (checkLabTask(reqs, projectCounts(scaffold, designOf(scaffold))).every((r) => r.pass)) problems.push(`led-build ${assetId}: the scaffold alone ticks the task`)
  }
  const studioSteps = l.steps.filter((x) => /Import it into Studio/.test(x.title))
  if (studioSteps.length !== 10 || studioSteps.some((x) => x.code || !/Task tab/.test(x.how))) problems.push('led-build: the ten Studio steps must mention the Task tab and show no code')
}

// the troubleshooting labs that got a fix task (studio-fix.js): the project holds the fault, the checks fail on it and pass on
// the fixed flow, and the Studio step is in the lab and not done at the start
{
  const { STUDIO_FIX } = await import('../src/lab/studio-fix.js')
  const { PLATFORM_LABS } = await import('../src/lab/platform-labs.js')
  const { checkFix } = await import('../src/studio/lab-task.js')
  const { markStudioTask } = await import('../src/lab/platform.js')
  const STYLE = /\b(simply|just|easy|easily|easier|simpler)\b|[–—]| - /i
  for (const [id, cfg] of Object.entries(STUDIO_FIX)) {
    const l = PLATFORM_LABS.find((x) => x.id === id)
    if (!l) { problems.push(`${id}: no such lab`); continue }
    const st = l.start()
    const p = st.studio.find((x) => x.name === cfg.app)
    const task = st.studioTasks?.[cfg.app]
    const build = !cfg.checks
    const step = l.steps.find((x) => x.title === (cfg.title ?? (build ? 'Build the flow in Studio' : 'Find the cause in Studio and fix the flow')))
    if (!p || !task || !step) { problems.push(`${id}: the project, the task or the step is missing`); continue }
    if (build) {
      // a build task (a setup lab): an empty project, the model answer lists the components
      const designOf = (files) => (path) => {
        try { return { design: fromXml(files[path]).design } } catch { return { design: null } }
      }
      let reqs = []
      try { reqs = requirementsOf(cfg.xml) } catch (e) { problems.push(`${id}: the model answer does not read in Studio: ${e.message}`); continue }
      if (reqs.length < 4) problems.push(`${id}: the build task has only ${reqs.length} components`)
      const model = { 'src/main/mule/x.xml': wrapMule(cfg.xml) }
      if (!checkLabTask(reqs, projectCounts(model, designOf(model))).every((r) => r.pass)) problems.push(`${id}: the model answer does not tick its own task`)
      if (checkLabTask(reqs, projectCounts(p.files, designOf(p.files))).some((r) => r.pass)) problems.push(`${id}: the empty project already ticks a line`)
      if (step.done(st) || !step.done(markStudioTask(st, cfg.app))) problems.push(`${id}: the Studio step is not done exactly when the task is done`)
      if (STYLE.test(`${cfg.how} ${step.title}`)) problems.push(`${id}: wording in the Studio step`)
      continue
    }
    if (step.done(st)) problems.push(`${id}: the Studio step is done at the start`)
    if (!step.done(markStudioTask(st, cfg.app))) problems.push(`${id}: the Studio step is not done when the task is done`)
    if (STYLE.test(`${cfg.how} ${cfg.brief} ${step.title}`)) problems.push(`${id}: wording in the Studio step or its brief`)
    if (!cfg.checks || cfg.checks.length < 6) problems.push(`${id}: fewer than six checks`)
    // a fix task is a project too: the fault sits in one file of several, and the other files are healthy
    if (cfg.checks && !cfg.build) {
      const muleFiles = Object.entries(p.files).filter(([f]) => /^src\/main\/mule\/.+\.xml$/.test(f) && /<(?:sub-)?flow\s/.test(p.files[f]))
      const nFlows = muleFiles.reduce((n, [, t]) => n + (t.match(/<(?:sub-)?flow\s/g) ?? []).length, 0)
      if (muleFiles.length < 3) problems.push(`${id}: the project with the fault has ${muleFiles.length} Mule files with a flow, at least 3`)
      if (nFlows < 4) problems.push(`${id}: the project with the fault has ${nFlows} flows and sub-flows, at least 4`)
    }
    try {
      const broken = checkFix(cfg.checks, p.files)
      if (broken.every((r) => r.pass)) problems.push(`${id}: the fault already passes every check`)
      if (broken.every((r) => !r.pass)) problems.push(`${id}: the fault fails every check, so the learner has nothing to keep`)
      const fixedFiles = { ...p.files, [`src/main/mule/${cfg.app}.xml`]: wrapMule(cfg.fixed ?? ''), ...cfg.fixedFiles }
      const fixed = checkFix(cfg.checks, fixedFiles)
      if (!fixed.every((r) => r.pass)) problems.push(`${id}: the fixed flow fails: ${fixed.filter((r) => !r.pass).map((r) => r.label).join(' | ')}`)
      for (const [name, xml] of [['the flow with the fault', cfg.xml], ['the fixed flow', cfg.fixed]]) {
        if (!xml) continue
        try {
          fromXml(wrapMule(xml))
        } catch (e) {
          problems.push(`${id}: Studio cannot read ${name}: ${e.message}`)
        }
      }
    } catch (e) {
      problems.push(`${id}: a check is not a valid pattern: ${e.message}`)
    }
  }
}

// the labs that got a Studio step (studio-infuse.js): the step is in, the task reads, the model answer ticks it
{
  const { STUDIO_INFUSE } = await import('../src/lab/studio-infuse.js')
  const { PLATFORM_LABS } = await import('../src/lab/platform-labs.js')
  const designOf = (files) => (path) => ({ design: fromXml(files[path]).design })
  for (const [id, cfg] of Object.entries(STUDIO_INFUSE)) {
    const l = PLATFORM_LABS.find((x) => x.id === id)
    if (!l) { problems.push(`${id}: no such lab`); continue }
    const st = l.start()
    const step = l.steps.find((x) => /Import the specification into Studio and build the flow/.test(x.title))
    if (!step || step.done(st) || !/Task tab/.test(step.how)) problems.push(`${id}: the Studio step is missing, done at the start, or without the Task tab`)
    if (st.studioTasks[cfg.assetId].checks) continue // a project task: checked below
    const reqs = requirementsOf(st.studioTasks[cfg.assetId].xml)
    const model = { 'src/main/mule/x.xml': wrapMule(st.studioTasks[cfg.assetId].xml) }
    if (!checkLabTask(reqs, projectCounts(model, designOf(model))).every((r) => r.pass)) problems.push(`${id}: the model answer does not tick its own task`)
    if (st.studioPkgs[cfg.assetId] !== cfg.pkg) problems.push(`${id}: the Studio package is not set at the start`)
  }
}

// the labs of the group Anypoint Studio: an empty project, the model answer of a flow problem as the task
{
  const { STUDIO_LABS } = await import('../src/lab/studio-task-labs.js')
  const { markStudioTask } = await import('../src/lab/platform.js')
  if (STUDIO_LABS.length < 6) problems.push(`only ${STUDIO_LABS.length} Studio labs`)
  for (const l of STUDIO_LABS) {
    const st = l.start()
    const [name, task] = Object.entries(st.studioTasks)[0]
    const designOf = (files) => (path) => {
      try {
        return { design: fromXml(files[path]).design }
      } catch {
        return { design: null } // a file without a flow, as Studio reads it
      }
    }
    const reqs = requirementsOf(task.xml)
    if (!reqs.length) problems.push(`${l.id}: the task has no components`)
    const p = st.studio.find((x) => x.name === name)
    if (!p || p.taskDone || p.jar) problems.push(`${l.id}: the project is missing or already done at the start`)
    if (checkLabTask(reqs, projectCounts(p.files, designOf(p.files))).some((r) => r.pass)) problems.push(`${l.id}: the empty project already ticks a line`)
    const model = { 'src/main/mule/x.xml': wrapMule(task.xml) }
    if (!checkLabTask(reqs, projectCounts(model, designOf(model))).every((r) => r.pass)) problems.push(`${l.id}: the model answer does not tick its own task`)
    if (l.steps[0].done(st) || l.steps[1].done(st)) problems.push(`${l.id}: a step is done at the start`)
    if (l.steps[1].done(markStudioTask(st, name))) problems.push(`${l.id}: the commit step is done before the commit`)
  }
}

// the project tasks (studio-project.js): a build task is a project of several files, several flows and failure scenarios.
// The checks fail on the starting project and pass on the model answer, and the model answer is a real project.
{
  const { PROJECTS } = await import('../src/lab/studio-project.js')
  const { PLATFORM_LABS } = await import('../src/lab/platform-labs.js')
  const { checkFix } = await import('../src/studio/lab-task.js')
  const STYLE = /\b(simply|just|easy|easily|easier|simpler)\b|[–—]| - /i
  let n = 0
  for (const lab of PLATFORM_LABS) {
    const st = lab.start()
    for (const [key, task] of Object.entries(st.studioTasks ?? {})) {
      if (!task.build) continue
      n++
      const id = `${lab.id}/${key}`
      const where = (m) => problems.push(`${id}: ${m}`)
      const files = task.fixedFiles ?? {}
      const mule = Object.keys(files).filter((p) => /^src\/main\/mule\/.+\.xml$/.test(p))
      if (mule.length < 3) where(`${mule.length} Mule files in the model answer, at least 3`)
      let flows = 0
      for (const p of mule) {
        try {
          if (/<(?:sub-)?flow\s/.test(files[p])) fromXml(files[p])
          else if (!/<mule[\s>]/.test(files[p]) || !/<\/mule>/.test(files[p])) throw new Error('not a Mule file')
          flows += (files[p].match(/<(?:sub-)?flow\s/g) ?? []).length
        } catch (e) {
          where(`Studio cannot read ${p}: ${e.message}`)
        }
      }
      if (flows < 4) where(`${flows} flows and sub-flows, at least 4`)
      const groups = [...new Set(task.checks.map((c) => c.group))]
      if (task.checks.some((c) => !c.group)) where('a check has no group')
      if (!groups.some((g) => /failure/i.test(g ?? ''))) where('no group of failure scenarios')
      else if (task.checks.filter((c) => /failure/i.test(c.group ?? '')).length < 3) where('fewer than 3 failure scenario checks')
      if (!files['src/main/resources/config.yaml'] || !task.checks.some((c) => /config\.yaml/.test(c.in ?? ''))) where('no config.yaml in the model answer or no check on it')
      if (task.checks.length < 12) where(`${task.checks.length} checks, at least 12`)
      if (!task.brief || task.brief.length < 120) where('the brief is missing or too short')
      if (STYLE.test(`${task.brief} ${task.checks.map((c) => c.label).join(' ')}`)) where('wording in the brief or the checks')
      // the starting project: the project of the lab, or the APIkit scaffold of an import
      const p = st.studio?.find((x) => x.name === key)
      const start = p?.files ?? { 'src/main/mule/scaffold.xml': scaffoldXml({ name: key, version: '1.0.0', raml: `#%RAML 1.0\ntitle: t\n/x:\n  get:\n    responses:\n      200:\n        body:\n          example: |\n            {"a":1}\n` }), 'src/main/resources/config.yaml': 'http:\n  port: "8081"\n' }
      try {
        const before = checkFix(task.checks, start)
        if (before.some((r) => r.pass)) where(`the starting project already passes: ${before.filter((r) => r.pass).map((r) => r.label).join(' | ')}`)
        const after = checkFix(task.checks, { ...start, ...files })
        if (!after.every((r) => r.pass)) where(`the model answer fails: ${after.filter((r) => !r.pass).map((r) => r.label).join(' | ')}`)
      } catch (e) {
        where(`a check is not a valid pattern: ${e.message}`)
      }
    }
  }
  console.log(`${n} project tasks checked`)
}

// Run and Debug: a task that brings a backend (scenario) must run as its model answer says. Each run sends a request to the
// project made of the model answer, with a failure case switched on or not, and compares what came back.
{
  const { PLATFORM_LABS } = await import('../src/lab/platform-labs.js')
  const { projectDesign, execute, scenarioOf } = await import('../src/studio/run.js')
  const { wrapMule } = await import('../src/studio/lab-task.js')
  let tasks = 0, runs = 0
  const REQUIRE = process.env.REQUIRE_RUNS === '1'
  for (const lab of PLATFORM_LABS) {
    const st = lab.start()
    for (const [key, task] of Object.entries(st.studioTasks ?? {})) {
      if (!task.checks) continue
      const id = `${lab.id}/${key}`
      const fix = !task.build
      const p = st.studio?.find((x) => x.name === key)
      const scaffoldFree = !fix || p
      if (!task.runs && !task.scenario) { if (REQUIRE) problems.push(`${id}: no scenario and no runs: Run has nothing to run against`); continue }
      tasks++
      const where = (m) => problems.push(`${id}: ${m}`)
      const cases = task.cases ?? []
      if (!task.scenario) where('runs without a scenario')
      if (cases.length < (fix ? 1 : 3)) where(`${cases.length} failure cases, at least ${fix ? 1 : 3}`)
      if ((task.requests ?? []).length < 2) where('fewer than 2 suggested requests')
      if ((task.runs ?? []).length < (fix ? 2 : 4)) where(`${(task.runs ?? []).length} runs, at least ${fix ? 2 : 4}`)
      for (const c of cases) if (!(task.runs ?? []).some((r) => r.case === c.label)) where(`no run uses the failure case "${c.label}"`)
      const files = fix ? { ...p.files, [`src/main/mule/${key}.xml`]: wrapMule(st.studioTasks[key].fixed || ''), ...task.fixedFiles } : { ...task.fixedFiles }
      const designOf = (path) => {
        try { return { design: fromXml(files[path]).design } } catch { return { design: null } }
      }
      const design = projectDesign(files, designOf)
      for (const r of task.runs ?? []) {
        runs++
        try {
          const c = r.case ? cases.find((x) => x.label === r.case) : null
          if (r.case && !c) { where(`run "${r.label}": no failure case "${r.case}"`); continue }
          const res = execute(design, scenarioOf(files, task.scenario, c?.patch), r.trigger)
          const e = r.expect ?? {}
          const response = res.response
          const logs = (res.logs ?? []).map((l) => l.message).join('\n')
          const trace = (res.trace ?? []).filter((t) => t.kind === 'handler').map((t) => t.text).join('\n')
          const bad = []
          if (e.status !== undefined && response?.status !== e.status) bad.push(`status ${response?.status}, expected ${e.status}${response ? ` (${JSON.stringify(response.body).slice(0, 120)})` : ''}`)
          if (e.bodyHas && !new RegExp(e.bodyHas, 'i').test(JSON.stringify(response?.body ?? ''))) bad.push(`body does not match ${e.bodyHas}: ${JSON.stringify(response?.body ?? '').slice(0, 120)}`)
          if (e.logHas && !new RegExp(e.logHas, 'i').test(logs)) bad.push(`logs do not match ${e.logHas}`)
          if (e.handled && !new RegExp(e.handled, 'i').test(trace)) bad.push(`no error handler matching ${e.handled} ran`)
          if (!Object.keys(e).length) bad.push('the run expects nothing')
          if (bad.length) where(`run "${r.label}": ${bad.join('; ')}`)
        } catch (err) {
          where(`run "${r.label}" threw: ${err.message}`)
        }
      }
    }
  }
  console.log(`${tasks} tasks run, ${runs} runs`)
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log('Studio in the lab: import, scaffold, API Autodiscovery and Commit and push all move the steps.')
