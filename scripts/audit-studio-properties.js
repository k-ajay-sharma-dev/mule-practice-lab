// Which Studio changes of the labs can be made without typing XML (canvas, Properties view, Global Elements forms), and what
// is missing for the others. Covers the first fix and the second change of every production incident, and the build and fix
// tasks of the Platform Lab. It reports; it does not fail.
//
//   node scripts/audit-studio-properties.js                     the counts and what is missing, by connector family
//   node scripts/audit-studio-properties.js --family database   every open change of one family, with its lab
//   node scripts/audit-studio-properties.js --lab blob-stream-buffer    one lab: the changes, what differs, the file reached
//   node scripts/audit-studio-properties.js --json out.json     everything
import { writeFileSync } from 'node:fs'

const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) }
globalThis.window = globalThis.window ?? { addEventListener() {}, removeEventListener() {} }

const { SYSTEMS } = await import('../src/failure-lab/systems/index.js')
const { checkIncident, givenComments, holds, incidentPath, incidentText, fixedText, isMule, studioChanges, textChanges } = await import('../src/lab/incident-file.js')
const { SECOND } = await import('../src/lab/incidents/index.js')
const { PLATFORM_LABS } = await import('../src/lab/platform-labs.js')
const { checkFix, checkLabTask, projectCounts, requirementsOf, wrapMule } = await import('../src/studio/lab-task.js')
const { applyThroughStudio, designOf, differences, EMPTY_FILE, familyOf, rewrite } = await import('./studio-ui-apply.js')

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? null : process.argv[i + 1]
}
const only = { lab: arg('lab'), family: arg('family'), json: arg('json') }

// one row for each change a task view ticks: { set, lab, change, done, typed (a file that is not Mule XML), family, why }
const rows = []
const errors = []
const fragile = []
const words = (t) => new Set(String(t).match(/[\w-]+/g) ?? [])

// why a change is open: the differences that its text names, else all of them
function reasons(diffs, text) {
  const named = words(text)
  const local = (n) => n.split(':').pop()
  const mine = diffs.filter((d) => (d.attr ? named.has(d.attr) : named.has(local(d.el))))
  const SAY = { attr: (d) => `<${d.el}> ${d.attr}`, text: (d) => `<${d.el}> text`, missing: (d) => `<${d.el}> cannot be added`, adds: (d) => `<${d.el}> gets ${d.attr}`, stays: (d) => `<${d.el}> stays`, order: (d) => `<${d.el}> place among its siblings` }
  const list = (mine.length ? mine : diffs).map((d) => ({ family: familyOf(d.owner), field: ['attr', 'text', 'missing'].includes(d.kind), what: SAY[d.kind](d) }))
  // what has to be typed first, then what the canvas writes its own way
  return [...new Map(list.sort((x, y) => y.field - x.field).map((r) => [r.what, r])).values()]
}

function row(set, lab, change, done, { typed = false, diffs = [], text = '', element = '' } = {}) {
  const why = done || typed ? [] : reasons(diffs, text)
  // nothing differs, yet it does not tick: the canvas writes the same thing in a form the check does not read
  if (!done && !typed && !why.length) why.push({ family: familyOf(element || 'flow'), field: false, what: 'written in a form the check does not read' })
  rows.push({ set, lab, change, done, typed, family: why[0]?.family ?? familyOf(element || 'flow'), writer: Boolean(why.length) && !why[0].field, why })
}

const show = (id, title, result, goal) => {
  if (only.lab !== id) return
  console.log(`\n===== ${id}: ${title}\n${result}`)
  console.log(differences(result, goal))
}

// ---------- production incidents ----------

for (const sys of SYSTEMS) {
  for (const f of sys.failures) {
    if (only.lab && only.lab !== f.id) continue
    try {
      const changes = studioChanges(f)
      if (!isMule(f)) {
        for (const c of changes) row('first fix', f.id, c.say ?? c.put, false, { typed: true })
      } else {
        const start = incidentText(f, givenComments(f))
        const result = applyThroughStudio(start, fixedText(f))
        const check = checkIncident(f, result)
        const diffs = differences(result, fixedText(f))
        for (const c of changes) {
          const done = check.ok || (c.drops ? holds(result, { find: c.find, put: '', kept: c.kept }) : Boolean(check.notes?.find((n) => n.id === c.id)?.ok))
          row('first fix', f.id, c.say ?? `${c.find} -> ${c.put}`, done, { diffs, text: `${c.find} ${c.put}`, element: c.component })
        }
        show(f.id, incidentPath(f), result, fixedText(f))
        // after any change on the canvas, can the check still read the file?
        if (designOf(start).flows.length && checkIncident(f, rewrite(start)).error) fragile.push(f.id)
      }
    } catch (e) {
      // the canvas cannot open such a file, so every change of it is typed
      errors.push(`${f.id}, first fix: ${e.message}`)
      for (const c of studioChanges(f)) row('first fix', f.id, c.say ?? c.put, false, { element: c.component })
    }
    const later = SECOND[f.id]
    if (!later?.built || !later.files) continue
    try {
      const after = Object.fromEntries(later.files.map((x) => [x.path, /\.xml$/.test(x.path) ? applyThroughStudio(x.before, x.after) : x.after]))
      const built = later.built(after)
      for (const x of later.files) {
        const xml = /\.xml$/.test(x.path)
        const diffs = xml ? differences(after[x.path], x.after) : []
        for (const c of textChanges(x.path, x.before, x.after)) {
          row('second change', f.id, c.put || `remove ${c.find}`, xml && (built || (!c.moved && holds(after[x.path], c))), { typed: !xml, diffs, text: `${c.find} ${c.put}`, element: c.component })
        }
        if (xml) show(f.id, `second change, ${x.path}`, after[x.path], x.after)
      }
    } catch (e) {
      errors.push(`${f.id}, second change: ${e.message}`)
    }
  }
}

