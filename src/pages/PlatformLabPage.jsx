import { lazy, Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import WideToggle from '../components/WideToggle.jsx'
import './lab/platform-skin.css'

const Systems = lazy(() => import('./anypoint/SystemsConsole.jsx'))
const GuidedLabs = lazy(() => import('./lab/GuidedLabsScreen.jsx'))
const StartPath = lazy(() => import('./lab/StartPath.jsx'))
const loading = (Screen, text) =>
  function Loading() {
    return (
      <Suspense fallback={<p className="muted">{text}</p>}>
        <Screen />
      </Suspense>
    )
  }
const GuidedLabsScreen = loading(GuidedLabs, 'Loading the guided labs…')

const SystemsScreen = () => (
  <Suspense fallback={<p className="muted">Loading the console…</p>}>
    <Systems />
  </Suspense>
)

// API Manager, Runtime Manager and Exchange live in the console. Their deeper drills are under Practice drills on
// the console's home page.
const VIEWS = [
  ['systems', 'Platform and systems', SystemsScreen],
  ['guided', 'Guided Labs', GuidedLabsScreen],
]

export default function PlatformLabPage() {
  // a lab in the address (Back, Forward or a link) opens the Guided Labs
  const [params] = useSearchParams()
  const inUrl = params.get('lab') ?? (params.has('incidents') ? 'incidents' : null)
  const [view, setView] = useState(inUrl ? 'guided' : 'path')
  useEffect(() => {
    if (inUrl) setView('guided')
  }, [inUrl])

  const [, setParams] = useSearchParams()
  const openFromPath = (id) => {
    setView('guided')
    setParams({ lab: id })
  }

  return (
    <div className={`lab-page${view === 'guided' && params.get('lab') ? ' has-lab' : ''}${view === 'guided' ? ' on-guided' : ''}`}>
      <p className="eyebrow">// platform lab</p>
      <div className="lab-head">
        <h1>Platform Lab</h1>
        <WideToggle />
      </div>
      <p className="muted">
        Practise Anypoint Platform tasks and see their effect. Platform and systems lists Anypoint Platform and every
        outside system (Salesforce, SAP, Kafka, Epic, AWS and more), all in one practice environment. Its CI/CD pipeline
        runs the release as a GitHub Actions workflow. Guided Labs walk you through a task step by step. This is a simulator based
        on the MuleSoft documentation. It is not made by MuleSoft, is not connected to Anypoint Platform or GitHub and sends
        nothing over the network.
      </p>

      <div className="lab-tabs lab-views" role="tablist" aria-label="Platform Lab sections">
        {[['path', 'Start here'], ...VIEWS].map(([key, label]) => (
          <button key={key} role="tab" aria-selected={view === key} className={`lab-tab${view === key ? ' active' : ''}`} onClick={() => setView(key)}>
            {label}
          </button>
        ))}
      </div>

      {/* read again each time it is shown, so it has the latest solved labs */}
      {view === 'path' && (
        <div role="tabpanel">
          <Suspense fallback={<p className="muted">Loading the route…</p>}>
            <StartPath onOpen={openFromPath} />
          </Suspense>
        </div>
      )}

      {/* every screen stays mounted so its clock and results survive a tab change */}
      {VIEWS.map(([key, , Screen]) => (
        <div key={key} role="tabpanel" hidden={view !== key}>
          <Screen />
        </div>
      ))}
    </div>
  )
}
