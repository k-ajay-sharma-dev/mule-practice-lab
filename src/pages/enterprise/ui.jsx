/*
 * Brightmart enterprise UI kit. Modules of Operations and the Partner portal are built with ONLY these components and
 * the classes they set; styles are in enterprise.css (tokens --e-*, light and dark, 8px grid). No other CSS is needed.
 *
 * FLOORPLANS
 *  ListReport  { id, title, subtitle?, actions?, rows, columns, rowKey?, filters?, searchText?, searchPlaceholder?,
 *                variants?, initialVariant?, onRowClick?, rowActions?, bulkActions?, selectable?, pageSize?, emptyText?,
 *                headerContent? }
 *              A page with title, saved views (variants), a filter bar and a DataTable. id keys the saved views in
 *              localStorage (bm.views.<id>). variants: [{ id, name, filters?: { key: value }, search?, sort?: { key, dir },
 *              hidden?: [columnKey] }]; a 'standard' view (no filters) is always first. initialVariant: a variant id to start
 *              with (pass query.get('view'), the home page links queues as ?view=<id>). The user can save the current
 *              filters, search, sort and columns as a view of their own and delete it.
 *  ObjectPage  { title, subtitle?, status?: [{ label, tone }] | node, facts?: [{ label, value }], kpis?: [{ label, value,
 *                unit?, tone?, hint? }], actions?, sections: [{ id, title, content, count?, actions? }], footer?, children? }
 *              Dynamic header (compact bar when scrolled), anchor navigation of the sections, sticky footer for the
 *              actions of an edit (footer: node, e.g. <Button variant="primary">Save</Button>).
 *  Page        { title, subtitle?, status?, actions?, children, width?: 'full'|'narrow' }   plain page with a header
 *
 * BUILDING BLOCKS
 *  DataTable   { columns, rows, rowKey?: string | row => key (default 'id'), onRowClick?, rowActions?, selectable?,
 *                bulkActions?, pageSize? (25, 0 = no paging), sort?, onSortChange?, initialSort?, hidden?,
 *                onHiddenChange?, columnChooser? (true), emptyText?, caption?, title?, toolbar? }
 *              columns: [{ key, label, render?: row => node, sortValue?: row => value, align?: 'start'|'end'|'center',
 *                width?, sortable? (true), hidden? (hidden by default, choosable), mono?, nowrap? }]
 *              rowActions: row => [{ label, onClick, tone?: 'danger', disabled? }] (2 or fewer inline, more in a menu)
 *              bulkActions: [{ label, onClick: selectedRows => void, tone?, disabled?: rows => bool }] (implies selectable)
 *              sort: { key, dir: 'asc'|'desc' }. Rows are keyboard focusable when onRowClick is set (Enter opens).
 *  FilterBar   { filters, values, onChange(values), search?, onSearch?, searchPlaceholder?, onReset?, children? }
 *              filters: [{ key, label, type: 'select'|'text'|'toggle', options?: [string | { value, label }],
 *                get?: row => value, test?: (row, value) => bool }]. Use applyFilters(rows, filters, values, search,
 *                searchText) to filter rows with the same rules ListReport uses.
 *  Section     { id?, title?, description?, actions?, children, flush? }
 *  KeyFacts    { items: [{ label, value }], columns? (4) }
 *  Kpi         { label, value, unit?, tone?: 'neutral'|'info'|'success'|'warning'|'danger', hint?, href?, onClick? }
 *  KpiGroup    { children }   a row of Kpi tiles
 *  StatusBadge { tone?: 'neutral'|'info'|'success'|'warning'|'danger'|'accent', children }
 *              statusTone(status) -> tone for the usual statuses (CONFIRMED, PICKING, DELIVERED, AUTHORISED, Running ...)
 *  Timeline    { items: [{ id, kind: 'note'|'event', title, text?, author?, when?, tone? }], onAddNote?: text => void,
 *                noteLabel?, emptyText? }   newest first as given; filter All / Notes / System events; note composer
 *  Toolbar     { children, end?, label? }   a row of controls; end is pushed to the right
 *  Button      { variant?: 'primary'|'secondary'|'ghost'|'danger'|'link', size?: 'sm'|'md', icon?, href?, target?,
 *                ...button props }   type="button" by default; with href it renders a link
 *  Menu        { label, items: [{ label, onClick, tone?, disabled? }], icon?, variant?, size?, align? }   dropdown menu
 *  Dialog      { open, title, onClose, children, footer?, size?: 'sm'|'md'|'lg' }   modal, Escape closes
 *  useConfirm  () => confirm({ title, message?, confirmLabel?, cancelLabel?, tone?: 'danger', input?: { label,
 *                options?, placeholder?, required?, initial? } }) => Promise<boolean>, or with input Promise<string|null>
 *  FormField   { label, hint?, error?, required?, children }   wires the label to the one input inside
 *  TextInput, NumberInput, TextArea, Select { options: [string | { value, label }], placeholder? }, Checkbox { label }
 *              thin wrappers of the native elements: native props, onChange gets the event
 *  useToast    () => toast(message, tone?: 'info'|'success'|'warning'|'error')
 *  EmptyState  { title, text?, action?, icon? }
 *  Tabs        { tabs: [{ id, label, count? }], value, onChange(id), label? }   arrow keys move between tabs
 *  Pagination  { page, pageCount, onPage, total?, pageSize?, onPageSize?, pageSizes? }
 *  Icon        { name, size? (16), label? }   names: see ICONS
 *  EnterpriseProvider { children }   toasts and confirm dialogs; the shell already wraps every module in it
 *  formatDateTime(iso | ms) -> '2026-12-10 14:05'
 */
