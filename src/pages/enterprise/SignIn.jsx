// /signin?next=<route>: the identity provider of Brightmart. Checks the user name and password, records the attempt in
// the sign-in audit of the shared practice state, keeps the session for every tab and returns to where the user was going.
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { checkSignIn, clearSession, endedSession, PORTALS, PRACTICE_PASSWORD, recordAudit, roleOf, saveSession, useSession } from './auth.js'
import { staffAccounts, SYNC_APP } from '../../lab/brightmart-staff.js'
import { useEnterpriseState } from './useEnterprise.js'
import { Button, FormField, Icon, TextInput } from './ui.jsx'
import './enterprise.css'

// only routes of this site: never another address
const safeNext = (next) => (typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/signin') ? next : '')
const destination = (next) => {
  if (next.startsWith('/partners')) return PORTALS.partners.product
  if (next.startsWith('/driver')) return PORTALS.driver.product
  if (next.startsWith('/handheld')) return 'Brightmart Handheld'
  if (next.startsWith('/ops')) return PORTALS.ops.product
  return 'Brightmart'
}

export default function SignIn() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  // the state first: it mirrors the accounts of Workday into auth.js before the session is read
  const [state, update] = useEnterpriseState()
  const session = useSession()
  const accounts = staffAccounts(state).map((a) => ({ ...a, portal: roleOf(a.role)?.portal ?? 'ops' }))
  // a session whose account Workday disabled meanwhile: say so once, record it and clear it
  const [ended, setEnded] = useState('')
  useEffect(() => {
    if (session) return
    const e = endedSession()
    if (!e) return
    setEnded(e.message)
    update((s) => recordAudit(s, { who: e.user, role: e.role, portal: e.portal, event: 'session-ended', result: 'Session ended: account disabled' }))
    clearSession()
  }, [session, update])
  const next = safeNext(params.get('next') ?? '')
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const userRef = useRef(null)
  const passwordRef = useRef(null)

  useEffect(() => {
    const before = document.title
    document.title = 'Sign in | Brightmart'
    return () => {
      document.title = before
    }
  }, [])

  const home = (s) => PORTALS[roleOf(s.role)?.portal ?? 'ops'].base
  const submit = (e) => {
    e.preventDefault()
    if (busy) return
    const result = checkSignIn(user, password)
    if (!result.ok) {
      update((s) => recordAudit(s, { who: user, role: result.user?.role ?? '', portal: result.user?.portal ?? '', result: `Failed: ${result.reason.toLowerCase()}` }))
      setError(result.message)
      setPassword('')
      ;(result.user ? passwordRef : userRef).current?.focus()
      return
    }
    setBusy(true)
    update((s) => recordAudit(s, { who: result.session.user, role: result.session.role, portal: result.session.portal, result: 'Success' }))
    saveSession(result.session)
    navigate(next || home(result.session), { replace: true })
  }
  const signOut = () => {
    update((s) => recordAudit(s, { who: session.user, role: session.role, portal: session.portal, event: 'sign-out', result: 'Signed out' }))
    clearSession()
    setTimeout(() => userRef.current?.focus(), 0)
  }
  const pick = (u) => {
    setUser(u.user)
    setPassword(PRACTICE_PASSWORD)
    setError('')
    passwordRef.current?.focus()
  }

  return (
    <div className="ent ent-signin">
      <main className="ent-signin-main">
        <div className="ent-signin-card">
          <div className="ent-signin-brand">
            <span className="ent-mark" aria-hidden="true">
              B
            </span>
            <span>Brightmart</span>
          </div>
          <h1>Brightmart sign-in</h1>
          {session ? (
            <div className="ent-signin-form">
              <p>
                You are signed in as <strong>{session.name}</strong> ({session.user}), {session.role}.
              </p>
              <Button variant="primary" onClick={() => navigate(next || home(session), { replace: true })}>
                Continue to {destination(next || home(session))}
              </Button>
              <Button onClick={signOut}>Sign in as someone else</Button>
            </div>
          ) : (
            <form className="ent-signin-form" onSubmit={submit} noValidate>
              <p className="ent-muted">to continue to {destination(next)}</p>
              {ended && !error && (
                <div className="ent-alert ent-alert-error" role="alert">
                  <Icon name="warning" />
                  <span>{ended}</span>
                </div>
              )}
              {error && (
                <div className="ent-alert ent-alert-error" role="alert">
                  <Icon name="warning" />
                  <span>{error}</span>
                </div>
              )}
              <FormField label="User name" hint="Your company user name or partner e-mail address">
                <TextInput ref={userRef} autoFocus autoComplete="username" spellCheck={false} autoCapitalize="none" value={user} onChange={(e) => setUser(e.target.value)} />
              </FormField>
              <FormField label="Password">
                <TextInput ref={passwordRef} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </FormField>
              <Button type="submit" variant="primary" disabled={!user.trim() || !password || busy}>
                Sign in
              </Button>
            </form>
          )}
          <p className="ent-signin-legal ent-muted">Authorised use only. Sign-ins are recorded.</p>
        </div>

        <section className="ent-signin-practice" aria-labelledby="ent-practice-title">
          <h2 id="ent-practice-title">Practice accounts</h2>
          <p className="ent-muted">
            This is a local practice environment. Every account uses the password <code className="ent-mono">{PRACTICE_PASSWORD}</code>. Pick an account to fill in the form.
          </p>
          <p className="ent-muted">
            The accounts come from Workday: {SYNC_APP} creates one for a hire, changes the role for a new job and disables it for a leaver.
          </p>
          <table className="ent-table ent-table-compact">
            <thead>
              <tr>
                <th scope="col">User name</th>
                <th scope="col">Name</th>
                <th scope="col">Role</th>
                <th scope="col">
                  <span className="ent-sr">Use</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {['ops', 'partners', 'driver'].map((portal) => [
                <tr key={portal} className="ent-row-group">
                  <th colSpan={4} scope="colgroup">
                    {PORTALS[portal].product}
                  </th>
                </tr>,
                ...accounts.filter((u) => u.portal === portal).map((u) => (
                  <tr key={u.user} className={u.status === 'Active' ? undefined : 'ent-muted'}>
                    <td className="ent-mono">{u.user}</td>
                    <td>{u.name}</td>
                    <td>
                      {u.role ?? 'No role'}
                      {u.status !== 'Active' && <span className="ent-muted"> ({u.status})</span>}
                    </td>
                    <td>
                      <Button size="sm" variant="ghost" disabled={Boolean(session) || u.status !== 'Active'} onClick={() => pick(u)} aria-label={`Use ${u.user}`}>
                        Use
                      </Button>
                    </td>
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </section>
      </main>
    </div>
  )
}
