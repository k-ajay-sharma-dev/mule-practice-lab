import groups from 'virtual:practice-groups'
import { readSolvedLabs } from './labs.js'
import { readSolvedFailures } from './failures.js'

// The Platform Lab groups and the Failure Lab systems with the ids and titles of their labs and failures, for pages
// that show progress per group or per system (Dashboard, Weak Spots). Counted from the data at build time
// (scripts/practice-counts-plugin.js), about 20 kB, so import it only from pages that load on demand. For the
// totals alone use store/lab-progress.js. Keep these names stable: several pages use them.

// [{ name, labs: [{ id, title }] }], in the order of the Platform Lab page
export const PLATFORM_GROUPS = groups.platform
// [{ id, name, group, failures: [{ id, title }] }], in the order of the Failure Lab page
export const FAILURE_SYSTEMS = groups.failure

export const platformLabLink = (id) => `/platform-lab?lab=${encodeURIComponent(id)}`
// a failure is an incident of the Platform Lab (lab/incident.js)
export const failureLink = (systemId, id) => `/platform-lab?lab=${encodeURIComponent(`fx-${id}`)}`

// [{ name, labs, total, solved, next }]: progress per Platform Lab group; labs and next are [{ id, title }], next
// holds the labs not solved yet. `solved` is the pl.lab.solved object ({ labId: time }).
export function platformGroupProgress(solved = readSolvedLabs()) {
  return PLATFORM_GROUPS.filter((g) => g.labs.length).map((g) => {
    const open = g.labs.filter((l) => !solved[l.id])
    return { name: g.name, labs: g.labs, total: g.labs.length, solved: g.labs.length - open.length, next: open }
  })
}

// [{ id, name, group, failures, total, solved, next }]: progress per Failure Lab system; failures and next are
// [{ id, title }]. `solvedIds` is the list of solved failure ids (fl.solved).
export function failureSystemProgress(solvedIds = readSolvedFailures()) {
  const solved = new Set(solvedIds)
  return FAILURE_SYSTEMS.filter((s) => s.failures.length).map((s) => {
    const open = s.failures.filter((f) => !solved.has(f.id))
    return { id: s.id, name: s.name, group: s.group, failures: s.failures, total: s.failures.length, solved: s.failures.length - open.length, next: open }
  })
}
