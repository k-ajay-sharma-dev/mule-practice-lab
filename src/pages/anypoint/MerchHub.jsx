// Merchandise Hub: the retail merchandise planning system of Brightmart, an invented outside system. It owns the item
// hierarchy, the plan of each department, the assortment of each store, the forecast, order proposals and allocations.
// The merchandiser works the same figures in Operations > Merchandise planning. The interface monitor shows the feeds
// the Mule apps carry in and out (src/lab/brightmart-merch.js and brightmart-merch-feeds.js).
import { useEffect, useState } from 'react'
import { stamp } from '../../lab/platform.js'
import { actuals, approveAllocation, approveProposal, ensureMerch, proposeOrders, rejectProposal, setAssortment, setHubUp } from '../../lab/brightmart-merch.js'
import { resendReject, runFeed } from '../../lab/brightmart-merch-feeds.js'
import { Btn, Check, Note, Select, Table, Tabs } from './parts.jsx'
import { eur, FEED_INFO, HOW, isOpenReject, isWaiting, monthsOf, nameOf, percent, splitText } from './merch-text.js'

const USER = 'merch.admin'
const TABS = ['How it works', 'Items', 'Suppliers and stores', 'Plan and actual', 'Assortment', 'Forecast and orders', 'Allocations', 'Interfaces']

export default function MerchHub({ state, update, place }) {
  const m = state.merch
  const [tab, setTab] = useState(TABS.includes(place?.page) ? place.page : TABS[0])
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    if (!m) update((s) => ensureMerch(s))
  }, [m, update])

  if (!m)
    return (
      <main className="pc-main">
        <p role="status">Opening Merchandise Hub...</p>
      </main>
    )

  // runs an action on the current state, saves what it returns and says what happened
  const act = (fn, ...args) => {
    const r = fn(state, ...args)
    update(() => r.state)
    setMsg(r.message ? { ok: r.ok !== false, text: r.message } : null)
  }
  const props = { m, state, act }

  return (
    <main className="pc-main">
      <div className="lab-row-head">
        <h2 className="lab-grow">Merchandise Hub</h2>
        <span>{m.up ? 'Available' : 'Unavailable'}</span>
        <Btn onClick={() => act(setHubUp, !m.up)}>{m.up ? 'Make unavailable (lab)' : 'Make available (lab)'}</Btn>
      </div>
      {!m.up && <Note>Merchandise Hub does not answer. Feeds to and from it wait until it is available again.</Note>}
      <Tabs
        tabs={TABS}
        value={tab}
        onChange={(t) => {
          setTab(t)
          setMsg(null)
        }}
      />
      {msg && (
        <p className="pc-note" role={msg.ok ? 'status' : 'alert'}>
          {msg.text}
        </p>
      )}
      {!Object.keys(m.items).length && tab !== 'How it works' && tab !== 'Interfaces' && <Note>The hub has no items yet. They arrive from SAP when the lab clock moves one minute, or with Run now on Interfaces (suppliers, stores, then items).</Note>}
      {tab === 'How it works' && <How />}
      {tab === 'Items' && <Items {...props} />}
      {tab === 'Suppliers and stores' && <Parties {...props} />}
      {tab === 'Plan and actual' && <Plan {...props} />}
      {tab === 'Assortment' && <Assortment {...props} />}
      {tab === 'Forecast and orders' && <Orders {...props} propose={() => (update(proposeOrders), setMsg(m.up ? { ok: true, text: 'New forecast and proposals made.' } : { ok: false, text: 'Merchandise Hub does not answer, so nothing was changed.' }))} />}
      {tab === 'Allocations' && <Allocations {...props} />}
      {tab === 'Interfaces' && <Interfaces {...props} />}
    </main>
  )
}

