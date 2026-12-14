// "Mark this step as done": takes from the solved lab only what the step's check needs, so the consoles really hold
// the work and later steps do not get stuck. Everything else the learner did stays.

export const TICKED = 'ticked' // the answer kept for a step marked by hand

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x)
const keyOf = (x) => (isObject(x) ? (x.name ?? x.id ?? x.key) !== undefined && `${x.name ?? x.id ?? x.key}|${x.env ?? ''}` : false)
const keyed = (list) => list.every((x) => keyOf(x)) && new Set(list.map(keyOf)).size === list.length
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const DEPTH = 5 // as deep as one Kafka consumer group or one vault secret

// every place where the solved state holds something the current one does not
function differences(now, want, path = [], out = []) {
  if (same(now, want)) return out
  if (path.length < DEPTH && isObject(now) && isObject(want)) {
    for (const k of Object.keys(want)) differences(now[k], want[k], [...path, k], out)
  } else if (path.length < DEPTH && Array.isArray(now) && Array.isArray(want) && keyed(now) && keyed(want)) {
    // one app, queue or project at a time, found by its name
    for (const item of want) if (!same(now.find((x) => keyOf(x) === keyOf(item)), item)) out.push({ path, item })
  } else if (want !== undefined) out.push({ path, value: want })
  return out
}

function apply(state, changes) {
  const next = structuredClone(state)
  for (const { path, item, value } of changes) {
    let at = next
    for (const k of path.slice(0, -1)) at = at[k] ??= {}
    const last = path.at(-1)
    if (item === undefined) at[last] = structuredClone(value)
    else {
      const list = (at[last] ??= [])
      const i = list.findIndex((x) => keyOf(x) === keyOf(item))
      if (i < 0) list.push(structuredClone(item))
      else list[i] = structuredClone(item)
    }
  }
  return next
}

const holds = (check, state) => {
  try {
    return Boolean(check(state))
  } catch {
    return false
  }
}

// -> the state with step `index` done, or null when the solved lab cannot show it
export function fillStep(lab, state, index) {
  const step = lab.steps[index]
  if (step.ask) return null
  if (holds(step.done, state)) return state
  let changes
  try {
    const solved = lab.solve(lab.start())
    // the solved lab does the work, not the ticket: the steps of a ticket count only once it is picked up, and its own last
    // step needs it closed
    if (lab.jira) solved.jira = { ...solved.jira, started: solved.jira?.started ?? solved.clock, ...(step.ticket && { closed: solved.jira?.closed ?? solved.clock }) }
    changes = differences(state, solved).filter((c) => c.path[0] !== 'env')
  } catch {
    return null
  }
  // steps already done must stay done
  const kept = lab.steps.filter((s, i) => i !== index && !s.ask && holds(s.done, state))
  const all = apply(state, changes)
  if (!holds(step.done, all)) return null
  const guard = kept.filter((s) => holds(s.done, all))
  const good = (list) => {
    const s = apply(state, list)
    return holds(step.done, s) && guard.every((g) => holds(g.done, s))
  }
  // leave out whatever the check does not need, in halves first and then one by one
  for (let size = Math.ceil(changes.length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
    for (let from = 0; from < changes.length; ) {
      const without = [...changes.slice(0, from), ...changes.slice(from + size)]
      if (good(without)) changes = without
      else from += size
    }
  }
  return apply(state, changes)
}
