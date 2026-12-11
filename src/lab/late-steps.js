// Bringing a saved lab run up to the lab of today, without losing the learner's work.
// A Studio build step that joins a lab after people started it is listed in LATE. A run saved before holds no such
// project: it gets the project and its task as the lab starts them today, and the answers and step marks (both keyed by
// step number) move one on from where the step went in. A later lab that starts from the solved lab holds the project too,
// but not the step, so there only the project and the task are added. Nothing else of the save changes. A run that already
// holds the project comes back as it is, so this can run on every load.

export const STOCK_STUDIO_STEP = 'Studio: the Snowflake connection of stock-dw-sys-api'
export const SN_STUDIO_STEP = 'Studio: the ServiceNow connection of servicenow-incidents-sys-api'
export const EVENTS_STUDIO_STEP = 'Studio: the order events System API as a Kafka producer'
export const RETURNS_STUDIO_STEP = 'Studio: the returns queue System API on Anypoint MQ'
export const SCANNER_STUDIO_STEP = 'Studio: the scanner files System API on Azure Files'
export const B2B_STUDIO_STEP = 'Studio: the B2B orders System API that takes the orders of the 850'
export const SHP_ORDERS_STUDIO_STEP = 'Studio: the queue subscriber of shopify-orders-sys-api'

const LATE = [
  { project: 'stock-dw-sys-api', step: STOCK_STUDIO_STEP },
  { project: 'servicenow-incidents-sys-api', step: SN_STUDIO_STEP },
  { project: 'order-events-sys-api', step: EVENTS_STUDIO_STEP },
  { project: 'returns-queue-sys-api', step: RETURNS_STUDIO_STEP },
  { project: 'scanner-files-sys-api', step: SCANNER_STUDIO_STEP },
  { project: 'b2b-orders-sys-api', step: B2B_STUDIO_STEP },
  { project: 'shopify-orders-sys-api', step: SHP_ORDERS_STUDIO_STEP },
]

// the late steps with their place in this lab, the earliest first: each one goes in after those before it have moved the
// numbers (-1: the lab has no such step)
const lateIn = (lab) => LATE.map((x) => ({ ...x, at: lab.steps.findIndex((s) => s.title === x.step) })).sort((a, b) => a.at - b.at)

const has = (state, name) => (state.studio ?? []).some((p) => p.name === name)

const add = (state, fresh, name) => ({
  ...state,
  studio: [...(state.studio ?? []), structuredClone(fresh.studio.find((p) => p.name === name))],
  studioTasks: { ...state.studioTasks, [name]: structuredClone(fresh.studioTasks[name]) },
})

const wanted = (fresh, state, name) => !has(state, name) && has(fresh, name) && Boolean(fresh.studioTasks?.[name])

// a number of the old run as it is today: one on for each step that went in at or before it (places are numbers of today)
const moved = (places, i) => [...places].sort((x, y) => x - y).reduce((n, at) => (at >= 0 && n >= at ? n + 1 : n), Number(i))
const moveKeys = (map, places) => Object.fromEntries(Object.entries(map).map(([i, v]) => [moved(places, i), v]))
// where the Key Vault steps went in, for a state from before them
// (vaultAt counts the steps without the step that picks up the ticket)
const vaultPlaces = (lab, state) => (lab.vaultAt && state.vaultSteps !== lab.id ? lab.vaultAt.map((at) => at + (lab.steps[0]?.ticket ? 1 : 0)) : [])

// Go-live part 24 had a Studio step for the ServiceNow app for a short time. A run saved then holds its project and task,
// and has the ready made jar taken out of its files. gone is the number the step had in that run (-1: nothing to remove)
const SN = 'servicenow-incidents-sys-api'
const PART_24 = 'p-golive-16'
const dropSn = (lab, state, fresh) => {
  if (lab.id !== PART_24 || !has(state, SN) || has(fresh, SN)) return { state, gone: -1 }
  const after = lab.steps.findIndex((s) => s.title.includes('on the Production tenant'))
  const gone = after + 1 - vaultPlaces(lab, state).filter((at) => at < after).length
  const studioTasks = { ...state.studioTasks }
  delete studioTasks[SN]
  const pkg = (j) => (typeof j === 'string' ? j : j.pkg)
  const jars = state.jars ?? []
  const back = jars.some((j) => pkg(j) === SN) ? [] : (fresh.jars ?? []).filter((j) => pkg(j) === SN)
  return { state: { ...state, studio: state.studio.filter((p) => p.name !== SN), studioTasks, jars: [...jars, ...structuredClone(back)] }, gone }
}
const back = (gone, i) => (gone >= 0 && Number(i) > gone ? Number(i) - 1 : Number(i))

export function addLateSteps(lab, { state, answers }, fresh) {
  const dropped = dropSn(lab, state, fresh)
  state = dropped.state
  if (dropped.gone >= 0) answers = Object.fromEntries(Object.entries(answers).map(([i, v]) => [back(dropped.gone, i), v]))
  const places = [...vaultPlaces(lab, state)]
  if (places.length) state = { ...state, vaultSteps: lab.id }
  for (const { project, at } of lateIn(lab)) {
    if (!wanted(fresh, state, project)) continue
    state = add(state, fresh, project)
    places.push(at)
  }
  return { state, answers: moveKeys(answers, places) }
}

// the marks of "start this step again": { [step number]: the state as the step began }. start gives a fresh state
export function addLateMarks(lab, marks, start) {
  let fresh
  const late = lateIn(lab)
  const entries = Object.entries(marks).map(([i, saved]) => {
      let state = saved
      let key = Number(i)
      if (lab.id === PART_24 && has(state, SN)) {
        const dropped = dropSn(lab, state, (fresh ??= start()))
        state = dropped.state
        key = back(dropped.gone, key)
      }
      const places = [...vaultPlaces(lab, state)]
      if (places.length) state = { ...state, vaultSteps: lab.id }
      for (const { project, at } of late) {
        if (has(state, project) || !has((fresh ??= start()), project)) continue
        state = add(state, fresh, project)
        places.push(at)
      }
      return [moved(places, key), state]
  })
  // two marks can come to one number when a step is removed: the earlier one stays, as it is the state before that step
  return Object.fromEntries(entries.reverse())
}

// A saved run is out of date when the lab has since got a Studio project or a Studio task that the save does not hold
export function studioMissing(lab, saved, fresh = lab.start()) {
  const projects = (saved.studio ?? []).map((p) => p.name)
  return (fresh.studio ?? []).some((p) => !projects.includes(p.name)) || Object.entries(fresh.studioTasks ?? {}).some(([k, t]) => !(saved.studioTasks ?? {})[k] || Boolean(t.build) !== Boolean(saved.studioTasks[k].build))
}

// the run to continue with from a save, or null when the save is too old to continue
export function restoreRun(lab, saved) {
  const fresh = lab.start()
  // a save from before the tickets has its answers one step earlier, as the step that picks up the ticket came first
  const answers = saved.ticketed ? (saved.answers ?? {}) : Object.fromEntries(Object.entries(saved.answers ?? {}).map(([i, v]) => [Number(i) + 1, v]))
  const run = addLateSteps(lab, { state: saved.state, answers }, fresh)
  // a run saved before the lab got its Studio project or task has nothing to open, and its answers are one step off: start again
  if (studioMissing(lab, run.state, fresh)) return null
  return { id: lab.id, ...run, ticketed: true }
}