import { Children, cloneElement, createContext, isValidElement, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react'

// ---------- icons ----------

export const ICONS = {
  home: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-5h4v5',
  orders: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h4',
  customers: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6',
  payments: 'M3 6h18v12H3zM3 10h18M7 15h4',
  carts: 'M3 4h2l2 11h11l2-8H6M9 20a1 1 0 100-2 1 1 0 000 2zM17 20a1 1 0 100-2 1 1 0 000 2z',
  warehouse: 'M3 21V9l9-5 9 5v12M7 21v-8h10v8M7 17h10',
  inventory: 'M4 7l8-4 8 4-8 4-8-4zM4 12l8 4 8-4M4 17l8 4 8-4',
  shipments: 'M2 6h12v10H2zM14 10h4l3 3v3h-7M6 19a2 2 0 100-4 2 2 0 000 4zM17 19a2 2 0 100-4 2 2 0 000 4z',
  products: 'M20 12l-8 8-9-9V3h8zM7.5 7.5h.01',
  pricing: 'M12 3v18M16 7h-6a3 3 0 000 6h4a3 3 0 010 6H7',
  planning: 'M4 4v16h16M8 16v-5M12 16V8M16 16v-8',
  store: 'M4 9l1-5h14l1 5M4 9h16v11H4zM9 20v-6h6v6',
  integrations: 'M8 3v5M16 3v5M6 8h12v4a6 6 0 01-12 0zM12 18v3',
  monitoring: 'M3 12h4l3-7 4 14 3-7h4',
  cases: 'M4 5h16v11H8l-4 4zM8 9h8M8 12h5',
  invoices: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3',
  administration: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19 12h2M3 12h2M12 3v2M12 19v2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4',
  wholesale: 'M3 7h18v13H3zM8 7V4h8v3M3 12h18',
  supply: 'M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8',
  handheld: 'M7 2h10v20H7zM10 18h4M9 6h6v6H9z',
  shop: 'M5 7h14l-1 13H6zM9 7a3 3 0 016 0',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM21 21l-5-5',
  bell: 'M6 16v-5a6 6 0 0112 0v5l2 2H4zM10 21h4',
  help: 'M12 22a10 10 0 100-20 10 10 0 000 20zM9.5 9a2.5 2.5 0 114 2c-1 .7-1.5 1.2-1.5 2.5M12 17h.01',
  apps: 'M4 4h4v4H4zM10 4h4v4h-4zM16 4h4v4h-4zM4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4zM4 16h4v4H4zM10 16h4v4h-4zM16 16h4v4h-4z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6',
  'chevron-down': 'M6 9l6 6 6-6',
  'chevron-up': 'M6 15l6-6 6 6',
  'chevron-right': 'M9 6l6 6-6 6',
  'chevron-left': 'M15 6l-6 6 6 6',
  'chevrons-left': 'M11 6l-6 6 6 6M18 6l-6 6 6 6',
  'chevrons-right': 'M6 6l6 6-6 6M13 6l6 6-6 6',
  close: 'M6 6l12 12M18 6L6 18',
  sort: 'M8 9l4-4 4 4M8 15l4 4 4-4',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  columns: 'M4 4h16v16H4zM10 4v16M16 4v16',
  check: 'M5 12l5 5 9-10',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  plus: 'M12 5v14M5 12h14',
  filter: 'M4 5h16l-6 8v6l-4-2v-4z',
  lock: 'M6 11h12v10H6zM8 11V7a4 4 0 018 0v4',
  info: 'M12 22a10 10 0 100-20 10 10 0 000 20zM12 11v6M12 7h.01',
  warning: 'M12 3l10 18H2zM12 10v5M12 18h.01',
  note: 'M5 4h14v12l-4 4H5zM15 20v-4h4',
  event: 'M12 22a10 10 0 100-20 10 10 0 000 20zM12 7v5l3 3',
  signout: 'M15 4h5v16h-5M10 8l-4 4 4 4M6 12h11',
  moon: 'M20 14a8 8 0 01-10-10 8 8 0 1010 10z',
  sun: 'M12 16a4 4 0 100-8 4 4 0 000 8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5',
}

export function Icon({ name, size = 16, label }) {
  const d = ICONS[name] ?? ICONS.info
  return (
    <svg className="ent-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 3 : 1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden={label ? undefined : true} role={label ? 'img' : undefined} aria-label={label}>
      <path d={d} />
    </svg>
  )
}

// ---------- formatting ----------

export function formatDateTime(value) {
  if (value === null || value === undefined || value === '') return '-'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const cx = (...names) => names.filter(Boolean).join(' ')
const optionsOf = (options = []) => options.map((o) => (typeof o === 'object' && o !== null ? { value: String(o.value), label: o.label ?? String(o.value) } : { value: String(o), label: String(o) }))

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}
function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // storage blocked: the choice lasts for this visit
  }
}

// value/onChange controlled when given, otherwise kept here
function useControlled(value, onChange, initial) {
  const [own, setOwn] = useState(initial)
  const controlled = value !== undefined
  const set = useCallback(
    (next) => {
      if (!controlled) setOwn(next)
      onChange?.(next)
    },
    [controlled, onChange],
  )
  return [controlled ? value : own, set]
}

// closes a popup on Escape and on a click outside it
function useDismiss(open, close, ref) {
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') close(true)
    }
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) close(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [open, close, ref])
}

// ---------- buttons, badges, toolbars ----------

export function Button({ variant = 'secondary', size = 'md', icon, href, target, children, className, type = 'button', ...rest }) {
  const cls = cx('ent-btn', `ent-btn-${variant}`, size === 'sm' && 'ent-btn-sm', !children && 'ent-btn-icon', className)
  const inner = (
    <>
      {icon && <Icon name={icon} size={size === 'sm' ? 14 : 16} />}
      {children && <span>{children}</span>}
    </>
  )
  if (href)
    return (
      <a className={cls} href={href} target={target} rel={target ? 'noopener' : undefined} {...rest}>
        {inner}
      </a>
    )
  return (
    <button className={cls} type={type} {...rest}>
      {inner}
    </button>
  )
}

