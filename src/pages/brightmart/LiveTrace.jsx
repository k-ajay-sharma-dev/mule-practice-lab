// The live trace of a Brightmart application, like the developer tools of a browser but for the business: a tab on the
// right edge opens a drawer that shows, newest first, each business action (an order placed, held, picked, a price
// changed) with the API hops it made, every system it reached (done, waiting, failed) and a link to the exact place in
// the Anypoint console or in Operations. Ctrl+. opens and closes it. On a phone it is a bottom sheet.
// LiveTrace({ app: 'shop' | 'phone' | 'ops' | 'partners' | 'handheld' }); the data is live-trace.js.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SHOP_ENV } from '../../lab/brightmart-shop.js'
import { saveConsoleNow, useOpenConsole } from '../anypoint/OpenConsole.jsx'
import { exchangeOf } from '../../lab/call-exchange.js'
import { layoutHops } from '../../lab/trace-layout.js'
import CallExchange from './CallExchange.jsx'
import { actions as readActions, matches } from './live-trace.js'
import './livetrace.css'

const PREFS_KEY = 'bm.livetrace'
const SAVE_KEY = 'pl.lab.anypoint2' // the key of the shared practice environment (OpenConsole.jsx)
const MIN_W = 300
const DEFAULT_W = 440
const KEEP = 150 // the actions the drawer reads
const APP_NAMES = { shop: 'Web shop', phone: 'Mobile app', ops: 'Operations', partners: 'Partner portal', handheld: 'Handheld', pos: 'Store till', mail: 'Webmail', driver: 'Driver app' }
const STATE_TEXT = { done: 'Done', wait: 'Waiting', failed: 'Failed' }

const readJson = (store, key, fallback) => {
  try {
    return JSON.parse(store?.getItem(key)) ?? fallback
  } catch {
    return fallback
  }
}
const writeJson = (store, key, value) => {
  try {
    store?.setItem(key, JSON.stringify(value))
  } catch {
    // storage blocked: the setting lasts for this visit
  }
}
const local = () => (typeof window === 'undefined' ? null : window.localStorage)
const session = () => (typeof window === 'undefined' ? null : window.sessionStorage)
// From DOCK_MIN wide the drawer docks on the right and the app keeps at least MIN_APP beside it; narrower, it is a
// bottom sheet (livetrace.css, @media (max-width: 1099.98px)): the apps' own layouts need more than what is left.
const DOCK_MIN = 1100
const MIN_APP = 760
const DOCK_QUERY = `(min-width: ${DOCK_MIN}px)`
const maxWidth = () => (typeof window === 'undefined' ? 900 : Math.max(MIN_W, window.innerWidth - MIN_APP))
const clampW = (w) => Math.min(maxWidth(), Math.max(MIN_W, Math.round(Number(w) || DEFAULT_W)))
const isWide = () => typeof window === 'undefined' || Boolean(window.matchMedia?.(DOCK_QUERY).matches)

// the window's width and whether the drawer docks, followed live: a resize and a change of the dock query (an
// emulated viewport may change the query without a resize event) both update them, both ways, open or closed
function useDockMode() {
  const read = () => ({ w: typeof window === 'undefined' ? 0 : window.innerWidth, wide: isWide() })
  const [mode, setMode] = useState(read)
  useEffect(() => {
    const on = () => setMode((m) => {
      const next = read()
      return next.w === m.w && next.wide === m.wide ? m : next
    })
    const mql = window.matchMedia?.(DOCK_QUERY)
    window.addEventListener('resize', on)
    window.visualViewport?.addEventListener('resize', on)
    mql?.addEventListener?.('change', on)
    on()
    return () => {
      window.removeEventListener('resize', on)
      window.visualViewport?.removeEventListener('resize', on)
      mql?.removeEventListener?.('change', on)
    }
  }, [])
  return mode
}

// the ids of the actions this tab made, kept for the visit of the tab
function useMine(app) {
  const key = `bm.livetrace.mine.${app}`
  const [mine, setMine] = useState(() => new Set(readJson(session(), key, [])))
  const add = useCallback(
    (ids) => {
      if (!ids.length) return
      setMine((prev) => {
        const next = new Set([...prev, ...ids])
        writeJson(session(), key, [...next].slice(-300))
        return next
      })
    },
    [key],
  )
  return [mine, add]
}

