import { lazy, Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import WideToggle from '../components/WideToggle.jsx'
import './lab/platform-skin.css'
import './lab/platform-page.css'

const Systems = lazy(() => import('./anypoint/SystemsConsole.jsx'))
const GuidedLabs = lazy(() => import('./lab/GuidedLabsScreen.jsx'))
const loading = (Screen, text) =>
  function Loading() {
    return (
      <Suspense fallback={<p className="muted">{text}</p>}>
        <Screen />
      </Suspense>
    )
  }
const GuidedLabsScreen = loading(GuidedLabs, 'Loading the labs…')

const SystemsScreen = () => (
  <Suspense fallback={<p className="muted">Loading the console…</p>}>
    <Systems />
  </Suspense>
)

// API Manager, Runtime Manager and Exchange live in the console. Their deeper drills are under Practice drills on
// the console's home page.
const VIEWS = [
  ['labs', 'Labs', GuidedLabsScreen],
  ['systems', 'Platform and systems', SystemsScreen],
]

export default function PlatformLabPage() {
  // a lab or a lab group in the address (Back, Forward or a link) shows the Labs section
  const [params] = useSearchParams()
  const inUrl = params.get('lab') ?? params.get('group') ?? (params.has('incidents') ? 'incidents' : null)
  const [view, setView] = useState('labs')
  useEffect(() => {
    if (inUrl) setView('labs')
  }, [inUrl])

  return (
    <div className={`lab-page${view === 'labs' && params.get('lab') ? ' has-lab' : ''}`}>
      <header className="plp-head">
        <h1>Platform Lab</h1>
        <div className="plp-switch" role="tablist" aria-label="Platform Lab sections">
          {VIEWS.map(([key, label]) => (
            <button type="button" key={key} role="tab" aria-selected={view === key} onClick={() => setView(key)}>
              {label}
            </button>
          ))}
        </div>
        <WideToggle />
      </header>

      {/* every screen stays mounted so its clock and results survive a tab change */}
      {VIEWS.map(([key, , Screen]) => (
        <div key={key} role="tabpanel" hidden={view !== key}>
          <Screen />
        </div>
      ))}

      <p className="plp-foot">
        A practice simulator based on the MuleSoft documentation. It is not made by MuleSoft, is not connected to Anypoint Platform or GitHub and sends nothing
        over the network.
      </p>
    </div>
  )
}
