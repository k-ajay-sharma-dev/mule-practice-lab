import { useState } from 'react'
import { dayText, mark } from '../../lab/platform.js'
import { SYSTEMS } from '../../lab/landscape-model.js'
import { OBJECTS, objectOf } from '../../lab/landscape-objects.js'
import { backwardOf, changeRecord, forwardOf } from '../../lab/landscape-lineage.js'
import { markOpened } from '../../lab/landscape-run.js'
import { Btn, Input, Note } from './parts.jsx'

const ROLE = { record: 'System of record', copy: 'Copy', live: 'Read live, no copy' }
const BADGE = { updated: 'ls-ok', live: 'ls-ok', stale: 'ls-bad' }

// Change one piece of data at its source and read every system that holds it
export default function Lineage({ state, update, go, picked, setPicked }) {
  const [values, setValues] = useState({})
  const [view, setView] = useState(null)
  const obj = objectOf(picked) ?? OBJECTS[0]
  const value = values[obj.id] ?? obj.input.def
  const lin = state.landscape?.lineage?.obj === obj.id ? state.landscape.lineage : null
  const see = (kind, extra) => {
    update((s) => mark(s, `landscape:${kind}:${obj.id}`))
    setView({ kind, ...extra })
  }
  const opener = (product) => {
    update((s) => mark(markOpened(s, product), `landscape:open:${product}:${obj.id}`))
    go({ product, env: state.env })
  }
  const change = () => {
    update((s) => changeRecord(s, obj.id, value).state)
    setView(null)
  }
  return (
    <div className="ls-lineage">
      <div className="ls-objs" role="group" aria-label="Business objects">
        {OBJECTS.map((o) => (
          <button key={o.id} type="button" className={`ls-pick${o.id === obj.id ? ' on' : ''}`} onClick={() => (setPicked(o.id), setView(null))}>
            {o.title}
          </button>
        ))}
      </div>
      <div className="ls-send">
        <h4>{obj.title}</h4>
        <p>
          System of record: {SYSTEMS[obj.record]?.name ?? obj.record}. {obj.apply ? 'You edit it at the source, then the apps carry it the way their schedules, listeners and API calls do.' : 'This object is created by an event, and the lineage shows every system that gets a record.'}
        </p>
        <div className="ls-params">
          <label>
            {obj.input.label} <Input value={value} onChange={(v) => setValues({ ...values, [obj.id]: v })} aria-label={obj.input.label} />
          </label>
          <Btn kind="primary" onClick={change}>{obj.apply ? 'Change it and carry it' : 'Send it'}</Btn>
          <Btn onClick={() => see('fwd')}>Where does it go</Btn>
        </div>
      </div>
      {view?.kind === 'fwd' && (
        <div className="ls-dep" aria-label="Where it goes">
          <b>Where it goes (forward from {obj.copies.find((c) => c.role === 'record')?.label})</b>
          <ul>{forwardOf(obj).map((l) => <li key={l}>{l}</li>)}</ul>
        </div>
      )}
      {view?.kind === 'back' && (
        <div className="ls-dep" aria-label="Where it came from">
          <b>Where this value came from (backward)</b>
          <ol>{backwardOf(obj, view.copy).map((l) => <li key={l}>{l}</li>)}</ol>
        </div>
      )}
      {lin ? (
        <section className="ls-step ls-ok">
          <h4>
            Lineage of the change at {dayText(lin.t)} in {lin.env}: {lin.value}{' '}
            <span className="ls-status">{lin.copies.filter((c) => c.status === 'stale').length} stale, {lin.copies.filter((c) => c.status !== 'stale').length} current</span>
          </h4>
          <table className="ls-table">
            <thead><tr><th>Where</th><th>Role</th><th>Carried by</th><th>Value now</th><th>Updated</th><th>State</th></tr></thead>
            <tbody>
              {lin.copies.map((c) => (
                <tr key={c.id} className={c.status === 'stale' ? 'ls-row-bad' : ''}>
                  <td>
                    <b>{c.label}</b>
                    <br /><small>{SYSTEMS[c.system]?.name ?? c.system}. Stored as: <code>{c.shape}</code></small>
                  </td>
                  <td>{ROLE[c.role]}</td>
                  <td>{c.app}<br /><small>{c.how}</small></td>
                  <td><small>{c.before !== undefined && c.before !== null && c.before !== c.text ? <>was {String(c.before).slice(0, 40)}<br /></> : null}{String(c.text).slice(0, 110)}</small></td>
                  <td>{c.status === 'stale' ? 'not updated' : dayText(c.t)}</td>
                  <td>
                    <span className={`ls-status ${BADGE[c.status]}`}>{c.status === 'live' ? 'read live' : c.status}</span>
                    {c.reason && <small className="ls-skip"><br />{c.reason}</small>}
                    <br />
                    <button type="button" className="pc-link" onClick={() => see('back', { copy: c.id })}>Where from</button>{' '}
                    {c.system && SYSTEMS[c.system] && <button type="button" className="pc-link" onClick={() => opener(SYSTEMS[c.system].product)}>Open in {SYSTEMS[c.system].product}</button>}{' '}
                    {c.status === 'stale' && c.by && <button type="button" className="pc-link" onClick={() => go({ product: 'Runtime Manager', app: c.by, tab: 'Dashboard', env: lin.env })}>Open {c.by}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="ls-gauges">The Trace tab shows the hops of this change app by app, with the correlation IDs and the answers.</p>
        </section>
      ) : (
        <Note>Pick an object, type a value and press the button. The lineage appears here.</Note>
      )}
    </div>
  )
}