export default function LiveTrace({ app = 'shop' }) {
  const [state, setState] = useOpenConsole()
  const [prefs, setPrefs] = useState(() => ({ open: false, width: DEFAULT_W, scope: 'all', ...readJson(local(), PREFS_KEY, {}) }))
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('all')
  const [paused, setPaused] = useState(null) // the list as it was when paused
  const [cleared, setCleared] = useState(() => new Set())
  const [expanded, setExpanded] = useState(() => new Set())
  const [mine, addMine] = useMine(app)
  const [otherTab, setOtherTab] = useState(() => new Set())
  const [lastSeen, setLastSeen] = useState(null)
  const known = useRef(null)
  const fromTab = useRef(false)
  const { open, width, scope } = prefs
  const setPref = useCallback((patch) => {
    setPrefs((p) => {
      const next = { ...p, ...patch }
      writeJson(local(), PREFS_KEY, next)
      return next
    })
  }, [])
  const toggle = useCallback(
    () =>
      setPrefs((p) => {
        const next = { ...p, open: !p.open }
        writeJson(local(), PREFS_KEY, next)
        return next
      }),
    [],
  )

  const live = useMemo(() => readActions(state, { limit: KEEP }), [state])

  // a change that came from another tab arrives as a storage event before the state renders
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === SAVE_KEY) fromTab.current = true
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  // the actions that are new since the last look: made in this tab, or in another one
  useEffect(() => {
    const ids = live.map((a) => a.id)
    if (known.current === null) {
      known.current = new Set(ids)
      setLastSeen((t) => t ?? live[0]?.t ?? 0)
      return
    }
    const fresh = ids.filter((id) => !known.current.has(id))
    for (const id of fresh) known.current.add(id)
    if (fromTab.current) setOtherTab((prev) => (fresh.length ? new Set([...prev, ...fresh]) : prev))
    else addMine(fresh.filter((id) => !live.find((a) => a.id === id)?.traffic))
    fromTab.current = false
  }, [live, addMine])

  // Ctrl+. (Cmd+. on a Mac) opens and closes the drawer; Esc in the drawer closes it
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '.') {
        e.preventDefault()
        toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle])
  // while it is open on a wide screen, the page makes room for it beside the app; on a narrower one the page keeps a
  // strip free at its foot for the folded sheet, open or not, so the folded bar covers nothing
  const { w: winW, wide } = useDockMode()
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const root = document.documentElement
    root.classList.toggle('lt-docked', open && wide)
    root.classList.toggle('lt-sheet', !wide)
    if (open && wide) root.style.setProperty('--lt-w', `${clampW(width)}px`)
    else root.style.removeProperty('--lt-w')
    return () => {
      root.classList.remove('lt-docked', 'lt-sheet')
      root.style.removeProperty('--lt-w')
    }
  }, [open, width, wide, winW])
  // what was seen while the drawer was open does not count as new
  useEffect(() => {
    if (open && live[0]) setLastSeen(live[0].t)
  }, [open, live])

  const originOf = (a) => (a.traffic ? 'traffic' : mine.has(a.id) ? 'tab' : a.app && a.app === app ? 'app' : otherTab.has(a.id) ? 'other' : 'elsewhere')
  const scoped = (paused ?? live).filter((a) => !cleared.has(a.id) && (scope === 'all' || ['tab', 'app'].includes(originOf(a))) && matches(a, query))
  const KINDS = {
    all: () => true,
    failed: (a) => a.status === 'failed',
    wait: (a) => a.status === 'wait',
    call: (a) => a.kind === 'call',
    event: (a) => a.kind === 'event' || a.kind === 'stage',
  }
  const count = (k) => scoped.filter(KINDS[k]).length
  const shown = scoped.filter(KINDS[kind] ?? KINDS.all)
  const waiting = paused ? live.filter((a) => !paused.some((p) => p.id === a.id)).length : 0
  const unseen = open ? [] : live.filter((a) => lastSeen !== null && a.t > lastSeen && !cleared.has(a.id))
  const unseenFailed = unseen.some((a) => a.status === 'failed')

  // a link into the console: the Brightmart apps run on Sandbox, so the console opens on that environment
  const toLab = () => {
    setState((s) => (s.env === SHOP_ENV ? s : { ...s, env: SHOP_ENV }))
    saveConsoleNow()
  }
  const flip = (id) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  // the drag handle on the left edge sets the width
  const startResize = (e) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = clampW(width)
    const move = (ev) => setPrefs((p) => ({ ...p, width: clampW(startW + (startX - ev.clientX)) }))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setPrefs((p) => {
        writeJson(local(), PREFS_KEY, p)
        return p
      })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const resizeKey = (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      setPref({ width: clampW(width + (e.key === 'ArrowLeft' ? 24 : -24)) })
    }
  }

  if (!open)
    return (
      <button type="button" className={`lt-tab${unseenFailed ? ' is-failed' : ''}`} onClick={() => setPref({ open: true })} title="Live trace: what each action does behind the screen (Ctrl+.)" aria-label={`Open the live trace${unseen.length ? `, ${unseen.length} new` : ''}`}>
        <span className="lt-tab-dot" aria-hidden="true" />
        <span className="lt-tab-text">Live trace</span>
        {unseen.length > 0 && <span className="lt-tab-count">{unseen.length > 99 ? '99+' : unseen.length}</span>}
      </button>
    )

  return (
    <aside
      className="lt-drawer"
      style={{ '--lt-drawer-w': `${clampW(width)}px` }}
      aria-label="Live trace"
      // the keys typed here are the drawer's: the handheld and the shop listen to the page for their own shortcuts
      onKeyDown={(e) => {
        if (e.key === 'Escape') setPref({ open: false })
        if (!((e.ctrlKey || e.metaKey) && e.key === '.')) e.stopPropagation()
      }}
    >
      <div className="lt-resize" role="separator" aria-orientation="vertical" aria-label="Resize the live trace" aria-valuenow={clampW(width)} aria-valuemin={MIN_W} aria-valuemax={maxWidth()} tabIndex={0} onPointerDown={startResize} onKeyDown={resizeKey} />
      <header className="lt-head">
        <div className="lt-title">
          <span className={`lt-rec${paused ? ' is-paused' : ''}`} aria-hidden="true" />
          <b>Live trace</b>
          <span className="lt-sub">{APP_NAMES[app] ?? app} · Sandbox</span>
          <button type="button" className="lt-icon" onClick={() => setPref({ open: false })} title="Close (Esc, Ctrl+.)" aria-label="Close the live trace">
            ×
          </button>
        </div>
        <p className="lt-lede">Open an action to see its API calls, then a call to see what went in and what came back.</p>
        <div className="lt-chips" role="group" aria-label="Show only">
          {[['all', 'All'], ['failed', 'Problems'], ['wait', 'Waiting'], ['call', 'Calls'], ['event', 'Events']].map(([k, label]) => (
            <button key={k} type="button" className={`lt-chip${k === 'failed' ? ' is-bad' : k === 'wait' ? ' is-wait' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {label}
              <span className="lt-chip-n">{count(k)}</span>
            </button>
          ))}
        </div>
        <div className="lt-tools">
          <div className="lt-seg" role="group" aria-label="Show">
            <button type="button" aria-pressed={scope === 'app'} onClick={() => setPref({ scope: 'app' })}>
              This app
            </button>
            <button type="button" aria-pressed={scope === 'all'} onClick={() => setPref({ scope: 'all' })}>
              Everything
            </button>
          </div>
          <button type="button" className="lt-btn" aria-pressed={Boolean(paused)} onClick={() => setPaused(paused ? null : live)} title={paused ? 'Show the live list again' : 'Hold the list as it is while you read'}>
            {paused ? `Resume${waiting ? ` (${waiting} new)` : ''}` : 'Pause'}
          </button>
          <button type="button" className="lt-btn" onClick={() => setExpanded(expanded.size ? new Set() : new Set(shown.map((a) => a.id)))} title={expanded.size ? 'Fold every action' : 'Open every action'}>
            {expanded.size ? 'Fold all' : 'Open all'}
          </button>
          <button type="button" className="lt-btn" onClick={() => setCleared(new Set([...cleared, ...live.map((a) => a.id)]))} title="Clear the view (nothing is deleted)">
            Clear
          </button>
        </div>
        <input type="search" className="lt-search" placeholder="Search order, correlation ID, app, system" aria-label="Search the live trace" value={query} onChange={(e) => setQuery(e.target.value)} />
      </header>
      <ol className="lt-list" aria-live={paused ? 'off' : 'polite'} aria-relevant="additions">
        {shown.map((a) => (
          <Action key={a.id} a={a} origin={originOf(a)} open={expanded.has(a.id)} onFlip={() => flip(a.id)} isNew={lastSeen !== null && a.t > lastSeen} toLab={toLab} />
        ))}
        {!shown.length && (
          <li className="lt-empty">
            {query ? `Nothing matches "${query}".` : scope === 'app' ? `Nothing done in the ${APP_NAMES[app] ?? app} yet. Do something here, or show everything.` : 'Nothing happened yet. Do something in the app: each action shows here with every API and system it reached.'}
          </li>
        )}
      </ol>
      <footer className="lt-foot">
        <span>
          {shown.length} of {live.length} actions{paused ? ', paused' : ''}{kind !== 'all' ? ' · filtered' : ''}
        </span>
        <span className="lt-keys">
          <kbd>Ctrl</kbd>+<kbd>.</kbd>
        </span>
      </footer>
    </aside>
  )
}

const ORIGIN_TEXT = { tab: 'This tab', app: 'This app', other: 'Other tab', traffic: 'Background', elsewhere: null }
function Origin({ a, origin }) {
  const app = a.app ? APP_NAMES[a.app] : a.kind === 'event' ? 'Back office' : null
  const text = ORIGIN_TEXT[origin] ?? app ?? 'Earlier'
  return <span className={`lt-origin lt-origin-${origin}`}>{origin === 'other' && app ? `${app}, other tab` : text}</span>
}

function Link({ href, children, toLab, button }) {
  if (!href) return null
  const lab = href.startsWith('#/platform-lab')
  return (
    <a className={`lt-link${button ? ' lt-link-btn' : ''}`} href={href} target={lab ? 'brightmart-lab' : 'brightmart-ops'} rel="noopener" onClick={lab ? toLab : undefined}>
      {children}
      <span aria-hidden="true"> ↗</span>
    </a>
  )
}

// the two halves of what an action did: [made after the answer?, heading, what it is]
const HOP_PARTS = [
  [false, 'API calls', 'In the order they were made. The bar shows when each call ran and how long it took.'],
  [true, 'Afterwards', 'Events and listeners that reacted by themselves, side by side.'],
]
const STATUS_ICON = { done: '✓', wait: '◔', failed: '!' }
const METHOD_CLASS = (m) => (/^(GET|POST|PUT|PATCH|DELETE)$/.test(m) ? `lt-m lt-m-${m.toLowerCase()}` : 'lt-m')

function CopyId({ id }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className="lt-copy"
      title="Copy the correlation ID: search for it in the logs"
      onClick={() => {
        navigator.clipboard?.writeText(id).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 1400)
        })
      }}
    >
      <code>{id}</code>
      <span>{done ? 'Copied' : 'Copy'}</span>
    </button>
  )
}

// one action, folded to its title or opened on its calls, systems and log lines
export function Action({ a, origin, open, onFlip, isNew, toLab }) {
  const counts = { done: 0, wait: 0, failed: 0 }
  for (const s of a.systems) counts[s.state] += 1
  const [shownHop, setShownHop] = useState(null) // the call whose request and response are open
  const first = a.kind === 'call' && a.res
  const ok = first && a.res.status >= 200 && a.res.status < 400
  return (
    <li className={`lt-action lt-${a.status}${isNew ? ' is-new' : ''}`}>
      <button type="button" className="lt-row" aria-expanded={open} onClick={onFlip}>
        <span className={`lt-state lt-state-${a.status}`} title={STATE_TEXT[a.status]} aria-label={STATE_TEXT[a.status]}>
          {STATUS_ICON[a.status]}
        </span>
        <span className="lt-row-main">
          <span className="lt-row-title">{a.title}</span>
          <span className="lt-row-meta">
            <span className="lt-time">{a.when.slice(11)}</span>
            <Origin a={a} origin={origin} />
            {first && (
              <span className={`lt-result ${ok ? 'is-ok' : 'is-bad'}`}>
                {a.req?.m} {a.res.status || '—'}
                {a.res.ms ? ` · ${a.res.ms} ms` : ''}
              </span>
            )}
            {a.hops.length > 0 && <span>{a.hops.length} calls</span>}
            {a.systems.length > 0 && (
              <span>
                {a.systems.length} systems
                {counts.wait > 0 && <em className="lt-n-wait"> {counts.wait} waiting</em>}
                {counts.failed > 0 && <em className="lt-n-failed"> {counts.failed} failed</em>}
              </span>
            )}
          </span>
        </span>
        <span className="lt-chev" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div className="lt-body">
          <p className="lt-detail">{a.detail}</p>
          {(a.cids[0] || a.links.length > 0) && (
            <div className="lt-actions-row">
              {a.cids[0] && (
                <span className="lt-cid">
                  Correlation ID <CopyId id={a.cids[0]} />
                </span>
              )}
              {a.links.map((l) => (
                <Link key={l.href} href={l.href} toLab={toLab} button>
                  {l.label}
                </Link>
              ))}
            </div>
          )}
          {HOP_PARTS.map(([after, title, hint]) => {
            const hops = a.hops.filter((h) => Boolean(h.after) === after)
            const bars = layoutHops(hops)
            return (
              hops.length > 0 && (
                <section key={title} className="lt-part">
                  <h4>
                    {title}
                    <span>{hops.length}</span>
                  </h4>
                  <p className="lt-hint">{hint}</p>
                  <ul className="lt-hops">
                    {hops.map((h, i) => {
                      const http = /^(GET|POST|PUT|PATCH|DELETE)$/.test(h.m) && !h.label
                      const key = `${title}${i}`
                      const isOpen = http && shownHop === key
                      // the call that made this one: the nearest call above it that is one level up
                      const caller = h.depth > 0 ? hops.slice(0, i).reverse().find((x) => x.depth === h.depth - 1)?.app : null
                      const data = http ? exchangeOf(h, { cid: h.cid, caller, isFirst: !after && i === 0, rootReq: a.req, rootRes: a.res }) : null
                      const bar = bars[i]
                      const name = h.label ?? h.app
                      const body = (
                        <>
                          <span className={`lt-layer lt-layer-${String(h.layer ?? 'other').toLowerCase()}`} title={h.layer ?? undefined}>
                            {h.layer ? h.layer[0] : '·'}
                          </span>
                          <span className="lt-call-name">
                            <b>{name}</b>
                            <span className="lt-call-path">
                              {h.m && <i className={METHOD_CLASS(h.m)}>{h.m}</i>} {h.p}
                            </span>
                          </span>
                          <span className="lt-call-end">
                            {h.code ? <span className={`lt-code${h.state === 'failed' ? ' is-bad' : ''}`}>{h.code}</span> : null}
                            {h.ms !== null && h.ms !== undefined && <span className="lt-ms">{h.ms} ms</span>}
                            {h.state !== 'done' && !h.code && <span className={`lt-pill lt-pill-${h.state}`}>{STATE_TEXT[h.state]}</span>}
                          </span>
                          {bar && (
                            <span className="lt-track" aria-hidden="true">
                              <i className={`lt-bar lt-bar-${h.state}`} style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />
                            </span>
                          )}
                        </>
                      )
                      return (
                        <li key={i} className={`lt-hop lt-${h.state}${isOpen ? ' is-open' : ''}`} style={{ '--lt-depth': h.depth }}>
                          {http ? (
                            <button type="button" className="lt-call" aria-expanded={isOpen} title={`${data.summary}\nClick to see the request and the response`} onClick={() => setShownHop(isOpen ? null : key)}>
                              {body}
                            </button>
                          ) : (
                            <div className="lt-call lt-call-plain">{body}</div>
                          )}
                          {h.error && <span className="lt-error">{h.error}</span>}
                          {isOpen && <CallExchange data={data} />}
                          {h.href && (
                            <span className="lt-call-links">
                              <Link href={h.href} toLab={toLab}>
                                {h.label ? `Logs of ${h.app}` : 'Logs'}
                              </Link>
                            </span>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )
            )
          })}
          {a.systems.length > 0 && (
            <section className="lt-part">
              <h4>
                Systems reached
                <span>{a.systems.length}</span>
              </h4>
              <ul className="lt-systems">
                {a.systems.map((s, i) => (
                  <li key={i} className={`lt-sys lt-${s.state}`}>
                    <span className={`lt-pill lt-pill-${s.state}`}>{STATE_TEXT[s.state]}</span>
                    <span className="lt-sys-main">
                      <b>{s.name}</b>
                      <span className="lt-sys-what">{s.what}</span>
                      {s.error && <span className="lt-error">{s.error}</span>}
                    </span>
                    <Link href={s.href} toLab={toLab}>
                      {s.link ?? 'Open'}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {a.logs.length > 0 && (
            <details className="lt-logs">
              <summary>Log lines ({a.logs.length})</summary>
              <ul>
                {a.logs.map((l, i) => (
                  <li key={i} className={`lt-log lt-log-${String(l.level).toLowerCase()}`}>
                    <span className="lt-time">{l.when.slice(11)}</span> <Link href={l.href} toLab={toLab}>{l.app}</Link> <span className="lt-level">{l.level}</span> {l.text}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </li>
  )
}
