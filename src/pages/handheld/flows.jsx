// The tasks of the handheld, one screen at a time: pick, pack and load, receive, putaway, count and lookup. Every
// confirmation is a call of the warehouse system or of SAP (see tasks.js), so the other Brightmart apps see it at once.
import { useState } from 'react'
import * as T from './tasks.js'
import { Empty, Field, Keys, reach, Scan, Title } from './parts.jsx'

const wholeOrNull = (v) => (/^-?\d+$/.test(String(v).trim()) ? Number(v) : null)
const others = (state, field) => T.locations(state).map((l) => l[field])

// ---------- pick ----------

export function PickFlow({ state, run, say, user, back }) {
  const work = T.pickWork(state)
  const [cur, setCur] = useState(null) // { orderId, sku }
  const [step, setStep] = useState('loc') // loc | item | qty | short
  const [found, setFound] = useState(0)
  const [finished, setFinished] = useState(null) // { orderId, text }
  const task = cur && T.pickTask(state, cur.orderId, cur.sku)

  const start = (t) => {
    if (!t) return
    setFinished(null)
    setCur({ orderId: t.orderId, sku: t.sku })
    setStep('loc')
  }
  // after a line: the next line of the same order, else the next order
  const goOn = (next, orderId, message) => {
    const o = T.orderState(next, orderId)
    if (!o || o.status === 'CANCELLED') {
      say('warn', message)
      setFinished({ orderId, text: `Nothing left to pick on ${orderId}: the order is cancelled. Put the tote back on the empty-tote rack.` })
      setCur(null)
    } else if (o.stage === 'picked') {
      say('done', message)
      setFinished({ orderId, text: `All lines of ${orderId} are in the tote. Take it to pack station ${T.PACK_STATION}.` })
      setCur(null)
    } else {
      say('ok', message)
      const tasks = T.pickWork(next).tasks
      start(tasks.find((t) => t.orderId === orderId) ?? tasks[0])
      if (!tasks.length) setCur(null)
    }
  }
  const confirm = () => {
    const r = run(T.confirmPick, task.orderId, task.sku)
    if (!r.ok) return say('error', r.message)
    goOn(r.state, task.orderId, `${task.qty} x ${task.sku} picked from ${task.bin}.`)
  }
  const short = () => {
    const r = run(T.shortPick, task.orderId, task.sku)
    if (!r.ok) return say('error', r.message)
    goOn(r.state, task.orderId, `Short pick reported: ${r.message}`)
  }

  if (!task) {
    const release = () => {
      const r = run(T.releaseWork)
      say(r.ok ? 'done' : 'error', r.message)
    }
    const next = work.tasks[0]
    const waiting = work.planned.length ? `wave ${work.planned.at(-1).id}` : `${work.waiting.length} waiting order(s)`
    const canRelease = work.planned.length > 0 || work.waiting.length > 0
    return (
      <>
        <Title step={`${work.tasks.length} lines`}>Pick</Title>
        {finished && <p className="hh-banner hh-banner-done">{finished.text}</p>}
        {cur && !finished && <p className="hh-banner hh-banner-warn">That line was changed on another device. Take the next task.</p>}
        <div className="hh-stats">
          <Field name="Open lines">{work.tasks.length}</Field>
          <Field name="Orders">{work.orders}</Field>
          <Field name="On hold" tone={work.held ? 'warn' : undefined}>{work.held}</Field>
          <Field name="Not released">{work.waiting.length}</Field>
        </div>
        {next ? (
          <div className="hh-next">
            <span>First task</span>
            <b>{next.bin}</b>
            <span>
              {next.orderId}
              {next.express ? ' · EXPRESS' : ''} · {next.qty} x {next.name}
            </span>
          </div>
        ) : (
          <Empty>{canRelease ? `No released pick work. Release ${waiting} to start.` : 'No pick work. New web shop and app orders come here once a wave is released.'}</Empty>
        )}
        <Keys
          keys={[
            { k: 'Enter', label: next ? 'Start' : 'Refresh', run: () => (next ? start(next) : say('ok', 'No new work.')), tone: 'go' },
            { k: 'F2', label: 'Release', run: release, off: !canRelease },
            { k: 'Esc', label: 'Menu', run: back },
          ]}
        />
      </>
    )
  }

  const labelSteps = { loc: 'Scan location', item: 'Scan item', qty: 'Key in quantity picked', short: 'Confirm short' }
  return (
    <>
      <Title step={`Line ${task.lineNo}/${task.lines}`}>
        Pick {task.orderId}
        {task.express && <em className="hh-tag">EXPRESS</em>}
      </Title>
      <Field name="Go to" big tone={step === 'loc' ? 'now' : 'done'}>
        {task.bin}
      </Field>
      <Field name="Item" tone={step === 'item' ? 'now' : step === 'loc' ? undefined : 'done'}>
        {task.sku} <small>{task.name}</small>
      </Field>
      <Field name="Pick" big tone={step === 'qty' ? 'now' : undefined}>
        {task.qty} <small>EA</small>
      </Field>
      <Field name="Wave">{task.wave ?? '-'}</Field>
      {task.substitutedFor && <p className="hh-banner hh-banner-warn">Substitute for {task.substitutedFor}</p>}
      {step === 'loc' && (
        <Scan
          key="loc"
          label={labelSteps.loc}
          expected={task.bin}
          hints={reach(task.bin, others(state, 'bin'))}
          onScan={(v) => {
            if (!T.same(v, task.bin)) return say('error', `Wrong location ${T.norm(v) || '(empty)'}. Go to ${task.bin}.`)
            say('ok', `Location ${task.bin} confirmed.`)
            setStep('item')
          }}
        />
      )}
      {step === 'item' && (
        <Scan
          key="item"
          label={labelSteps.item}
          expected={task.sku}
          hints={reach(task.sku, others(state, 'sku'))}
          onScan={(v) => {
            if (!T.same(v, task.sku)) return say('error', `Wrong item ${T.norm(v) || '(empty)'}. Take ${task.sku} ${task.name}.`)
            say('ok', `${task.sku} confirmed.`)
            setStep('qty')
          }}
        />
      )}
      {step === 'qty' && (
        <Scan
          key="qty"
          numeric
          label={labelSteps.qty}
          placeholder={String(task.qty)}
          hints={[...new Set([String(task.qty), String(Math.max(0, task.qty - 1))])]}
          onScan={(v) => {
            const n = wholeOrNull(v)
            if (n === null || n < 0) return say('error', 'Key in the quantity in the tote, 0 or more.')
            if (n > task.qty) return say('error', `Over-pick: take only ${task.qty}. Put ${n - task.qty} back.`)
            if (n === task.qty) return confirm()
            setFound(n)
            setStep('short')
            say('warn', `Found ${n} of ${task.qty}. Confirm the short pick.`)
          }}
        />
      )}
      {step === 'short' && (
        <div className="hh-confirm">
          <b>Short pick: {found} of {task.qty} found.</b>
          <p>The whole line goes back to order management, which substitutes it or refunds the customer. {found > 0 ? `Put the ${found} found back in ${task.bin}.` : `Location ${task.bin} is reported empty.`}</p>
        </div>
      )}
      <Keys
        keys={
          step === 'short'
            ? [
                { k: 'Enter', label: 'Report short', run: short, tone: 'warn' },
                { k: 'Esc', label: 'Recount', run: () => setStep('qty') },
              ]
            : [
                { k: 'F3', label: 'Short', run: () => (setFound(0), setStep('short'), say('warn', `Nothing at ${task.bin}? Confirm the short pick.`)), tone: 'warn' },
                { k: 'F4', label: 'Back', run: () => setStep(step === 'qty' ? 'item' : 'loc'), off: step === 'loc' },
                { k: 'Esc', label: 'Pause', run: () => setCur(null) },
              ]
        }
      />
      <p className="hh-who">Picker {user.user}</p>
    </>
  )
}

