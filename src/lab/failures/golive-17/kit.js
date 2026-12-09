// Helpers of the steps of lab 17. A step is met from what the learner did: the changes and runs that the Landscape screen
// records in the lab state (state.landscape) and its marks (state.seen).
import { ask } from '../../platform-kit.js'
import { changesOf, freshIn, staleIn } from '../../landscape-lineage.js'

export const PRD = 'Production'
export const runs = (s) => s.landscape?.runs ?? []
// the list of runs is cut to the newest 40, so a good run also leaves a mark that stays
export const okRun = (s, id) => Boolean(s.seen[`landscape:ok:${id}`]) || runs(s).some((r) => r.id === id && r.ok)
export const failRun = (s, id, app) => runs(s).find((r) => r.id === id && !r.ok && r.failed.includes(app))
export const seen = (s, key) => Boolean(s.seen[key])
export const changed = (s, id) => changesOf(s, id).some((c) => c.env === PRD)
// a change after which the copy is stale, and a later one after which it follows again
export const staleChange = (s, id, copy) => changesOf(s, id).find((c) => staleIn(c, copy))
export const caughtUp = (s, id, copy) => {
  const bad = staleChange(s, id, copy)
  return Boolean(bad) && changesOf(s, id).some((c) => c.t > bad.t && freshIn(c, copy))
}
// the right option is placed at position k (0 to 3) so the answers do not follow one pattern
export const ask2 = (title, question, right, wrongs, reason, k = 1) => {
  const options = [...wrongs]
  options.splice(k % 4, 0, right)
  return ask(title, question, options, k % 4, reason)
}
