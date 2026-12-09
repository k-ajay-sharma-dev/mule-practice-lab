// The lineage of a change: edit one piece of business data at its source, run what carries it the way the schedules,
// listeners and API calls do, and read every system that holds a copy. A copy that did not follow is stale, with the app
// and the reason. Nothing is kept except a short record of each change; the views are derived.
import { appNamed, mark, MINUTE } from './platform.js'
import { objectOf } from './landscape-objects.js'
import { failedHops, runStep, trimmed } from './landscape-run.js'
import { viewOf } from './landscape-probes.js'

const clip = (t, n = 160) => (String(t).length > n ? `${String(t).slice(0, n)}...` : String(t))

function evaluate(c, val, obj, s, env, trace, t0) {
  const want = obj.want ? obj.want(val) : val
  const t = c.test
  if (t.fixed) return { ok: true, text: t.fixed, t: t0 }
  if (t.read) {
    const text = t.read(viewOf(s, env), env)
    return { ok: text !== undefined && text !== null && String(text).includes(want), text: text ?? '(no value)', t: s.clock }
  }
  if (t.body) {
    const st = trace.steps[t.body[0]]
    const body = st?.res?.body ?? ''
    return { ok: t.body[1](val).test(body), text: clip(body), t: st?.t }
  }
  if (t.landed) {
    const r = trace.steps.flatMap((st) => st.landed.map((x) => ({ ...x, t: st.t }))).find((x) => x.system === t.landed[0] && t.landed[1](val).test(x.text))
    return { ok: Boolean(r), text: r?.text ?? '(no new record)', t: r?.t }
  }
  const [name, re] = t.log
  const l = (appNamed(s, name, env)?.logs ?? []).findLast((x) => x.t >= t0 && re.test(x.text))
  return { ok: Boolean(l), text: l ? clip(l.text) : '(no matching log line)', t: l?.t }
}

function reasonOf(c, s, env, trace, t0) {
  const app = appNamed(s, c.app, env)
  if (!app) return { app: c.app, text: `${c.app} is not deployed in ${env}` }
  if (app.status !== 'Running') return { app: c.app, text: `${c.app} is ${app.status}, so nothing carries the change` }
  const bad = trace.steps.flatMap((st) => [st.root, ...st.listeners].flatMap((h) => failedHops(h))).find((h) => h.app === c.app)
  if (bad) return { app: c.app, text: `${c.app} failed: ${bad.error ?? `answer ${bad.status}`}` }
  const err = (app.logs ?? []).findLast((l) => l.t >= t0 && l.level === 'ERROR')
  if (err) return { app: c.app, text: clip(`${c.app} logged: ${err.text.replace(/^event:\S+ /, '').split('\n')[0]}`) }
  return { app: c.app, text: `not yet: ${c.how}. Move the lab clock or run the flow in Runtime Manager, then change it again` }
}

// The record of changes stays short, yet no object loses the facts the lab steps read: per object the newest six changes,
// and per copy the first change after which it was stale and the first later one after which it followed again.
function compact(list) {
  const keep = new Set()
  for (const id of new Set(list.map((c) => c.obj))) {
    const mine = list.filter((c) => c.obj === id)
    mine.slice(-6).forEach((c) => keep.add(c))
    const copyIds = new Set(mine.flatMap((c) => c.copies.map((x) => x[0])))
    for (const cp of copyIds) {
      const bad = mine.find((c) => staleIn(c, cp))
      if (!bad) continue
      keep.add(bad)
      const fix = mine.find((c) => c.t > bad.t && freshIn(c, cp))
      if (fix) keep.add(fix)
    }
  }
  return list.filter((c) => keep.has(c))
}

// Changes the record and carries it through. Returns the new state and the lineage view.
export function changeRecord(state, id, value) {
  const obj = objectOf(id)
  const env = state.env
  let val = String(value ?? obj.input.def).trim() || obj.input.def
  // a value that an earlier change already wrote would look as if the copy followed, so the screen makes it new
  // (a loop: the learner can press the button many times, and every press needs a value that no earlier change wrote)
  const held = obj.copies.map((c) => (c.test.read ? String(c.test.read(viewOf(state, env), env) ?? '') : ''))
  for (let guard = 0; obj.apply && guard < 200 && (changesOf(state, id).some((c) => c.env === env && c.v === val) || held.some((h) => h === val)); guard++) val = /^[0-9]+$/.test(val) ? String(Number(val) + 1) : /-[0-9]+$/.test(val) ? val.replace(/-([0-9]+)$/, (m, n) => `-${Number(n) + 1}`) : `${val}-2`
  const t0 = state.clock
  const before = Object.fromEntries(obj.copies.map((c) => [c.id, c.test.read ? c.test.read(viewOf(state, env), env) : null]))
  let s = obj.apply ? obj.apply(state, env, val) : state
  const trace = { id, title: `Change: ${obj.title}`, channel: 'internal', env, t: t0, steps: [] }
  const x = { n: 9000 + (Math.floor(state.clock / MINUTE) % 900) }
  for (const st of obj.steps(val)) s = runStep(s, env, {}, st, x, trace)
  trace.ok = trace.steps.every((st) => st.ok)
  trace.failed = trace.steps.flatMap((st) => st.failed)
  const copies = obj.copies.map((c) => {
    const r = evaluate(c, val, obj, s, env, trace, t0)
    const status = r.ok ? (c.role === 'live' ? 'live' : 'updated') : 'stale'
    const reason = r.ok ? null : reasonOf(c, s, env, trace, t0)
    return { id: c.id, label: c.label, role: c.role, system: c.system, app: c.app, how: c.how, via: c.via, shape: c.shape(val), status, text: r.text, t: r.t ?? s.clock, before: before[c.id], reason: reason?.text ?? null, by: reason?.app ?? null }
  })
  const lineage = { obj: id, title: obj.title, env, t: t0, value: val, record: obj.record, copies }
  const changes = compact([...(s.landscape?.changes ?? []), { obj: id, env, t: t0, v: val, copies: copies.map((c) => [c.id, c.status, c.by ?? '']) }])
  s = trimmed(s)
  s = { ...mark(mark(s, `landscape:change:${id}`), copies.some((c) => c.status === 'stale') ? `landscape:stale:${id}` : `landscape:synced:${id}`), landscape: { ...s.landscape, last: trace, lineage, changes, runs: [...(s.landscape?.runs ?? []), { id: `change:${id}`, env, t: t0, ok: trace.ok, failed: trace.failed.map((f) => f.app), landed: [] }].slice(-40) } }
  return { state: s, lineage }
}

// the stored record of the changes of one object, newest last
export const changesOf = (state, id) => (state.landscape?.changes ?? []).filter((c) => c.obj === id)
export const staleIn = (c, copyId) => c.copies.some(([id, status]) => id === copyId && status === 'stale')
export const freshIn = (c, copyId) => c.copies.some(([id, status]) => id === copyId && (status === 'updated' || status === 'live'))

// where does it go (forward) and where did it come from (backward), as text lines
export function forwardOf(obj) {
  return obj.copies.filter((c) => c.role !== 'record').map((c) => `${c.label}: ${c.via.length ? c.via.join(' > ') : c.app}, ${c.how}`)
}
export function backwardOf(obj, copyId) {
  const c = obj.copies.find((x) => x.id === copyId)
  if (!c) return []
  const rec = obj.copies.find((x) => x.role === 'record')
  return [`${c.label} holds it`, ...[...c.via].reverse().map((n) => `came through ${n}`), `from the record: ${rec?.label ?? obj.record}`, `how: ${c.how}`]
}
