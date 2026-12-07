// The Failure Lab and the Platform Lab as sources for the Practice Exam and the Mock Interview. Their data is large,
// so it loads with import() only when a page needs it.
//
// An exam "problem" from a lab looks like a site problem to the exam: { id, title, description, quiz, area, link }.
// Its id starts with fl: or pl:, so the pages can tell it apart and keep it out of review and Weak Spots, which
// only know site problems.

export const LAB_AREAS = [
  { value: 'failure-lab', label: 'Production failures', group: 'Labs' },
  { value: 'platform-lab', label: 'Platform Lab', group: 'Labs' },
]
const AREA_OF_PREFIX = { fl: 'failure-lab', pl: 'platform-lab' }
const labelOf = new Map(LAB_AREAS.map((a) => [a.value, a.label]))

export const isLabArea = (slug) => labelOf.has(slug)
export const labAreaLabel = (slug) => labelOf.get(slug)
export const labAreaOfId = (id) => (typeof id === 'string' ? AREA_OF_PREFIX[id.split(':')[0]] : undefined)
export const isLabId = (id) => Boolean(labAreaOfId(id))

// Each area loads once per visit.
const cache = new Map()
function loadArea(area) {
  if (!cache.has(area)) {
    const load =
      area === 'failure-lab'
        ? Promise.all([import('../failure-lab/systems/index.js'), import('../failure-lab/questions.js'), import('../store/lab-groups.js')]).then(
            ([{ SYSTEMS }, q, { failureLink }]) => ({
              exam: q.failureExamProblems(SYSTEMS, failureLink),
              talk: q.failureTalkQuestions(SYSTEMS, failureLink),
            }),
          )
        : Promise.all([import('../lab/platform-labs.js'), import('../lab/platform-questions.js'), import('../store/lab-groups.js')]).then(
            ([{ PLATFORM_LABS }, q, { platformLabLink }]) => ({
              exam: q.platformExamProblems(PLATFORM_LABS, platformLabLink),
              talk: q.platformTalkQuestions(PLATFORM_LABS, platformLabLink),
            }),
          )
    // a failed load can be tried again
    cache.set(area, load.catch((e) => (cache.delete(area), Promise.reject(e))))
  }
  return cache.get(area)
}

// The exam problems of these areas, one list per area.
export const labExamLists = (areas) => Promise.all(areas.map((a) => loadArea(a).then((d) => d.exam)))

// The exam problems with these ids, for a saved exam. Ids of a lab item that is gone are left out.
export async function labExamProblems(ids) {
  const areas = [...new Set(ids.map(labAreaOfId).filter(Boolean))]
  const lists = await labExamLists(areas)
  const wanted = new Set(ids)
  return lists.flat().filter((p) => wanted.has(p.id))
}

// The open questions of these areas, one list per area.
export const labTalkLists = (areas) => Promise.all(areas.map((a) => loadArea(a).then((d) => d.talk)))

function shuffle(list, random) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

// count open questions, taken from each area in turn. Questions asked in recent rounds come last.
export function pickTalk(lists, count, seen = new Set(), random = Math.random) {
  const queues = lists.map((list) => {
    const all = shuffle(list, random)
    return [...all.filter((t) => !seen.has(t.key)), ...all.filter((t) => seen.has(t.key))]
  })
  const picked = []
  while (picked.length < count && queues.some((q) => q.length)) {
    for (const q of queues) if (picked.length < count && q.length) picked.push(q.shift())
  }
  return picked
}

// A saved open question is kept whole in the round, so a round can be finished even if the lab changes later.
export const validTalk = (list) =>
  Array.isArray(list) ? list.filter((t) => t && typeof t.key === 'string' && typeof t.prompt === 'string' && typeof t.answer === 'string') : []
