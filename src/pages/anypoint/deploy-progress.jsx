// How a deployment looks while it runs. The platform only knows Starting and then the result (finishDeploys writes the
// real log lines), so what is shown here is display only: nothing is stored, and no line says that the deployment worked.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { replicaName, stamp } from '../../lab/platform.js'
import './skins/deploy.css'

export const DEPLOY_MS = 6000
const TICK = 200
const TOAST_MS = 7000
// each stage with the time it begins; the last one lasts until the platform gives the result
const STAGES = [['Applying', 0], ['Starting', 1600], ['Waiting for health check', 4500]]

// when each app + configuration was first seen starting, so the progress goes on after leaving the page and coming back
const seen = new Map()
const keyOf = (app) => `${app.env}|${app.name}|${app.config}`
const note = (app) => {
  const key = keyOf(app)
  if (!seen.has(key)) seen.set(key, Date.now())
}

// { elapsed, index, stage, stages } for a Starting app, otherwise null
export function useDeployStage(app) {
  const starting = app.status === 'Starting'
  const key = keyOf(app)
  const subscribe = useCallback(
    (changed) => {
      if (!starting) {
        seen.delete(key)
        return () => {}
      }
      const tick = () => {
        if (!seen.has(key)) seen.set(key, Date.now())
        changed()
      }
      tick()
      const timer = setInterval(tick, TICK)
      return () => clearInterval(timer)
    },
    [key, starting],
  )
  const elapsed = useSyncExternalStore(subscribe, () => (seen.has(key) ? Math.floor((Date.now() - seen.get(key)) / TICK) * TICK : 0))
  if (!starting) return null
  const index = STAGES.findLastIndex(([, from]) => elapsed >= from)
  return { elapsed, index, stage: STAGES[index][0], stages: STAGES.map(([name]) => name) }
}

const CH = 'com.mulesoft.cloudhub.runtime'
const MULE = 'org.mule.runtime.module.launcher.MuleContainer'
const DEPLOY = 'org.mule.runtime.deployment'

// [ms after the start, logger, text] of what a deployment of this kind says on its way
function script(app) {
  const runtime = `Mule runtime ${app.version}${app.java ? ` (Java ${app.java})` : ''}`
  if (app.targetType)
    return [
      [0, 'com.mulesoft.agent', `Config ${app.config}: sending ${app.jar} to the servers of ${app.target}`],
      [900, 'com.mulesoft.agent', 'Waiting for the agents to take the application file'],
      [1700, DEPLOY, `Copying ${app.jar} to MULE_HOME/apps`],
      [2600, DEPLOY, `Creating the class loader of app '${app.name}'`],
      [3500, DEPLOY, `Creating the Mule application context of app '${app.name}'`],
      [4600, 'com.mulesoft.agent', 'Waiting for the servers to report the status of the application'],
    ]
  const unit = app.rtf ? 'pod' : 'replica'
  // a change of the replica count alone: the running replicas are not touched
  if (app.scaled)
    return [
      [0, CH, `Config ${app.config}: scaling to ${app.replicas} ${unit}${app.replicas === 1 ? '' : 's'}. The running ${unit}s are not restarted.`],
      [1700, CH, `Applying the new ${unit} count`],
      [4600, CH, `Waiting for the ${unit}s to pass the readiness check`],
    ]
  const name = replicaName(app)
  const plan = app.serving
    ? `Rolling update: adding a new ${unit} for config ${app.config}; config ${app.serving.config} keeps serving`
    : app.model === 'Recreate' && app.config > 1
      ? `Recreate: no earlier ${unit} serves; requests get 503 until config ${app.config} is ready`
      : `No ${unit} of '${app.name}' serves yet; requests get 503 until config ${app.config} is ready`
  return [
    [0, CH, `Applying config ${app.config} of '${app.name}' on ${app.target}`],
    [600, CH, plan],
    [1200, CH, `Scheduling ${unit} ${name}`],
    [1700, CH, `Pulling the image of ${runtime}`],
    [2300, MULE, `${runtime} is starting in ${unit} ${name}`],
    [3000, DEPLOY, `Loading ${app.jar}`],
    [3600, DEPLOY, `Creating the class loader of app '${app.name}'`],
    [4100, DEPLOY, `Creating the Mule application context of app '${app.name}'`],
    [4600, CH, `Waiting for the readiness check of ${unit} ${name}`],
    [5600, CH, `Readiness check of ${unit} ${name} has not passed yet`],
  ]
}

