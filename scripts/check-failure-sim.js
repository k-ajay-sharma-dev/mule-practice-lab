// Checks every Failure Lab failure: the shape is complete, the step that fails is on the flow, exactly one permanent
// change is right, and a play through works the way the page plays it (a wrong fix changes nothing, the right quick
// fix recovers, a quick fix that only buys time runs out, the permanent fix ends with the retest handled).
// The wording follows the site's rules and stays general: a common integration, not one company's project.
// Run: node scripts/check-failure-sim.js                       every system in systems/index.js
//      node scripts/check-failure-sim.js src/failure-lab/systems/kafka.js   one system file, before it is listed
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { SYSTEMS as LISTED } from '../src/failure-lab/systems/index.js'
import { start, step, tryQuick, tryPermanent, tryDiagnose, checkEdit, tryEdit, trySecondCause, trySecondFix, SEVERITY } from '../src/failure-lab/engine.js'
import { diagnosis } from '../src/failure-lab/diagnose.js'

const one = process.argv[2]
const SYSTEMS = one ? [{ id: path.basename(one, '.js'), failures: (await import(pathToFileURL(path.resolve(one)).href)).default }] : LISTED

const BANNED = /\b(simply|just|easy|easily|easier|simpler)\b|[–—]| - /i
const SPECIFIC = /\b(inbound|outbound|job log|run log|notice|splits?|merchandising|harbor|advance auto|claire'?s|blue yonder|jda|pmm)\b/i
const LEVELS = ['INFO', 'WARN', 'ERROR', 'DEBUG']
const problems = []
const ids = new Set()
let count = 0

const prose = (f) => [
  f.title, f.error, f.symptom, f.story, f.cause, f.runbook?.quick, f.runbook?.permanent, ...(f.runbook?.where ?? []), ...(f.runbook?.prevent ?? []),
  ...f.quick.options.flatMap((o) => [o.label, o.note]), ...f.permanent.options.flatMap((o) => [o.label, o.note]), f.permanent.where,
]
const lines = (f) => [...Object.values(f.logs).flat(), ...f.retest, ...(f.quick.back ?? []), ...f.quick.options.flatMap((o) => o.log ?? [])]

for (const sys of SYSTEMS) {
  if (!sys.failures?.length) problems.push(`${sys.id}: no failures`)
  for (const f of sys.failures ?? []) {
    count++
    const where = `${sys.id}/${f.id}`
    const need = ['id', 'title', 'severity', 'error', 'symptom', 'story', 'app', 'flow', 'failAt', 'metrics', 'logs', 'evidence', 'quick', 'permanent', 'retest', 'cause', 'runbook']
    const missing = need.filter((k) => f[k] == null || f[k] === '')
    if (missing.length) {
      problems.push(`${where}: missing ${missing.join(', ')}`)
      continue
    }
    if (ids.has(f.id)) problems.push(`${where}: duplicate id`)
    ids.add(f.id)
    if (!SEVERITY[f.severity]) problems.push(`${where}: severity ${f.severity}`)
    if (!f.flow.steps?.length || !f.flow.name) problems.push(`${where}: flow needs a name and steps`)
    const stepIds = (f.flow.steps ?? []).map((s) => s[0])
    if (f.failAt !== 'handler' && !stepIds.includes(f.failAt)) problems.push(`${where}: failAt ${f.failAt} is not a step`)
    for (const s of [...(f.flow.steps ?? []), ...(f.flow.after ?? [])]) if (s.length !== 3 || s.some((x) => typeof x !== 'string')) problems.push(`${where}: a step is not [id, processor, detail]`)
    const mids = f.metrics.map((m) => m.id)
    if (new Set(mids).size !== mids.length) problems.push(`${where}: metric ids repeat`)
    for (const m of f.metrics) if (!m.label || typeof m.start !== 'number') problems.push(`${where}: metric ${m.id} needs a label and a start`)
    if (!f.logs.broken || !f.logs.patched || !f.logs.fixed) problems.push(`${where}: logs need broken, patched and fixed`)
    for (const l of lines(f)) {
      if (!Array.isArray(l) || !LEVELS.includes(l[0]) || typeof l[1] !== 'string') problems.push(`${where}: log line ${JSON.stringify(l).slice(0, 60)}`)
      else if (/\{(?!n\}|id\})\w*\}/.test(l[1])) problems.push(`${where}: unknown token in "${l[1].slice(0, 60)}"`)
    }
    if (!f.retest.length) problems.push(`${where}: retest is empty`)
    if (!f.evidence.length || f.evidence.some((e) => !e.title || !e.text)) problems.push(`${where}: evidence needs a title and text`)
    const quickOk = f.quick.options.filter((o) => o.ok).length
    if (quickOk < 1 || f.quick.options.length < 3) problems.push(`${where}: quick needs 3 or more options with at least one right`)
    const perm = f.permanent
    if (!perm.file || !perm.where || !perm.lang || !perm.before) problems.push(`${where}: permanent needs file, where, lang and before`)
    if (perm.options.length < 3 || perm.options.filter((o) => o.ok).length !== 1) problems.push(`${where}: permanent needs 3 or more options and exactly one right`)
    for (const o of perm.options) if (!o.after || o.after === perm.before) problems.push(`${where}: "${o.label}" does not change the file`)
    for (const o of [...f.quick.options, ...perm.options]) if (!o.note) problems.push(`${where}: "${o.label}" has no note`)
    if (!f.runbook.where?.length || !f.runbook.prevent?.length || !f.runbook.quick || !f.runbook.permanent) problems.push(`${where}: runbook needs quick, permanent, where and prevent`)
    for (const t of prose(f)) {
      if (typeof t !== 'string' || !t) continue
      if (BANNED.test(t)) problems.push(`${where}: wording "${t.match(BANNED)[0]}" in "${t.slice(0, 70)}"`)
    }
    for (const t of [...prose(f), ...lines(f).map((l) => l[1]), ...f.evidence.flatMap((e) => [e.title, e.text]), perm.before, ...perm.options.map((o) => o.after)]) {
      if (typeof t === 'string' && SPECIFIC.test(t)) problems.push(`${where}: too specific "${t.match(SPECIFIC)[0]}" in "${t.slice(0, 70)}"`)
    }

    // the second problem behind the first fix: named, then changed
    const two = f.second
    if (!two) problems.push(`${where}: no second problem`)
    else {
      for (const k of ['title', 'symptom', 'error', 'fixWhere', 'lesson']) if (typeof two[k] !== 'string' || !two[k].trim()) problems.push(`${where}: second.${k} is missing`)
      if (!Array.isArray(two.log) || !two.log.length || two.log.some((l) => !Array.isArray(l) || !LEVELS.includes(l[0]) || typeof l[1] !== 'string' || /\{(?!n\}|id\})\w*\}/.test(l[1]))) problems.push(`${where}: second.log needs lines like ['WARN', 'text']`)
      if (!Array.isArray(two.causes) || two.causes.length !== 4 || two.causes.filter((o) => o.ok).length !== 1 || two.causes.some((o) => !o.label)) problems.push(`${where}: second.causes needs four options and exactly one right`)
      if (!Array.isArray(two.fix) || two.fix.length !== 4 || two.fix.filter((o) => o.ok).length !== 1 || two.fix.some((o) => !o.label || !o.note)) problems.push(`${where}: second.fix needs four options with notes and exactly one right`)
      const secondText = [two.title, two.symptom, two.error, two.fixWhere, two.lesson, ...(two.causes ?? []).map((o) => o.label), ...(two.fix ?? []).flatMap((o) => [o.label, o.note]), ...(two.log ?? []).map((l) => l[1]), ...(two.deployed ?? []).map((l) => l[1])]
      for (const x of secondText) {
        if (typeof x !== 'string') continue
        if (BANNED.test(x)) problems.push(`${where}: second wording "${x.match(BANNED)[0]}" in "${x.slice(0, 70)}"`)
        if (SPECIFIC.test(x)) problems.push(`${where}: second too specific "${x.match(SPECIFIC)[0]}" in "${x.slice(0, 70)}"`)
      }
    }
    // a guided failure: plain words, places to look, and the fix typed into the file
    if (!f.guide) problems.push(`${where}: no guide`)
    if (f.guide) {
      const gd = f.guide
      for (const k of ['happened', 'why', 'goal']) if (typeof gd.plain?.[k] !== 'string' || !gd.plain[k].trim()) problems.push(`${where}: guide.plain.${k} is missing`)
      if (!Array.isArray(gd.terms) || gd.terms.length < 3 || gd.terms.some((t) => t.length !== 2 || !t[0] || !t[1])) problems.push(`${where}: guide.terms needs 3 or more [word, meaning]`)
      if (!Array.isArray(gd.tools) || gd.tools.length < 5 || gd.tools.filter((t) => t.relevant).length < 2 || gd.tools.filter((t) => !t.relevant).length < 2) problems.push(`${where}: guide.tools needs 5 or more places, 2 or more that matter and 2 or more that do not`)
      for (const t of gd.tools ?? []) if (!t.id || !t.title || !t.text || !t.says) problems.push(`${where}: a guide tool needs id, title, text and says`)
      const ed = gd.edit
      const slots = [...(ed?.template ?? '').matchAll(/\[\[(\w+)\|(.*?)\]\]/g)]
      const ids2 = slots.map((m) => m[1])
      if (!slots.length || Object.keys(ed?.fields ?? {}).sort().join() !== [...ids2].sort().join()) problems.push(`${where}: guide.edit fields must match the boxes of the template`)
      const start0 = Object.fromEntries(slots.map((m) => [m[1], m[2]]))
      if (!checkEdit(f, start0).some((r) => !r.ok)) problems.push(`${where}: the file as it starts must not pass`)
      if (!Array.isArray(ed?.hints) || ed.hints.length < 2 || !Array.isArray(ed?.wrongLog) || !ed.wrongLog.length) problems.push(`${where}: guide.edit needs hints and wrongLog`)
      for (const x of [...Object.values(gd.plain ?? {}), ...(gd.terms ?? []).flat(), ...(gd.tools ?? []).flatMap((t) => [t.title, t.text, t.says]), ...(ed?.hints ?? []), ...Object.values(ed?.fields ?? {}).map((fl) => fl.note), ...(ed?.wrongLog ?? []).map((l) => l[1])]) {
        if (typeof x !== 'string') continue
        if (BANNED.test(x)) problems.push(`${where}: guide wording "${x.match(BANNED)[0]}" in "${x.slice(0, 70)}"`)
        if (SPECIFIC.test(x)) problems.push(`${where}: guide too specific "${x.match(SPECIFIC)[0]}" in "${x.slice(0, 70)}"`)
      }
      // the wrong file must not fix it, and the right one must: the answer is the same as the right option of the old panel
      const okOpt = f.permanent.options.find((o) => o.ok)
      const typed = Object.fromEntries(Object.entries(start0).map(([k, v]) => [k, v]))
      let g1 = tryEdit(f, start(f), typed)
      if (g1.mode === 'fixed') problems.push(`${where}: an unchanged file fixed it`)
      if (!okOpt) problems.push(`${where}: no right permanent option`)
      // a field that passes on its own start value stays; the rest are found by trying every field to pass
      const pass = {}
      for (const [id, fl] of Object.entries(ed?.fields ?? {})) {
        const guess = [start0[id], ...(ed.pass?.[id] ? [ed.pass[id]] : [])].find((v) => fl.accept(String(v).trim()))
        if (guess === undefined) problems.push(`${where}: no right value is given for the box ${id} (guide.edit.pass)`)
        else pass[id] = guess
      }
      g1 = tryEdit(f, start(f), pass)
      if (g1.mode !== 'fixed') problems.push(`${where}: the right values did not fix it`)
      // the boxes make the real file: the start values give the file as it is, the right values give the file of the right option
      const norm = (t) => String(t).replace(/\s+/g, ' ').trim()
      const render = (vals) => (ed?.template ?? '').replace(/\[\[(\w+)\|.*?\]\]/g, (_, id) => vals[id] ?? '')
      if (okOpt && norm(render(start0)) !== norm(perm.before)) problems.push(`${where}: the template with its start values is not permanent.before`)
      if (okOpt && norm(render(pass)) !== norm(okOpt.after)) problems.push(`${where}: the template with the right values is not the file of the right option`)
      if (slots.length < 2 || slots.length > 8) problems.push(`${where}: the template needs 2 to 8 boxes`)
    }
    // the root cause question: four different causes, one right, and the right one opens the fixes
    const dx = diagnosis(sys, f)
    if (new Set(dx.options).size !== dx.options.length || dx.options.length < 4 || !dx.options[dx.right]) problems.push(`${where}: the root cause question needs four different causes`)
    // play it as the page does
    let s = start(f)
    if (s.diagnosed) problems.push(`${where}: diagnosed at the start`)
    s = tryDiagnose(s, false)
    if (s.diagnosed || s.wrong !== 1) problems.push(`${where}: a wrong cause must not open the fixes`)
    s = tryDiagnose(s, true)
    if (!s.diagnosed) problems.push(`${where}: the right cause did not open the fixes`)
    for (let i = 0; i < 3; i++) s = step(f, s)
    if (s.mode !== 'broken') problems.push(`${where}: not broken at the start`)
    f.quick.options.forEach((o, i) => {
      if (o.ok) return
      s = tryQuick(f, s, i)
      if (s.mode !== 'broken') problems.push(`${where}: wrong quick fix "${o.label}" changed the mode`)
    })
    perm.options.forEach((o, i) => {
      if (o.ok) return
      s = tryPermanent(f, s, i)
      if (s.mode === 'fixed') problems.push(`${where}: wrong change "${o.label}" fixed it`)
    })
    s = tryQuick(f, s, f.quick.options.findIndex((o) => o.ok))
    if (s.mode !== 'patched') problems.push(`${where}: the right quick fix did not recover`)
    if (f.quick.relapse) {
      for (let i = 0; i < f.quick.relapse; i++) s = step(f, s)
      if (s.mode !== 'broken') problems.push(`${where}: relapse set but the failure did not come back`)
    }
    s = tryPermanent(f, s, perm.options.findIndex((o) => o.ok))
    if (s.mode !== 'fixed') problems.push(`${where}: the right change did not fix it`)
    for (let i = 0; i < 5; i++) s = step(f, s)
    if (!s.retested) problems.push(`${where}: the retest did not run`)
    if (two?.causes && two?.fix) {
      if (s.done || s.second !== 'cause') problems.push(`${where}: the second problem did not open after the retest`)
      two.causes.forEach((o, i) => {
        if (!o.ok) s = trySecondCause(f, s, i)
      })
      if (s.second !== 'cause') problems.push(`${where}: a wrong second cause opened the fix`)
      s = trySecondCause(f, s, two.causes.findIndex((o) => o.ok))
      if (s.second !== 'fix') problems.push(`${where}: the right second cause did not open the fix`)
      two.fix.forEach((o, i) => {
        if (!o.ok) s = trySecondFix(f, s, i)
      })
      if (s.done) problems.push(`${where}: a wrong second change finished it`)
      s = trySecondFix(f, s, two.fix.findIndex((o) => o.ok))
      if (!s.done) problems.push(`${where}: the right second change did not finish it`)
    }
    if (!s.done) problems.push(`${where}: not finished`)
    for (const v of Object.values(s.values)) if (!Number.isFinite(v)) problems.push(`${where}: a counter is not a number`)
  }
}
if (problems.length) {
  console.error([...new Set(problems)].join('\n'))
  process.exit(1)
}
console.log(`All ${count} failures in ${SYSTEMS.length} systems check out and play through.`)
