// Review cards built from the lab data, kept free of React so scripts/check-review-labs.js can build them in node.
// Failure Lab: the symptom and error, then the permanent fix picked from the options, with the runbook as the lesson.
// Platform Lab: the scenario, a question from the lab's own steps when it has one, and the lesson (why).

export const AREAS = [
  ['all', 'All'],
  ['problems', 'Problems'],
  ['platform', 'Platform Lab'],
  ['failure', 'Failure Lab'],
]

const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : [])

// The same order every time for one failure, so the right answer is not always in the same place
function seeded(items, seed) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0
    const j = h % (i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

export function failureCards(systems, solvedIds) {
  const solved = new Set(solvedIds)
  const cards = []
  for (const sys of systems ?? []) {
    for (const f of sys.failures ?? []) {
      if (!solved.has(f.id)) continue
      const options = (f.permanent?.options ?? []).filter((o) => o && typeof o.label === 'string').map((o) => ({ label: o.label, ok: Boolean(o.ok), note: o.note ?? '' }))
      if (options.filter((o) => o.ok).length !== 1) continue
      cards.push({
        key: `fl:${f.id}`,
        area: 'failure',
        id: f.id,
        sysId: sys.id,
        system: sys.name,
        title: f.title,
        severity: f.severity,
        symptom: f.symptom,
        error: f.error,
        app: f.app,
        options: seeded(options, f.id),
        file: f.permanent?.file ?? '',
        where: f.permanent?.where ?? '',
        cause: f.cause ?? '',
        runbook: {
          quick: f.runbook?.quick ?? '',
          permanent: f.runbook?.permanent ?? '',
          where: list(f.runbook?.where),
          prevent: list(f.runbook?.prevent),
        },
      })
    }
  }
  return cards
}

export function platformCards(labs, solved) {
  const cards = []
  for (const lab of labs ?? []) {
    if (!solved?.[lab.id]) continue
    const steps = lab.steps ?? []
    const asks = steps
      .filter((s) => s.ask && Array.isArray(s.options) && Number.isInteger(s.right) && s.options[s.right] !== undefined)
      .map((s) => ({ title: s.title, ask: s.ask, options: s.options, right: s.right, reason: s.reason ?? '' }))
    cards.push({
      key: `pl:${lab.id}`,
      area: 'platform',
      id: lab.id,
      title: lab.title,
      group: lab.group,
      minutes: lab.minutes,
      scenario: lab.scenario ?? '',
      why: lab.why ?? '',
      docs: lab.docs ?? '',
      steps: steps.map((s) => s.title).filter(Boolean),
      asks,
      solvedDay: typeof solved[lab.id] === 'string' ? solved[lab.id].slice(0, 10) : null,
    })
  }
  return cards
}

export function dueLabel(due, today) {
  const days = Math.round((new Date(`${due}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000)
  if (days < 0) return `overdue ${-days}d`
  if (days === 0) return 'due today'
  if (days === 1) return 'tomorrow'
  return `in ${days} days`
}

// Which of the lab's questions this review asks: a different one at each step of the schedule
export const askFor = (card, step) => (card.asks.length ? card.asks[(step + card.id.length) % card.asks.length] : null)