// ---------- build and fix tasks of the Platform Lab ----------

const MULE = /^src\/(main\/mule|test\/munit)\/.+\.xml$/

// the project taken towards the model answer: Mule files through the screens, the others typed as text
function throughStudio(start, goal) {
  const files = { ...start }
  const diffs = []
  for (const [path, want] of Object.entries(goal)) {
    if (start[path] === want) continue
    if (!MULE.test(path)) {
      files[path] = want
      continue
    }
    const others = Object.entries(files).filter(([p]) => p !== path && MULE.test(p)).map(([, t]) => t)
    files[path] = applyThroughStudio(start[path] ?? EMPTY_FILE, want, others)
    diffs.push(...differences(files[path], want))
  }
  return { files, diffs }
}

for (const lab of PLATFORM_LABS) {
  let state
  try {
    state = lab.start()
  } catch (e) {
    errors.push(`${lab.id}: ${e.message}`)
    continue
  }
  for (const [name, task] of Object.entries(state.studioTasks ?? {})) {
    const id = `${lab.id}/${name}`
    if (only.lab && only.lab !== lab.id && only.lab !== id) continue
    const start = state.studio.find((p) => p.name === name)?.files
    if (!start) continue
    try {
      const main = `src/main/mule/${name}.xml`
      if (task.checks) {
        const goal = { ...start, ...(task.fixed && { [main]: wrapMule(task.fixed) }), ...task.fixedFiles }
        const { files, diffs } = throughStudio(start, goal)
        const was = checkFix(task.checks, start)
        const model = checkFix(task.checks, goal)
        checkFix(task.checks, files).forEach((r, i) => {
          if (was[i].pass || !model[i].pass) return
          const check = task.checks[i]
          row(task.build ? 'project task' : 'fix task', id, r.label, r.pass, { typed: Boolean(check.in) && !/\.xml$|global|common|error/.test(check.in), diffs, text: `${check.has ?? ''} ${check.not ?? ''}` })
        })
      } else if (task.xml) {
        const goal = { ...start, [main]: wrapMule(task.xml) }
        const { files } = throughStudio(start, goal)
        const parsed = (p) => ({ design: designOf(files[p]) })
        for (const r of checkLabTask(requirementsOf(task.xml), projectCounts(files, parsed))) row('component list', id, r.label, r.pass)
      }
      if (only.lab) console.log(`\n===== ${id}`, rows.filter((r) => r.lab === id && !r.done && !r.typed))
    } catch (e) {
      errors.push(`${id}: ${e.message}`)
    }
  }
}

// ---------- report ----------

const SETS = ['first fix', 'second change', 'fix task', 'project task', 'component list']
const table = SETS.map((set) => {
  const list = rows.filter((r) => r.set === set)
  const open = list.filter((r) => !r.done && !r.typed)
  return { set, changes: list.length, 'no XML': list.filter((r) => r.done).length, 'no field or component': open.filter((r) => !r.writer).length, 'canvas writes it another way': open.filter((r) => r.writer).length, 'text file (not Mule)': list.filter((r) => !r.done && r.typed).length }
})

if (only.lab) {
  for (const r of rows) console.log(`${r.done ? 'ok  ' : r.typed ? 'text' : 'XML '} ${r.set}: ${r.change.replace(/\s+/g, ' ').slice(0, 140)}${r.why.length ? `\n       ${r.why.slice(0, 6).map((w) => `${w.family}: ${w.what}`).join('; ')}` : ''}`)
} else if (only.family) {
  for (const r of rows.filter((x) => !x.done && !x.typed && x.family === only.family)) console.log(`${r.lab} [${r.set}] ${r.change.replace(/\s+/g, ' ').slice(0, 120)}\n       ${r.why.slice(0, 5).map((w) => w.what).join('; ')}`)
} else {
  console.table(table)
  const open = rows.filter((r) => !r.done && !r.typed)
  const families = [...new Set(open.map((r) => r.family))].map((family) => ({ family, list: open.filter((r) => r.family === family) })).sort((a, b) => b.list.length - a.list.length)
  for (const { family, list } of families) {
    console.log(`\n${family}: ${list.length} changes need XML, in ${new Set(list.map((r) => r.lab)).size} labs (${list.filter((r) => r.writer).length} of them only because of how the canvas writes)`)
    const count = new Map()
    for (const r of list) for (const w of r.why.filter((x) => x.family === family)) count.set(w.what, (count.get(w.what) ?? 0) + 1)
    console.log([...count].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([what, n]) => `  ${n}  ${what}`).join('\n'))
  }
  console.log(`\nIncident files the check can no longer read after any change on the canvas: ${fragile.length}${fragile.length ? `\n  ${fragile.join(' ')}` : ''}`)
}
if (errors.length) console.log(`\n${errors.length} not audited:\n  ${errors.join('\n  ')}`)
if (only.json) writeFileSync(only.json, JSON.stringify({ table, rows, fragile, errors }, null, 1))
