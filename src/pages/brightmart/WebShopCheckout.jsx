// The cart, the checkout and the order confirmation of the web shop. The totals are worked out with the rules the
// checkout API charges (the live price book and promotions); only placing the order is a call, and its answer is final.
import { useState } from 'react'
import { CUSTOMER, FULFILMENT, fulfilmentOf, productOf } from '../../lab/brightmart-shop.js'
import { A, dayWords, estimate, Icon, itemCount, livePromos, money, plural, ProductArt, short, shown, STORE, stockNote, wayIcon, waysFor, WINDOWS } from './shop-parts.jsx'
import { Price, Rail, Stepper, useShopData } from './WebShopCatalog.jsx'
import { emailOk } from './customer.js'

// ---------- pieces ----------

export function FreeDelivery({ sums, fulfilment }) {
  const how = fulfilmentOf(fulfilment)
  if (!how.fee) return <p className="ws-free is-done"><Icon name="check" />{how.name} is free</p>
  const reached = sums.subtotal >= how.freeOver
  return (
    <div className={`ws-free${reached ? ' is-done' : ''}`}>
      <p>{reached ? <><Icon name="check" />You’ve unlocked free {how.id === 'ship' ? 'parcel postage' : 'delivery'}</> : <>Spend <strong>{money(how.freeOver - sums.subtotal)}</strong> more for free {how.id === 'ship' ? 'postage' : 'delivery'}</>}</p>
      <progress max={how.freeOver} value={Math.min(sums.subtotal, how.freeOver)} aria-label={`${money(sums.subtotal)} of ${money(how.freeOver)} towards free delivery`} />
    </div>
  )
}

export function Totals({ sums, fulfilment, final }) {
  return (
    <dl className="ws-totals">
      <div><dt>Subtotal ({plural(itemCount(sums.lines ?? sums.items), 'item')})</dt><dd>{money(sums.subtotal)}</dd></div>
      {sums.discount > 0 && <div className="is-saving"><dt>Savings{sums.promo ? ` (${sums.promo})` : ''}</dt><dd>−{money(sums.discount)}</dd></div>}
      <div><dt>{fulfilmentOf(fulfilment).name}</dt><dd>{sums.delivery ? money(sums.delivery) : 'Free'}</dd></div>
      <div className="is-total"><dt>{final ? 'Total paid' : 'Estimated total'}</dt><dd>{money(sums.total)}</dd></div>
      <div className="is-note"><dt>VAT</dt><dd>Included</dd></div>
    </dl>
  )
}

function PromoBox({ sums }) {
  const { sor, promo, setPromo } = useShopData()
  const [code, setCode] = useState(promo)
  const [open, setOpen] = useState(Boolean(promo))
  const offers = livePromos(sor)
  if (!open) return <button type="button" className="ws-link ws-promo-open" onClick={() => setOpen(true)}><Icon name="tag" />Add a promo code</button>
  return (
    <div className="ws-promo">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          setPromo(code.trim().toUpperCase())
        }}
      >
        <label htmlFor="ws-promo-code">Promo code</label>
        <div className="ws-inline">
          <input id="ws-promo-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder={offers[0]?.code ?? 'Code'} autoComplete="off" aria-describedby="ws-promo-state" />
          <button type="submit" className="ws-btn is-secondary">Apply</button>
        </div>
      </form>
      <p id="ws-promo-state" role="status" className={promo ? `ws-field-note is-${sums.promoError ? 'bad' : 'ok'}` : 'ws-field-note'}>
        {promo ? (sums.promoError ?? <><Icon name="check" />{promo} applied: {sums.promoText ?? 'saving applied'}</>) : offers.length ? `Try ${offers.map((x) => x.code).join(' or ')}` : ''}
        {promo && <> <button type="button" className="ws-link" onClick={() => { setPromo(''); setCode('') }}>Remove</button></>}
      </p>
    </div>
  )
}

// ---------- the cart ----------

