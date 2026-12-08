// A production failure (failure-lab/systems) as a Platform Lab lab, made from its data: the incident mail and ticket,
// the application in Runtime Manager with the logs and counters of the failure, the faulty project in Studio, and the
// redeploy after which the logs recover. The failure simulator (failure-lab/engine.js) is the application: each minute
// of the lab clock is one of its ticks. Solved incidents are kept where the failures always were (fl.solved).
import { advance, at, deployApp, finishDeploys, jarsOf, mark, markStudioTask, MINUTE, newApp, newPlatform, saveStudioFiles, startApp, stopApp } from './platform.js'
import { registerPackages } from './platform-packages.js'
import { line } from './platform-log.js'
import { ask, OPS } from './platform-kit.js'
import { commitStudio } from './github.js'
import { registerBuild } from './studio-build.js'
import { FIX, OVERRIDES, QUICK, SECOND } from './incidents/index.js'
import { checkIncident, fixedText, incidentPath, incidentText, studioChanges } from './incident-file.js'
import { SEVERITY, start, step, tryQuick, trySecondCause, trySecondFix } from '../failure-lab/engine.js'
import { diagnosis } from '../failure-lab/diagnose.js'

export const incidentLabId = (failureId) => `fx-${failureId}`
export const failureIdOf = (labId) => (labId?.startsWith('fx-') ? labId.slice(3) : null)

// the three jars a project can build: as it was found, with a change that does not fix it, and fixed
export const packages = (f) => ({ broken: `fx-${f.id}`, wrong: `fx-${f.id}-wrong`, fixed: `fx-${f.id}-fixed`, second: `fx-${f.id}-second` })

const MAX_LOGS = 120
const level = (lvl) => (lvl === 'DEBUG' ? 'INFO' : lvl)
const errorType = (f) => /\b[A-Z][A-Z-]+:[A-Z_]+\b/.exec(f.error)?.[0] ?? 'MULE:UNKNOWN'
// the simulator keeps its own log and history for its page; the lab has the logs of the application
const trim = (sim) => ({ ...sim, log: [], history: {} })
const linesOf = (sim) => sim.log.map((l) => line(level(l.lvl), l.text))
const said = (sim, rows) => ({ ...sim, log: [...sim.log, ...rows.map(([lvl, text]) => ({ lvl, text }))] })

// one minute of the application that runs the jar of `kind`
export function tick(f, kind, before, config) {
  let sim = trim(before ?? start(f))
  if (kind === 'fixed' && sim.mode !== 'fixed') sim = said({ ...sim, mode: 'fixed', fixedAt: sim.tick, relapseAt: null, retested: false }, f.logs.deployed ?? [])
  if (kind !== 'fixed' && sim.mode === 'fixed') sim = { ...sim, mode: 'broken', retested: false, second: null, done: false }
  if (kind === 'wrong' && sim.wrongSeen !== config) {
    sim = said({ ...sim, wrongSeen: config }, (f.guide.edit.wrongLog ?? []).filter(([, text]) => !text.startsWith('Deploying')))
  }
  const mode = sim.mode
  const next = step(f, sim)
  return mode === 'patched' && next.mode === 'broken' ? { ...next, relapsed: true } : next
}

function packagesOf(f) {
  const fix = FIX[f.id]
  const ids = packages(f)
  const note = `${f.app}: ${f.flow.name}. ${f.flow.steps.map(([, name]) => name).join(', ')}.`
  const of = (kind) => ({
    note,
    schedules: [{ flow: f.flow.name, type: 'fixed', value: 1, unit: 'minutes', enabled: true }],
    run: {
      [f.flow.name]: ({ app, store }) => {
        const sim = tick(f, fix && store.systemFixed ? 'fixed' : kind, store.sim, app.config)
        const log = linesOf(sim)
        const errors = log.filter((l) => l.level === 'ERROR').length
        return { ok: errors === 0, ms: 400, log, errors, errorType: errors ? errorType(f) : undefined, store: { sim: trim(sim) } }
      },
    },
  })
  return { [ids.broken]: of('broken'), [ids.wrong]: of('wrong'), [ids.fixed]: of('fixed'), [ids.second]: of('fixed') }
}

export function registerIncident(f) {
  registerPackages(packagesOf(f))
  registerBuild(f.id, (files) => {
    const ids = packages(f)
    if (!checkIncident(f, files[incidentPath(f)]).ok) return QUICK[f.id]?.keeps?.(files) ? ids.broken : ids.wrong
    return SECOND[f.id]?.built?.(files) ? ids.second : ids.fixed
  })
}

// ---------- what the on-call person does in Runtime Manager ----------

