// The shell of Brightmart Operations (/ops/*) and the Partner portal (/partners/*): shell bar, side navigation filtered by
// role, breadcrumb and the content area in which a module runs. Signed-out users go to the sign-in page; a module the
// role may not open shows "You don't have access".
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import ErrorBoundary from '../../components/ErrorBoundary.jsx'
import { useTheme } from '../../theme.jsx'
import { appsFor, canOpen, canOpenPlatform, canUsePortal, clearSession, PORTALS, recordAudit, roleOf, useSession } from './auth.js'
import { GROUPS, moduleAt, modulesIn, routeOf } from './modules.js'
import { canSearch, notificationsFor, searchAll } from './work.js'
import { openPlatformAt, useEnterpriseState, useStaffDirectory } from './useEnterprise.js'
import { useTraffic } from '../brightmart/useTraffic.js'
import { Button, EmptyState, EnterpriseProvider, formatDateTime, Icon, useToast } from './ui.jsx'
import './enterprise.css'
import LiveTrace from '../brightmart/LiveTrace.jsx'
import useDrawerFocus from '../brightmart/useDrawerFocus.js'
import { viewCall } from '../../lab/brightmart-shop.js'
import { screenCall } from './screen-calls.js'

const NAV_KEY = 'bm.nav.collapsed'
// at this width and below the navigation is a drawer (enterprise.css, @media (max-width: 900px))
const isNarrow = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(max-width: 900px)').matches)
const readNav = () => {
  try {
    return localStorage.getItem(NAV_KEY) === '1'
  } catch {
    return false
  }
}

