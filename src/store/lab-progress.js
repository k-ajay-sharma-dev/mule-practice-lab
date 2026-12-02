import practiceCounts from 'virtual:practice-counts'
import { useLabPoints } from './lab-points.js'
import { readSolvedLabs } from './labs.js'
import { readSolvedFailures } from './failures.js'

// One place for the progress of the Platform Lab and the Failure Lab, for any page that shows it next to the problem
// sections. Light: it loads none of the large lab or failure modules. The totals are counted from the data at build
// time (scripts/practice-counts-plugin.js). Keep these names stable: several pages use them.

// { platformLabs, failureLabs }: how many labs and failures exist
export const LAB_TOTALS = { platformLabs: practiceCounts.platformLabs, failureLabs: practiceCounts.failureLabs }

// ids of the Platform Lab labs solved (pl.lab.solved), and of the Failure Lab failures solved (fl.solved)
export const solvedPlatformLabIds = () => Object.keys(readSolvedLabs())
export const solvedFailureIds = () => readSolvedFailures()

// { platform: { solved, total }, failure: { solved, total } }, updated at once when a lab or a failure is solved
export function useLabProgress() {
  const lab = useLabPoints()
  return {
    platform: { solved: Math.min(lab.labs, LAB_TOTALS.platformLabs), total: LAB_TOTALS.platformLabs },
    failure: { solved: Math.min(lab.failures, LAB_TOTALS.failureLabs), total: LAB_TOTALS.failureLabs },
  }
}
