// Screens of the Brightmart apps inside the step of a guided lab, on the data of the lab (a step names one with `panel`).
// The practice console's apps (#/driver and so on) work on the open console, not on a lab, so a lab shows them here.
import { createContext, lazy, Suspense, useContext, useRef } from 'react'

// { state, update } of the lab that is open; PlatformLab.jsx provides it
export const LabBench = createContext(null)

const PANELS = {
  'brightmart-driver': lazy(() => import('../driver/Driver.jsx').then((m) => ({ default: m.DriverApp }))),
  'brightmart-warehouse': lazy(() => import('./LabWarehouseDesk.jsx')),
  'brightmart-webshop': lazy(() => import('./LabShop.jsx').then((m) => ({ default: m.LabWebShop }))),
  'brightmart-phone': lazy(() => import('./LabShop.jsx').then((m) => ({ default: m.LabPhone }))),
}

export function LabPanel({ id }) {
  const bench = useContext(LabBench)
  // an app screen reads the message of its action right away, so the change is made on the newest state here and now
  const latest = useRef(null)
  latest.current = bench?.state
  const Panel = PANELS[id]
  if (!Panel || !bench) return null
  const update = (fn) => {
    const next = fn(latest.current)
    if (next === latest.current) return
    latest.current = next
    bench.update(() => next)
  }
  return (
    <Suspense fallback={<p className="pc-dim">Opening the screen...</p>}>
      <Panel state={bench.state} update={update} embedded />
    </Suspense>
  )
}