export const incidentApp = (state, f) => state.apps.find((a) => a.incident === f.id && a.env === 'Sandbox')
export const simOf = (state, f) => incidentApp(state, f)?.store?.sim

// a change made to the running application: the simulator moves and what it prints goes to the application log
function act(state, f, move) {
  const sim = simOf(state, f)
  if (!sim) return state
  const next = move(trim(sim))
  if (next.mode === sim.mode && next.n === sim.n && next.second === sim.second && next.quickTries.length === sim.quickTries.length && next.secondTries.length === sim.secondTries.length) return state
  const s = structuredClone(state)
  const app = incidentApp(s, f)
  app.store = { ...app.store, sim: trim(next) }
  app.logs = [...app.logs, ...linesOf(next).map((l) => ({ ...l, t: s.clock, config: app.config }))].slice(-MAX_LOGS)
  return s
}
export const incidentQuick = (state, f, i) => act(state, f, (sim) => tryQuick(f, sim, i))
// the change for the second problem; the cause is asked by the lab step
export const incidentSecond = (state, f, i) =>
  act(state, f, (sim) => trySecondFix(f, sim.second === 'cause' ? trySecondCause(f, sim, f.second.causes.findIndex((c) => c.ok)) : sim, i))

// After every change of the lab state: the action for tonight done in its own console moves the application on
export function settle(state, f) {
  const later = SECOND[f.id]
  const now = simOf(state, f)
  // once the new problem is in the logs, Studio's task view turns to the second change
  const task = state.studioTasks?.[f.app]
  if (later?.path && now?.retested && task && !task.second) return settle({ ...state, studioTasks: { ...state.studioTasks, [f.app]: { ...task, second: true } } }, f)
  if (later && now?.retested && now.second !== 'done' && later.done(state, f)) return incidentSecond(state, f, f.second.fix.findIndex((o) => o.ok))
  const action = QUICK[f.id]
  const a = incidentApp(state, f)
  const sim = a?.store?.sim
  const fix = FIX[f.id]
  if (fix && a && fix.done(state, f) !== Boolean(a.store.systemFixed)) {
    const s = structuredClone(state)
    incidentApp(s, f).store.systemFixed = fix.done(state, f)
    return settle(s, f)
  }
  if (!action || !sim || sim.quickOk || sim.mode === 'fixed') return state
  if (action.stops && a.status === 'Stopped' && !a.store.stopped) {
    const s = structuredClone(state)
    incidentApp(s, f).store.stopped = true
    return s
  }
  return action.done(state, f) ? incidentQuick(state, f, f.quick.options.findIndex((o) => o.ok)) : state
}

// ---------- the lab ----------

const POM = (name) => `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>1.0.0</version>\n  <packaging>mule-application</packaging>\n</project>\n`
const EMPTY = '<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core">\n\n</mule>\n'

function filesOf(f) {
  const main = `src/main/mule/${f.app}.xml`
  // a box of the template whose answer is only a comment (what stands in config-prod.yaml, why a setting is safe) is
  // written from the start: the learner cannot guess its words, and it names the properties the fix needs
  const comments = Object.fromEntries(Object.entries(f.guide.edit.pass).filter(([, v]) => /^\s*<!--(?:(?!-->)[\s\S])*-->\s*$/.test(v)))
  return {
    [main]: EMPTY,
    [incidentPath(f)]: incidentText(f, comments),
    'src/main/resources/config.yaml': 'http:\n  port: "8081"\n',
    'pom.xml': POM(f.app),
    'mule-artifact.json': '{\n  "minMuleVersion": "4.6.0"\n}\n',
  }
}

const NIGHT = at(1, 2) // Tuesday 3 November, 02:00, the night the stories tell

