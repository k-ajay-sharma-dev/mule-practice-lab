// The pieces of the store till: the keypad, the dialogs, the printed receipt and the end-of-day report.
import { useEffect, useRef, useState } from 'react'
import { stamp } from '../../lab/platform.js'

export const eur = (n) => `€${Number(n ?? 0).toFixed(2)}`
export const at = (t) => (Number.isFinite(t) ? String(stamp(t)).replace('T', ' ').slice(0, 16) : '')

// A touch keypad that types into whatever field it is given
export function Keypad({ onKey, extra }) {
  const keys = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '00', '.']
  return (
    <div className="pos-keypad" role="group" aria-label="Keypad">
      {keys.map((k) => (
        <button key={k} type="button" className="pos-key" onMouseDown={(e) => e.preventDefault()} onClick={() => onKey(k)}>
          {k}
        </button>
      ))}
      <button type="button" className="pos-key pos-key-muted" onMouseDown={(e) => e.preventDefault()} onClick={() => onKey('back')} aria-label="Delete the last character">
        ⌫
      </button>
      <button type="button" className="pos-key pos-key-muted" onMouseDown={(e) => e.preventDefault()} onClick={() => onKey('clear')}>
        Clear
      </button>
      {extra}
    </div>
  )
}

// A dialog over the till. Esc closes it; the first field takes the focus.
export function Dialog({ title, children, onClose, wide = false }) {
  const box = useRef(null)
  useEffect(() => {
    const first = box.current?.querySelector('input, select, button.pos-primary')
    first?.focus()
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
      // Tab stays in the dialog (it is modal): from the last control to the first and back
      if (e.key === 'Tab' && box.current) {
        const all = [...box.current.querySelectorAll('button, input, select, textarea, a[href]')].filter((el) => !el.disabled)
        const first = all[0]
        const last = all[all.length - 1]
        if (!box.current.contains(document.activeElement)) {
          e.preventDefault()
          first?.focus()
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last?.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first?.focus()
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return (
    <div className="pos-overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section ref={box} className={`pos-dialog${wide ? ' is-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="pos-x" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        {children}
      </section>
    </div>
  )
}

// A supervisor signs the action off with their own user and password
export function SupervisorDialog({ what, onApprove, onClose, check, children }) {
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const submit = (e) => {
    e.preventDefault()
    const r = check(user, password)
    if (!r.ok) {
      setError(r.message)
      setPassword('')
      return
    }
    onApprove(r.session)
  }
  return (
    <Dialog title="Supervisor approval" onClose={onClose}>
      <form className="pos-form" onSubmit={submit}>
        <p className="pos-lead">{what}</p>
        {children}
        <label htmlFor="pos-sv-user">Supervisor user</label>
        <input id="pos-sv-user" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        <label htmlFor="pos-sv-pass">Password</label>
        <input id="pos-sv-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
        {error && (
          <p className="pos-error" role="alert">
            {error}
          </p>
        )}
        <div className="pos-row">
          <button type="button" className="pos-btn" onClick={onClose}>
            Cancel <kbd>Esc</kbd>
          </button>
          <button type="submit" className="pos-btn pos-primary">
            Approve <kbd>Enter</kbd>
          </button>
        </div>
      </form>
    </Dialog>
  )
}

// The printed receipt of a sale
export function Receipt({ receipt, store, member, cashierName }) {
  const r = receipt
  return (
    <article className="pos-receipt" aria-label={`Receipt ${r.id}`}>
      <header>
        <b>BRIGHTMART</b>
        <span>{store?.name ?? r.store}</span>
        <span>
          Till {r.till} · {cashierName ?? r.cashier}
        </span>
        <span>{at(r.t)}</span>
      </header>
      <ol>
        {r.lines.map((l, i) => (
          <li key={i} className={l.void ? 'is-void' : ''}>
            <span>
              {l.qty > 1 ? `${l.qty} x ` : ''}
              {l.name}
              {l.void ? ' VOID' : ''}
            </span>
            <span>{l.void ? '' : eur(l.amount)}</span>
            {!l.void && l.qty > 1 && <small>{eur(l.unit)} each</small>}
            {!l.void && l.promo && (
              <small>
                {l.promo.code} {l.promo.text}: -{eur(l.promo.off)}
              </small>
            )}
            {!l.void && l.override && (
              <small>
                Price changed from {eur(l.override.from)} ({l.override.reason}, approved {l.override.by})
              </small>
            )}
          </li>
        ))}
      </ol>
      <dl>
        <div>
          <dt>{r.items} item(s)</dt>
          <dd />
        </div>
        {r.savings > 0 && (
          <div>
            <dt>You saved</dt>
            <dd>{eur(r.savings)}</dd>
          </div>
        )}
        <div className="pos-receipt-total">
          <dt>TOTAL</dt>
          <dd>{eur(r.total)}</dd>
        </div>
        {r.payment.method === 'cash' ? (
          <>
            <div>
              <dt>Cash</dt>
              <dd>{eur(r.payment.tendered)}</dd>
            </div>
            <div>
              <dt>Change</dt>
              <dd>{eur(r.payment.change)}</dd>
            </div>
          </>
        ) : (
          <div>
            <dt>Card {r.payment.standIn ? '(approved offline)' : ''}</dt>
            <dd>{eur(r.total)}</dd>
          </div>
        )}
        {r.payment.auth && (
          <div>
            <dt>Authorisation</dt>
            <dd>{r.payment.auth}</dd>
          </div>
        )}
      </dl>
      {r.loyaltyId && (
        <p className="pos-receipt-note">
          Loyalty {r.loyaltyId}
          {member ? ` (${member.name})` : ''}: +{r.points} points{member ? `, balance ${member.points}` : ''}
          {r.pending.includes('loyalty') ? '. Points are credited when the loyalty platform answers.' : ''}
        </p>
      )}
      <p className="pos-receipt-code">{r.id}</p>
      <p className={`pos-receipt-status ${r.pending.includes('posdb') ? 'is-off' : ''}`}>
        {r.pending.includes('posdb') ? 'Stored on the till: sent to the store server when it is back.' : r.pending.length ? `Booked. Waiting for ${r.pending.join(', ')}.` : 'Booked by the store server.'}
      </p>
      <p className="pos-receipt-cid">Correlation ID {r.cid}</p>
    </article>
  )
}

const Row = ({ label, value, strong = false, tone = '' }) => (
  <div className={`pos-z-row${strong ? ' is-strong' : ''}${tone ? ` is-${tone}` : ''}`}>
    <dt>{label}</dt>
    <dd>{value}</dd>
  </div>
)

// The X (read) or Z (close) report of the till
export function TillReport({ report, kind, blind = false }) {
  const z = report
  const rec = z.reconciliation
  const os = z.overShort
  return (
    <article className="pos-z" aria-label={`${kind} report`}>
      <header>
        <b>
          {kind} REPORT {kind === 'Z' ? z.z : ''}
        </b>
        <span>
          {z.store} · {at(z.from)} to {at(z.closedAt ?? z.to)}
        </span>
        {z.closedBy && <span>Closed by {z.closedBy}{z.forced ? ' (forced by a supervisor)' : ''}</span>}
      </header>
      <h3>Sales</h3>
      <dl>
        <Row label="Receipts" value={z.tickets} />
        <Row label="Items sold" value={z.items} />
        <Row label="Gross at list price" value={eur(z.gross)} />
        <Row label="Savings and overrides" value={`-${eur(z.savings)}`} />
        <Row label="Net takings" value={eur(z.net)} strong />
        <Row label="Price overrides" value={`${z.overrides.count} (${eur(z.overrides.amount)})`} />
        <Row label="Voided lines" value={`${z.voidedLines} (${eur(z.voidedLinesAmount)})`} />
        <Row label="Voided sales" value={`${z.voidedSales} (${eur(z.voidedSalesAmount)})`} />
        <Row label="Loyalty points given" value={z.loyaltyPoints} />
      </dl>
      <h3>Tenders</h3>
      <dl>
        <Row label={`Cash (${z.tenders.cashCount})`} value={eur(z.tenders.cash)} />
        <Row label={`Card (${z.tenders.cardCount}${z.tenders.standIn ? `, ${z.tenders.standIn} offline` : ''})`} value={eur(z.tenders.card)} />
      </dl>
      <h3>Cash drawer</h3>
      <dl>
        <Row label="Opening float" value={eur(z.float)} />
        {!blind && <Row label="Expected in drawer" value={eur(z.expectedCash)} />}
        {z.counted !== null && <Row label="Counted" value={eur(z.counted)} />}
        {os !== null && <Row label={os === 0 ? 'Balanced' : os > 0 ? 'Over' : 'Short'} value={eur(Math.abs(os))} strong tone={os === 0 ? 'ok' : 'bad'} />}
      </dl>
      <h3>Store server</h3>
      <dl>
        <Row label="Still queued on the till" value={z.queued} tone={z.queued ? 'bad' : ''} />
        <Row label="Waiting for SAP / loyalty" value={`${z.pendingSap} / ${z.pendingLoyalty}`} />
        <Row label="In the POS database" value={`${z.posdb.tickets} receipts, ${eur(z.posdb.revenue)}`} />
      </dl>
      {rec && (
        <>
          <h3>Reconciliation</h3>
          <p className={`pos-z-verdict ${rec.match ? 'is-ok' : 'is-bad'}`}>
            {rec.match ? 'The till journal, the POS database and the till close agree.' : `Not reconciled. Missing in the POS database: ${rec.missing.join(', ') || 'none'}.`}
          </p>
          <p className="pos-z-small">Close the till: {rec.closeTill.summary}</p>
        </>
      )}
    </article>
  )
}
