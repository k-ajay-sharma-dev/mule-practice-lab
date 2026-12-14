// The open practice console of the Platform Lab. Kept apart from the guided labs, so opening it does not load every lab.
import { useEffect, useState } from 'react'
import { defaultHybrid, openConsole } from '../../lab/platform-project.js'
import { defaultSystems } from '../../lab/platform-systems.js'
import { brightmartKafka } from '../../lab/platform-kafka.js'
import { withSampleData } from '../../lab/brightmart-sample.js'
import { defaultDatabases } from '../../lab/platform-db.js'
import { defaultMailServer } from '../../lab/platform-mailserver.js'
import { defaultServiceBus } from '../../lab/platform-servicebus.js'
import { defaultJms } from '../../lab/platform-jms.js'
import { defaultNetwork } from '../../lab/platform-network.js'
import { defaultSalesforce } from '../../lab/platform-salesforce.js'
import { defaultSap } from '../../lab/platform-sap.js'
import { defaultRtf } from '../../lab/platform-rtf.js'
import { defaultFlex } from '../../lab/platform-flex.js'
import { defaultB2b } from '../../lab/platform-b2b.js'
import { defaultGovernance } from '../../lab/platform-governance.js'
import { defaultAccess } from '../../lab/platform-access.js'
import { defaultObservability } from '../../lab/platform-observability.js'
import { defaultRelease } from '../../lab/platform-release.js'
import { defaultEpic } from '../../lab/platform-epic.js'
import { defaultHl7 } from '../../lab/platform-hl7.js'
import { defaultWorkday } from '../../lab/platform-workday.js'
import { defaultServicenow } from '../../lab/platform-servicenow.js'
import { defaultSnowflake } from '../../lab/platform-snowflake.js'
import { defaultAws } from '../../lab/platform-aws.js'
import { defaultMsgraph } from '../../lab/platform-msgraph.js'
import { defaultShopify } from '../../lab/platform-shopify.js'
import { addEnterprise, enterpriseProjects, welcomeMail } from '../../lab/platform-enterprise.js'
import AnypointConsole from './AnypointConsole.jsx'
import { fromElsewhere, isState, read, useSaved, write } from './console-save.js'
import { stampSchema, upgradeState } from '../../lab/state-upgrade.js'

// parts of the console added later, filled in for older saves
const LATER = { databases: defaultDatabases, mailServer: defaultMailServer, serviceBus: defaultServiceBus, jms: defaultJms, network: defaultNetwork, salesforce: defaultSalesforce, sap: defaultSap, rtf: defaultRtf, flex: defaultFlex, b2b: defaultB2b, governance: defaultGovernance, access: defaultAccess, observability: defaultObservability, release: defaultRelease, epic: defaultEpic, hl7: defaultHl7, workday: defaultWorkday, servicenow: defaultServicenow, snowflake: defaultSnowflake, aws: defaultAws, msgraph: defaultMsgraph, shopify: defaultShopify }
const OPEN_KEY = 'pl.lab.anypoint2'
const OLD_KEY = 'pl.lab.anypoint' // the console before it had the API-led project

// One practice environment for the Anypoint console tab and the Systems tab: both read and change this store.
let shared = null
// The shared console lives in this module. A hot update in development would load a second copy of it next to the
// first, and screens would then save into one and read the other; a change of this file or of the engine it imports
// reloads the page instead.
if (import.meta.hot) import.meta.hot.decline()

// another tab saved a newer console while this tab was hidden: it is read when this tab next needs the console
let stale = false
const listeners = new Set()
const publish = (next) => {
  shared = next
  listeners.forEach((l) => l(next))
}
// takes over the console another tab saved
function takeSaved() {
  stale = false
  const saved = read(OPEN_KEY)
  if (!isState(saved)) return
  fromElsewhere.add(saved)
  const next = upgradeState(saved)
  if (next !== shared) publish(next)
}
// the newest console: what another tab saved meanwhile comes first, so a change of this tab is made on it
function current() {
  if (stale) takeSaved()
  return (shared ??= loadConsole()) // a screen can write before any reader loaded the store
}
const setShared = (fn) => {
  const base = current()
  const next = typeof fn === 'function' ? fn(base) : fn
  if (next === shared) return
  publish(next)
}

// A save writes the whole console, a few megabytes after a day of traffic. saveConsoleNow writes it as soon as the
// screen has shown the result of the action, not inside the click, and several saves asked for at once are written once.
let saving = null
function cancelSave() {
  if (!saving) return
  clearTimeout(saving.timer)
  cancelAnimationFrame(saving.frame)
  saving = null
}
function flushSave() {
  if (!saving) return
  cancelSave()
  if (shared) write(OPEN_KEY, current())
}
const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