// The lines that have arrived so far, shaped like app.logs ({ level, t, logger, text, config }). `now` is the lab time.
export const pendingLines = (app, elapsed, now = app.updated) =>
  app.status === 'Starting'
    ? script(app)
        .filter(([at]) => at <= elapsed)
        .map(([, logger, text]) => ({ level: 'INFO', t: now, logger, text, config: app.config }))
    : []

export function DeployProgress({ app, now }) {
  const run = useDeployStage(app)
  if (!run) return null
  const lines = pendingLines(app, run.elapsed, now)
  return (
    <section className="dp" aria-label="Deployment progress">
      <div className="dp-head">
        <b>Deploying config {app.config}</b>
        <span className="dp-time">{Math.floor(run.elapsed / 1000)} s</span>
      </div>
      <ol className="dp-stages">
        {run.stages.map((stage, i) => (
          <li key={stage} className={i < run.index ? 'done' : i === run.index ? 'on' : ''} aria-current={i === run.index ? 'step' : undefined}>
            <i aria-hidden="true" />
            {stage}
          </li>
        ))}
      </ol>
      <ol className="dp-log" aria-label="Deployment log">
        {/* newest first in the markup, so the box stays on the newest line (the CSS turns the order round) */}
        {lines.toReversed().map((l) => (
          <li key={l.text}>
            <span>
              {stamp(l.t)} {l.level} {l.logger}:
            </span>{' '}
            {l.text}
          </li>
        ))}
      </ol>
    </section>
  )
}

function Toast({ toast, onClose }) {
  const { id } = toast
  useEffect(() => {
    const timer = setTimeout(() => onClose(id), TOAST_MS)
    return () => clearTimeout(timer)
  }, [id, onClose])
  return (
    <div className={`dp-toast ${toast.ok ? 'good' : 'bad'}`}>
      <div>
        <b>{toast.title}</b>
        <span>{toast.text}</span>
      </div>
      <button type="button" aria-label="Dismiss notification" onClick={() => onClose(id)}>
        ×
      </button>
    </div>
  )
}

// the result of an app that was Starting, or null when there is nothing to tell
function resultOf(app) {
  const where = `${app.name} (${app.env})`
  if (app.updateFailed) return { ok: false, title: 'Update failed', text: `${where}: config ${app.updateFailed.config} did not start. Config ${app.config} keeps running.` }
  if (app.status === 'Running') return { ok: true, title: 'Deployment succeeded', text: `${where} is running config ${app.config}.` }
  if (app.status === 'Failed') return { ok: false, title: 'Deployment failed', text: `${where}: config ${app.config} did not start. Read the logs.` }
  return null
}

// Keep it mounted for as long as the console is: it tells when a Starting app becomes Running or Failed
export function DeployToast({ state }) {
  const [watch, setWatch] = useState({ apps: state.apps, toasts: [], count: 0 })
  // compared while rendering, so that no change of status is missed between two effects
  if (watch.apps !== state.apps) {
    const starting = new Set(watch.apps.filter((a) => a.status === 'Starting').map((a) => `${a.env}|${a.name}`))
    let { count } = watch
    const fresh = []
    for (const app of state.apps) {
      if (!starting.has(`${app.env}|${app.name}`)) continue
      const result = resultOf(app)
      if (result) fresh.push({ ...result, id: ++count, app: `${app.env}|${app.name}` })
    }
    const toasts = fresh.length ? [...watch.toasts.filter((t) => !fresh.some((f) => f.app === t.app)), ...fresh].slice(-3) : watch.toasts
    setWatch({ apps: state.apps, toasts, count })
  }

  useEffect(() => {
    const starting = state.apps.filter((a) => a.status === 'Starting')
    const keys = new Set(starting.map(keyOf))
    // forget the finished ones, so a restart of the same configuration starts from zero
    for (const key of seen.keys()) if (!keys.has(key)) seen.delete(key)
    starting.forEach(note)
  }, [state.apps])
  // the timer of the console starts again when the console does, and so does the progress
  useEffect(() => () => seen.clear(), [])

  const close = useCallback((id) => setWatch((w) => ({ ...w, toasts: w.toasts.filter((t) => t.id !== id) })), [])
  return (
    <div className="dp-toasts" role="status">
      {watch.toasts.map((toast) => (
        <Toast key={toast.id} toast={toast} onClose={close} />
      ))}
    </div>
  )
}