function startState(sys, f) {
  registerIncident(f)
  const ids = packages(f)
  const app = newApp(f.app, { pkg: ids.broken, incident: f.id, updated: NIGHT - 24 * 60 * MINUTE })
  app.schedules = app.schedules.map((x) => ({ ...x, at: NIGHT + MINUTE }))
  const sim = start(f)
  app.store = { sim: trim(sim) }
  app.logs = [line('INFO', `Started app '${f.app}'`, 'org.mule.runtime.deployment'), ...linesOf(sim)].map((l) => ({ ...l, t: NIGHT, config: 1 }))
  let s = newPlatform({
    clock: NIGHT,
    apps: [app],
    studio: [{ name: f.app, assetId: f.app, version: '1.0.0', raml: '', autodiscovery: null, jar: null, pkg: ids.broken, incident: f.id, open: incidentPath(f), files: filesOf(f) }],
    studioTasks: { [f.app]: { incident: f.id, sys: sys.id, path: incidentPath(f) } },
  })
  QUICK[f.id]?.seed?.(s, f)
  FIX[f.id]?.seed?.(s, f)
  SECOND[f.id]?.seed?.(s, f)
  s = advance(s, 5 * MINUTE)
  const mail = (t, source, subject, body) => ({ t, to: OPS, source, subject, body })
  s.mail = [
    ...s.mail,
    // one mail with what is needed: the alert, and what the others already looked at that matters
    mail(NIGHT + 2 * MINUTE, 'On-call monitoring', `${f.severity} on ${f.app}: ${f.symptom}`, [`${SEVERITY[f.severity]}.`, f.guide.plain.happened, `What you see: ${f.error}`, ...f.guide.tools.filter((t) => t.relevant).map((t) => `${t.title}\n${t.text}`)].join('\n\n')),
  ]
  return s
}

// the lab made from the data of the failure, then what its system file changes
export function incidentLab(sys, f, index = 0) {
  const lab = generated(sys, f, index)
  return OVERRIDES[f.id]?.(lab, { sys, f }) ?? lab
}

