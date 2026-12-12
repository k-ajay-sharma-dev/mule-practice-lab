import { lazy, Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import WideToggle from '../components/WideToggle.jsx'
import { useTraffic } from './brightmart/useTraffic.js'
import './lab/platform-skin.css'
import './lab/platform-page.css'

const Systems = lazy(() => import('./anypoint/SystemsConsole.jsx'))
const GuidedLabs = lazy(() => import('./lab/GuidedLabsScreen.jsx'))
const Apps = lazy(() => import('./brightmart/BrightmartApps.jsx'))
const loading = (Screen, text) =>
  function Loading() {
    return (
      <Suspense fallback={<p className="muted">{text}</p>}>
        <Screen />
      </Suspense>
    )
  }
const GuidedLabsScreen = loading(GuidedLabs, 'Loading the labs…')

const SystemsScreen = ({ active }) => (
  <Suspense fallback={<p className="muted">Loading the console…</p>}>
    <Systems active={active} />
  </Suspense>
)

// loaded the first time the tab is opened, then kept
function AppsScreen({ active }) {
  const [opened, setOpened] = useState(active)
  if (active && !opened) setOpened(true)
  return (
    opened && (
      <Suspense fallback={<p className="muted">Loading the shop…</p>}>
        <Apps />
      </Suspense>
    )
  )
}

// API Manager, Runtime Manager and Exchange live in the console. Their deeper drills are under Practice drills on
// the console's home page.
const VIEWS = [
  ['labs', 'Labs', GuidedLabsScreen],
  ['systems', 'Platform and systems', SystemsScreen],
  ['apps', 'Brightmart apps', AppsScreen],
]

export default function PlatformLabPage() {
  useTraffic()
  // a lab or a lab group in the address (Back, Forward or a link) shows the Labs section
  const [params, setParams] = useSearchParams()
  const sys = params.get('sys') // a page of the Platform and systems tab
  const apps = params.has('apps') // the Brightmart apps tab
  const inUrl = params.get('lab') ?? params.get('group') ?? (params.has('incidents') ? 'incidents' : null)
  const [view, setView] = useState(sys ? 'systems' : apps ? 'apps' : 'labs')
  const [loaded, setLoaded] = useState(() => new Set([sys ? 'systems' : apps ? 'apps' : 'labs']))
  useEffect(() => {
    if (inUrl) setView('labs')
    else if (sys) setView('systems')
    else if (apps) setView('apps')
  }, [inUrl, sys, apps])
  useEffect(() => {
    setLoaded((current) => (current.has(view) ? current : new Set([...current, view])))
  }, [view])
  const open = (key) => {
    setView(key)
    if (key === 'apps') setParams({ apps: 'web' })
    else if (apps || (key === 'labs' && sys)) setParams({}, { replace: true })
  }

  return (
    <div className={`lab-page${view === 'labs' && params.get('lab') ? ' has-lab' : ''}`}>
      <header className="plp-head">
        <h1>Platform Lab</h1>
        <div className="plp-switch" role="tablist" aria-label="Platform Lab sections">
          {VIEWS.map(([key, label]) => (
            <button type="button" key={key} role="tab" aria-selected={view === key} onClick={() => open(key)}>
              {label}
            </button>
          ))}
        </div>
        <WideToggle />
      </header>

      {/* Load a tab only when first opened, then keep it mounted so its clock and results survive tab changes. */}
      {VIEWS.map(([key, , Screen]) => (
        <div key={key} role="tabpanel" hidden={view !== key}>
          {loaded.has(key) && <Screen active={view === key && !(key === 'systems' && (apps || inUrl))} />}
        </div>
      ))}

      <p className="plp-foot">
        A practice simulator based on the MuleSoft documentation. It is not made by MuleSoft, is not connected to Anypoint Platform or GitHub and sends nothing
        over the network.
      </p>
    </div>
  )
}