// ---------- pack and load ----------

export function PackFlow({ state, run, say, back }) {
  const toPack = T.packQueue(state)
  const toLoad = T.loadQueue(state)
  const [orderId, setOrderId] = useState(null)
  const [step, setStep] = useState('order') // verify | cartons | weight | dock
  const [checked, setChecked] = useState([])
  const [cartons, setCartons] = useState(1)
  const order = orderId && T.orderState(state, orderId)
  const reset = () => (setOrderId(null), setStep('order'), setChecked([]))

  if (!order || step === 'order') {
    const ids = [...toPack, ...toLoad].map((o) => o.orderId)
    return (
      <>
        <Title step={`${toPack.length} to pack · ${toLoad.length} to load`}>Pack and load</Title>
        <ul className="hh-list">
          {toPack.map((o) => (
            <li key={o.orderId}>
              <b>{o.orderId}</b> <span>{o.items.reduce((n, i) => n + i.qty, 0)} items · tote at {T.PACK_STATION}</span>
            </li>
          ))}
          {toLoad.map((o) => (
            <li key={o.orderId}>
              <b>{o.orderId}</b> <span>packed · load at {T.dockOf(o)}</span>
            </li>
          ))}
        </ul>
        {ids.length ? (
          <Scan
            key="order"
            label="Scan tote or order"
            expected={ids[0]}
            hints={ids.slice(0, 4)}
            onScan={(v) => {
              const o = [...toPack, ...toLoad].find((x) => T.same(v, x.orderId))
              if (!o) return say('error', `${T.norm(v) || 'That label'} is not waiting at packing. Pick it first.`)
              say('ok', `${o.orderId} ${o.stage === 'packed' ? 'is packed: load it.' : 'opened. Scan every item into the carton.'}`)
              setOrderId(o.orderId)
              setChecked([])
              setStep(o.stage === 'packed' ? 'dock' : 'verify')
            }}
          />
        ) : (
          <Empty>No tote is waiting. Picked orders come here.</Empty>
        )}
        <Keys keys={[{ k: 'Esc', label: 'Menu', run: back }]} />
      </>
    )
  }

  const left = order.lines.filter((l) => !checked.includes(l.sku))
  const dock = T.dockOf(order)
  const doPack = (kg) => {
    const r = run(T.packOrder, order.orderId, cartons, kg)
    if (!r.ok) return say('error', r.message)
    say('done', `${r.message} Label printed. Load it at ${dock}.`)
    setStep('dock')
  }
  return (
    <>
      <Title step={order.stage === 'packed' ? 'Load' : `${checked.length}/${order.lines.length} checked`}>{order.orderId}</Title>
      <Field name="Ship by">{order.fulfilment === 'pickup' || order.fulfilment === 'curbside' ? 'Store collection' : T.carrierOf(order)}</Field>
      <ul className="hh-list hh-list-check">
        {order.lines.map((l) => (
          <li key={l.sku} className={checked.includes(l.sku) || order.stage === 'packed' ? 'is-done' : ''}>
            <b>{l.qty} x {l.sku}</b> <span>{l.name}</span>
          </li>
        ))}
      </ul>
      {step === 'verify' && (
        <Scan
          key={`verify-${checked.length}`}
          label="Scan item into carton"
          expected={left[0]?.sku}
          hints={reach(left[0]?.sku, others(state, 'sku'), 1)}
          onScan={(v) => {
            const line = left.find((l) => T.same(v, l.sku))
            if (!line) return say('error', order.lines.some((l) => T.same(v, l.sku)) ? `${T.norm(v)} is already checked.` : `${T.norm(v) || 'That item'} is not on ${order.orderId}. Keep it out of the carton.`)
            const now = [...checked, line.sku]
            setChecked(now)
            if (now.length === order.lines.length) {
              say('ok', 'Every item checked. How many cartons?')
              setStep('cartons')
            } else say('ok', `${line.sku} checked.`)
          }}
        />
      )}
      {step === 'cartons' && (
        <Scan
          key="cartons"
          numeric
          label="Number of cartons"
          hints={['1', '2']}
          onScan={(v) => {
            const n = wholeOrNull(v)
            if (!n || n < 1) return say('error', 'At least 1 carton.')
            setCartons(n)
            setStep('weight')
          }}
        />
      )}
      {step === 'weight' && (
        <Scan
          key="weight"
          numeric
          label="Weight on the scale (kg)"
          hints={[String(T.weightGuess(order))]}
          expected={String(T.weightGuess(order))}
          onScan={(v) => {
            const kg = Number(String(v).replace(',', '.'))
            if (!(kg > 0) || kg > 100) return say('error', 'Put the carton on the scale: a weight above 0 kg.')
            return doPack(kg)
          }}
        />
      )}
      {step === 'dock' && (
        <Scan
          key="dock"
          label={`Load at door ${dock}: scan the door`}
          expected={dock}
          hints={reach(dock, ['DOCK-01', 'DOCK-02', 'DOCK-03'])}
          onScan={(v) => {
            if (!T.same(v, dock)) return say('error', `Wrong door ${T.norm(v) || '(empty)'}. ${order.orderId} goes out at ${dock}.`)
            const r = run(T.shipOrder, order.orderId)
            if (!r.ok) return say('error', r.message)
            say('done', r.message)
            reset()
          }}
        />
      )}
      <Keys
        keys={[
          { k: 'F2', label: 'Load later', run: () => (say('ok', `${order.orderId} stays packed at ${T.PACK_STATION}.`), reset()), off: step !== 'dock' },
          { k: 'Esc', label: 'Back', run: reset },
        ]}
      />
    </>
  )
}