function generated(sys, f, index) {
  registerIncident(f)
  const ids = packages(f)
  const d = diagnosis(sys, f)
  const studio = (s) => s.studio.find((p) => p.name === f.app)
  const app = (s) => incidentApp(s, f)
  const sim = (s) => simOf(s, f)
  const deployed = (s) => [ids.fixed, ids.second].includes(app(s)?.pkg) && app(s).status === 'Running'
  const later = SECOND[f.id]
  const secondRight = f.second?.fix.findIndex((o) => o.ok)
  const quick = QUICK[f.id]
  const fix = FIX[f.id]
  const right = f.quick.options.findIndex((o) => o.ok)
  const action = f.quick.options[right]
  const clock = (n) => `Press +${n} min in the lab bar (Move the lab clock)`
  const release = (file) => `In Studio, Project, Team, Commit and Push. The CI/CD pipeline builds ${file} into a new jar with the next version number.`
  const redeploy = `Runtime Manager, Applications, ${f.app}, Settings: choose the new jar under Application File and Apply Changes.`
  const inStudio = (n) => `Open Anypoint Studio (menu, Anypoint Studio) and finish the Anypoint Task: it lists the ${n} one by one, each with How to do it.`
  const press = (label) => `Runtime Manager, Applications, ${f.app}, Dashboard, section Incident: press the button "${label}".`
  const changes = fix ? [] : studioChanges(f)
  const fixFile = incidentPath(f).split('/').at(-1)
  const secondFix = f.second?.fix[secondRight]
  // a second change in Studio is released like the first: change, commit and push, redeploy
  const secondInStudio = Boolean(later?.built && later.path && (later.where === 'Studio' || later.database))
  const files = (s) => studio(s)?.files ?? {}
  const secondDone = (s) => sim(s)?.second === 'done'
  const secondSteps = !f.second
    ? []
    : [
        ask('Find the cause of the new problem', `The logs after the fix show something new: ${f.second.symptom} What is the cause?`, f.second.causes.map((c) => c.label), f.second.causes.findIndex((c) => c.ok), f.second.lesson),
        ...(secondInStudio
          ? [
              { title: secondFix.label, how: inStudio('new changes'), done: (s) => later.built(files(s)) || secondDone(s) },
              { title: 'Commit and push the second change', how: release(later.path.split('/').at(-1)), done: (s) => (studio(s)?.pkg === ids.second && Boolean(studio(s).jar)) || secondDone(s) },
              { title: 'Redeploy with the second change', how: redeploy, done: (s) => app(s)?.pkg === ids.second && app(s).status === 'Running' },
              ...(later.database ? [{ title: `Run the statement in ${later.database.where}`, how: later.database.how(f), done: (s) => later.database.done(s, f) }] : []),
            ]
          : [{ title: secondFix.label, how: later ? `${later.how(f)} ${secondFix.note}` : `${press(secondFix.label)} ${secondFix.note}`, done: secondDone }]),
      ]
  const steps = [
    { title: 'Read the incident mail', how: 'Open Inbox and read the alert. It says what happened tonight and what was already looked at.', done: (s) => Boolean(s.seen.inbox) },
    { title: `Open the logs of ${f.app}`, how: `Runtime Manager, Applications, ${f.app}, Logs. The Dashboard of the application has the counters of the night.`, done: (s) => Boolean(s.seen[`logs:${f.app}`]) },
    ask('Find the root cause', 'Read the logs, the counters and the mail. What is the root cause?', d.options, d.right, f.cause),
    // the data has to move again before the code changes
    { title: action.label, how: `${quick ? quick.how(f) : press(action.label)} ${action.note}`, done: (s) => Boolean(sim(s)?.quickOk || deployed(s)) },
    ...(f.quick.relapse ? [{ id: 'relapse', title: 'See whether the quick action holds', how: `${clock(f.quick.relapse + 2 > 5 ? 15 : 5)} until ${f.quick.relapse + 2} minutes have passed, then read the logs again.`, done: (s) => Boolean(sim(s)?.relapsed || deployed(s)) }] : []),
    ...(fix
      ? [{ id: 'fix', title: `Fix the cause in ${fix.where}`, how: fix.how(f), done: (s) => fix.done(s, f) }]
      : [
          { id: 'studio', title: `Fix ${fixFile} in Anypoint Studio`, how: inStudio(changes.length > 1 ? `${changes.length} changes` : 'change'), done: (s) => checkIncident(f, studio(s)?.files?.[incidentPath(f)]).ok },
          { title: 'Commit and push the fix', how: release(fixFile), done: (s) => [ids.fixed, ids.second].includes(studio(s)?.pkg) && Boolean(studio(s).jar) },
          { title: 'Redeploy the application', how: redeploy, done: deployed },
        ]),
    { id: 'prove', title: 'Prove that it recovered', how: `${clock(5)}, then Runtime Manager, ${f.app}, Logs. The same trouble comes back once: see how the application handles it now.`, done: (s) => (fix ? fix.done(s, f) : deployed(s)) && Boolean(sim(s)?.retested) },
    ...secondSteps,
  ]
  const answers = Object.fromEntries(steps.flatMap((x, i) => (x.ask ? [[i, x.right]] : [])))
  return {
    id: incidentLabId(f.id),
    failureId: f.id,
    group: sys.name,
    title: f.title,
    minutes: 20,
    // the story of the failure names its cause, so the lab tells only what is seen until the cause is found
    scenario: `${f.symptom} The application is ${f.app}. Done means the data moves again tonight, the cause is fixed ${fix ? `in ${fix.where}` : `in ${fixFile} and the new version is deployed`}, the logs show that the same trouble is now handled${f.second ? ', and the problem that shows after that is solved too' : ''}.`,
    jira: {
      key: `BM-${9000 + index * 20}`,
      type: 'Bug',
      priority: f.severity === 'P1' ? 'Highest' : f.severity === 'P2' ? 'High' : 'Medium',
      reporter: 'Priya Nair',
      summary: `${f.app}: ${f.title}`,
      description: [f.guide.plain.happened, `Application: ${f.app}, flow ${f.flow.name}.`,...f.guide.terms.map(([word, means]) => `${word}: ${means}`)],
      acceptance: ['The data flows again', 'The fix is committed, deployed and seen to work in the logs', 'The root cause and the fix are written in a comment on this ticket'],
      labels: ['prod-support', sys.id],
      component: sys.name,
      points: 3,
    },
    start: () => startState(sys, f),
    steps,
    answers,
    settle: (s) => settle(s, f),
    why: `${f.cause} Tonight: ${f.runbook.quick} For good: ${f.runbook.permanent} Prevent it: ${f.runbook.prevent.join('; ')}.${f.second ? ` And then: ${f.second.lesson}` : ''}`,
    docs: 'https://docs.mulesoft.com/mule-runtime/latest/',
    // the path a learner takes, for the check script
    solve(first) {
      const finish = (s) => (!f.second ? s : later ? settle(later.solve(s, f), f) : incidentSecond(s, f, secondRight))
      let s = mark(mark(first, 'inbox'), `logs:${f.app}`)
      s = quick ? settle(quick.solve(quick.stops ? settle(stopApp(s, f.app), f) : s, f), f) : incidentQuick(s, f, right)
      s = advance(s, ((f.quick.relapse ?? 0) + 2) * MINUTE)
      if (fix) {
        s = settle(fix.solve(s, f), f)
        if (app(s).status === 'Stopped') s = finishDeploys(startApp(s, f.app))
        return finish(advance(s, 5 * MINUTE))
      }
      s = saveStudioFiles(s, f.app, { ...studio(s).files, [incidentPath(f)]: fixedText(f) })
      s = commitStudio(markStudioTask(s, f.app), f.app)
      const jar = jarsOf(s).find((j) => j.project === f.app)
      s = finishDeploys(deployApp(s, { replicas: 1, vCores: 0.1, ...jar, name: f.app, editing: true }).state)
      return finish(advance(s, 5 * MINUTE))
    },
  }
}