const TONES = {
  success: ['DELIVERED', 'CAPTURED', 'RUNNING', 'OK', 'ACTIVE', 'SUCCESS', 'PUBLISHED', 'RECEIVED', 'COMPLETED', 'APPROVED', 'IN STOCK'],
  info: ['CONFIRMED', 'PICKING', 'IN_TRANSIT', 'IN TRANSIT', 'AUTHORISED', 'OPEN', 'NEW', 'PACKED', 'SUBMITTED', 'IN NETWORK', 'OUT FOR DELIVERY', 'LABEL CREATED'],
  accent: ['READY', 'READY_FOR_PICKUP', 'DRAFT'],
  warning: ['ON HOLD', 'HOLD', 'LOW', 'PARTLY CAPTURED', 'PARTLY REFUNDED', 'STARTING', 'PENDING', 'REFUND PENDING','ATTEMPT FAILED', 'FROZEN'],
  danger: ['FAILED', 'OUT', 'OUT OF STOCK', 'ERROR', 'STOPPED', 'DECLINED', 'REJECTED', 'NOT DEPLOYED', 'FAILED: WRONG PASSWORD', 'FAILED: UNKNOWN USER'],
}
// The tone of a status word the engine uses. Unknown words are neutral.
export function statusTone(status) {
  const s = String(status ?? '').toUpperCase()
  for (const [tone, words] of Object.entries(TONES)) if (words.includes(s)) return tone
  if (s.startsWith('FAILED')) return 'danger'
  return 'neutral'
}

export function StatusBadge({ tone, children }) {
  return <span className={cx('ent-badge', `ent-tone-${tone ?? statusTone(children)}`)}>{children}</span>
}

export function Toolbar({ children, end, label }) {
  return (
    <div className="ent-toolbar" aria-label={label}>
      <div className="ent-toolbar-start">{children}</div>
      {end && <div className="ent-toolbar-end">{end}</div>}
    </div>
  )
}

// ---------- popovers and menus ----------

function Popover({ label, icon, variant = 'secondary', size = 'md', align = 'end', title, children, panelClass }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const button = useRef(null)
  const id = useId()
  const close = useCallback((refocus) => {
    setOpen(false)
    if (refocus) button.current?.focus()
  }, [])
  useDismiss(open, close, ref)
  return (
    <div className="ent-pop" ref={ref}>
      <button ref={button} type="button" className={cx('ent-btn', `ent-btn-${variant}`, size === 'sm' && 'ent-btn-sm', !label && 'ent-btn-icon')} aria-expanded={open} aria-controls={id} aria-haspopup="true" title={title} aria-label={label ? undefined : title} onClick={() => setOpen((o) => !o)}>
        {icon && <Icon name={icon} size={size === 'sm' ? 14 : 16} />}
        {label && <span>{label}</span>}
        {label && <Icon name="chevron-down" size={14} />}
      </button>
      {open && (
        <div id={id} className={cx('ent-pop-panel', `ent-pop-${align}`, panelClass)}>
          {typeof children === 'function' ? children(close) : children}
        </div>
      )}
    </div>
  )
}

