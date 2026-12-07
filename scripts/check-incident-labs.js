// Every failure is a Platform Lab incident that can be solved: no step is done at the start, a wrong build does not
// finish it, and the path of the learner (quick action, fix in Studio, commit, redeploy, second fix) finishes every step.
// Run: node scripts/check-incident-labs.js [systemId]
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) }
globalThis.window = globalThis.window ?? { addEventListener() {}, removeEventListener() {} }

const { SYSTEMS } = await import('../src/failure-lab/systems/index.js')
await import('../src/lab/platform-failure-packages.js')
const { incidentLab, incidentApp, packages, simOf } = await import('../src/lab/incident.js')
const { incidentPath, incidentText } = await import('../src/lab/incident-file.js')
const { QUICK } = await import('../src/lab/incidents/index.js')
const { advance, MINUTE, saveStudioFiles, stopApp } = await import('../src/lab/platform.js')
const { commitStudio } = await import('../src/lab/github.js')
const { withTicket } = await import('../src/lab/jira.js')

const only = process.argv[2]
const problems = []
let n = 0
let index = 0
let actions = 0
for (const sys of SYSTEMS) {
  for (const f of sys.failures) {
    index++
    if (only && sys.id !== only) continue
    n++
    const bad = (msg) => problems.push(`${f.id}: ${msg}`)
    try {
      const lab = incidentLab(sys, f, index)
      const first = lab.start()
      const done = (state, answers) => lab.steps.map((x, i) => (x.ask ? answers[i] === x.right : Boolean(x.done(state))))
      done(first, {}).forEach((d, i) => d && bad(`step "${lab.steps[i].title}" is done at the start`))
      const app = incidentApp(first, f)
      if (!app.logs.some((l) => l.level !== 'INFO') && !app.logs.length) bad('the application has no logs')
      if (!first.mail.length) bad('no mail')
      // committing the project as found does not build the fix
      const same = commitStudio(saveStudioFiles(first, f.app, { ...first.studio[0].files, [incidentPath(f)]: incidentText(f) }), f.app)
      if (same.studio[0].pkg !== packages(f).wrong) bad(`an unchanged project builds ${same.studio[0].pkg}`)
      // the action in its console is not done before the learner does it, and doing it moves the application
      if (lab.settle(first).apps[0].store.sim.quickOk) bad('the action for tonight is done at the start')
      const act = QUICK[f.id]
      if (act) {
        actions++
        const after = act.solve(act.stops ? lab.settle(stopApp(first, f.app)) : first, f)
        if (!lab.settle(after).apps[0].store.sim.quickOk) bad(`doing the action in ${act.where} is not seen`)
      }
      const solved = lab.solve(first)
      done(solved, lab.answers).forEach((d, i) => d || bad(`step "${lab.steps[i].title}" is not done after solving`))
      if (!simOf(solved, f).done) bad('the simulator is not done')
      // the logs recover: nothing at ERROR while the fixed version runs
      const later = advance(solved, 10 * MINUTE)
      const errors = incidentApp(later, f).logs.filter((l) => l.t > solved.clock && l.level === 'ERROR')
      if (errors.length) bad(`errors after the fix: ${errors[0].text}`)
      // with the ticket, as the console runs it
      const ticketed = withTicket(lab, -1)
      if (ticketed.steps.length !== lab.steps.length + 2) bad('ticket steps')
      JSON.stringify(ticketed.start())
    } catch (e) {
      bad(e.stack.split('\n').slice(0, 3).join(' '))
    }
  }
}
if (problems.length) {
  console.error(problems.join('\n'))
  console.error(`\n${problems.length} problems in ${n} incident labs.`)
  process.exit(1)
}
console.log(`All ${n} incident labs can be solved, ${actions} with the action for tonight in its own console.`)
