import { failureOf, SYSTEMS } from '../../failure-lab/systems/index.js'
import { QUICK, SECOND } from '../../lab/incidents/index.js'
import { incidentQuick, incidentSecond, registerIncident } from '../../lab/incident.js'
import { Btn, Note } from './parts.jsx'

// a counter of things is a whole number, though it grows by a part of one each minute
const shown = (m, v) => (Number.isInteger(m.start) && !/million|thousand|GB|USD/.test(m.label) ? Math.round(v) : Math.round(v * 100) / 100)

// The incident of an application on its Runtime Manager dashboard: the business counters of the night, the actions the
// on-call person can take without a code change, and the change for the problem that shows after the fix.
export default function IncidentPanel({ app, update }) {
  const sys = SYSTEMS.find((x) => x.failures.some((f) => f.id === app.incident))
  const f = sys && failureOf(sys, app.incident)
  const sim = app.store?.sim
  if (!f || !sim) return null
  registerIncident(f)
  const status = { broken: 'The failure is happening', patched: 'Recovering after the quick action', fixed: 'Running the fixed version' }[sim.mode]
  return (
    <section aria-label="Incident">
      <h3>Incident</h3>
      <p className="pc-dim">
        {status}. Flow {f.flow.name}.
      </p>
      <dl className="pc-facts">
        {f.metrics.map((m) => (
          <div key={m.id}>
            <dt>{m.label}</dt>
            <dd>
              <b>{shown(m, sim.values[m.id])}</b>
            </dd>
          </div>
        ))}
      </dl>
      {sim.mode !== 'fixed' && QUICK[f.id] && <p className="pc-dim">{sim.quickOk ? f.quick.options.find((o) => o.ok).note : 'What gets the data moving tonight is done in the system or in Runtime Manager itself.'}</p>}
      {sim.mode !== 'fixed' && !QUICK[f.id] && (
        <>
          <p>
            <b>Actions for tonight</b> (no code change)
          </p>
          {f.quick.options.map((o, i) => (
            <div key={o.label}>
              <Btn kind="outline" disabled={sim.quickTries.includes(i)} onClick={() => update((s) => incidentQuick(s, f, i))}>
                {o.label}
              </Btn>
              {sim.quickTries.includes(i) && <p className={o.ok ? 'pc-good' : 'pc-bad'}>{o.note}</p>}
            </div>
          ))}
        </>
      )}
      {sim.retested && f.second && SECOND[f.id] && (
        <>
          <Note>
            <b>{f.second.title}.</b> {f.second.error}
          </Note>
          <p className={sim.second === 'done' ? 'pc-good' : 'pc-dim'}>{sim.second === 'done' ? f.second.fix.find((o) => o.ok).note : `This one is changed in ${SECOND[f.id].where}.`}</p>
        </>
      )}
      {sim.retested && f.second && !SECOND[f.id] && (
        <>
          <Note>
            <b>{f.second.title}.</b> {f.second.error}
          </Note>
          <p>
            <b>Change to make</b> in {f.second.fixWhere}
          </p>
          {f.second.fix.map((o, i) => {
            const tried = sim.secondTries.includes(`f${i}`)
            return (
              <div key={o.label}>
                <Btn kind="outline" disabled={tried || sim.second === 'done'} onClick={() => update((s) => incidentSecond(s, f, i))}>
                  {o.label}
                </Btn>
                {tried && <p className={o.ok ? 'pc-good' : 'pc-bad'}>{o.note}</p>}
              </div>
            )
          })}
        </>
      )}
      {sim.done && (
        <details>
          <summary>Runbook for this failure</summary>
          <p><b>Tonight.</b> {f.runbook.quick}</p>
          <p><b>For good.</b> {f.runbook.permanent}</p>
          <p><b>Where.</b> {f.runbook.where.join('; ')}</p>
          <p><b>Prevent.</b> {f.runbook.prevent.join('; ')}</p>
        </details>
      )}
    </section>
  )
}