// ---------- receive ----------

export function ReceiveFlow({ state, run, say, user, back, go }) {
  const pos = T.receiveQueue(state)
  const [poId, setPoId] = useState(null)
  const [sku, setSku] = useState(null)
  const [qty, setQty] = useState(null)
  const [done, setDone] = useState(null) // message of the receipt
  const po = pos.find((p) => p.id === poId)
  const line = po?.items.find((i) => i.sku === sku)
  const reset = () => (setPoId(null), setSku(null), setQty(null))

  const post = (n) => {
    const r = run(T.receive, { poId, sku, qty: n, user: user.user })
    if (!r.ok) return say('error', r.message)
    say('done', r.message)
    setDone(r.message)
    reset()
  }

  if (!po) {
    return (
      <>
        <Title step={`${pos.length} open`}>Receive</Title>
        {done && <p className="hh-banner hh-banner-done">{done}</p>}
        <ul className="hh-list">
          {pos.map((p) => (
            <li key={p.id}>
              <b>PO {p.id}</b> <span>Vendor {p.vendor} · {p.items.map((i) => `${i.qty} x ${i.sku}`).join(', ')}</span>
            </li>
          ))}
        </ul>
        {pos.length ? (
          <Scan
            key="po"
            label={`Truck at ${T.RECEIVING_DOOR}: scan the purchase order`}
            expected={pos[0].id}
            hints={pos.slice(0, 4).map((p) => p.id)}
            onScan={(v) => {
              const p = pos.find((x) => T.same(v, x.id))
              if (!p) return say('error', `${T.norm(v) || 'That'} is not an open purchase order. Refuse the delivery or call purchasing.`)
              say('ok', `PO ${p.id} from vendor ${p.vendor}. Scan the first item.`)
              setDone(null)
              setPoId(p.id)
            }}
          />
        ) : (
          <Empty>No purchase order is open. Purchase orders made in the back office (Stock control, Reorder) come here.</Empty>
        )}
        <Keys
          keys={[
            { k: 'F2', label: 'Putaway', run: () => go('putaway'), off: !T.putawayTasks(state).length },
            { k: 'Esc', label: 'Menu', run: back },
          ]}
        />
      </>
    )
  }

  return (
    <>
      <Title step={`Vendor ${po.vendor}`}>PO {po.id}</Title>
      <ul className="hh-list">
        {po.items.map((i) => (
          <li key={i.sku} className={i.sku === sku ? 'is-now' : ''}>
            <b>{i.qty} x {i.sku}</b> <span>{i.name} · bin {i.bin}</span>
          </li>
        ))}
      </ul>
      {!line && (
        <Scan
          key="item"
          label="Scan item on the pallet"
          expected={po.items[0].sku}
          hints={reach(po.items[0].sku, others(state, 'sku'))}
          onScan={(v) => {
            const i = po.items.find((x) => T.same(v, x.sku))
            if (!i) return say('error', `${T.norm(v) || 'That item'} is not on PO ${po.id}. Set it aside for the buyer.`)
            say('ok', `${i.sku} ${i.name}: ${T.expectedQty(i)} expected${i.asnQty !== null && i.asnQty !== undefined ? ' on the shipping notice' : ''}${i.received ? `, ${i.received} received before` : ''}.`)
            setSku(i.sku)
          }}
        />
      )}
      {line && qty === null && (
        <Scan
          key="qty"
          numeric
          label="Key in quantity received"
          hints={T.expectedQty(line) > 0 ? [...new Set([String(T.expectedQty(line)), String(Math.max(1, T.expectedQty(line) - 2))])] : []}
          onScan={(v) => {
            const n = wholeOrNull(v)
            if (!n || n < 1) return say('error', 'Key in the quantity on the pallet, 1 or more.')
            const check = T.receiptCheck(line, po.id, n)
            if (check.kind === 'over') return say('error', check.message)
            if (check.kind === 'exact') return post(n)
            setQty(n)
            say('warn', `${check.message} Confirm with ENT.`)
          }}
        />
      )}
      {line && qty !== null && (
        <div className="hh-confirm">
          <b>{T.receiptCheck(line, po.id, qty).message}</b>
          <p>Note the shortage on the delivery note before the driver leaves.</p>
        </div>
      )}
      <Keys
        keys={
          qty !== null
            ? [
                { k: 'Enter', label: 'Receive', run: () => post(qty), tone: 'warn' },
                { k: 'Esc', label: 'Recount', run: () => setQty(null) },
              ]
            : [{ k: 'Esc', label: 'Back', run: () => (line ? setSku(null) : reset()) }]
        }
      />
    </>
  )
}

