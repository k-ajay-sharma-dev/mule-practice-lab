// The weekly plan of the 6-month path (pages/WeeklyPage.jsx). Pure: the page passes in what exists and what is
// solved, so anything already solved is never planned again.
export const WEEKS = 26
export const MIN_HOURS = 3
export const MAX_HOURS = 60
export const cleanHours = (h) => (Number.isInteger(h) && h >= MIN_HOURS && h <= MAX_HOURS ? h : null)
export const DEFAULT_HOURS = 10
// raise it when the way a week is picked changes: a saved week is then picked again, keeping what is done
export const VERSION = 2
// newer topics that a job search does not need first
const later = (p) => (p.tags?.includes('ai-agents') ? 1 : 0)

// The six months: what the month is for, and how much of each kind a 10 hour week holds.
export const STAGES = [
  { to: 4, title: 'DataWeave and Mule basics', goal: 'Write common transformations without help.', counts: { dataweave: 10, mulesoft: 6, flows: 2 } },
  { to: 8, title: 'Flows and error handling', goal: 'Explain one order from end to end, including what happens when something fails.', counts: { dataweave: 8, flows: 4, mulesoft: 4, scenario: 2, logging: 2 } },
  { to: 12, title: 'API design', goal: 'Design an API from a requirement and defend the layers.', counts: { dataweave: 6, 'api-design': 5, architecture: 2, flows: 2, java: 2, scenario: 1 } },
  { to: 17, title: 'Platform, support and applying', goal: 'Find a problem from the logs and fix it. Start applying.', counts: { dataweave: 5, lab: 3, ticket: 3, incidents: 2, java: 2, apply: 1 } },
  { to: 22, title: 'Projects and architecture', goal: 'Show your own work and explain your choices.', counts: { dataweave: 5, project: 1, 'use-cases': 2, architecture: 2, lab: 2, java: 2, apply: 1 } },
  { to: WEEKS, title: 'Interviews', goal: 'Answer calmly and give real examples.', counts: { dataweave: 5, 'case-studies': 1, incidents: 2, java: 2, mock: 2, apply: 1 } },
]

// Things this site cannot check: you tick them yourself.
const MANUAL = {
  project: { title: 'Build one part of your own project in real Anypoint Studio' },
  mock: { title: 'Do one mock interview', to: '/mock' },
  apply: { title: 'Update your resume and apply to 5 companies' },
  explain: { title: 'Sunday: explain out loud what you learned this week' },
}

const LEVEL_ORDER = ['BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT']

const day = (d) => d.toLocaleDateString('en-CA')
const at = (key) => new Date(`${key}T12:00:00`)

export function mondayOf(date = new Date()) {
  const d = new Date(date)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return day(d)
}

export const weekNumber = (start, week) => Math.max(1, Math.round((at(week) - at(start)) / (7 * 86400000)) + 1)
export const stageOf = (n) => STAGES.find((s) => n <= s.to) ?? STAGES[STAGES.length - 1]
export const monthOf = (n) => STAGES.indexOf(stageOf(n)) + 1

export function weekDays(week) {
  const end = at(week)
  end.setDate(end.getDate() + 6)
  const show = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return `${show(at(week))} – ${show(end)}`
}

export const keyOf = (item) => `${item.kind}:${item.id}`

// context: { problems, progress, labs: [{ id, title }] in study order, solvedLabs, tickets: [{ id, title }],
//            solvedTickets, scenarios: [{ id, title }] }
export function isDone(item, context, ticked) {
  if (item.kind === 'problem') return context.progress[item.id]?.status === 'solved'
  if (item.kind === 'lab') return Boolean(context.solvedLabs[item.id])
  if (item.kind === 'ticket') return Boolean(context.solvedTickets[item.id])
  return ticked.includes(keyOf(item))
}

// everything of one kind that is still open, in the order to take it
function open(kind, context, seen) {
  if (kind === 'lab') return context.labs.filter((l) => !context.solvedLabs[l.id]).map((l) => ({ kind: 'lab', id: l.id }))
  if (kind === 'ticket') return context.tickets.filter((t) => !context.solvedTickets[t.id]).map((t) => ({ kind: 'ticket', id: t.id }))
  if (kind === 'scenario') return context.scenarios.filter((s) => !seen.includes(`scenario:${s.id}`)).map((s) => ({ kind: 'scenario', id: s.id }))
  if (MANUAL[kind]) return [{ kind: 'do', id: kind }]
  return context.problems
    .filter((p) => p.category === kind && context.progress[p.id]?.status !== 'solved')
    .sort((a, b) => later(a) - later(b) || LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level) || a.id.localeCompare(b.id))
    .map((p) => ({ kind: 'problem', id: p.id }))
}

export const groupOf = (item, context) =>
  item.kind === 'problem' ? context.problems.find((p) => p.id === item.id)?.category : item.kind === 'do' ? item.id : item.kind

// The items of one week. `keep` is what is already done this week: it stays and uses up its share.
// `seen` lists the hand-ticked things of earlier weeks, so a guided scenario comes only once.
export function buildWeek({ number, hours, context, seen = [], keep = [] }) {
  const { counts } = stageOf(number)
  const items = [...keep]
  for (const [kind, base] of Object.entries({ ...counts, explain: 1 })) {
    const want = MANUAL[kind] ? 1 : Math.max(1, Math.round((base * hours) / DEFAULT_HOURS))
    const have = items.filter((i) => groupOf(i, context) === kind)
    const taken = new Set(items.map(keyOf))
    items.push(...open(kind, context, seen).filter((i) => !taken.has(keyOf(i))).slice(0, Math.max(0, want - have.length)))
  }
  return items
}

export const manualOf = (id) => MANUAL[id]

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const list = (v) => (Array.isArray(v) ? v : [])

export function cleanPlan(v) {
  const date = /^\d{4}-\d{2}-\d{2}$/
  if (!isObject(v) || !date.test(v.start) || !date.test(v.week) || !cleanHours(v.hours)) return null
  const items = list(v.items).filter((i) => isObject(i) && typeof i.id === 'string' && typeof i.kind === 'string')
  const strings = (a) => list(a).filter((x) => typeof x === 'string')
  return { v: v.v ?? 1, at: Number(v.at) || 0, start: v.start, week: v.week, hours: v.hours, items, ticked: strings(v.ticked), seen: strings(v.seen) }
}

// Two devices: the plan began on the earlier date, the later week is the current one (in the same week, the one saved
// last, so an old copy from the account cannot undo a change), and ticks are combined.
export function mergePlans(a, b) {
  const x = cleanPlan(a)
  const y = cleanPlan(b)
  if (!x || !y) return x ?? y
  const later = x.week === y.week ? y.at >= x.at : y.week > x.week
  const [older, newer] = later ? [x, y] : [y, x]
  const union = (p, q) => [...new Set([...p, ...q])]
  return {
    ...newer,
    start: x.start < y.start ? x.start : y.start,
    ticked: older.week === newer.week ? union(older.ticked, newer.ticked) : newer.ticked,
    seen: union(older.seen, union(newer.seen, older.week === newer.week ? [] : older.ticked)),
  }
}
