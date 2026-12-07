import { useMemo } from 'react'
import { SYSTEMS } from '../../failure-lab/systems/index.js'
import { markSolved } from '../../failure-lab/engine.js'
import { incidentLab } from '../../lab/incident.js'
import { PlatformLab } from '../anypoint/PlatformLab.jsx'
import { noteSolve } from '../../store/solves.js'
import PostIncident from './Writeup.jsx'

const ALL = SYSTEMS.flatMap((sys) => sys.failures.map((f) => ({ sys, f })))

// One production incident in the console. It is solved in the same place the failures always were (fl.solved), so the
// points, the counts and the spaced review carry on.
export default function IncidentLab({ failureId, solved, onSolved, onBack }) {
  const lab = useMemo(() => {
    const i = ALL.findIndex((x) => x.f.id === failureId)
    return i < 0 ? null : incidentLab(ALL[i].sys, ALL[i].f, i)
  }, [failureId])
  if (!lab) return <p className="muted">There is no incident {failureId}.</p>
  const done = () => {
    if (markSolved(failureId)) noteSolve(`Incident solved: ${lab.title}`)
    onSolved()
  }
  return (
    <>
      <PlatformLab lab={lab} solved={solved} onSolved={done} onBack={onBack} />
      {solved && <PostIncident lab={lab} />}
    </>
  )
}