// ---------- putaway ----------

export function PutawayFlow({ state, run, say, user, back }) {
  const tasks = T.putawayTasks(state)
  const [lpn, setLpn] = useState(null)
  const task = tasks.find((t) => t.lpn === lpn)

  if (!task) {
    return (
      <>
        <Title step={`${tasks.length} ${tasks.length === 1 ? 'pallet' : 'pallets'}`}>Putaway</Title>
        <ul className="hh-list">
          {tasks.map((t) => (
            <li key={t.lpn}>
              <b>{t.lpn}</b> <span>{t.qty} x {t.sku} · {t.from} → {t.to}</span>
            </li>
          ))}
        </ul>
        {tasks.length ? (
          <Scan
            key="lpn"
            label={`Scan pallet label at ${T.RECEIVING_DOOR}`}
            expected={tasks[0].lpn}
            hints={tasks.slice(0, 4).map((t) => t.lpn)}
            onScan={(v) => {
              const t = tasks.find((x) => T.same(v, x.lpn))
              if (!t) return say('error', `${T.norm(v) || 'That label'} has no open putaway.`)
              say('ok', `${t.lpn}: take it to ${t.to}.`)
              setLpn(t.lpn)
            }}
          />
        ) : (
          <Empty>Nothing to put away. Received pallets come here.</Empty>
        )}
        <Keys keys={[{ k: 'Esc', label: 'Menu', run: back }]} />
      </>
    )
  }
  return (
    <>
      <Title step={task.lpn}>Putaway</Title>
      <Field name="Take to" big tone="now">
        {task.to}
      </Field>
      <Field name="Item">
        {task.sku} <small>{task.name}</small>
      </Field>
      <Field name="Qty">{task.qty} EA</Field>
      <Field name="From">{task.from} · PO {task.poId}</Field>
      <Scan
        key="bin"
        label="Scan the location"
        expected={task.to}
        hints={reach(task.to, others(state, 'bin'))}
        onScan={(v) => {
          const r = run(T.putaway, { lpn: task.lpn, bin: v, user: user.user })
          if (!r.ok) return say('error', r.message)
          say('done', r.message)
          setLpn(null)
        }}
      />
      <Keys keys={[{ k: 'Esc', label: 'Back', run: () => setLpn(null) }]} />
    </>
  )
}

