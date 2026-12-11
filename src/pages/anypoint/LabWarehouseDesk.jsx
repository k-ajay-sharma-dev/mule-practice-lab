// The warehouse desk of Brightmart inside a guided lab: the orders of the distribution centre and their next action, with
// the actions of the warehouse management system (lab/brightmart-sor.js). It works while warehouse-sys-api runs.
import { useState } from 'react'
import { appNamed } from '../../lab/platform.js'
import { confirmPick, createWave, packOrder, releaseWave, shipOrder, wmsOrders } from '../../lab/brightmart-sor.js'
import { Btn } from './parts.jsx'

// one wave for one order, released at once
function releaseToPick(state, orderId) {
  const planned = createWave(state, [orderId])
  if (!planned.ok) return planned
  return releaseWave(planned.state, planned.state.systemsOfRecord.wms.waves.at(-1).id)
}
const NEXT = {
  'to do': ['Release to pick', releaseToPick],
  waved: ['Release to pick', releaseToPick],
  picking: ['Confirm picks', (s, id) => confirmPick(s, id)],
  picked: ['Pack', (s, id) => packOrder(s, id, 1, 2)],
  packed: ['Ship', shipOrder],
}

export default function LabWarehouseDesk({ state, update }) {
  const [msg, setMsg] = useState(null)
  const up = appNamed(state, 'warehouse-sys-api', 'Sandbox')?.status === 'Running'
  const run = (fn, orderId) => {
    const r = fn(state, orderId)
    if (r.ok) update(() => r.state)
    setMsg({ ok: r.ok, text: r.message })
  }
  return (
    <div className="pc-sheet">
      <p>
        <b>Warehouse desk</b> <span className="pc-dim">{up ? 'warehouse-sys-api is running' : 'warehouse-sys-api is not running in Sandbox: the desk cannot work'}</span>
      </p>
      {msg && (
        <p className={msg.ok ? 'pc-good' : 'pc-bad'} role={msg.ok ? 'status' : 'alert'}>
          {msg.text}
        </p>
      )}
      {wmsOrders(state).map((o) => (
        <p key={o.orderId}>
          <b>{o.orderId}</b> {o.items.map((i) => `${i.qty} x ${i.sku}`).join(', ')} <span className="pc-dim">{o.stage === 'to do' ? 'to pick' : o.stage}</span>{' '}
          {NEXT[o.stage] && (
            <Btn disabled={!up} onClick={() => run(NEXT[o.stage][1], o.orderId)}>
              {NEXT[o.stage][0]}
            </Btn>
          )}
        </p>
      ))}
    </div>
  )
}