function How() {
  return (
    <>
      <h3>{HOW.title}</h3>
      <p>{HOW.intro}</p>
      <dl>
        {HOW.terms.map(([term, text]) => (
          <div key={term}>
            <dt>
              <b>{term}</b>
            </dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      <h3>Which data goes each way</h3>
      <Table
        sort={false}
        heads={['Feed', 'Direction', 'What it carries', 'Mule app']}
        rows={FEED_INFO.map((f) => (
          <tr key={f.name}>
            <td className="pc-mono">{f.name}</td>
            <td>{f.way}</td>
            <td>{f.what}</td>
            <td className="pc-mono">{f.app}</td>
          </tr>
        ))}
      />
    </>
  )
}

function Items({ m }) {
  const [dept, setDept] = useState('')
  const items = Object.values(m.items)
  const depts = [...new Set(items.map((x) => x.department))].sort()
  const list = items.filter((x) => !dept || x.department === dept).sort((a, b) => `${a.department} ${a.category} ${a.sku}`.localeCompare(`${b.department} ${b.category} ${b.sku}`))
  return (
    <>
      <p>Every item sits in one department and one category.</p>
      <Select aria-label="Department" value={dept} onChange={setDept} placeholder="All departments" options={depts} />
      <Table
        heads={['Department', 'Category', 'SKU', 'Item', 'Supplier', 'Cost', 'Price']}
        rows={list.map((x) => (
          <tr key={x.sku}>
            <td>{x.department}</td>
            <td>{x.category}</td>
            <td className="pc-mono">{x.sku}</td>
            <td>{x.name}</td>
            <td>{nameOf(m.suppliers, x.supplier)}</td>
            <td>{eur(x.cost)}</td>
            <td>{eur(x.price)}</td>
          </tr>
        ))}
      />
    </>
  )
}

function Parties({ m }) {
  const items = Object.values(m.items)
  return (
    <>
      <h3>Suppliers</h3>
      <Table
        heads={['ID', 'Supplier', 'Items']}
        rows={Object.values(m.suppliers).map((x) => (
          <tr key={x.id}>
            <td className="pc-mono">{x.id}</td>
            <td>{x.name}</td>
            <td>{items.filter((i) => i.supplier === x.id).length}</td>
          </tr>
        ))}
      />
      <h3>Stores</h3>
      <Table
        heads={['ID', 'Store', 'Items in assortment']}
        rows={Object.values(m.stores).map((x) => (
          <tr key={x.id}>
            <td className="pc-mono">{x.id}</td>
            <td>{x.name}</td>
            <td>{m.assortment[x.id]?.length ?? 0}</td>
          </tr>
        ))}
      />
    </>
  )
}

function Plan({ m, state }) {
  const months = monthsOf(m)
  const [month, setMonth] = useState('')
  const shown = months.includes(month) ? month : months[0]
  return (
    <>
      <p>The plan of each department against what happened. Open-to-buy is what may still be ordered for the month.</p>
      {shown && <Select aria-label="Month" value={shown} onChange={setMonth} options={months} />}
      <Table
        heads={['Department', 'Sales plan', 'Sales', 'Margin plan', 'Margin', 'On order', 'Open-to-buy left']}
        empty="No plan yet."
        rows={Object.keys(m.plan)
          .filter((d) => m.plan[d][shown])
          .map((d) => {
            const p = m.plan[d][shown]
            const a = actuals(state, d, shown)
            return (
              <tr key={d}>
                <td>{d}</td>
                <td>{eur(p.salesPlan)}</td>
                <td>{eur(a.sales)}</td>
                <td>{percent(p.marginPlan)}</td>
                <td>{a.sales ? percent(a.margin) : '-'}</td>
                <td>{eur(a.onOrder)}</td>
                <td>{eur(a.openToBuy)}</td>
              </tr>
            )
          })}
      />
    </>
  )
}

function Assortment({ m, act }) {
  const stores = Object.values(m.stores)
  const [store, setStore] = useState('')
  const shown = m.stores[store] ? store : stores[0]?.id
  const carried = m.assortment[shown] ?? []
  return (
    <>
      <p>The assortment is the list of items a store sells. Tick an item to add it to the store.</p>
      <Select aria-label="Store" value={shown} onChange={setStore} options={stores.map((x) => [x.id, x.name])} />
      <Table
        heads={['Sold in this store', 'SKU', 'Department', 'Category']}
        rows={Object.values(m.items).map((x) => (
          <tr key={x.sku}>
            <td>
              <Check checked={carried.includes(x.sku)} onChange={(on) => act(setAssortment, shown, x.sku, on)}>
                {x.name}
              </Check>
            </td>
            <td className="pc-mono">{x.sku}</td>
            <td>{x.department}</td>
            <td>{x.category}</td>
          </tr>
        ))}
      />
    </>
  )
}

function Orders({ m, act, propose }) {
  return (
    <>
      <div className="lab-row-head">
        <h3 className="lab-grow">Order proposals</h3>
        <Btn kind="primary" onClick={propose}>
          Propose orders
        </Btn>
      </div>
      <Table
        heads={['Proposal', 'Item', 'Quantity', 'Supplier', 'Status', 'Purchase order', 'Note', 'Actions']}
        empty="No proposals. Propose orders compares the forecast with the stock."
        rows={[...m.proposals].reverse().map((p) => (
          <tr key={p.id}>
            <td className="pc-mono">{p.id}</td>
            <td>{m.items[p.sku]?.name ?? p.sku}</td>
            <td>{p.qty}</td>
            <td>{nameOf(m.suppliers, p.supplier)}</td>
            <td>{p.status}</td>
            <td className="pc-mono">{p.po || '-'}</td>
            <td>{p.note || '-'}</td>
            <td>
              {isWaiting(p) ? (
                <>
                  <Btn aria-label={`Approve ${p.id}`} onClick={() => act(approveProposal, p.id, USER)}>
                    Approve
                  </Btn>{' '}
                  <Btn aria-label={`Reject ${p.id}`} onClick={() => act(rejectProposal, p.id, USER)}>
                    Reject
                  </Btn>
                </>
              ) : (
                '-'
              )}
            </td>
          </tr>
        ))}
      />
      <h3>Forecast</h3>
      <Table
        heads={['SKU', 'Item', 'Units expected to sell a week']}
        rows={Object.entries(m.forecast).map(([sku, units]) => (
          <tr key={sku}>
            <td className="pc-mono">{sku}</td>
            <td>{m.items[sku]?.name ?? sku}</td>
            <td>{units}</td>
          </tr>
        ))}
      />
    </>
  )
}

function Allocations({ m, act }) {
  return (
    <>
      <p>An allocation shares one delivery of an item between the stores.</p>
      <Table
        heads={['Allocation', 'Item', 'Split by store', 'Status', 'Actions']}
        empty="No allocations."
        rows={[...m.allocations].reverse().map((a) => (
          <tr key={a.id}>
            <td className="pc-mono">{a.id}</td>
            <td>{m.items[a.sku]?.name ?? a.sku}</td>
            <td>{splitText(m, a)}</td>
            <td>{a.status}</td>
            <td>
              {isWaiting(a) ? (
                <Btn aria-label={`Approve ${a.id}`} onClick={() => act(approveAllocation, a.id, USER)}>
                  Approve
                </Btn>
              ) : (
                '-'
              )}
            </td>
          </tr>
        ))}
      />
    </>
  )
}

function Interfaces({ m, act }) {
  return (
    <>
      <h3>Feeds</h3>
      <Table
        heads={['Feed', 'Mule app', 'Last run', 'Sent', 'Accepted', 'Rejected', 'Waiting', 'Actions']}
        rows={Object.entries(m.feeds).map(([name, f]) => (
          <tr key={name}>
            <td className="pc-mono">{name}</td>
            <td className="pc-mono">{FEED_INFO.find((x) => x.name === name)?.app ?? '-'}</td>
            <td>{f.lastRun ? stamp(f.lastRun) : 'Never'}</td>
            <td>{f.sent}</td>
            <td>{f.accepted}</td>
            <td>{f.rejected}</td>
            <td>{f.waiting}</td>
            <td>
              <Btn aria-label={`Run ${name} now`} onClick={() => act(runFeed, name, USER)}>
                Run now
              </Btn>
            </td>
          </tr>
        ))}
      />
      <h3>Rejected records</h3>
      <Table
        heads={['When', 'Feed', 'Record', 'Reason', 'Status', 'Actions']}
        empty="Nothing was rejected."
        rows={[...m.rejects].reverse().map((r) => (
          <tr key={r.id}>
            <td>{stamp(r.t)}</td>
            <td className="pc-mono">{r.feed}</td>
            <td className="pc-mono">{r.key}</td>
            <td>{r.reason}</td>
            <td>{r.status}</td>
            <td>
              {isOpenReject(r) ? (
                <Btn aria-label={`Resend ${r.key} of ${r.feed}`} onClick={() => act(resendReject, r.id, USER)}>
                  Resend
                </Btn>
              ) : (
                '-'
              )}
            </td>
          </tr>
        ))}
      />
    </>
  )
}