// The shop, the phone and the console may be open in different tabs: what one saves, the others take over. A hidden tab
// takes it over when it is shown again or changes the console itself, so it does not read every save of a busy tab.
if (typeof window !== 'undefined') {
  window.addEventListener?.('storage', (e) => {
    if (e.key !== OPEN_KEY || !shared) return
    // the other tab saved after this one's action: its save wins, as it would have if this tab had written first
    cancelSave()
    // only a console that is saved already waits: a change of this tab that the saving hook has not written yet is
    // replaced at once, as before, so the hook does not write it over the newer save
    if (hidden() && fromElsewhere.has(shared)) stale = true
    else takeSaved()
  })
  // leaving the page or hiding the tab writes a save that is still waiting
  window.addEventListener?.('pagehide', flushSave)
  document.addEventListener?.('visibilitychange', () => {
    if (hidden()) flushSave()
    else if (stale) takeSaved()
  })
}

// saves straight away, for an action another tab should see: right after the screen showed it
export const saveConsoleNow = () => {
  if (!shared) return
  // the state that is written now: the saving hook (useSaveConsole) need not write it a second time
  fromElsewhere.add(current())
  if (saving) return
  // a hidden tab (the one that drives the traffic, say) shows nothing and its timers are slowed down: it writes at once
  if (hidden() || typeof requestAnimationFrame !== 'function') {
    write(OPEN_KEY, shared)
    return
  }
  // the frame with the result is painted first; the timer is there in case no frame comes
  saving = { frame: requestAnimationFrame(() => setTimeout(flushSave, 0)), timer: setTimeout(flushSave, 100) }
}

export function useOpenConsole() {
  const [state, setState] = useState(current)
  useEffect(() => {
    listeners.add(setState)
    setState(current())
    return () => void listeners.delete(setState)
  }, [])
  return [state, setShared]
}

// a fresh console has the shape of today's engine; a saved one gets what newer code needs added once (state-upgrade.js)
const freshConsole = () => stampSchema(withSampleData(openConsole()))
function loadConsole() {
  const saved = read(OPEN_KEY)
  if (!isState(saved)) return freshConsole()
  // a console in which nobody has ordered yet gets the sample work once (brightmart-sample.js)
  return withSampleData(upgradeState(upgradeLegacy(saved)))
}

function upgradeLegacy(saved) {
  {
    // a console saved before the data center or the outside systems existed gets them
    const withHybrid = saved.hybrid ? saved : { ...saved, hybrid: defaultHybrid() }
    const withSystems = withHybrid.systems ? withHybrid : { ...withHybrid, systems: defaultSystems(withHybrid.clock) }
    // and a console saved before Kafka gets the brightmart-events cluster
    const withKafka = withSystems.kafka ? withSystems : { ...withSystems, kafka: brightmartKafka(withSystems.clock) }
    const withLater = Object.entries(LATER).reduce((x, [k, make]) => (x[k] ? x : { ...x, [k]: make(x.clock) }), withKafka)
    // a console saved before the Brightmart enterprise landscape gets its APIs, apps and the welcome mail once
    if (withLater.apps.some((a) => a.name === 'mobile-app-exp-api')) return enterpriseProjects(withLater)
    try {
      return welcomeMail(addEnterprise(withLater))
    } catch {
      return withLater
    }
  }
}

// the browser data of the Brightmart apps that belongs to one practice environment (carts, pickup slots, the trace
// panel); the learner's settings and study progress are kept
const PRACTICE_KEYS = ['bm.cart', 'bm.app.cart', 'bm.slots', 'bm.livetrace']

// Back to the default practice environment: every system up, every app running, no support ticket or scenario
// active, the sample orders only. Written at once, so the other tabs take it over too, and the page starts again on it.
export function resetPractice() {
  const fresh = freshConsole()
  cancelSave()
  publish(fresh)
  fromElsewhere.add(fresh)
  write(OPEN_KEY, fresh)
  try {
    for (const k of PRACTICE_KEYS) localStorage.removeItem(k)
  } catch {
    // storage blocked
  }
  window.location.reload()
}

export const confirmReset = () =>
  window.confirm('Reset the practice environment to its default state?\n\nEvery system and app starts again working, support tickets and scenarios are cleared, and your orders, mails and logs are replaced by the sample data. Your study progress and points are kept.') && resetPractice()

// saves the shared console; the Platform and systems tab calls it once, so a change made on any system is kept
export function useSaveConsole(state) {
  useSaved(OPEN_KEY, state)
}

// the Anypoint Platform entry of the Platform and systems tab, which saves for it
export default function OpenConsole({ route, onPipeline }) {
  const [state, setState] = useOpenConsole()
  useEffect(() => {
    try {
      localStorage.removeItem(OLD_KEY)
    } catch {
      // storage blocked
    }
  }, [])
  return (
    <div className="pc-wrap">
      <div className="lab-row-head">
        <p className="muted small lab-grow">A working practice environment with the pages and steps of Anypoint Platform. The order project of Brightmart runs in it with three API layers: open Visualizer to see it. Change anything, break anything, then reset it.</p>
        <button className="btn btn-sm btn-ghost" onClick={confirmReset}>
          Reset to default
        </button>
      </div>
      <AnypointConsole state={state} onChange={setState} title="Practice console" route={route} onPipeline={onPipeline} />
    </div>
  )
}