// ---------- count ----------

export function CountFlow({ state, run, say, user, back }) {
  const tasks = T.countTasks(state)
  const [sku, setSku] = useState(null)
  const [step, setStep] = useState('loc') // loc | item | qty
  const [first, setFirst] = useState(null) // the first count when it differed from the system
  const task = tasks.find((t) => t.sku === sku)
  const begin = (t, at = 'loc') => (setSku(t.sku), setStep(at), setFirst(null))

  if (!task) {
    const next = tasks[0]
    return (
      <>
        <Title step={`${tasks.length} locations`}>Cycle count</Title>
        {next ? (
          <div className="hh-next">
            <span>Next count</span>
            <b>{next.bin}</b>
            <span>{next.last ? `last counted by ${next.last.by || 'someone'} at ${T.when(next.last.t).slice(11)}` : 'not counted this shift'}</span>
          </div>
        ) : (
          <Empty>The stock records of SAP are made when the shop is first used. Open the web shop once, then count.</Empty>
        )}
        {next && (
          <Scan
            key="pick-loc"
            label="Or scan any location to count it"
            hints={tasks.slice(1, 4).map((t) => t.bin)}
            onScan={(v) => {
              const t = tasks.find((x) => T.same(v, x.bin))
              if (!t) return say('error', `${T.norm(v) || 'That'} is not a pick location.`)
              say('ok', `Count ${t.bin}. Scan the item.`)
              begin(t, 'item')
            }}
          />
        )}
        <Keys
          keys={[
            { k: 'F2', label: 'Start', run: () => next && begin(next), off: !next, tone: 'go' },
            { k: 'Esc', label: 'Menu', run: back },
          ]}
        />
      </>
    )
  }

  const post = (n) => {
    const r = run(T.count, { sku: task.sku, qty: n, user: user.user })
    if (!r.ok) return say('error', r.message)
    say(r.delta ? 'warn' : 'done', r.message)
    const next = T.countTasks(r.state).find((t) => t.sku !== task.sku)
    // directed: the next location follows at once
    if (next) begin(next)
    else setSku(null)
  }
  return (
    <>
      <Title step="Blind count">Count {task.bin}</Title>
      <Field name="Location" big tone={step === 'loc' ? 'now' : 'done'}>
        {task.bin}
      </Field>
      <Field name="Item" tone={step === 'item' ? 'now' : step === 'qty' ? 'done' : undefined}>
        {step === 'loc' ? '—' : (<>{task.sku} <small>{task.name}</small></>)}
      </Field>
      {first !== null && <p className="hh-banner hh-banner-warn">First count {first} does not match. Count every unit again.</p>}
      {step === 'loc' && (
        <Scan
          key="loc"
          label="Scan location"
          expected={task.bin}
          hints={reach(task.bin, others(state, 'bin'))}
          onScan={(v) => {
            if (!T.same(v, task.bin)) return say('error', `Wrong location ${T.norm(v) || '(empty)'}. Go to ${task.bin}.`)
            say('ok', 'Scan the item in the location.')
            setStep('item')
          }}
        />
      )}
      {step === 'item' && (
        <Scan
          key="item"
          label="Scan item"
          expected={task.sku}
          hints={reach(task.sku, others(state, 'sku'))}
          onScan={(v) => {
            if (!T.same(v, task.sku)) return say('error', `${T.norm(v) || 'That item'} does not belong in ${task.bin}. Put it in the problem tote.`)
            say('ok', 'Count every unit, then key in the total.')
            setStep('qty')
          }}
        />
      )}
      {step === 'qty' && (
        <Scan
          key={`qty-${first}`}
          numeric
          label={first === null ? 'Key in units counted' : 'Key in the recount'}
          onScan={(v) => {
            const n = wholeOrNull(v)
            if (n === null || n < 0) return say('error', 'Key in the units counted, 0 or more.')
            // a count that differs from the system is counted twice before stock moves
            if (n !== task.onHand && first === null) {
              setFirst(n)
              return say('warn', 'Count differs. Count again.')
            }
            return post(n)
          }}
        />
      )}
      <Keys keys={[{ k: 'Esc', label: 'Skip', run: () => setSku(null) }]} />
    </>
  )
}

