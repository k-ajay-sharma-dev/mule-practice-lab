// The sign-in page of the web shop (/shop/signin?next=...), with "Remember me" and a forgotten-password form.
// auth: { state, fail } from the shop's state hook; onSignedIn runs after a good sign-in and goes back to `next`.
// reason: why the page asked to sign in ('account' when an account page sent the customer here).
import { useEffect, useRef, useState } from 'react'
import { emailOk, LOCK_AFTER, LOCK_MINUTES, PRACTICE_ACCOUNT, RESET_NOTE, useSignInForm } from './customer.js'
import { A, Icon } from './shop-parts.jsx'

export function SignIn({ auth, onSignedIn, reason, checkout = false }) {
  const [mode, setMode] = useState('signin') // 'signin' | 'forgot' | 'sent'
  const [show, setShow] = useState(false)
  const form = useSignInForm({ auth, channel: 'web', onSignedIn })
  const [resetEmail, setResetEmail] = useState('')
  const [resetTried, setResetTried] = useState(false)
  const bad = (key) => form.tried && form.problems[key]
  // a new step (forgot, sent, back to sign in) replaces the form: the focus goes to its heading instead of the page
  const shown = useRef(mode)
  useEffect(() => {
    if (shown.current === mode) return
    shown.current = mode
    document.getElementById('ws-auth-h')?.focus()
  }, [mode])

  if (mode === 'forgot' || mode === 'sent')
    return (
      <div className="ws-auth">
        <section className="ws-panel ws-auth-card" aria-labelledby="ws-auth-h">
          {mode === 'forgot' ? (
            <>
              <h1 className="ws-h2" id="ws-auth-h" tabIndex={-1}>Reset your password</h1>
              <p className="ws-muted">Enter the e-mail address of your account and we’ll send you a link to choose a new password.</p>
              <form
                className="ws-form"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault()
                  setResetTried(true)
                  if (emailOk(resetEmail)) setMode('sent')
                }}
              >
                <div className={`ws-field${resetTried && !emailOk(resetEmail) ? ' is-bad' : ''}`}>
                  <label htmlFor="ws-reset-email">E-mail address</label>
                  <input id="ws-reset-email" type="email" autoComplete="username" value={resetEmail} onChange={(e) => setResetEmail(e.target.value)} aria-invalid={(resetTried && !emailOk(resetEmail)) || undefined} aria-describedby={resetTried && !emailOk(resetEmail) ? 'ws-reset-err' : undefined} />
                  {resetTried && !emailOk(resetEmail) && <p className="ws-field-note is-bad" id="ws-reset-err"><Icon name="alert" />Enter an e-mail address like name@example.com</p>}
                </div>
                <div className="ws-form-actions">
                  <button type="submit" className="ws-btn is-primary">Send reset link</button>
                  <button type="button" className="ws-btn is-secondary" onClick={() => setMode('signin')}>Back to sign in</button>
                </div>
              </form>
            </>
          ) : (
            <>
              <h1 className="ws-h2" id="ws-auth-h" tabIndex={-1}>Check your inbox</h1>
              <div className="ws-alert is-ok" role="status">
                <Icon name="check" />
                <p>If there’s a Brightmart account for <strong>{resetEmail.trim()}</strong>, we’ve sent it a link to reset the password. The link works for 30 minutes.</p>
              </div>
              <div className="ws-alert is-warn">
                <Icon name="info" />
                <p><strong>Practice shop</strong>{RESET_NOTE}</p>
              </div>
              <button type="button" className="ws-btn is-primary" onClick={() => setMode('signin')}>Back to sign in</button>
            </>
          )}
        </section>
      </div>
    )

  return (
    <div className="ws-auth">
      <section className="ws-panel ws-auth-card" aria-labelledby="ws-auth-h">
        <h1 className="ws-h2" id="ws-auth-h" tabIndex={-1}>Sign in</h1>
        {reason === 'account' && <p className="ws-alert is-info"><Icon name="lock" /><span>Please sign in to see your account. We’ll take you straight back.</span></p>}
        {form.message && (
          <div className={`ws-alert ${form.locked ? 'is-warn' : 'is-bad'}`} role="alert">
            <Icon name={form.locked ? 'lock' : 'alert'} />
            <div>
              <p><strong>{form.locked ? 'Signing in is paused' : 'We couldn’t sign you in'}</strong></p>
              <p>{form.message}</p>
              {form.locked && <button type="button" className="ws-link" onClick={() => { setResetEmail(form.email); setMode('forgot') }}>Reset your password</button>}
            </div>
          </div>
        )}
        <form className="ws-form" noValidate onSubmit={form.submit} aria-describedby="ws-auth-hint">
          <div className={`ws-field${bad('email') ? ' is-bad' : ''}`}>
            <label htmlFor="ws-signin-email">E-mail address</label>
            <input id="ws-signin-email" type="email" autoComplete="username" inputMode="email" value={form.email} onChange={(e) => form.setEmail(e.target.value)} aria-invalid={Boolean(bad('email')) || undefined} aria-describedby={bad('email') ? 'ws-signin-email-err' : undefined} />
            {bad('email') && <p className="ws-field-note is-bad" id="ws-signin-email-err"><Icon name="alert" />{form.problems.email}</p>}
          </div>
          <div className={`ws-field${bad('password') ? ' is-bad' : ''}`}>
            <span className="ws-field-head">
              <label htmlFor="ws-signin-password">Password</label>
              <button type="button" className="ws-link" onClick={() => { setResetEmail(form.email); setMode('forgot') }}>Forgot password?</button>
            </span>
            <span className="ws-password">
              <input id="ws-signin-password" type={show ? 'text' : 'password'} autoComplete="current-password" value={form.password} onChange={(e) => form.setPassword(e.target.value)} aria-invalid={Boolean(bad('password')) || undefined} aria-describedby={bad('password') ? 'ws-signin-password-err' : undefined} />
              <button type="button" className="ws-link" onClick={() => setShow(!show)} aria-pressed={show} aria-controls="ws-signin-password">{show ? 'Hide' : 'Show'}</button>
            </span>
            {bad('password') && <p className="ws-field-note is-bad" id="ws-signin-password-err"><Icon name="alert" />{form.problems.password}</p>}
          </div>
          <label className="ws-check">
            <input type="checkbox" checked={form.remember} onChange={(e) => form.setRemember(e.target.checked)} />
            <span>Remember me <span className="ws-muted">(stay signed in for 30 days on this device)</span></span>
          </label>
          <button type="submit" className="ws-btn is-primary is-lg is-block" disabled={form.busy || form.locked}>
            {form.busy ? <><span className="ws-spinner" aria-hidden="true" />Signing in…</> : <><Icon name="lock" />Sign in</>}
          </button>
        </form>
        <div className="ws-auth-hint" id="ws-auth-hint">
          <Icon name="info" />
          <p>
            <strong>Practice account</strong>
            <span>E-mail <code>{PRACTICE_ACCOUNT.email}</code> · password <code>{PRACTICE_ACCOUNT.password}</code></span>
            <span className="ws-muted">A wrong password is reported to Splunk; after {LOCK_AFTER} in a row the form locks for {LOCK_MINUTES} practice minutes and ServiceNow gets a security incident.</span>
          </p>
        </div>
      </section>
      <aside className="ws-panel ws-auth-side" aria-labelledby="ws-auth-new">
        <h2 className="ws-h3" id="ws-auth-new">New to Brightmart?</h2>
        <p className="ws-muted">You don’t need an account to order: check out as a guest and we’ll send the confirmation to your e-mail.</p>
        <A to={checkout ? { name: 'checkout' } : { name: 'cart' }} className="ws-btn is-secondary">{checkout ? 'Continue as guest' : 'Go to your cart'}</A>
        <ul className="ws-auth-perks">
          <li><Icon name="receipt" />Track and return orders</li>
          <li><Icon name="pin" />Save your delivery address</li>
          <li><Icon name="tag" />Collect Brightmart Rewards points</li>
        </ul>
      </aside>
    </div>
  )
}