export function CartPage() {
  const { answers, stock, sor, cart, saved, onQty, onSave, onUnsave, onDropSaved, fulfilment, setFulfilment, promo, go } = useShopData()
  const sums = estimate(cart, fulfilment, promo, sor)
  const blocked = sums.chilledForParcel
  if (!cart.length && !saved.length)
    return (
      <div className="ws-empty is-page">
        <Icon name="cart" />
        <h1 className="ws-h2" tabIndex={-1}>Your cart is empty</h1>
        <p>Find something you like and it will wait for you here.</p>
        <button type="button" className="ws-btn is-primary is-lg" onClick={() => go({ name: 'home' })}>Start shopping</button>
      </div>
    )
  return (
    <>
      <h1 className="ws-h1" tabIndex={-1}>Cart <span className="ws-h1-note">({plural(itemCount(cart), 'item')})</span></h1>
      <div className="ws-cols">
        <div className="ws-stack">
          {cart.length > 0 && (
            <fieldset className="ws-panel ws-method">
              <legend className="ws-h3">How do you want your order?</legend>
              <div className="ws-method-grid">
                {FULFILMENT.map((f) => {
                  const off = f.id === 'ship' && cart.some((l) => productOf(l.sku)?.chilled)
                  const fee = estimate(cart, f.id, '', sor).delivery
                  return (
                    <label key={f.id} className={`ws-method-card${fulfilment === f.id ? ' is-on' : ''}${off ? ' is-warn' : ''}`}>
                      <input type="radio" name="cart-way" checked={fulfilment === f.id} onChange={() => setFulfilment(f.id)} />
                      <Icon name={wayIcon(f.id)} />
                      <strong>{f.name}</strong>
                      <span>{off ? 'Not for chilled items' : f.id === 'ship' ? `${f.days} working days` : f.id === 'delivery' ? dayWords(f.days) : `Tomorrow, ${STORE.short}`}</span>
                      <b>{fee ? money(fee) : 'Free'}</b>
                    </label>
                  )
                })}
              </div>
            </fieldset>
          )}

          {cart.length > 0 && (
            <section className="ws-panel" aria-labelledby="ws-cart-lines">
              <h2 className="ws-h3" id="ws-cart-lines">{fulfilmentOf(fulfilment).name} <span className="ws-muted">· {plural(cart.length, 'product')}</span></h2>
              {blocked.length > 0 && (
                <div className="ws-alert is-warn" role="alert">
                  <Icon name="alert" />
                  <p><strong>{plural(blocked.length, 'item')} can’t go by parcel.</strong> Chilled and frozen food needs delivery or pickup. Choose another way, or save them for later.</p>
                </div>
              )}
              <ul className="ws-lines">
                {cart.map(({ sku, qty }) => {
                  const p = shown(sku, answers, stock, sor)
                  const way = waysFor(p, answers[sku]).find((w) => w.id === fulfilment)
                  const name = short(p.name)
                  const tooMany = qty > p.left
                  return (
                    <li key={sku} className="ws-line">
                      <A to={{ name: 'product', id: sku }} className="ws-line-media" tabIndex={-1} aria-hidden="true"><ProductArt product={p} decorative /></A>
                      <div className="ws-line-main">
                        <A to={{ name: 'product', id: sku }} className="ws-line-name">{name}</A>
                        <span className="ws-muted">{p.unit}</span>
                        <p className={`ws-avail is-${way.ok && !tooMany ? 'ok' : 'bad'}`}>
                          <Icon name={way.ok && !tooMany ? 'check' : 'alert'} />
                          <span>{tooMany ? (p.left > 0 ? `Only ${p.left} available` : 'Out of stock') : way.ok ? way.note.split(' · ')[0] : way.note}</span>
                        </p>
                        <div className="ws-line-tools">
                          <Stepper qty={qty} name={name} onQty={(n) => onQty(sku, n)} size="sm" />
                          <button type="button" className="ws-link" onClick={() => onSave(sku)}>Save for later<span className="ws-sr"> {name}</span></button>
                          <button type="button" className="ws-link" onClick={() => onQty(sku, 0)}>Remove<span className="ws-sr"> {name}</span></button>
                        </div>
                        {tooMany && p.left > 0 && <button type="button" className="ws-link" onClick={() => onQty(sku, p.left)}>Change quantity to {p.left}</button>}
                      </div>
                      <div className="ws-line-price">
                        <strong>{money(p.price * qty)}</strong>
                        <span className="ws-muted">{money(p.price)} each</span>
                        {p.listPrice && <s className="ws-muted">{money(p.listPrice * qty)}</s>}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
          {!cart.length && (
            <div className="ws-panel ws-empty">
              <Icon name="cart" />
              <h1 className="ws-h2" tabIndex={-1}>Your cart is empty</h1>
              <p>You have {plural(saved.length, 'item')} saved for later.</p>
            </div>
          )}

          {saved.length > 0 && (
            <section className="ws-panel" aria-labelledby="ws-saved">
              <h2 className="ws-h3" id="ws-saved">Saved for later ({saved.length})</h2>
              <ul className="ws-lines is-compact">
                {saved.map((sku) => {
                  const p = shown(sku, answers, stock, sor)
                  const note = stockNote(p.left)
                  return (
                    <li key={sku} className="ws-line">
                      <span className="ws-line-media"><ProductArt product={p} decorative /></span>
                      <div className="ws-line-main">
                        <A to={{ name: 'product', id: sku }} className="ws-line-name">{short(p.name)}</A>
                        <span className={`ws-stock is-${note.tone}`}>{note.text}</span>
                        <div className="ws-line-tools">
                          <button type="button" className="ws-btn is-secondary is-sm" onClick={() => onUnsave(sku)} disabled={p.left <= 0}>Move to cart</button>
                          <button type="button" className="ws-link" onClick={() => onDropSaved(sku)}>Remove</button>
                        </div>
                      </div>
                      <div className="ws-line-price"><Price product={p} size="sm" /></div>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
        </div>

        {cart.length > 0 && (
          <aside className="ws-summary" aria-label="Order summary">
            <div className="ws-panel is-sticky">
              <h2 className="ws-h3">Order summary</h2>
              <FreeDelivery sums={sums} fulfilment={fulfilment} />
              <Totals sums={sums} fulfilment={fulfilment} />
              <PromoBox sums={sums} />
              <button type="button" className="ws-btn is-primary is-lg is-block" onClick={() => go({ name: 'checkout' })} disabled={blocked.length > 0}>
                <Icon name="lock" />Continue to checkout
              </button>
              <p className="ws-fine">Prices and promotions are confirmed when you place your order.</p>
            </div>
          </aside>
        )}
      </div>
    </>
  )
}

// ---------- the address form, also used by the account ----------

const ADDRESS_FIELDS = [['street', 'Street and number', 'street-address', true], ['city', 'Town or city', 'address-level2', true], ['phone', 'Phone, for the driver', 'tel', false]]

export function AddressForm({ profile, onSave, saving, onCancel, submit = 'Save address' }) {
  const [form, setForm] = useState({ street: profile?.street ?? '', city: profile?.city ?? '', phone: profile?.phone ?? '' })
  const [tried, setTried] = useState(false)
  const missing = ADDRESS_FIELDS.filter(([key, , , need]) => need && !form[key].trim()).map(([key]) => key)
  return (
    <form
      className="ws-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        setTried(true)
        if (!missing.length) onSave({ name: profile?.name || CUSTOMER.name, phone: form.phone.trim(), street: form.street.trim(), city: form.city.trim() })
      }}
    >
      {ADDRESS_FIELDS.map(([key, label, auto, need]) => {
        const bad = tried && missing.includes(key)
        return (
          <div key={key} className={`ws-field${bad ? ' is-bad' : ''}`}>
            <label htmlFor={`addr-${key}`}>{label}{!need && <span className="ws-muted"> (optional)</span>}</label>
            <input id={`addr-${key}`} value={form[key]} autoComplete={auto} type={key === 'phone' ? 'tel' : 'text'} aria-invalid={bad || undefined} aria-describedby={bad ? `addr-${key}-err` : undefined} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
            {bad && <p className="ws-field-note is-bad" id={`addr-${key}-err`}><Icon name="alert" />Enter your {label.toLowerCase()}</p>}
          </div>
        )
      })}
      <div className="ws-form-actions">
        <button type="submit" className="ws-btn is-primary" disabled={saving}>{saving ? <><span className="ws-spinner" aria-hidden="true" />Saving…</> : submit}</button>
        {onCancel && <button type="button" className="ws-btn is-secondary" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  )
}

// ---------- the checkout ----------

const STEPS = [['way', 'Delivery or pickup'], ['time', 'Time slot'], ['pay', 'Payment'], ['review', 'Review and place order']]

// refused: the failure of the last attempt to place the order; profile: the account answer (address), or null.
// customer: who is signed in, or null for a guest checkout; guest: { email, setEmail, onSignIn } of a guest
export function Checkout({ profile, profileFailure, onLoadProfile, onSaveAddress, onPlace, refused, pending, customer = null, guest = null }) {
  const { answers, stock, sor, cart, onQty, onSave, fulfilment, setFulfilment, substitutions, setSubstitutions, slot, setSlot, promo, go } = useShopData()
  const [open, setOpen] = useState('way')
  const [editing, setEditing] = useState(false)
  const sums = estimate(cart, fulfilment, promo, sor)
  const how = fulfilmentOf(fulfilment)
  const windows = WINDOWS[how.id] ?? []
  const collect = how.id === 'pickup' || how.id === 'curbside'
  const hasAddress = Boolean(profile?.street?.trim() && profile?.city?.trim())
  const addressOk = collect || hasAddress || (!profile && Boolean(profileFailure))
  const slotOk = !windows.length || windows.includes(slot)
  const blocked = sums.chilledForParcel.length > 0
  const ready = { way: addressOk && !blocked, time: slotOk, pay: true, review: true }
  const guestOk = !guest || emailOk(guest.email)
  const allReady = Object.values(ready).every(Boolean) && guestOk
  const [guestTried, setGuestTried] = useState(false)
  const guestBad = guest && guestTried && !guestOk
  const waiting = pending != null
  const placing = pending === 'checkout'

  if (!cart.length)
    return (
      <div className="ws-empty is-page">
        <Icon name="cart" />
        <h1 className="ws-h2" tabIndex={-1}>There’s nothing to check out</h1>
        <p>Your cart is empty.</p>
        <button type="button" className="ws-btn is-primary is-lg" onClick={() => go({ name: 'home' })}>Start shopping</button>
      </div>
    )

  const next = (key) => setOpen(STEPS[STEPS.findIndex(([k]) => k === key) + 1]?.[0] ?? 'review')
  const summaryOf = {
    way: collect ? `${how.name} at ${STORE.name}` : hasAddress ? `${how.name} to ${profile.street}, ${profile.city}` : how.name,
    time: !windows.length ? `Parcel post, arrives in ${how.days} working days` : slotOk ? `${dayWords(how.days)}, ${slot}` : 'Choose a time',
    pay: 'Test card ending 4242',
    review: '',
  }
  const declined = refused?.declined
  const stockLine = refused?.data?.sku && productOf(refused.data.sku)

  return (
    <>
      <h1 className="ws-h1" tabIndex={-1}>Checkout</h1>
      <div className="ws-cols">
        <div className="ws-stack">
        {guest ? (
          <section className="ws-panel ws-guest" aria-labelledby="ws-guest-h">
            <div className="ws-guest-head">
              <h2 className="ws-h3" id="ws-guest-h">Checking out as a guest</h2>
              <p className="ws-muted">Have an account? <button type="button" className="ws-link" onClick={guest.onSignIn}>Sign in</button> for your saved address and Rewards points.</p>
            </div>
            <div className={`ws-field${guestBad ? ' is-bad' : ''}`}>
              <label htmlFor="ws-guest-email">E-mail for your order confirmation</label>
              <input id="ws-guest-email" type="email" autoComplete="email" inputMode="email" value={guest.email} onChange={(e) => guest.setEmail(e.target.value)} onBlur={() => setGuestTried(true)} aria-invalid={guestBad || undefined} aria-describedby={guestBad ? 'ws-guest-email-err' : 'ws-guest-email-note'} />
              {guestBad ? <p className="ws-field-note is-bad" id="ws-guest-email-err"><Icon name="alert" />Enter an e-mail address like name@example.com</p> : <p className="ws-field-note" id="ws-guest-email-note">We only use it for this order: the confirmation and updates.</p>}
            </div>
          </section>
        ) : (
          <p className="ws-signed-as"><Icon name="user" />Signed in as <strong>{customer?.email ?? CUSTOMER.email}</strong></p>
        )}
        <ol className="ws-steps">
          {STEPS.map(([key, label], i) => {
            const isOpen = open === key
            const done = !isOpen && STEPS.findIndex(([k]) => k === open) > i && ready[key]
            return (
              <li key={key} className={`ws-panel ws-step${isOpen ? ' is-open' : ''}${done ? ' is-done' : ''}`}>
                <div className="ws-step-head">
                  <span className="ws-step-num" aria-hidden="true">{done ? <Icon name="check" /> : i + 1}</span>
                  <div>
                    <h2 className="ws-h3" id={`step-${key}`}>{label}<span className="ws-sr">{done ? ', complete' : isOpen ? ', current step' : ''}</span></h2>
                    {!isOpen && summaryOf[key] && <p className="ws-muted">{summaryOf[key]}</p>}
                  </div>
                  {!isOpen && done && <button type="button" className="ws-link" onClick={() => setOpen(key)}>Change<span className="ws-sr"> {label.toLowerCase()}</span></button>}
                </div>

                {isOpen && key === 'way' && (
                  <div className="ws-step-body">
                    <div className="ws-method-grid" role="radiogroup" aria-labelledby="step-way">
                      {FULFILMENT.map((f) => {
                        const off = f.id === 'ship' && cart.some((l) => productOf(l.sku)?.chilled)
                        const fee = estimate(cart, f.id, '', sor).delivery
                        return (
                          <label key={f.id} className={`ws-method-card${fulfilment === f.id ? ' is-on' : ''}${off ? ' is-warn' : ''}`}>
                            <input type="radio" name="checkout-way" checked={fulfilment === f.id} onChange={() => setFulfilment(f.id)} />
                            <Icon name={wayIcon(f.id)} />
                            <strong>{f.name}</strong>
                            <span>{f.when}</span>
                            <b>{off ? 'Not for chilled items' : fee ? money(fee) : 'Free'}</b>
                          </label>
                        )
                      })}
                    </div>
                    {blocked && (
                      <div className="ws-alert is-warn" role="alert">
                        <Icon name="alert" />
                        <div>
                          <p><strong>These can’t go by parcel:</strong> {sums.chilledForParcel.map((sku) => short(shown(sku, answers, stock, sor).name)).join(', ')}.</p>
                          <div className="ws-row">
                            <button type="button" className="ws-btn is-secondary is-sm" onClick={() => sums.chilledForParcel.forEach((sku) => onSave(sku))}>Save them for later</button>
                            <button type="button" className="ws-btn is-secondary is-sm" onClick={() => setFulfilment('delivery')}>Switch to home delivery</button>
                          </div>
                        </div>
                      </div>
                    )}
                    {collect ? (
                      <div className="ws-place">
                        <Icon name="store" />
                        <div>
                          <strong>{STORE.name}</strong>
                          <span>Store {STORE.id} · {STORE.hours}</span>
                          <span>{how.id === 'curbside' ? 'Park in a marked bay, tap “I’m here” in your order mail, and we bring it to your car.' : 'Collect at the pickup desk by the entrance. Bring your order number.'}</span>
                        </div>
                      </div>
                    ) : pending === 'profile' ? (
                      <div className="ws-bone is-block" role="status" aria-label="Loading your address" />
                    ) : profileFailure && !profile ? (
                      <div className="ws-alert is-warn" role="alert">
                        <Icon name="alert" />
                        <div>
                          <p><strong>We couldn’t load your saved address.</strong> Your order will go to the address on your account.</p>
                          <button type="button" className="ws-btn is-secondary is-sm" onClick={onLoadProfile} disabled={waiting}>Try again</button>
                        </div>
                      </div>
                    ) : hasAddress && !editing ? (
                      <div className="ws-place">
                        <Icon name="pin" />
                        <div>
                          <strong>{profile.name}</strong>
                          <span>{profile.street}, {profile.city}</span>
                          {profile.phone && <span>{profile.phone}</span>}
                        </div>
                        <button type="button" className="ws-link" onClick={() => setEditing(true)}>Edit</button>
                      </div>
                    ) : (
                      <div className="ws-subpanel">
                        <h3 className="ws-h4">{hasAddress ? 'Edit delivery address' : 'Where should we deliver?'}</h3>
                        <AddressForm key={JSON.stringify(profile)} profile={profile} saving={pending === 'updateProfile'} onCancel={hasAddress ? () => setEditing(false) : null} onSave={(details) => onSaveAddress(details, () => setEditing(false))} submit="Use this address" />
                        {refused?.address && <p className="ws-field-note is-bad" role="alert"><Icon name="alert" />{refused.message ?? 'We couldn’t save the address. Please try again.'}</p>}
                      </div>
                    )}
                    <button type="button" className="ws-btn is-primary" disabled={!ready.way || editing} onClick={() => next('way')}>Continue</button>
                  </div>
                )}

                {isOpen && key === 'time' && (
                  <div className="ws-step-body">
                    {windows.length ? (
                      <fieldset className="ws-slots">
                        <legend>{collect ? 'Pickup' : 'Delivery'} on <strong>{dayWords(how.days).toLowerCase()}</strong>. Choose a window:</legend>
                        <div className="ws-slot-grid">
                          {windows.map((w) => (
                            <label key={w} className={`ws-slot${slot === w ? ' is-on' : ''}`}>
                              <input type="radio" name="slot" checked={slot === w} onChange={() => setSlot(w)} />
                              <Icon name="clock" />
                              <span>{w}</span>
                              <small>{collect || !sums.delivery ? 'Free' : money(sums.delivery)}</small>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    ) : (
                      <p className="ws-place"><Icon name="box" /><span>Parcels leave our warehouse within a working day and arrive in {how.days} working days. You get a tracking number by mail.</span></p>
                    )}
                    <button type="button" className="ws-btn is-primary" disabled={!ready.time} onClick={() => next('time')}>Continue</button>
                  </div>
                )}

                {isOpen && key === 'pay' && (
                  <div className="ws-step-body">
                    <fieldset className="ws-pay">
                      <legend className="ws-sr">Payment method</legend>
                      <label className="ws-pay-card is-on">
                        <input type="radio" name="pay" defaultChecked />
                        <span className="ws-card-chip" aria-hidden="true">TEST</span>
                        <span>
                          <strong>Test card ending 4242</strong>
                          <span className="ws-muted">{customer ? `${customer.name} · Saved to your account` : 'For this order only · not saved'}</span>
                        </span>
                      </label>
                    </fieldset>
                    <p className="ws-fine"><Icon name="lock" />This practice shop takes no real card details. The card is authorised when you place the order and charged when it is ready.</p>
                    <button type="button" className="ws-btn is-primary" onClick={() => next('pay')}>Continue</button>
                  </div>
                )}

                {isOpen && key === 'review' && (
                  <div className="ws-step-body">
                    <ul className="ws-lines is-compact">
                      {cart.map(({ sku, qty }) => {
                        const p = shown(sku, answers, stock, sor)
                        return (
                          <li key={sku} className="ws-line">
                            <span className="ws-line-media"><ProductArt product={p} decorative /></span>
                            <div className="ws-line-main">
                              <span className="ws-line-name">{short(p.name)}</span>
                              <span className="ws-muted">{p.unit} · {money(p.price)} each</span>
                              <Stepper qty={qty} name={short(p.name)} onQty={(n) => onQty(sku, n)} size="sm" />
                            </div>
                            <div className="ws-line-price"><strong>{money(p.price * qty)}</strong></div>
                          </li>
                        )
                      })}
                    </ul>
                    <label className="ws-switch">
                      <input type="checkbox" role="switch" checked={substitutions} onChange={(e) => setSubstitutions(e.target.checked)} />
                      <span className="ws-switch-track" aria-hidden="true" />
                      <span>
                        <strong>Allow substitutions</strong>
                        <span className="ws-muted">If something is out of stock when we pick, we choose a similar item at the same price or less. You can refuse it at the door.</span>
                      </span>
                    </label>
                  </div>
                )}
              </li>
            )
          })}
        </ol>
        </div>

        <aside className="ws-summary" aria-label="Order summary">
          <div className="ws-panel is-sticky">
            <h2 className="ws-h3">Order summary</h2>
            <FreeDelivery sums={sums} fulfilment={fulfilment} />
            <Totals sums={sums} fulfilment={fulfilment} />
            <PromoBox sums={sums} />
            {refused && !refused.address && (
              <div className="ws-alert is-bad" role="alert">
                <Icon name="alert" />
                <div>
                  <p><strong>{declined ? 'Your payment was declined' : stockLine ? 'Some items are no longer available' : 'We couldn’t place your order'}</strong></p>
                  <p>{declined ? `${refused.message ?? 'Your bank declined the payment.'} You have not been charged. Try again, or contact your bank.` : (refused.message ?? 'Something went wrong on our side. You have not been charged; please try again in a moment.')}</p>
                  {stockLine && Number.isFinite(refused.data.available) && (
                    <button type="button" className="ws-btn is-secondary is-sm" onClick={() => onQty(refused.data.sku, refused.data.available)}>
                      {refused.data.available > 0 ? `Change ${short(stockLine.name)} to ${refused.data.available}` : `Remove ${short(stockLine.name)}`}
                    </button>
                  )}
                  <p className="ws-fine">Reference: HTTP {refused.status || 'no response'}</p>
                </div>
              </div>
            )}
            <button type="button" className="ws-btn is-primary is-lg is-block" onClick={() => onPlace(sums)} disabled={waiting || !allReady} aria-describedby="ws-place-why">
              {placing ? <><span className="ws-spinner" aria-hidden="true" />Placing your order…</> : <><Icon name="lock" />Place order · {money(sums.total)}</>}
            </button>
            <p className="ws-fine" id="ws-place-why">{allReady ? `By placing your order you agree to the Brightmart terms of sale. ${how.name}: ${summaryOf.time}.` : !guestOk ? 'Enter your e-mail address and complete each step to place your order.' : 'Complete each step to place your order.'}</p>
          </div>
        </aside>
      </div>
    </>
  )
}

// ---------- after the order ----------

// done: the answer of the checkout (or the order itself after a reload); order: the order as the engine keeps it
// email: where the confirmation went (the signed-in customer, or the e-mail of a guest)
export function Confirmation({ done, order, slot, email }) {
  const { go } = useShopData()
  const way = fulfilmentOf(done.fulfilment ?? order?.fulfilment)
  const collect = way.id === 'pickup' || way.id === 'curbside'
  const items = done.items ?? order?.items ?? []
  return (
    <div className="ws-confirm">
      <div className="ws-confirm-head">
        <span className="ws-confirm-mark"><Icon name="check" /></span>
        <div>
          <h1 className="ws-h1" tabIndex={-1}>Thanks, your order is placed</h1>
          <p>Order <strong>{done.orderId}</strong> · A confirmation is on its way to {email || CUSTOMER.email}</p>
        </div>
      </div>
      <div className="ws-cols">
        <div className="ws-stack">
          <section className="ws-panel" aria-labelledby="ws-next">
            <h2 className="ws-h3" id="ws-next">What happens next</h2>
            <ol className="ws-next">
              <li><strong>We pick your order</strong><span>{order?.substitutions ? 'Substitutions are allowed if something runs out.' : 'Nothing is substituted: missing items are refunded.'}</span></li>
              <li><strong>{collect ? 'We tell you when it’s ready' : 'It leaves our store'}</strong><span>{collect ? `Collect at ${STORE.name}${slot ? `, ${slot}` : ''}.` : `Tracking number ${done.trackingId ?? order?.trackingId ?? 'to follow'}.`}</span></li>
              <li><strong>{collect ? (way.id === 'curbside' ? 'We bring it to your car' : 'You pick it up') : 'It arrives'}</strong><span>{dayWords(way.days)}{slot ? `, ${slot}` : ''}.</span></li>
            </ol>
            <div className="ws-row">
              <button type="button" className="ws-btn is-primary" onClick={() => go({ name: 'order', id: done.orderId })}><Icon name="truck" />View and track order</button>
              <button type="button" className="ws-btn is-secondary" onClick={() => go({ name: 'home' })}>Continue shopping</button>
            </div>
          </section>
          <section className="ws-panel" aria-labelledby="ws-items">
            <h2 className="ws-h3" id="ws-items">Items ({itemCount(items)})</h2>
            <ul className="ws-lines is-compact">
              {items.map((i) => (
                <li key={i.sku} className="ws-line">
                  <span className="ws-line-media"><ProductArt product={productOf(i.sku)} decorative /></span>
                  <div className="ws-line-main"><span className="ws-line-name">{short(i.name)}</span><span className="ws-muted">Qty {i.qty} · {money(i.price)} each</span></div>
                  <div className="ws-line-price"><strong>{money(i.price * i.qty)}</strong></div>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <aside className="ws-summary" aria-label="Payment summary">
          <div className="ws-panel">
            <h2 className="ws-h3">Payment</h2>
            <Totals sums={{ ...done, lines: items }} fulfilment={way.id} final />
            <p className="ws-fine"><Icon name="card" />Test card ending 4242</p>
          </div>
        </aside>
      </div>
      <Rail title="Forgot something?" skus={['H-100', 'H-200', 'H-300', 'H-400', 'H-301', 'H-601'].filter((sku) => !items.some((i) => i.sku === sku))} />
    </div>
  )
}

// The panel that opens when something goes into the cart
export function Added({ sku, qty, onClose }) {
  const { answers, stock, sor, cart, fulfilment, promo, go } = useShopData()
  const p = shown(sku, answers, stock, sor)
  const sums = estimate(cart, fulfilment, promo, sor)
  if (!p) return null
  return (
    <div className="ws-added" role="dialog" aria-label="Added to cart" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="ws-added-head">
        <p><Icon name="check" /><strong>Added to cart</strong></p>
        <button type="button" className="ws-iconbtn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
      </div>
      <div className="ws-added-item">
        <ProductArt product={p} decorative />
        <div><strong>{short(p.name)}</strong><span className="ws-muted">Qty {qty} · {money(p.price * qty)}</span></div>
      </div>
      <p className="ws-added-sum">Cart subtotal ({plural(itemCount(cart), 'item')}): <strong>{money(sums.subtotal)}</strong></p>
      <div className="ws-row">
        <button type="button" className="ws-btn is-secondary is-grow" onClick={() => go({ name: 'cart' })}>View cart</button>
        <button type="button" className="ws-btn is-primary is-grow" onClick={() => go({ name: 'checkout' })}>Checkout</button>
      </div>
    </div>
  )
}
