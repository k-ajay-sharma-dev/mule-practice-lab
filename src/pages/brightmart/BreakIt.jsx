// "Break it": the support desk of Brightmart. The learner opens a ticket, which puts a real production fault into the
// practice environment, reads the report as the user wrote it, finds the cause (trace, logs, the screens of the systems,
// API Manager) and fixes it. The active ticket, the hints shown, the answer and the SLA clock live in state.shopFault, so
// they survive a tab switch and a reload.
import { useEffect, useState } from 'react'
import { finishDeploys } from '../../lab/platform.js'
import { FAULTS, faultById, placeOf, PRIORITIES, slaOf, ticketView } from '../../lab/brightmart-break.js'
import './break.css'

const OPS_HOME = '#/signin?next=/ops'

export default function BreakIt({ state, update, go }) {
  const active = faultById(state.shopFault?.id)
  // a new ticket starts its SLA clock now
  const open = (f) =>
    update((s) => {
      const next = f.apply(s)
      return { ...next, shopFault: { ...next.shopFault, openedAt: Date.now() } }
    })
  return (
    <section className="brk" aria-label="Break and fix: support tickets">
      <h3 className="brk-title">Support tickets</h3>
      <p className="brk-muted">Each ticket puts a real production fault into the practice environment (Sandbox). Read what the user reports, reproduce it, find the cause in the trace, the logs and the screens of the systems, and fix it. One ticket at a time; the SLA clock runs while it is open.</p>
      {active && <Active key={active.id} fault={active} state={state} update={update} go={go} />}
      <ul className="brk-list">
        {FAULTS.map((f) => {
          const t = ticketView(f, state).ticket
          return (
            <li key={f.id} className={`brk-item${f === active ? ' is-active' : ''}`}>
              <span className={`brk-prio is-${t.priority.toLowerCase()}`} title={PRIORITIES[t.priority]?.name}>
                {t.priority}
              </span>
              <span className="brk-name">
                <span className="brk-no">{t.no}</span> {t.subject}
                <span className="brk-from">
                  {t.reporter.name}, {t.via}
                </span>
              </span>
              {f === active ? (
                <span className="brk-badge">Open</span>
              ) : (
                <button type="button" className="brk-btn" disabled={Boolean(active)} aria-label={`Take ticket ${t.no}: ${t.subject}`} onClick={() => open(f)}>
                  Take it
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {active && <p className="brk-muted">Resolve or withdraw the open ticket to take another one.</p>}
    </section>
  )
}

const clock = (ms) => {
  const m = Math.floor(Math.abs(ms) / 60000)
  return `${m >= 60 ? `${Math.floor(m / 60)} h ` : ''}${m % 60} min`
}

// the SLA of the open ticket, counted on the wall clock
function Sla({ fault, shopFault }) {
  const [now, setNow] = useState(() => Date.now())
  const sla = slaOf(fault, shopFault, now)
  const running = Boolean(sla && !sla.paused)
  useEffect(() => {
    if (!running) return undefined
    const timer = setInterval(() => setNow(Date.now()), 15000)
    return () => clearInterval(timer)
  }, [running])
  const p = PRIORITIES[fault.ticket.priority]
  if (!sla) return <span className="brk-sla">Resolve within {clock(p.minutes * 60000)}</span>
  if (sla.paused) return <span className={`brk-sla ${sla.breached ? 'is-late' : 'is-ok'}`}>{sla.breached ? `Resolved ${clock(sla.left)} after the SLA` : `Resolved with ${clock(sla.left)} to spare`}</span>
  return <span className={`brk-sla ${sla.breached ? 'is-late' : sla.left < 0.25 * p.minutes * 60000 ? 'is-near' : ''}`}>{sla.breached ? `SLA breached ${clock(sla.left)} ago` : `${clock(sla.left)} left to resolve`}</span>
}

function Look({ item, go }) {
  if (item.href)
    return (
      <a className="brk-link" href={item.href} target="brightmart-ops" rel="noopener">
        {item.label}
      </a>
    )
  return (
    <button type="button" className="brk-link" onClick={() => go(item.place)}>
      {item.label}
    </button>
  )
}

function Active({ fault, state, update, go }) {
  const [checked, setChecked] = useState(null) // { state, fixed }: the result holds until the environment changes
  const view = ticketView(fault, state)
  const { ticket } = view
  const { hints = 0, answer = false, solvedAt = null } = state.shopFault
  const result = checked?.state === state ? checked : null
  const mark = (patch) => update((s) => ({ ...s, shopFault: { ...s.shopFault, ...patch } }))
  const check = () => {
    // a start or a redeployment that still runs is finished first, as the console would after a few seconds
    const settled = finishDeploys(state)
    const fixed = fault.isFixed(settled)
    const next = fixed && !solvedAt ? { ...settled, shopFault: { ...settled.shopFault, solvedAt: Date.now() } } : settled
    if (next !== state) update(() => next)
    setChecked({ state: next, fixed })
  }
  const close = () =>
    update((s) => {
      const rest = { ...s }
      delete rest.shopFault
      return rest
    })
  // before the answer is shown, the button opens only the product, so it does not give the cause away
  const place = answer ? placeOf(fault, state) : { product: fault.place.product }
  const status = solvedAt ? 'Resolved' : hints || answer ? 'In progress' : 'New'

  return (
    <article className="brk-card" aria-label={`Ticket ${ticket.no}`}>
      <header className="brk-head">
        <div>
          <p className="brk-label">
            {ticket.no} · {status}
          </p>
          <h4 className="brk-h">{ticket.subject}</h4>
        </div>
        <div className="brk-meta">
          <span className={`brk-prio is-${ticket.priority.toLowerCase()}`}>
            {ticket.priority} {PRIORITIES[ticket.priority]?.name}
          </span>
          <Sla fault={fault} shopFault={state.shopFault} />
        </div>
      </header>

      <dl className="brk-facts brk-grid">
        <div>
          <dt>Reported by</dt>
          <dd>
            {ticket.reporter.name}
            <span className="brk-from">{ticket.reporter.role}</span>
          </dd>
        </div>
        <div>
          <dt>Channel</dt>
          <dd>{ticket.via}</dd>
        </div>
        <div>
          <dt>Environment</dt>
          <dd>Sandbox (where the Brightmart apps run)</dd>
        </div>
      </dl>

      <blockquote className="brk-report">{ticket.report}</blockquote>
      {ticket.thread.map((m) => (
        <div key={m.who} className="brk-note">
          <p className="brk-label">Update from {m.who}</p>
          <p>{m.text}</p>
        </div>
      ))}

      <dl className="brk-facts">
        <dt>Reproduce it</dt>
        <dd>{view.tryIt}</dd>
        <dt>Where to start</dt>
        <dd>{view.where}</dd>
      </dl>

      {hints > 0 && (
        <ol className="brk-hints" aria-live="polite">
          {view.hints.slice(0, hints).map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ol>
      )}
      {answer && (
        <div className="brk-answer">
          <p className="brk-label">Model answer</p>
          <p>{view.answer}</p>
          {view.look.length > 0 && (
            <>
              <p className="brk-label">Where to look</p>
              <ul className="brk-look">
                {view.look.map((l) => (
                  <li key={l.label}>
                    <Look item={l} go={go} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <div className="brk-row">
        <button type="button" className="brk-btn is-main" onClick={check}>
          Check my fix
        </button>
        <button type="button" className="brk-btn" disabled={hints >= view.hints.length} onClick={() => mark({ hints: hints + 1 })}>
          {hints >= view.hints.length ? 'No more hints' : `Hint ${hints + 1} of ${view.hints.length}`}
        </button>
        <button type="button" className="brk-btn" aria-expanded={answer} onClick={() => mark({ answer: !answer })}>
          {answer ? 'Hide the answer' : 'Reveal the answer'}
        </button>
        {fault.place.href ? (
          <a className="brk-btn" href={answer ? fault.place.href : OPS_HOME} target="brightmart-ops" rel="noopener">
            Open {fault.place.product}
          </a>
        ) : (
          <button type="button" className="brk-btn" onClick={() => go(place)}>
            Open {fault.place.product}
          </button>
        )}
        <button type="button" className="brk-btn is-danger" onClick={() => update((s) => fault.undo(s))}>
          Withdraw the ticket
        </button>
      </div>

      <div role="status">
        {result?.fixed && (
          <div className="brk-result is-ok">
            <p>
              <b>Resolved.</b> What the user reported works again.
            </p>
            <button type="button" className="brk-btn is-main" onClick={close}>
              Close the ticket
            </button>
          </div>
        )}
        {result && !result.fixed && (
          <div className="brk-result is-bad">
            <p>
              <b>Not fixed yet.</b> The user would still see the problem. Reproduce it again and follow the trace.
            </p>
          </div>
        )}
      </div>
    </article>
  )
}
