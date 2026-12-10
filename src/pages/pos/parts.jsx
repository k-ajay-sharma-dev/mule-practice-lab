// The pieces of the store till: the keypad, the dialogs, the printed receipt and the end-of-day report.
import { useCallback, useEffect, useRef, useState } from 'react'
import { stamp } from '../../lab/platform.js'
import { lookup, pendingText, quoteReturn, RETURN_REASONS, returnableOf } from '../../lab/brightmart-pos.js'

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

const reasonText = (id) => RETURN_REASONS.find((x) => x.id === id)?.text ?? id

// A return: the cashier scans the receipt (or keys an online order number) and keys how many of each line come back
// and why, or takes the items without a receipt for a supervisor to approve. Enter goes on, Esc cancels.
export function ReturnDialog({ state, recent = [], onTake, onClose }) {
  const [code, setCode] = useState('')
  const [info, setInfo] = useState(null) // what returnableOf found
  const [none, setNone] = useState(false) // without a receipt
  const [pick, setPick] = useState({}) // line n -> { qty, reason }
  const [items, setItems] = useState([]) // without a receipt: [{ sku, name, qty, reason }]
  const [reason, setReason] = useState(RETURN_REASONS[0].id)
  const [error, setError] = useState('')
  // the till re-renders as the practice clock runs: a stable close keeps the focus where the cashier is typing
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })
  const close = useCallback(() => closeRef.current(), [])
  // each step puts the cursor where the cashier types next (after the till's own refocus of its scan field)
  useEffect(() => {
    const t = setTimeout(() => document.querySelector('.pos-dialog #pos-ret-code, .pos-dialog .pos-ret-lines input:not(:disabled)')?.focus(), 20)
    return () => clearTimeout(t)
  }, [info, none])
  const id = info?.online ? info.order.orderId : info?.receipt?.id
  const asked = info ? info.lines.filter((l) => Number(pick[l.n]?.qty) > 0).map((l) => ({ n: l.n, sku: l.sku, qty: Number(pick[l.n].qty), reason: pick[l.n].reason ?? reason })) : items.map(({ sku, qty, reason: why }) => ({ sku, qty, reason: why }))
  const quote = asked.length ? quoteReturn(state, info ? id : null, asked) : null
  const find = (value) => {
    const r = returnableOf(state, value)
    if (r.error) return setError(r.error)
    setError('')
    setCode('')
    setInfo(r)
    setPick({})
  }
  const addItem = () => {
    const r = lookup(state, code)
    if (r.error) return setError(r.error)
    setError('')
    setItems((xs) => [...xs, { sku: r.item.sku, name: r.item.name, qty: r.qty, reason }])
    setCode('')
  }
  const submit = (e) => {
    e.preventDefault()
    if (!info && !none) return find(code)
    if (none && code.trim()) return addItem()
    if (!asked.length) return setError(none ? 'Scan the items that come back.' : 'Key how many of each line come back.')
    if (quote?.error) return setError(quote.error)
    onTake({ of: none ? null : id, online: Boolean(info?.online), lines: asked, card: info?.receipt?.payment?.method === 'card', loyaltyId: info?.receipt?.loyaltyId ?? null, total: quote.total })
  }
  const reasons = (value, onChange, label) => (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      {RETURN_REASONS.map((x) => (
        <option key={x.id} value={x.id}>
          {x.text}
        </option>
      ))}
    </select>
  )
  return (
    <Dialog title={info ? `Return of ${id}` : none ? 'Return without a receipt' : 'Return'} onClose={close} wide>
      <form className="pos-form" onSubmit={submit}>
        {!info && (
          <>
            <label htmlFor="pos-ret-code">{none ? 'Scan the item that comes back (3*H-100 for three)' : 'Scan the receipt or key its number, or an online order number'}</label>
            <input id="pos-ret-code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder={none ? 'H-100' : 'P14-00001 or O-3001'} />
          </>
        )}
        {!info && !none && recent.length > 0 && (
          <div className="pos-practice">
            <span>Last receipts of the store</span>
            {recent.map((r) => (
              <button key={r.id} type="button" onClick={() => find(r.id)}>
                {r.id} <small>{eur(r.total)} {r.payment.method}</small>
              </button>
            ))}
          </div>
        )}
        {(info || none) && (
          <>
            <label htmlFor="pos-ret-reason">Reason{info ? ' (for every line, or per line)' : ''}</label>
            <select id="pos-ret-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
              {RETURN_REASONS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.text}
                  {x.damaged ? ' (to the damaged location)' : ''}
                </option>
              ))}
            </select>
          </>
        )}
        {info && (
          <>
            <p className="pos-lead">
              {info.online ? `Online order of ${at(info.order.placedAt)}: up to ${eur(info.due)} goes back to the card through the returns service.` : `Sale of ${at(info.receipt.t)}, paid by ${info.receipt.payment.method}${info.receipt.loyaltyId ? `, loyalty ${info.receipt.loyaltyId}` : ''}. Refunded at what was paid per line after the promotion.`}
            </p>
            <table className="pos-ret-lines">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Bought</th>
                  <th>Paid</th>
                  <th>Back</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {info.lines.map((l) => (
                  <tr key={l.n} className={l.left ? '' : 'is-void'}>
                    <td>
                      {l.name}
                      <small>
                        {l.sku}
                        {l.promo ? ` · ${l.promo.code}` : ''}
                        {l.returned ? ` · ${l.returned} returned already` : ''}
                      </small>
                    </td>
                    <td>{l.qty}</td>
                    <td>{eur(l.amount)}</td>
                    <td>
                      <input type="number" min="0" max={l.left} disabled={!l.left} value={pick[l.n]?.qty ?? ''} placeholder="0" aria-label={`How many ${l.name} come back, at most ${l.left}`} onChange={(e) => setPick((p) => ({ ...p, [l.n]: { ...p[l.n], qty: e.target.value } }))} />
                    </td>
                    <td>{reasons(pick[l.n]?.reason ?? reason, (v) => setPick((p) => ({ ...p, [l.n]: { ...p[l.n], reason: v } })), `Reason for ${l.name}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button type="button" className="pos-link" onClick={() => setPick(Object.fromEntries(info.lines.filter((l) => l.left).map((l) => [l.n, { ...pick[l.n], qty: String(l.left) }])))}>
              Everything that is left
            </button>
          </>
        )}
        {none && items.length > 0 && (
          <ol className="pos-journal-list">
            {items.map((x, i) => (
              <li key={i}>
                <button type="button" onClick={() => setItems((xs) => xs.filter((_, n) => n !== i))} aria-label={`Take ${x.name} off the return`}>
                  <b>{x.qty} x {x.name}</b>
                  <span>{reasonText(x.reason)}</span>
                  <span>remove</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        {quote && <p className={quote.error ? 'pos-error' : 'pos-change'}>{quote.error ?? `Refund ${eur(info?.online ? Math.min(quote.total, info.due) : quote.total)}${none ? " at today's price" : ''}`}</p>}
        {error && (
          <p className="pos-error" role="alert">
            {error}
          </p>
        )}
        <div className="pos-row">
          {!info && !none && (
            <button type="button" className="pos-btn" onClick={() => (setNone(true), setError(''), setCode(''))}>
              No receipt
            </button>
          )}
          <button type="button" className="pos-btn" onClick={close}>
            Cancel <kbd>Esc</kbd>
          </button>
          <button type="submit" className="pos-btn pos-primary">
            {!info && !none ? 'Find' : none ? (code.trim() ? 'Add the item' : 'Ask a supervisor') : info.online ? 'Return through the returns service' : 'Add to the basket'} <kbd>Enter</kbd>
          </button>
        </div>
      </form>
    </Dialog>
  )
}

// The printed receipt of a sale, or of a return (RETURN, the amounts back and where they went)
export function Receipt({ receipt, store, member, cashierName }) {
  const r = receipt
  if (r.kind) return <ReturnReceipt receipt={r} store={store} member={member} cashierName={cashierName} />
  const credit = r.payment.credit ?? 0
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
        {credit > 0 && (
          <div>
            <dt>Exchange, return {r.payment.from}</dt>
            <dd>{eur(credit)}</dd>
          </div>
        )}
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
        ) : r.payment.method === 'card' ? (
          <div>
            <dt>Card {r.payment.standIn ? '(approved offline)' : ''}</dt>
            <dd>{eur(r.total - credit)}</dd>
          </div>
        ) : null}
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
        {r.pending.includes('posdb') ? 'Stored on the till: sent to the store server when it is back.' : r.pending.length ? `Booked. Waiting for ${pendingText(r.pending)}.` : 'Booked by the store server.'}
      </p>
      <p className="pos-receipt-cid">Correlation ID {r.cid}</p>
    </article>
  )
}

function ReturnReceipt({ receipt: r, store, member, cashierName }) {
  const f = r.refund
  const to = { cash: 'Cash', card: f.via ? 'Card, through the returns service' : r.pending.includes('psp') ? 'Card (refund pending)' : 'Card', credit: `Store credit ${f.creditId ?? ''}` }[f.method]
  return (
    <article className="pos-receipt is-return" aria-label={`Return ${r.id}`}>
      <header>
        <b>BRIGHTMART</b>
        <b className="pos-receipt-kind">RETURN</b>
        <span>{store?.name ?? r.store}</span>
        <span>
          Till {r.till} · {cashierName ?? r.cashier}
        </span>
        <span>{at(r.t)}</span>
        <span>{r.of ? `${r.kind === 'online-return' ? 'Online order' : 'Original receipt'} ${r.of}` : `Without receipt, approved by ${r.approvedBy}`}</span>
      </header>
      <ol>
        {r.lines.map((l, i) => (
          <li key={i}>
            <span>
              {l.qty > 1 ? `${l.qty} x ` : ''}
              {l.name}
            </span>
            <span>-{eur(l.amount)}</span>
            <small>
              {reasonText(l.reason)}
              {l.damaged ? ', to the damaged location' : ''}
            </small>
          </li>
        ))}
      </ol>
      <dl>
        <div>
          <dt>{r.items} item(s) back</dt>
          <dd />
        </div>
        <div className="pos-receipt-total">
          <dt>REFUND</dt>
          <dd>-{eur(r.total)}</dd>
        </div>
        {f.credit > 0 && (
          <div>
            <dt>Against the new items</dt>
            <dd>{eur(f.credit)}</dd>
          </div>
        )}
        {f.amount > 0 && to && (
          <div>
            <dt>{to}</dt>
            <dd>{eur(f.amount)}</dd>
          </div>
        )}
        {f.auth && (
          <div>
            <dt>Authorisation of the sale</dt>
            <dd>{f.auth}</dd>
          </div>
        )}
        {f.refundId && (
          <div>
            <dt>Refund</dt>
            <dd>{f.refundId}</dd>
          </div>
        )}
      </dl>
      {r.points < 0 && (
        <p className="pos-receipt-note">
          Loyalty {r.loyaltyId}
          {member ? ` (${member.name})` : ''}: {r.points} points{member ? `, balance ${member.points}` : ''}
          {r.pending.includes('loyalty') ? '. Taken back when the loyalty platform answers.' : ''}
        </p>
      )}
      {r.note && <p className="pos-receipt-note">{r.note}</p>}
      <p className="pos-receipt-code">{r.id}</p>
      <p className={`pos-receipt-status ${r.pending.includes('posdb') ? 'is-off' : ''}`}>
        {r.pending.includes('posdb') ? 'Stored on the till: sent to the store server when it is back.' : r.pending.length ? `Booked. Waiting for ${pendingText(r.pending)}.` : r.kind === 'online-return' ? 'Taken by the returns service.' : 'Booked by the store server.'}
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
        {z.returns ? (
          <>
            <Row label="Sales" value={eur(z.sales)} />
            <Row label="Returns" value={`-${eur(z.returns.amount)}`} />
          </>
        ) : null}
        <Row label="Net takings" value={eur(z.net)} strong />
        <Row label="Price overrides" value={`${z.overrides.count} (${eur(z.overrides.amount)})`} />
        <Row label="Voided lines" value={`${z.voidedLines} (${eur(z.voidedLinesAmount)})`} />
        <Row label="Voided sales" value={`${z.voidedSales} (${eur(z.voidedSalesAmount)})`} />
        <Row label="Loyalty points given" value={z.loyaltyPoints} />
      </dl>
      {z.returns && (
        <>
          <h3>Returns and refunds</h3>
          <dl>
            <Row label="Returns" value={`${z.returns.count} (${z.returns.items} item(s), ${z.returns.noReceipt} without receipt)`} />
            <Row label="Refunded in cash" value={`-${eur(z.returns.cash)}`} />
            <Row label="Refunded to cards" value={`-${eur(z.returns.card)}${z.returns.cardPending ? ` (${eur(z.returns.cardPending)} pending)` : ''}`} tone={z.returns.cardPending ? 'bad' : ''} />
            <Row label="Store credit given" value={`-${eur(z.returns.credit)}`} />
            <Row label={`Exchanges (${z.returns.exchanges})`} value={eur(z.returns.exchange)} />
            <Row label="Damaged items taken back" value={z.returns.damaged} />
            <Row label="Loyalty points taken back" value={z.returns.points} />
            {z.returns.online > 0 && <Row label={`Online orders returned (${z.returns.online}), refunded by the returns service`} value={eur(z.returns.onlineAmount)} />}
          </dl>
        </>
      )}
      <h3>Tenders</h3>
      <dl>
        <Row label={`Cash (${z.tenders.cashCount})`} value={eur(z.tenders.cash)} />
        <Row label={`Card (${z.tenders.cardCount}${z.tenders.standIn ? `, ${z.tenders.standIn} offline` : ''})`} value={eur(z.tenders.card)} />
        {z.returns && <Row label="Cash less cash refunds" value={eur(z.tenders.cash - z.returns.cash)} />}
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
        <Row label="In the POS database" value={`${z.posdb.tickets} receipts${z.posdb.returns !== undefined ? `, ${z.posdb.returns} returns` : ''}, ${eur(z.posdb.revenue)}`} />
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