export function Menu({ label, items, icon, variant = 'secondary', size = 'md', align = 'end', title }) {
  const onKeyDown = (e) => {
    const list = [...e.currentTarget.querySelectorAll('[role="menuitem"]:not([disabled])')]
    const at = list.indexOf(document.activeElement)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = e.key === 'ArrowDown' ? (at + 1) % list.length : (at - 1 + list.length) % list.length
      list[next]?.focus()
    }
  }
  return (
    <Popover label={label} icon={icon} variant={variant} size={size} align={align} title={title ?? label}>
      {(close) => (
        <div role="menu" className="ent-menu" onKeyDown={onKeyDown}>
          {items.map((item, i) => (
            <button
              key={`${i}-${item.label}`}
              type="button"
              role="menuitem"
              className={cx('ent-menu-item', item.tone === 'danger' && 'ent-danger-text')}
              disabled={item.disabled}
              autoFocus={i === 0}
              onClick={() => {
                close(true)
                item.onClick?.()
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </Popover>
  )
}

// ---------- pages ----------

// the browser tab title is set by the shell (Shell.jsx) from the current module and record

function Statuses({ status }) {
  if (!status) return null
  if (Array.isArray(status))
    return status.map((s) => (
      <StatusBadge key={s.label} tone={s.tone}>
        {s.label}
      </StatusBadge>
    ))
  return status
}

export function Page({ title, subtitle, status, actions, children, width }) {
  return (
    <div className={cx('ent-page', width && `ent-page-${width}`)}>
      <header className="ent-page-head">
        <div className="ent-page-title">
          <h1>{title}</h1>
          <Statuses status={status} />
        </div>
        {actions && <div className="ent-actions">{actions}</div>}
        {subtitle && <p className="ent-page-sub">{subtitle}</p>}
      </header>
      {children}
    </div>
  )
}

export function Section({ id, title, description, actions, children, flush }) {
  return (
    <section id={id} className={cx('ent-section', flush && 'ent-section-flush')} aria-labelledby={title && id ? `${id}-title` : undefined}>
      {(title || actions) && (
        <div className="ent-section-head">
          {title && <h2 id={id ? `${id}-title` : undefined}>{title}</h2>}
          {actions && <div className="ent-actions">{actions}</div>}
          {description && <p className="ent-muted">{description}</p>}
        </div>
      )}
      <div className="ent-section-body">{children}</div>
    </section>
  )
}

export function KeyFacts({ items, columns = 4 }) {
  return (
    <dl className="ent-facts" style={{ '--ent-cols': columns }}>
      {items
        .filter((x) => x)
        .map((x) => (
          <div key={x.label} className="ent-fact">
            <dt>{x.label}</dt>
            <dd>{x.value === null || x.value === undefined || x.value === '' ? '-' : x.value}</dd>
          </div>
        ))}
    </dl>
  )
}

export function Kpi({ label, value, unit, tone = 'neutral', hint, href, onClick }) {
  const body = (
    <>
      <span className="ent-kpi-label">{label}</span>
      <span className="ent-kpi-value">
        {value ?? '-'}
        {unit && <small>{unit}</small>}
      </span>
      {hint && <span className="ent-kpi-hint">{hint}</span>}
    </>
  )
  const cls = cx('ent-kpi', `ent-kpi-${tone}`, (href || onClick) && 'ent-kpi-link')
  if (href)
    return (
      <a className={cls} href={href}>
        {body}
      </a>
    )
  if (onClick)
    return (
      <button type="button" className={cls} onClick={onClick}>
        {body}
      </button>
    )
  return <div className={cls}>{body}</div>
}

export const KpiGroup = ({ children }) => <div className="ent-kpis">{children}</div>

export function ObjectPage({ title, subtitle, status, facts, kpis, actions, sections = [], footer, children }) {
  const headRef = useRef(null)
  const [compact, setCompact] = useState(false)
  const [active, setActive] = useState(sections[0]?.id)
  const base = useId().replace(/:/g, '')
  const sid = (id) => `${base}-${id}`

  // the compact title bar shows once the header has scrolled away
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !headRef.current) return undefined
    const io = new IntersectionObserver(([e]) => setCompact(!e.isIntersecting), { rootMargin: '-56px 0px 0px 0px' })
    io.observe(headRef.current)
    return () => io.disconnect()
  }, [])
  // the anchor of the section in view is marked
  const ids = sections.map((s) => s.id).join('|')
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined
    const io = new IntersectionObserver(
      (entries) => {
        const seen = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (seen) setActive(seen.target.dataset.section)
      },
      { rootMargin: '-120px 0px -60% 0px' },
    )
    for (const id of ids.split('|')) {
      const el = document.getElementById(`${base}-${id}`)
      if (el) io.observe(el)
    }
    return () => io.disconnect()
  }, [ids, base])

  const jump = (id) => {
    setActive(id)
    const el = document.getElementById(sid(id))
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    el?.focus({ preventScroll: true })
  }

  return (
    <div className={cx('ent-object', footer && 'ent-object-has-footer')}>
      <div className={cx('ent-object-compact', compact && 'is-shown')} aria-hidden={!compact}>
        <strong>{title}</strong>
        <Statuses status={status} />
        {actions && <div className="ent-actions">{actions}</div>}
      </div>
      <header className="ent-object-head" ref={headRef}>
        <div className="ent-page-title">
          <h1>{title}</h1>
          <Statuses status={status} />
        </div>
        {actions && <div className="ent-actions">{actions}</div>}
        {subtitle && <p className="ent-page-sub">{subtitle}</p>}
        {(facts?.length > 0 || kpis?.length > 0) && (
          <div className="ent-object-summary">
            {facts?.length > 0 && <KeyFacts items={facts} />}
            {kpis?.length > 0 && (
              <div className="ent-object-kpis">
                {kpis.map((k) => (
                  <Kpi key={k.label} {...k} />
                ))}
              </div>
            )}
          </div>
        )}
      </header>
      {sections.length > 1 && (
        <nav className="ent-anchors" aria-label="Sections of this page">
          {sections.map((s) => (
            <button key={s.id} type="button" className={cx('ent-anchor', active === s.id && 'is-active')} aria-current={active === s.id ? 'location' : undefined} onClick={() => jump(s.id)}>
              {s.title}
              {s.count !== undefined && <span className="ent-count">{s.count}</span>}
            </button>
          ))}
        </nav>
      )}
      <div className="ent-object-body">
        {sections.map((s) => (
          <section key={s.id} id={sid(s.id)} data-section={s.id} tabIndex={-1} className="ent-section ent-object-section" aria-labelledby={`${sid(s.id)}-title`}>
            <div className="ent-section-head">
              <h2 id={`${sid(s.id)}-title`}>{s.title}</h2>
              {s.actions && <div className="ent-actions">{s.actions}</div>}
            </div>
            <div className="ent-section-body">{s.content}</div>
          </section>
        ))}
        {children}
      </div>
      {footer && (
        <footer className="ent-object-footer" aria-label="Page actions">
          {footer}
        </footer>
      )}
    </div>
  )
}

// ---------- timeline ----------

export function Timeline({ items = [], onAddNote, noteLabel = 'Add a note', emptyText = 'Nothing has happened yet.' }) {
  const [show, setShow] = useState('all')
  const [text, setText] = useState('')
  const kinds = new Set(items.map((i) => i.kind ?? 'event'))
  const list = items.filter((i) => show === 'all' || (i.kind ?? 'event') === show)
  const add = (e) => {
    e.preventDefault()
    if (!text.trim()) return
    onAddNote(text.trim())
    setText('')
  }
  return (
    <div className="ent-timeline">
      {onAddNote && (
        <form className="ent-note-form" onSubmit={add}>
          <FormField label={noteLabel}>
            <TextArea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Visible to every colleague who opens this record" />
          </FormField>
          <div>
            <Button type="submit" variant="primary" size="sm" disabled={!text.trim()}>
              Post note
            </Button>
          </div>
        </form>
      )}
      {kinds.size > 1 && (
        <Tabs
          label="Show"
          value={show}
          onChange={setShow}
          tabs={[
            { id: 'all', label: 'All', count: items.length },
            { id: 'note', label: 'Notes', count: items.filter((i) => i.kind === 'note').length },
            { id: 'event', label: 'System events', count: items.filter((i) => (i.kind ?? 'event') === 'event').length },
          ]}
        />
      )}
      {list.length === 0 ? (
        <p className="ent-muted">{emptyText}</p>
      ) : (
        <ol className="ent-tl-list">
          {list.map((i, n) => (
            <li key={i.id ?? n} className={cx('ent-tl-item', `ent-tl-${i.kind ?? 'event'}`, i.tone && `ent-tone-line-${i.tone}`)}>
              <span className="ent-tl-dot" aria-hidden="true">
                <Icon name={i.kind === 'note' ? 'note' : 'event'} size={14} />
              </span>
              <div className="ent-tl-body">
                <div className="ent-tl-title">
                  <strong>{i.title}</strong>
                  <span className="ent-muted">
                    {[i.kind === 'note' ? i.author ?? 'Note' : i.author ?? 'System', i.when].filter(Boolean).join(' - ')}
                  </span>
                </div>
                {i.text && <p>{i.text}</p>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

// ---------- tabs and paging ----------

export function Tabs({ tabs, value, onChange, label }) {
  const refs = useRef({})
  const onKeyDown = (e) => {
    const at = tabs.findIndex((t) => t.id === value)
    let next = null
    if (e.key === 'ArrowRight') next = (at + 1) % tabs.length
    if (e.key === 'ArrowLeft') next = (at - 1 + tabs.length) % tabs.length
    if (e.key === 'Home') next = 0
    if (e.key === 'End') next = tabs.length - 1
    if (next === null) return
    e.preventDefault()
    onChange(tabs[next].id)
    refs.current[tabs[next].id]?.focus()
  }
  return (
    <div className="ent-tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((t) => (
        <button key={t.id} ref={(el) => (refs.current[t.id] = el)} type="button" role="tab" aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1} className={cx('ent-tab', t.id === value && 'is-active')} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count !== undefined && t.count !== null && <span className="ent-count">{t.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Pagination({ page, pageCount, onPage, total, pageSize, onPageSize, pageSizes = [10, 25, 50, 100] }) {
  const id = useId()
  const from = total ? (page - 1) * pageSize + 1 : 0
  const to = total ? Math.min(total, page * pageSize) : 0
  return (
    <nav className="ent-paging" aria-label="Pages">
      {onPageSize && (
        <span className="ent-paging-size">
          <label htmlFor={id}>Rows per page</label>
          <select id={id} className="ent-input ent-input-sm" value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>
            {pageSizes.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </span>
      )}
      {total !== undefined && pageSize ? (
        <span className="ent-muted" aria-live="polite">
          {from}-{to} of {total}
        </span>
      ) : (
        <span className="ent-muted">
          Page {page} of {Math.max(1, pageCount)}
        </span>
      )}
      <span className="ent-paging-buttons">
        <Button size="sm" variant="ghost" icon="chevrons-left" aria-label="First page" disabled={page <= 1} onClick={() => onPage(1)} />
        <Button size="sm" variant="ghost" icon="chevron-left" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)} />
        <Button size="sm" variant="ghost" icon="chevron-right" aria-label="Next page" disabled={page >= pageCount} onClick={() => onPage(page + 1)} />
        <Button size="sm" variant="ghost" icon="chevrons-right" aria-label="Last page" disabled={page >= pageCount} onClick={() => onPage(pageCount)} />
      </span>
    </nav>
  )
}

// ---------- data table ----------

const keyOf = (rowKey, row, i) => (typeof rowKey === 'function' ? rowKey(row) : (row?.[rowKey] ?? i))
const valueOf = (col, row) => (col.sortValue ? col.sortValue(row) : row?.[col.key])
function compare(a, b) {
  if (a === b) return 0
  if (a === null || a === undefined || a === '') return 1
  if (b === null || b === undefined || b === '') return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' || typeof b === 'boolean') return Number(b) - Number(a)
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
}
const interactive = (target) => target.closest?.('button, a, input, select, textarea, label, [role="menu"]')

export function DataTable({ columns, rows = [], rowKey = 'id', onRowClick, rowActions, selectable, bulkActions, pageSize: initialPageSize = 25, sort, onSortChange, initialSort, hidden, onHiddenChange, columnChooser = true, emptyText = 'No items match.', caption, title, toolbar }) {
  const [sortBy, setSortBy] = useControlled(sort, onSortChange, initialSort ?? null)
  const [hide, setHide] = useControlled(hidden, onHiddenChange, columns.filter((c) => c.hidden).map((c) => c.key))
  const [pageSize, setPageSize] = useState(initialPageSize)
  const [page, setPage] = useState(1)
  const [picked, setPicked] = useState(() => new Set())
  const canSelect = Boolean(selectable || bulkActions?.length)

  const shown = columns.filter((c) => !hide.includes(c.key))
  const sorted = useMemo(() => {
    const col = sortBy && columns.find((c) => c.key === sortBy.key)
    if (!col) return rows
    const out = [...rows].sort((a, b) => compare(valueOf(col, a), valueOf(col, b)))
    return sortBy.dir === 'desc' ? out.reverse() : out
  }, [rows, columns, sortBy])

  const pageCount = pageSize ? Math.max(1, Math.ceil(sorted.length / pageSize)) : 1
  const current = Math.min(page, pageCount)
  const visible = pageSize ? sorted.slice((current - 1) * pageSize, current * pageSize) : sorted
  const keys = rows.map((r, i) => keyOf(rowKey, r, i))
  const chosen = keys.filter((k) => picked.has(k))
  const chosenRows = rows.filter((r, i) => picked.has(keys[i]))
  const all = keys.length > 0 && chosen.length === keys.length

  const toggleSort = (col) => {
    if (col.sortable === false) return
    setSortBy(sortBy?.key === col.key ? (sortBy.dir === 'asc' ? { key: col.key, dir: 'desc' } : null) : { key: col.key, dir: 'asc' })
  }
  const pick = (k) =>
    setPicked((p) => {
      const n = new Set(p)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })

  const hasTop = title || toolbar || columnChooser || (canSelect && bulkActions?.length)
  return (
    <div className="ent-table-wrap">
      {hasTop && (
        <div className="ent-table-top">
          {title && (
            <h2 className="ent-table-title">
              {title} <span className="ent-muted">({rows.length})</span>
            </h2>
          )}
          <div className="ent-actions">
            {chosen.length > 0 && <span className="ent-muted">{chosen.length} selected</span>}
            {bulkActions?.map((a) => (
              <Button key={a.label} size="sm" variant={a.tone === 'danger' ? 'danger' : 'secondary'} disabled={chosen.length === 0 || a.disabled?.(chosenRows)} onClick={() => a.onClick(chosenRows, () => setPicked(new Set()))}>
                {a.label}
              </Button>
            ))}
            {toolbar}
            {columnChooser && (
              <Popover icon="columns" size="sm" variant="ghost" title="Choose columns" panelClass="ent-colchooser">
                <fieldset>
                  <legend>Columns</legend>
                  {columns.map((c) => (
                    <Checkbox key={c.key} label={c.label || c.key} checked={!hide.includes(c.key)} disabled={!hide.includes(c.key) && shown.length === 1} onChange={() => setHide(hide.includes(c.key) ? hide.filter((k) => k !== c.key) : [...hide, c.key])} />
                  ))}
                </fieldset>
              </Popover>
            )}
          </div>
        </div>
      )}
      <div className="ent-table-scroll">
        <table className="ent-table">
          {caption && <caption className="ent-sr">{caption}</caption>}
          <thead>
            <tr>
              {canSelect && (
                <th className="ent-col-select">
                  <input type="checkbox" aria-label="Select all" checked={all} ref={(el) => el && (el.indeterminate = chosen.length > 0 && !all)} onChange={() => setPicked(all ? new Set() : new Set(keys))} />
                </th>
              )}
              {shown.map((c) => {
                const dir = sortBy?.key === c.key ? sortBy.dir : null
                return (
                  <th key={c.key} scope="col" style={{ width: c.width, textAlign: c.align }} aria-sort={dir ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    {c.sortable === false ? (
                      c.label
                    ) : (
                      <button type="button" className={cx('ent-th-sort', dir && 'is-sorted')} onClick={() => toggleSort(c)}>
                        {c.label}
                        <Icon name={dir === 'asc' ? 'chevron-up' : dir === 'desc' ? 'chevron-down' : 'sort'} size={12} />
                      </button>
                    )}
                  </th>
                )
              })}
              {rowActions && (
                <th className="ent-col-actions">
                  <span className="ent-sr">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={shown.length + (canSelect ? 1 : 0) + (rowActions ? 1 : 0)} className="ent-table-empty">
                  {emptyText}
                </td>
              </tr>
            )}
            {visible.map((row) => {
              const k = keyOf(rowKey, row, rows.indexOf(row))
              const actions = rowActions?.(row) ?? []
              return (
                <tr
                  key={k}
                  className={cx(onRowClick && 'is-link', picked.has(k) && 'is-selected')}
                  tabIndex={onRowClick ? 0 : undefined}
                  aria-selected={canSelect ? picked.has(k) : undefined}
                  onClick={onRowClick ? (e) => !interactive(e.target) && onRowClick(row) : undefined}
                  onKeyDown={onRowClick ? (e) => e.target === e.currentTarget && e.key === 'Enter' && onRowClick(row) : undefined}
                >
                  {canSelect && (
                    <td className="ent-col-select">
                      <input type="checkbox" aria-label={`Select ${k}`} checked={picked.has(k)} onChange={() => pick(k)} />
                    </td>
                  )}
                  {shown.map((c) => (
                    <td key={c.key} className={cx(c.mono && 'ent-mono', c.nowrap && 'ent-nowrap')} style={{ textAlign: c.align }}>
                      {c.render ? c.render(row) : (row?.[c.key] ?? '')}
                    </td>
                  ))}
                  {rowActions && (
                    <td className="ent-col-actions">
                      {actions.length <= 2 ? (
                        actions.map((a) => (
                          <Button key={a.label} size="sm" variant={a.tone === 'danger' ? 'danger' : 'ghost'} disabled={a.disabled} onClick={() => a.onClick(row)}>
                            {a.label}
                          </Button>
                        ))
                      ) : (
                        <Menu icon="more" size="sm" variant="ghost" title={`Actions for ${k}`} items={actions.map((a) => ({ ...a, onClick: () => a.onClick(row) }))} />
                      )}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {pageSize > 0 && sorted.length > 10 && (
        <Pagination
          page={current}
          pageCount={pageCount}
          onPage={setPage}
          total={sorted.length}
          pageSize={pageSize}
          onPageSize={(n) => {
            setPageSize(n)
            setPage(1)
          }}
        />
      )}
    </div>
  )
}

// ---------- filters ----------

const isSet = (v) => v !== undefined && v !== null && v !== '' && v !== false
// Filters rows by the filter values and a search text, as ListReport does. searchText(row) gives the searchable text.
export function applyFilters(rows, filters = [], values = {}, search = '', searchText) {
  const q = search.trim().toLowerCase()
  return rows.filter((row) => {
    for (const f of filters) {
      const v = values[f.key]
      if (!isSet(v)) continue
      if (f.test) {
        if (!f.test(row, v)) return false
        continue
      }
      const got = f.get ? f.get(row) : row?.[f.key]
      if (f.type === 'toggle' && !got) return false
      if (f.type === 'text' && !String(got ?? '').toLowerCase().includes(String(v).toLowerCase())) return false
      if ((f.type ?? 'select') === 'select' && String(got ?? '') !== String(v)) return false
    }
    if (!q) return true
    const text = searchText ? searchText(row) : Object.values(row ?? {}).filter((x) => typeof x !== 'object').join(' ')
    return String(text).toLowerCase().includes(q)
  })
}

export function FilterBar({ filters = [], values = {}, onChange, search, onSearch, searchPlaceholder = 'Search', onReset, children }) {
  const set = (key, v) => onChange({ ...values, [key]: v })
  const active = filters.filter((f) => isSet(values[f.key])).length + (search ? 1 : 0)
  return (
    <div className="ent-filterbar" role="search">
      {onSearch && (
        <FormField label="Search">
          <TextInput type="search" value={search ?? ''} placeholder={searchPlaceholder} onChange={(e) => onSearch(e.target.value)} />
        </FormField>
      )}
      {filters.map((f) => (
        <FormField key={f.key} label={f.type === 'toggle' ? ' ' : f.label}>
          {f.type === 'toggle' ? (
            <Checkbox label={f.label} checked={Boolean(values[f.key])} onChange={(e) => set(f.key, e.target.checked)} />
          ) : f.type === 'text' ? (
            <TextInput value={values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} />
          ) : (
            <Select value={values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} placeholder="All" options={f.options ?? []} />
          )}
        </FormField>
      ))}
      {children}
      {onReset && (
        <div className="ent-filterbar-end">
          <Button variant="ghost" size="sm" disabled={active === 0} onClick={onReset}>
            Clear filters{active ? ` (${active})` : ''}
          </Button>
        </div>
      )}
    </div>
  )
}

// ---------- list report ----------

const STANDARD = { id: 'standard', name: 'Standard', filters: {}, search: '', sort: null, hidden: null }
const sameView = (a, b) => JSON.stringify([a.filters ?? {}, a.search ?? '', a.sort ?? null, a.hidden ?? null]) === JSON.stringify([b.filters ?? {}, b.search ?? '', b.sort ?? null, b.hidden ?? null])
const clean = (filters) => Object.fromEntries(Object.entries(filters ?? {}).filter(([, v]) => isSet(v)))

export function ListReport({ id, title, subtitle, actions, rows = [], columns, rowKey = 'id', filters = [], searchText, searchPlaceholder, variants = [], initialVariant, onRowClick, rowActions, bulkActions, selectable, pageSize = 25, emptyText, headerContent }) {
  const storeKey = `bm.views.${id}`
  const defaultHidden = useMemo(() => columns.filter((c) => c.hidden).map((c) => c.key), [columns])
  const [own, setOwn] = useState(() => readJson(storeKey, []))
  const views = [STANDARD, ...variants, ...own]
  const viewOf = (vid) => views.find((v) => v.id === vid) ?? STANDARD
  const [viewId, setViewId] = useState(() => viewOf(initialVariant).id)
  const [current, setCurrent] = useState(() => ({ ...viewOf(initialVariant) }))
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('')
  const confirm = useConfirm()

  const choose = useCallback(
    (vid) => {
      const v = [STANDARD, ...variants, ...own].find((x) => x.id === vid) ?? STANDARD
      setViewId(v.id)
      setCurrent({ ...v })
    },
    [variants, own],
  )
  // the home page links a queue as ?view=<id>: a new link picks that view
  const [seen, setSeen] = useState(initialVariant)
  if (initialVariant !== seen) {
    setSeen(initialVariant)
    if (initialVariant) choose(initialVariant)
  }

  const view = viewOf(viewId)
  const dirty = !sameView(current, view)
  const values = current.filters ?? {}
  const list = applyFilters(rows, filters, values, current.search ?? '', searchText)

  const saveAs = (e) => {
    e.preventDefault()
    const label = name.trim()
    if (!label) return
    const v = { id: `u-${Date.now().toString(36)}`, name: label, filters: clean(current.filters), search: current.search ?? '', sort: current.sort ?? null, hidden: current.hidden ?? null, own: true }
    const next = [...own, v]
    setOwn(next)
    writeJson(storeKey, next)
    setViewId(v.id)
    setCurrent({ ...v })
    setSaving(false)
    setName('')
  }
  const remove = async () => {
    if (!(await confirm({ title: `Delete the view "${view.name}"?`, message: 'Only this saved view is deleted. The data stays as it is.', confirmLabel: 'Delete view', tone: 'danger' }))) return
    const next = own.filter((v) => v.id !== viewId)
    setOwn(next)
    writeJson(storeKey, next)
    choose('standard')
  }

  return (
    <Page title={title} subtitle={subtitle} actions={actions}>
      {headerContent}
      <div className="ent-variants">
        <Menu
          label={`View: ${view.name}${dirty ? ' (changed)' : ''}`}
          variant="ghost"
          align="start"
          items={[
            ...views.map((v) => ({ label: `${v.id === viewId ? '✓ ' : ''}${v.name}${v.own ? ' (mine)' : ''}`, onClick: () => choose(v.id) })),
            { label: 'Save as a new view...', onClick: () => setSaving(true) },
            ...(view.own ? [{ label: `Delete "${view.name}"`, tone: 'danger', onClick: remove }] : []),
          ]}
        />
        {dirty && (
          <Button size="sm" variant="link" onClick={() => choose(viewId)}>
            Reset to the view
          </Button>
        )}
      </div>
      <FilterBar filters={filters} values={values} onChange={(f) => setCurrent((c) => ({ ...c, filters: clean(f) }))} search={current.search ?? ''} onSearch={(s) => setCurrent((c) => ({ ...c, search: s }))} searchPlaceholder={searchPlaceholder} onReset={() => setCurrent((c) => ({ ...c, filters: {}, search: '' }))} />
      <DataTable
        title={title}
        columns={columns}
        rows={list}
        rowKey={rowKey}
        onRowClick={onRowClick}
        rowActions={rowActions}
        bulkActions={bulkActions}
        selectable={selectable}
        pageSize={pageSize}
        emptyText={emptyText ?? (rows.length ? 'No items match the filters. Clear the filters to see all.' : 'There is nothing here yet.')}
        sort={current.sort ?? null}
        onSortChange={(sort) => setCurrent((c) => ({ ...c, sort }))}
        hidden={current.hidden ?? defaultHidden}
        onHiddenChange={(h) => setCurrent((c) => ({ ...c, hidden: h }))}
      />
      <Dialog
        open={saving}
        title="Save view"
        onClose={() => setSaving(false)}
        size="sm"
        footer={
          <>
            <Button onClick={() => setSaving(false)}>Cancel</Button>
            <Button variant="primary" type="submit" form={`${storeKey}-save`} disabled={!name.trim()}>
              Save
            </Button>
          </>
        }
      >
        <form id={`${storeKey}-save`} onSubmit={saveAs}>
          <FormField label="Name of the view" hint="Keeps the filters, search, sort order and columns. Saved in this browser.">
            <TextInput autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
          </FormField>
        </form>
      </Dialog>
    </Page>
  )
}

// ---------- dialogs ----------

export function Dialog({ open, title, onClose, children, footer, size = 'md' }) {
  if (!open) return null
  return (
    <OpenDialog title={title} onClose={onClose} footer={footer} size={size}>
      {children}
    </OpenDialog>
  )
}

function OpenDialog({ title, onClose, children, footer, size }) {
  const ref = useRef(null)
  const id = useId()
  useEffect(() => {
    const el = ref.current
    const before = document.activeElement
    if (el && !el.open) {
      if (el.showModal) el.showModal()
      else el.setAttribute('open', '')
    }
    return () => {
      if (el?.open) el.close?.()
      before?.focus?.()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={cx('ent-dialog', `ent-dialog-${size}`)}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div className="ent-dialog-head">
        <h2 id={id}>{title}</h2>
        <Button variant="ghost" size="sm" icon="close" aria-label="Close" onClick={onClose} />
      </div>
      <div className="ent-dialog-body">{children}</div>
      {footer && <div className="ent-dialog-foot">{footer}</div>}
    </dialog>
  )
}

const ConfirmContext = createContext(null)
const ToastContext = createContext(null)

// confirm(options) => Promise: true/false, or with options.input the text entered (null when cancelled)
export function useConfirm() {
  const confirm = useContext(ConfirmContext)
  return confirm ?? ((o) => Promise.resolve(o?.input ? null : typeof window !== 'undefined' && window.confirm?.(o?.title)))
}

function ConfirmDialog({ ask, onDone }) {
  const input = ask.input
  const [value, setValue] = useState(input?.initial ?? '')
  const done = (ok) => onDone(input ? (ok ? value : null) : ok)
  const missing = input?.required && !String(value).trim()
  return (
    <Dialog
      open
      size="sm"
      title={ask.title}
      onClose={() => done(false)}
      footer={
        <>
          <Button onClick={() => done(false)}>{ask.cancelLabel ?? 'Cancel'}</Button>
          <Button variant={ask.tone === 'danger' ? 'danger' : 'primary'} type="submit" form="ent-confirm-form" disabled={missing}>
            {ask.confirmLabel ?? 'Confirm'}
          </Button>
        </>
      }
    >
      <form
        id="ent-confirm-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!missing) done(true)
        }}
      >
        {ask.message && <p>{ask.message}</p>}
        {input && (
          <FormField label={input.label} required={input.required}>
            {input.options ? <Select autoFocus value={value} onChange={(e) => setValue(e.target.value)} options={input.options} placeholder={input.placeholder ?? 'Choose'} /> : <TextArea autoFocus rows={3} value={value} placeholder={input.placeholder} onChange={(e) => setValue(e.target.value)} />}
          </FormField>
        )}
      </form>
    </Dialog>
  )
}

// ---------- toasts ----------

export function useToast() {
  return useContext(ToastContext) ?? (() => {})
}

export function EnterpriseProvider({ children }) {
  const [asks, setAsks] = useState([])
  const [toasts, setToasts] = useState([])
  const seq = useRef(0)
  const confirm = useCallback((options) => new Promise((resolve) => setAsks((a) => [...a, { ...options, resolve, key: ++seq.current }])), [])
  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), [])
  const toast = useCallback(
    (message, tone = 'info') => {
      const id = ++seq.current
      setToasts((t) => [...t.slice(-3), { id, message, tone }])
      setTimeout(() => dismiss(id), tone === 'error' ? 9000 : 5000)
      return id
    },
    [dismiss],
  )
  const ask = asks[0]
  return (
    <ConfirmContext.Provider value={confirm}>
      <ToastContext.Provider value={toast}>
        {children}
        {ask && (
          <ConfirmDialog
            key={ask.key}
            ask={ask}
            onDone={(result) => {
              ask.resolve(result)
              setAsks((a) => a.slice(1))
            }}
          />
        )}
        <div className="ent-toasts" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={cx('ent-toast', `ent-toast-${t.tone}`)} role={t.tone === 'error' ? 'alert' : 'status'}>
              <Icon name={t.tone === 'error' || t.tone === 'warning' ? 'warning' : t.tone === 'success' ? 'check' : 'info'} />
              <span>{t.message}</span>
              <Button variant="ghost" size="sm" icon="close" aria-label="Dismiss" onClick={() => dismiss(t.id)} />
            </div>
          ))}
        </div>
      </ToastContext.Provider>
    </ConfirmContext.Provider>
  )
}

// ---------- forms ----------

export function FormField({ label, hint, error, required, children }) {
  const id = useId()
  const only = Children.only(children)
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
  const isCheckbox = only?.type === Checkbox
  const control = isValidElement(only) && !isCheckbox ? cloneElement(only, { id: only.props.id ?? id, 'aria-describedby': described, 'aria-invalid': error ? true : undefined, required: only.props.required ?? required }) : only
  return (
    <div className={cx('ent-field', error && 'has-error')}>
      {isCheckbox ? (
        <span className="ent-label" aria-hidden="true">
          {label}
        </span>
      ) : (
        <label className="ent-label" htmlFor={only?.props?.id ?? id}>
          {label}
          {required && <span className="ent-req"> *</span>}
        </label>
      )}
      {control}
      {hint && (
        <span id={`${id}-hint`} className="ent-hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={`${id}-error`} className="ent-error">
          {error}
        </span>
      )}
    </div>
  )
}

export const TextInput = ({ className, ...rest }) => <input type="text" className={cx('ent-input', className)} {...rest} />
export const NumberInput = ({ className, ...rest }) => <input type="number" inputMode="decimal" className={cx('ent-input', 'ent-input-num', className)} {...rest} />
export const TextArea = ({ className, ...rest }) => <textarea className={cx('ent-input', 'ent-textarea', className)} {...rest} />

export function Select({ options = [], placeholder, className, ...rest }) {
  return (
    <select className={cx('ent-input', 'ent-select', className)} {...rest}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {optionsOf(options).map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

export function Checkbox({ label, className, ...rest }) {
  return (
    <label className={cx('ent-check', className)}>
      <input type="checkbox" {...rest} />
      <span>{label}</span>
    </label>
  )
}

// ---------- empty state ----------

export function EmptyState({ title, text, action, icon = 'info' }) {
  return (
    <div className="ent-empty">
      <span className="ent-empty-icon" aria-hidden="true">
        <Icon name={icon} size={24} />
      </span>
      <h2>{title}</h2>
      {text && <p className="ent-muted">{text}</p>}
      {action && <div className="ent-actions">{action}</div>}
    </div>
  )
}