// ---------- lookup ----------

export function LookupFlow({ state, run, say, user, back }) {
  const [code, setCode] = useState(null)
  const [mode, setMode] = useState('view') // view | reason | qty
  const [reason, setReason] = useState(T.ADJUST_REASONS[0])
  const info = code && T.lookup(state, code)
  const lead = /lead/i.test(user.title ?? '')

  return (
    <>
      <Title step={info ? info.bin : 'Item or location'}>Lookup</Title>
      {info && mode === 'view' && (
        <div className="hh-info">
          <Field name="Item">
            {info.sku} <small>{info.name}</small>
          </Field>
          <Field name="Location">{info.bin}</Field>
          <div className="hh-stats">
            <Field name="On hand">{info.onHand}</Field>
            <Field name="Allocated">{info.allocated}</Field>
            <Field name="Sellable" tone={info.available <= 0 ? 'warn' : undefined}>
              {info.available}
            </Field>
            <Field name="On order">{info.onOrder}</Field>
          </div>
          {info.putawayQty > 0 && <Field name="At the dock">{info.putawayQty} waiting for putaway</Field>}
          <Field name="In picking">{info.picking.join(', ') || 'none'}</Field>
          <Field name="Last count">{info.lastCount ? `${info.lastCount.qty} by ${info.lastCount.by || '?'}, ${T.when(info.lastCount.t).slice(11)}` : 'not this shift'}</Field>
        </div>
      )}
      {mode === 'view' && (
        <Scan
          key={`find-${code}`}
          label="Scan item or location"
          hints={T.locations(state).slice(0, 3).map((l) => l.sku)}
          onScan={(v) => {
            if (!T.lookup(state, v)) return say('error', `${T.norm(v) || 'That label'} is not an item or a location of this warehouse.`)
            say('ok', `${T.norm(v)} found.`)
            setCode(v)
          }}
        />
      )}
      {info && mode === 'reason' && (
        <div className="hh-choices" role="list">
          {T.ADJUST_REASONS.map((r, i) => (
            <button key={r} type="button" onClick={() => (setReason(r), setMode('qty'))}>
              <kbd>{i + 1}</kbd> {r}
            </button>
          ))}
        </div>
      )}
      {info && mode === 'qty' && (
        <Scan
          key="adj"
          numeric
          label={`${reason}: change in units (for example -2)`}
          hints={['-1', '-2', '1']}
          onScan={(v) => {
            const n = wholeOrNull(v)
            if (!n) return say('error', 'Key in the change, for example -2 or 3.')
            const r = run(T.adjust, { sku: info.sku, delta: n, reason, user: user.user })
            if (!r.ok) return say('error', r.message)
            say('done', r.message)
            setMode('view')
          }}
        />
      )}
      <Keys
        keys={[
          ...(mode === 'reason' ? T.ADJUST_REASONS.map((r, i) => ({ k: String(i + 1), label: r, run: () => (setReason(r), setMode('qty')), hidden: true })) : []),
          { k: 'F3', label: 'Adjust', run: () => (lead ? setMode('reason') : say('error', 'Stock adjustments need a shift lead.')), off: !info || mode !== 'view', tone: 'warn' },
          { k: 'Esc', label: mode === 'view' ? 'Menu' : 'Back', run: () => (mode === 'view' ? back() : setMode('view')) },
        ].filter(Boolean)}
      />
    </>
  )
}