export default function EnterpriseApp({ portal = 'ops' }) {
  useTraffic()
  // the accounts come from Workday: read them before the session, so a joiner stays signed in and a leaver does not
  useStaffDirectory()
  const session = useSession()
  const location = useLocation()
  if (!session) return <Navigate to={`/signin?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  return (
    <div className="ent">
      <EnterpriseProvider>
        <Shell portal={portal} session={session} />
      </EnterpriseProvider>
    </div>
  )
}

function Shell({ portal, session }) {
  const [state, update] = useEnterpriseState()
  const params = useParams()
  const [query] = useSearchParams()
  const routerNavigate = useNavigate()
  const toast = useToast()
  const [collapsed, setCollapsed] = useState(readNav)
  const [mobileNav, setMobileNav] = useState(false)
  // on a narrow screen the navigation is a drawer: the focus goes into it, stays there and goes back to the button
  const navBtn = useRef(null)
  const navRef = useRef(null)
  useDrawerFocus(mobileNav, navRef, { toggle: navBtn, onClose: () => setMobileNav(false) })
  const info = PORTALS[portal]
  const rest = (params['*'] ?? '').replace(/\/+$/, '')
  const [segment, ...more] = rest.split('/')
  const path = more.join('/')
  const module = moduleAt(portal, segment)
  const portalOk = canUsePortal(session, portal)
  const allowed = portalOk && module && canOpen(session, module.id)
  const modBase = module ? [info.base, module.path].filter(Boolean).join('/') : info.base

  useEffect(() => {
    try {
      localStorage.setItem(NAV_KEY, collapsed ? '1' : '0')
    } catch {
      // storage blocked
    }
  }, [collapsed])

  // browser tab title from the current module and record, most specific first: 'O-3001 | Orders | Brightmart Operations'
  const docTitle = [
    ...(allowed && path ? path.split('/').map((p) => { try { return decodeURIComponent(p) } catch { return p } }).reverse() : []),
    !portalOk || (module && !allowed) ? "You don't have access" : module ? module.name : 'Page not found',
    info.product,
  ].join(' | ')
  useEffect(() => {
    // declared first so it reads the title from before the shell; restored when the shell is left
    const before = document.title
    return () => {
      document.title = before
    }
  }, [])
  useEffect(() => {
    document.title = docTitle
  }, [docTitle])

  const resolve = useCallback((to = '') => (String(to).startsWith('/') ? to : [modBase, to].filter(Boolean).join('/')), [modBase])
  const navigate = useCallback((to, options) => routerNavigate(resolve(to), options), [routerNavigate, resolve])
  const href = useCallback((to) => `#${resolve(to)}`, [resolve])
  // runs an engine action (state, ...args) => { state, ok, message } on the newest state and reports it
  const act = useCallback(
    (fn, ...args) => {
      let result = null
      update((s) => {
        result = fn(s, ...args)
        return result?.ok ? result.state : s
      })
      if (result?.message) toast(result.message, result.ok ? 'success' : 'error')
      return result
    },
    [update, toast],
  )
  // opening a screen reads through its API, once each time you come to it, so Live trace shows it
  const call = allowed ? screenCall(portal, module.id, path ? path.split('/') : []) : null
  const callKey = call ? `${call.app} ${call.path}` : ''
  const called = useRef('')
  useEffect(() => {
    if (called.current === callKey) return
    called.current = callKey
    if (callKey) update((s) => viewCall(s, call))
  }, [callKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const platform = canOpenPlatform(session) ? (place) => openPlatformAt(update, place) : null

  const signOut = () => {
    update((s) => recordAudit(s, { who: session.user, role: session.role, portal, event: 'sign-out', result: 'Signed out' }))
    clearSession()
  }

  const Module = module?.component
  let content
  if (!portalOk || (module && !allowed)) content = <NoAccess session={session} portal={portal} module={module} />
  else if (!module) content = <NotFound base={info.base} />
  else
    content = (
      <ErrorBoundary key={module.id}>
        <Suspense fallback={<div className="ent-loading" role="status">Loading {module.name}...</div>}>
          <Module state={state} update={update} act={act} user={session} portal={portal} navigate={navigate} href={href} path={path} query={query} openPlatform={platform} />
        </Suspense>
      </ErrorBoundary>
    )

  return (
    <div className={`ent-shell${collapsed ? ' is-collapsed' : ''}${mobileNav ? ' is-nav-open' : ''}`}>
      <a className="ent-skip" href="#ent-main" onClick={(e) => (e.preventDefault(), document.getElementById('ent-main')?.focus())}>
        Skip to content
      </a>
      <ShellBar
        info={info}
        portal={portal}
        session={session}
        state={state}
        collapsed={collapsed}
        mobileNav={mobileNav}
        navBtn={navBtn}
        onToggleNav={() => {
          if (isNarrow()) setMobileNav((o) => !o)
          else setCollapsed((c) => !c)
        }}
        onSignOut={signOut}
        platform={platform}
      />
      <SideNav portal={portal} session={session} current={module?.id} navRef={navRef} onPick={() => setMobileNav(false)} />
      <div className="ent-content">
        <Breadcrumb info={info} module={allowed ? module : null} path={path} />
        <main id="ent-main" tabIndex={-1} className="ent-main">
          {content}
        </main>
      </div>
      <LiveTrace app={portal} />
    </div>
  )
}

// ---------- shell bar ----------

function ShellBar({ info, portal, session, state, collapsed, mobileNav, navBtn, onToggleNav, onSignOut, platform }) {
  const notes = useMemo(() => notificationsFor(state, session.role), [state, session.role])
  const count = notes.reduce((n, q) => n + q.count, 0)
  const narrow = isNarrow()
  return (
    <header className="ent-bar">
      <button
        ref={navBtn}
        type="button"
        className="ent-bar-btn"
        aria-label={narrow ? (mobileNav ? 'Close navigation' : 'Open navigation') : collapsed ? 'Expand navigation' : 'Collapse navigation'}
        aria-expanded={narrow ? mobileNav : !collapsed}
        aria-controls="ent-nav"
        onClick={onToggleNav}
      >
        <Icon name="menu" size={18} />
      </button>
      <a className="ent-brand" href={`#${info.base}`}>
        <span className="ent-mark" aria-hidden="true">
          B
        </span>
        <span className="ent-brand-name">
          Brightmart <b>{info.name}</b>
        </span>
      </a>
      <span className="ent-env" title="This is a practice environment">
        Practice
      </span>
      <div className="ent-bar-mid">{canSearch(session.role) && <GlobalSearch state={state} role={session.role} />}</div>
      <div className="ent-bar-end">
        <BarPopover icon="bell" label={count ? `Notifications, ${count} need attention` : 'Notifications'} badge={count || null}>
          {(close) => (
            <div className="ent-pop-list">
              <h2 className="ent-pop-title">Notifications</h2>
              {notes.length === 0 && <p className="ent-muted">Nothing needs your attention.</p>}
              {notes.map((q) => (
                <a key={q.id} className="ent-pop-item" href={`#${routeOf(q.module, '', q.view)}`} onClick={() => close()}>
                  <span>{q.label}</span>
                  <span className="ent-count ent-count-strong">{q.count}</span>
                </a>
              ))}
            </div>
          )}
        </BarPopover>
        <BarPopover icon="help" label="Help">
          <div className="ent-pop-list ent-help">
            <h2 className="ent-pop-title">Help</h2>
            <p>
              {info.product} is a practice environment of the Brightmart retailer. What you do here goes through the APIs of the practice Anypoint Platform and the systems behind it.
            </p>
            <dl className="ent-keys">
              <dt>
                <kbd>/</kbd>
              </dt>
              <dd>Search orders, products and customers</dd>
              <dt>
                <kbd>Enter</kbd>
              </dt>
              <dd>Open the focused row of a table</dd>
              <dt>
                <kbd>Esc</kbd>
              </dt>
              <dd>Close a menu or dialog</dd>
            </dl>
            <p className="ent-muted">Need another app? Ask an operations administrator to change your role.</p>
          </div>
        </BarPopover>
        <BarPopover icon="apps" label="Applications">
          {(close) => (
            <div className="ent-pop-list">
              <h2 className="ent-pop-title">Applications</h2>
              <div className="ent-apps">
                {appsFor(session).map((a) => (
                  <a key={a.id} className={`ent-app${a.id === portal ? ' is-current' : ''}`} href={a.href} target={a.newTab ? `brightmart-${a.id}` : undefined} aria-current={a.id === portal ? 'true' : undefined} onClick={() => close()}>
                    <Icon name={a.id === 'ops' ? 'warehouse' : a.id === 'partners' ? 'wholesale' : a.id} size={20} />
                    <strong>{a.name}</strong>
                    <span className="ent-muted">{a.text}</span>
                  </a>
                ))}
                {platform && (
                  <button
                    type="button"
                    className="ent-app"
                    onClick={() => {
                      close()
                      platform()
                    }}
                  >
                    <Icon name="integrations" size={20} />
                    <strong>Anypoint Platform</strong>
                    <span className="ent-muted">Opens in another tab</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </BarPopover>
        <UserMenu session={session} onSignOut={onSignOut} />
      </div>
    </header>
  )
}

function BarPopover({ icon, label, badge, children, button }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const btn = useRef(null)
  const close = useCallback((refocus) => {
    setOpen(false)
    if (refocus) btn.current?.focus()
  }, [])
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => e.key === 'Escape' && close(true)
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && close(false)
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [open, close])
  return (
    <div className="ent-pop" ref={ref}>
      <button ref={btn} type="button" className="ent-bar-btn" aria-label={label} title={label} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)}>
        {button ?? <Icon name={icon} size={18} />}
        {badge !== null && badge !== undefined && <span className="ent-bar-badge">{badge > 99 ? '99+' : badge}</span>}
      </button>
      {open && <div className="ent-pop-panel ent-pop-end ent-bar-panel">{typeof children === 'function' ? children(close) : children}</div>}
    </div>
  )
}

const initials = (name) =>
  String(name)
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()

function UserMenu({ session, onSignOut }) {
  const theme = useTheme()
  const role = roleOf(session.role)
  return (
    <BarPopover label={`User menu, ${session.name}`} button={<span className="ent-avatar">{initials(session.name)}</span>}>
      <div className="ent-pop-list ent-user">
        <div className="ent-user-head">
          <span className="ent-avatar ent-avatar-lg">{initials(session.name)}</span>
          <div>
            <strong>{session.name}</strong>
            <span className="ent-muted">{session.user}</span>
          </div>
        </div>
        <dl className="ent-user-facts">
          <dt>Role</dt>
          <dd>{session.role}</dd>
          <dt>Access</dt>
          <dd>{role?.text}</dd>
          <dt>Signed in</dt>
          <dd>{formatDateTime(session.at)}</dd>
        </dl>
        {theme && (
          <button type="button" className="ent-pop-item" onClick={theme.toggle}>
            <span>{theme.theme === 'dark' ? 'Light appearance' : 'Dark appearance'}</span>
            <Icon name={theme.theme === 'dark' ? 'sun' : 'moon'} />
          </button>
        )}
        <button type="button" className="ent-pop-item" onClick={onSignOut}>
          <span>Sign out</span>
          <Icon name="signout" />
        </button>
      </div>
    </BarPopover>
  )
}

// ---------- global search ----------

const MODULE_LABEL = { orders: 'Orders', products: 'Products', customers: 'Customers' }

function GlobalSearch({ state, role }) {
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const input = useRef(null)
  const box = useRef(null)
  const results = useMemo(() => (open ? searchAll(state, role, text) : []), [state, role, text, open])

  // "/" anywhere but in a field jumps to the search
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target
      if (t?.closest?.('input, textarea, select, [contenteditable="true"]')) return
      e.preventDefault()
      input.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => box.current && !box.current.contains(e.target) && setOpen(false)
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const go = (r) => {
    navigate(routeOf(r.module, r.id))
    setOpen(false)
    setText('')
    input.current?.blur()
  }
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setAt((a) => Math.min(results.length - 1, a + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setAt((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter' && results[at]) {
      e.preventDefault()
      go(results[at])
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }
  const showing = open && text.trim().length >= 2
  return (
    <div className="ent-search" ref={box}>
      <Icon name="search" />
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label="Search orders, products and customers"
        aria-expanded={showing}
        aria-controls="ent-search-results"
        aria-autocomplete="list"
        aria-activedescendant={showing && results[at] ? `ent-sr-${at}` : undefined}
        placeholder="Search orders, products, customers"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setAt(0)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      <kbd className="ent-search-key" aria-hidden="true">
        /
      </kbd>
      {showing && (
        <ul id="ent-search-results" role="listbox" className="ent-search-results" aria-label="Search results">
          {results.length === 0 && (
            <li role="option" aria-selected="false" aria-disabled="true" className="ent-muted ent-search-none">
              No orders, products or customers match.
            </li>
          )}
          {results.map((r, i) => (
            <li key={`${r.module}-${r.id}`} id={`ent-sr-${i}`} role="option" aria-selected={i === at} className={i === at ? 'is-active' : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => go(r)} onMouseEnter={() => setAt(i)}>
              <span className="ent-search-kind">{MODULE_LABEL[r.module]}</span>
              <strong>{r.title}</strong>
              <span className="ent-muted">{r.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ---------- side navigation and breadcrumb ----------

function SideNav({ portal, session, current, navRef, onPick }) {
  const mods = modulesIn(portal, session.role)
  return (
    <nav ref={navRef} id="ent-nav" className="ent-nav" aria-label="Modules">
      {GROUPS.map((g) => {
        const items = mods.filter((m) => m.group === g.id)
        if (!items.length) return null
        return (
          <div key={g.id} className="ent-nav-group">
            <h2 className="ent-nav-head">{g.name}</h2>
            <ul>
              {items.map((m) => (
                <li key={m.id}>
                  <a className={`ent-nav-item${current === m.id ? ' is-active' : ''}`} href={`#${[PORTALS[portal].base, m.path].filter(Boolean).join('/')}`} aria-current={current === m.id ? 'page' : undefined} title={m.name} onClick={onPick}>
                    <Icon name={m.icon} size={18} />
                    <span>{m.name}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      {mods.length === 0 && <p className="ent-muted ent-nav-none">Your role has no apps here.</p>}
    </nav>
  )
}

function Breadcrumb({ info, module, path }) {
  if (!module || (module.id === 'home' && !path)) return <div className="ent-crumbs-space" />
  const parts = path ? path.split('/') : []
  const modHref = [info.base, module.path].filter(Boolean).join('/')
  const crumbs = [
    { label: info.name, href: info.base },
    ...(module.id === 'home' ? [] : [{ label: module.name, href: modHref }]),
    ...parts.map((p, i) => ({ label: decodeURIComponent(p), href: `${modHref}/${parts.slice(0, i + 1).join('/')}` })),
  ]
  return (
    <nav className="ent-crumbs" aria-label="Breadcrumb">
      <ol>
        {crumbs.map((c, i) => (
          <li key={c.href}>
            {i === crumbs.length - 1 ? (
              <span aria-current="page">{c.label}</span>
            ) : (
              <>
                <a href={`#${c.href}`}>{c.label}</a>
                <Icon name="chevron-right" size={12} />
              </>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}

// ---------- no access and not found ----------

function NoAccess({ session, portal, module }) {
  const own = PORTALS[roleOf(session.role)?.portal ?? 'ops']
  const what = canUsePortal(session, portal) ? `the ${module?.name ?? 'requested'} app` : PORTALS[portal].product
  return (
    <div className="ent-page ent-page-narrow">
      <EmptyState
        icon="lock"
        title="You don't have access"
        text={`Your role, ${session.role}, does not include ${what}. If you need it for your work, ask an operations administrator to change your role. Access is checked on every page, so a link or a bookmark does not open it either.`}
        action={
          <>
            <Button variant="primary" href={`#${own.base}`}>
              Go to {own.name}
            </Button>
            <Button href={`#/signin?next=${encodeURIComponent(`${PORTALS[portal].base}${module?.path ? `/${module.path}` : ''}`)}`}>Sign in as someone else</Button>
          </>
        }
      />
    </div>
  )
}

function NotFound({ base }) {
  return (
    <div className="ent-page ent-page-narrow">
      <EmptyState
        title="Page not found"
        text="There is no page at this address. It may have moved, or the link is incomplete."
        action={
          <Button variant="primary" href={`#${base}`}>
            Go to Home
          </Button>
        }
      />
    </div>
  )
}
