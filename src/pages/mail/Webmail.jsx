// The customer's webmail (#/mail): the mailbox at the customer's mail provider (mail.example), where the mails that
// Brightmart sends arrive: order confirmations, ready for pickup, refunds, returns, points. It shows the mailbox of the
// customer signed in to the shop ('bm.customer', customer.js), Mara Quinn when nobody is, and lets the learner open the
// mailbox of any other customer as a practice convenience. New mail appears as it is sent, from this tab or another.
// The mail is the mail server's (state.mailServer); what the reader does to it is kept in state.webmail (mailbox.js).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { saveConsoleNow, useOpenConsole, useSaveConsole } from '../anypoint/OpenConsole.jsx'
import { useCustomer } from '../brightmart/customer.js'
import { stampOf } from '../../lab/brightmart-events.js'
import LiveTrace from '../brightmart/LiveTrace.jsx'
import { useTraffic } from '../brightmart/useTraffic.js'
import useDrawerFocus from '../brightmart/useDrawerFocus.js'
import BrandedMail from './BrandedMail.jsx'
import { DEFAULT_MAILBOX, FOLDERS, inFolder, mailboxesOf, messagesOf, moveTo, normal, purge, restore, search, setRead, unreadIn, usedBytes } from './mailbox.js'
import './webmail.css'

const PRODUCT = 'Inkwell Mail' // the customers' mail provider of the practice, at mail.example
const PICK_KEY = 'bm.webmail.mailbox' // the mailbox the learner opened in this tab
const QUOTA = 1024 * 1024 * 1024
const MINUTE = 60000

// ---------- small helpers ----------

const session = () => (typeof window === 'undefined' ? null : window.sessionStorage)
const readPick = () => {
  try {
    return session()?.getItem(PICK_KEY) || null
  } catch {
    return null
  }
}
const writePick = (v) => {
  try {
    if (v) session()?.setItem(PICK_KEY, v)
    else session()?.removeItem(PICK_KEY)
  } catch {
    // storage blocked: the choice lasts for this page
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const partsOf = (stamp) => {
  const [d = '', t = ''] = String(stamp).split(' ')
  const [y, mo, da] = d.split('-').map(Number)
  return { y, mo, da, hm: t.slice(0, 5), wd: DAYS[new Date(Date.UTC(y, mo - 1, da)).getUTCDay()] }
}
// the time of a mail in the list: the hour today, the day this year, the date before
function listTime(stamp, nowStamp) {
  const a = partsOf(stamp)
  const n = partsOf(nowStamp)
  if (a.y === n.y && a.mo === n.mo && a.da === n.da) return a.hm
  if (a.y === n.y) return `${a.da} ${MONTHS[a.mo - 1]}`
  return `${a.da}/${a.mo}/${a.y}`
}
const fullTime = (stamp) => {
  const a = partsOf(stamp)
  return `${a.wd}, ${a.da} ${MONTHS[a.mo - 1]} ${a.y}, ${a.hm}`
}
function ago(ms) {
  if (!(ms >= 0)) return ''
  const m = Math.floor(ms / MINUTE)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} ${h === 1 ? 'hour' : 'hours'} ago`
  const d = Math.floor(h / 24)
  return `${d} ${d === 1 ? 'day' : 'days'} ago`
}
const sizeText = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`)
const initials = (name) =>
  String(name ?? '?')
    .split(/[\s.@_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '?'
const HUES = [152, 210, 265, 330, 24, 190, 45, 120]
const hueOf = (s) => HUES[[...String(s)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length]

function Avatar({ name, address, brand, size = 36 }) {
  if (brand)
    return (
      <span className="wm-avatar wm-avatar-brand" style={{ width: size, height: size }} aria-hidden="true">
        <svg viewBox="0 0 32 32">
          <rect width="32" height="32" rx="16" fill="#0a5c43" />
          <path d="M8 20.5a8 8 0 0 1 16 0z" fill="#f4b81c" />
          <path d="M6.5 22.5h19" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </span>
    )
  return (
    <span className="wm-avatar" style={{ width: size, height: size, '--hue': hueOf(address ?? name) }} aria-hidden="true">
      {initials(name)}
    </span>
  )
}

const PATHS = {
  inbox: <path d="M3 13h5l1.5 3h5L16 13h5M5 5h14l2 8v6H3v-6z" />,
  spam: <path d="M8.5 3h7L21 8.5v7L15.5 21h-7L3 15.5v-7zM12 8v5M12 16h.01" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />,
  search: <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" />,
  read: <path d="M3 9l9-6 9 6v11H3zM3 9l9 6 9-6" />,
  unread: <path d="M3 6h18v12H3zM3 7l9 6 9-6" />,
  back: <path d="M15 5l-7 7 7 7" />,
  restore: <path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />,
  notspam: <path d="M5 12l4 4 10-10" />,
  forever: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M9.5 11.5l5 5M14.5 11.5l-5 5" />,
  code: <path d="M8 7l-5 5 5 5M16 7l5 5-5 5" />,
  chevron: <path d="M6 9l6 6 6-6" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  clip: <path d="M20 11.5 12 19.5a5 5 0 0 1-7-7l8-8a3.5 3.5 0 0 1 5 5l-8 8a2 2 0 0 1-3-3l7.5-7.5" />,
  up: <path d="M6 15l6-6 6 6" />,
  down: <path d="M6 9l6 6 6-6" />,
}
const Icon = ({ name, label }) => (
  <svg className="wm-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden={label ? undefined : 'true'} role={label ? 'img' : undefined} aria-label={label} focusable="false">
    {PATHS[name]}
  </svg>
)

function ToolButton({ icon, label, onClick, disabled, danger }) {
  return (
    <button type="button" className={`wm-tool${danger ? ' is-danger' : ''}`} onClick={onClick} disabled={disabled} title={label} aria-label={label}>
      <Icon name={icon} />
      <span className="wm-tool-text">{label}</span>
    </button>
  )
}

// ---------- the mailbox switcher ----------

function AccountMenu({ boxes, box, signedIn, onPick, counts }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const btn = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const close = (e) => {
      if (e.type === 'keydown') {
        if (e.key !== 'Escape') return
        // Escape closes the menu only (not the open message too) and gives the focus back to the button
        e.stopPropagation()
        setOpen(false)
        btn.current?.focus()
      } else if (!ref.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])
  const me = boxes.find((b) => b.email === box) ?? { email: box, name: box }
  return (
    <div className="wm-account" ref={ref}>
      <button ref={btn} type="button" className="wm-account-btn" aria-label={`Mailbox: ${me.name}, ${me.email}`} aria-expanded={open} aria-controls="wm-account-menu" onClick={() => setOpen((o) => !o)}>
        <Avatar name={me.name} address={me.email} size={32} />
        <span className="wm-account-who">
          <b>{me.name}</b>
          <span>{me.email}</span>
        </span>
        <Icon name="chevron" />
      </button>
      {open && (
        <div className="wm-menu" id="wm-account-menu">
          <div className="wm-menu-me">
            <Avatar name={me.name} address={me.email} size={48} />
            <b>{me.name}</b>
            <span>{me.email}</span>
            {signedIn && normal(signedIn.email) === me.email && <span className="wm-chip">Signed in to the Brightmart shop</span>}
          </div>
          <p className="wm-menu-head">Practice: open another customer’s mailbox</p>
          <ul className="wm-menu-list">
            {boxes.map((b) => (
              <li key={b.email}>
                <button
                  type="button"
                  aria-current={b.email === box ? 'true' : undefined}
                  className={b.email === box ? 'is-on' : ''}
                  onClick={() => {
                    onPick(b.email)
                    setOpen(false)
                  }}
                >
                  <Avatar name={b.name} address={b.email} size={28} />
                  <span className="wm-menu-who">
                    <b>
                      {b.name}
                      {b.id && <span className="wm-menu-id">{b.id}</span>}
                    </b>
                    <span>{b.email}</span>
                  </span>
                  {counts[b.email] > 0 && <span className="wm-count">{counts[b.email]}</span>}
                </button>
              </li>
            ))}
          </ul>
          <p className="wm-menu-note">The mailboxes of the customer mail provider mail.example. Mail that Brightmart sends to these addresses arrives here.</p>
        </div>
      )}
    </div>
  )
}

// ---------- the list ----------

function MessageRow({ m, nowStamp, open, checked, onOpen, onCheck }) {
  return (
    <li className={`wm-row${m.unread ? ' is-unread' : ''}${open ? ' is-open' : ''}${checked ? ' is-checked' : ''}`}>
      <label className="wm-check" onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" checked={checked} onChange={(e) => onCheck(m.key, e.target.checked)} aria-label={`Select: ${m.subject}`} />
      </label>
      <button type="button" className="wm-row-main" data-key={m.key} onClick={() => onOpen(m.key)} aria-current={open ? 'true' : undefined}>
        <Avatar name={m.from.name} address={m.from.address} brand={m.mail.brand} />
        <span className="wm-row-text">
          <span className="wm-row-top">
            <span className="wm-row-from">{m.from.name}</span>
            <time className="wm-row-time" dateTime={m.when.replace(' ', 'T')}>
              {listTime(m.when, nowStamp)}
            </time>
          </span>
          <span className="wm-row-subject">
            {m.unread && (
              <>
                <span className="wm-dot" aria-hidden="true" />
                <span className="wm-sr">Unread: </span>
              </>
            )}
            {m.subject}
            {m.attachments.length > 0 && <Icon name="clip" label="Has attachments" />}
          </span>
          <span className="wm-row-preview">{m.mail.preview}</span>
        </span>
      </button>
    </li>
  )
}

// ---------- the reading pane ----------

function Reader({ m, folder, box, clock, onBack, onAct, onPrev, onNext }) {
  const [original, setOriginal] = useState(false)
  const subject = useRef(null)
  useEffect(() => setOriginal(false), [m?.key])
  // in a narrow window the list hides when a message opens: the focus goes to the message, not to the hidden row
  useEffect(() => {
    if (m?.key && !subject.current?.closest('.wm')?.querySelector('.wm-list-pane')?.offsetParent) subject.current?.focus({ preventScroll: true })
  }, [m?.key])
  if (!m)
    return (
      <section className="wm-reader wm-reader-empty" aria-label="Reading pane">
        <div className="wm-empty-art" aria-hidden="true">
          <Icon name="unread" />
        </div>
        <p>Select a message to read it</p>
      </section>
    )
  const headers = [
    ['From', m.message.from],
    ['To', m.to.join(', ')],
    ...(m.cc.length ? [['Cc', m.cc.join(', ')]] : []),
    ['Subject', m.subject],
    ['Date', `${fullTime(m.when)} (UTC)`],
    ['Message-ID', m.message.messageId ?? ''],
    ['Content-Type', m.message.html ? 'multipart/alternative' : 'text/plain; charset=UTF-8'],
  ]
  return (
    <section className="wm-reader" aria-label="Reading pane">
      <div className="wm-reader-bar">
        <button type="button" className="wm-tool wm-back" onClick={onBack} aria-label="Back to the list">
          <Icon name="back" />
        </button>
        {folder === 'trash' ? (
          <>
            <ToolButton icon="restore" label="Restore" onClick={() => onAct('restore', [m.key])} />
            <ToolButton icon="forever" label="Delete forever" danger onClick={() => onAct('purge', [m.key])} />
          </>
        ) : folder === 'spam' ? (
          <>
            <ToolButton icon="notspam" label="Not spam" onClick={() => onAct('inbox', [m.key])} />
            <ToolButton icon="forever" label="Delete forever" danger onClick={() => onAct('purge', [m.key])} />
          </>
        ) : (
          <>
            <ToolButton icon="trash" label="Delete" onClick={() => onAct('trash', [m.key])} />
            <ToolButton icon="spam" label="Report spam" onClick={() => onAct('spam', [m.key])} />
          </>
        )}
        <ToolButton icon="unread" label="Mark as unread" onClick={() => onAct('unread', [m.key])} />
        <span className="wm-grow" />
        <ToolButton icon="code" label={original ? 'Show message' : 'Show original'} onClick={() => setOriginal((o) => !o)} />
        <span className="wm-nav">
          <button type="button" className="wm-tool" onClick={onPrev} disabled={!onPrev} aria-label="Newer message" title="Newer (k)">
            <Icon name="up" />
          </button>
          <button type="button" className="wm-tool" onClick={onNext} disabled={!onNext} aria-label="Older message" title="Older (j)">
            <Icon name="down" />
          </button>
        </span>
      </div>
      <div className="wm-reader-scroll" tabIndex={0} aria-label="Message">
        <h2 className="wm-subject" ref={subject} tabIndex={-1}>
          {m.subject}
          <span className="wm-folder-tag">{FOLDERS.find((f) => f.id === folder)?.name}</span>
        </h2>
        {folder === 'spam' && <p className="wm-banner">This message is in Spam. Links in it are shown, but take care: move it back with Not spam if you trust it.</p>}
        <div className="wm-meta">
          <Avatar name={m.from.name} address={m.from.address} brand={m.mail.brand} size={40} />
          <div className="wm-meta-who">
            <span>
              <b>{m.from.name}</b> <span className="wm-addr">&lt;{m.from.address}&gt;</span>
              {m.mail.brand && <span className="wm-verified" title="The sender domain passed SPF and DKIM">Verified sender</span>}
            </span>
            <span className="wm-to">to {m.to.map((t) => (normal(t) === box ? 'me' : t)).join(', ')}</span>
          </div>
          <time className="wm-meta-time" dateTime={m.when.replace(' ', 'T')}>
            {fullTime(m.when)}
            <span>{ago(clock - m.date)}</span>
          </time>
        </div>
        {original ? (
          <div className="wm-original">
            <dl>
              {headers.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}:</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <pre>{m.message.text}</pre>
          </div>
        ) : (
          <div className="wm-canvas">
            <BrandedMail entry={m} />
          </div>
        )}
        {m.attachments.length > 0 && (
          <ul className="wm-attachments">
            {m.attachments.map((a, i) => (
              <li key={i}>
                <Icon name="clip" />
                <span>{a.name}</span>
                <span className="wm-muted">{sizeText(a.size ?? 0)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

// ---------- the app ----------

export default function Webmail() {
  const [state, setState] = useOpenConsole()
  useSaveConsole(state)
  useTraffic()
  const customer = useCustomer()
  const [pick, setPick] = useState(readPick)
  const box = normal(pick ?? customer?.email ?? DEFAULT_MAILBOX)
  const [folder, setFolder] = useState('inbox')
  const [openKey, setOpenKey] = useState(null)
  const [query, setQuery] = useState('')
  const [checked, setChecked] = useState(() => new Set())
  const [navOpen, setNavOpen] = useState(false)
  const [toast, setToast] = useState(null)
  const searchRef = useRef(null)
  const burgerRef = useRef(null)
  const navRef = useRef(null)
  // on a narrow window the folders are a drawer: the focus goes into it, stays there and goes back to the button
  useDrawerFocus(navOpen, navRef, { toggle: burgerRef, onClose: () => setNavOpen(false) })

  const boxes = useMemo(() => mailboxesOf(state), [state])
  const all = useMemo(() => messagesOf(state, box), [state, box])
  const counts = useMemo(() => Object.fromEntries(boxes.map((b) => [b.email, unreadIn(messagesOf(state, b.email), 'inbox')])), [boxes, state])
  const list = useMemo(() => search(inFolder(all, folder), query), [all, folder, query])
  const open = all.find((m) => m.key === openKey && m.folder === folder) ?? null
  const nowStamp = stampOf(state.clock ?? 0)
  const inboxUnread = unreadIn(all, 'inbox')

  const act = useCallback(
    (what, keys) => {
      if (!keys.length) return
      setState((s) => {
        if (what === 'read' || what === 'unread') return setRead(s, box, keys, what === 'read')
        if (what === 'restore') return restore(s, box, keys)
        if (what === 'purge') return purge(s, box, keys)
        return moveTo(s, box, keys, what)
      })
      saveConsoleNow()
      if (['trash', 'spam', 'inbox', 'restore', 'purge'].includes(what) || what === 'unread') {
        if (keys.includes(openKey)) setOpenKey(null)
      }
      setChecked(new Set())
      const n = keys.length
      const one = n === 1 ? 'Conversation' : `${n} conversations`
      const text = { trash: `${one} moved to Trash.`, spam: `${one} marked as spam.`, inbox: `${one} moved to Inbox.`, restore: `${one} restored.`, purge: `${one} deleted forever.`, read: `${one} marked as read.`, unread: `${one} marked as unread.` }[what]
      const undo = { trash: 'restore', spam: 'restore', restore: null, inbox: null, read: 'unread', unread: 'read' }[what]
      setToast({ text, undo: undo ? () => act(undo, keys) : null, at: Date.now() })
    },
    [box, openKey, setState],
  )

  const openMessage = useCallback(
    (key) => {
      setOpenKey(key)
      const m = all.find((x) => x.key === key)
      if (m?.unread) {
        setState((s) => setRead(s, box, [key], true))
        saveConsoleNow()
      }
    },
    [all, box, setState],
  )

  const pickBox = (email) => {
    const mine = normal(customer?.email ?? DEFAULT_MAILBOX)
    const next = email === mine ? null : email
    writePick(next)
    setPick(next)
    setOpenKey(null)
    setChecked(new Set())
    setQuery('')
    setFolder('inbox')
  }
  const backToList = () => {
    const key = openKey
    setOpenKey(null)
    setTimeout(() => {
      for (const el of document.querySelectorAll('.wm-row-main')) if (el.dataset.key === key && el.offsetParent) el.focus()
    }, 0)
  }
  const goFolder = (id) => {
    setFolder(id)
    setOpenKey(null)
    setChecked(new Set())
    setNavOpen(false)
  }

  // new mail: a notice when it arrives while the mailbox is open (not for what was there when it was opened)
  const known = useRef({ box: null, keys: new Set() })
  useEffect(() => {
    const inbox = inFolder(all, 'inbox')
    const keys = new Set(inbox.map((m) => m.key))
    if (known.current.box === box) {
      const fresh = inbox.filter((m) => !known.current.keys.has(m.key) && m.unread)
      if (fresh.length) setToast({ text: fresh.length === 1 ? `New message from ${fresh[0].from.name}: ${fresh[0].subject}` : `${fresh.length} new messages`, open: fresh.length === 1 ? fresh[0].key : null, at: Date.now(), fresh: true })
    }
    known.current = { box, keys }
  }, [all, box])
  useEffect(() => {
    if (!toast) return undefined
    const t = setTimeout(() => setToast(null), toast.fresh ? 8000 : 6000)
    return () => clearTimeout(t)
  }, [toast])

  // the tab title, as mail programs do it
  useEffect(() => {
    const before = document.title
    document.title = `${FOLDERS.find((f) => f.id === folder)?.name ?? 'Inbox'}${inboxUnread ? ` (${inboxUnread})` : ''} - ${box} - ${PRODUCT}`
    return () => {
      document.title = before
    }
  }, [folder, inboxUnread, box])

  // keyboard: j and k move, Delete or # deletes, u marks unread, / searches, Escape closes
  const index = open ? list.findIndex((m) => m.key === open.key) : -1
  const prev = index > 0 ? () => openMessage(list[index - 1].key) : null
  const next = index >= 0 && index < list.length - 1 ? () => openMessage(list[index + 1].key) : null
  useEffect(() => {
    const at = open ? list.findIndex((m) => m.key === open.key) : -1
    const prev = at > 0 ? () => openMessage(list[at - 1].key) : null
    const next = at >= 0 && at < list.length - 1 ? () => openMessage(list[at + 1].key) : null
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable) return
      // the arrows scroll the message, the menu and the folders as usual; j and k work everywhere
      if (/^Arrow/.test(e.key) && e.target?.closest?.('.wm-reader-scroll, .wm-menu, .wm-nav-pane')) return
      if (e.key === 'Escape' && navOpen) setNavOpen(false)
      else if (e.key === 'j' || e.key === 'ArrowDown') {
        if (next) next()
        else if (!open && list[0]) openMessage(list[0].key)
        else return
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        if (!prev) return
        prev()
      } else if ((e.key === 'Delete' || e.key === '#') && open) act(folder === 'trash' ? 'purge' : 'trash', [open.key])
      else if (e.key === 'u' && open) act('unread', [open.key])
      else if (e.key === '/') searchRef.current?.focus()
      else if (e.key === 'Escape' && open) backToList()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const allChecked = list.length > 0 && list.every((m) => checked.has(m.key))
  const someChecked = list.some((m) => checked.has(m.key))
  const picked = list.filter((m) => checked.has(m.key)).map((m) => m.key)
  const check = (key, on) =>
    setChecked((c) => {
      const n = new Set(c)
      if (on) n.add(key)
      else n.delete(key)
      return n
    })
  const folderName = FOLDERS.find((f) => f.id === folder)?.name
  const used = usedBytes(all)

  return (
    <div className={`wm${open ? ' is-reading' : ''}${navOpen ? ' is-nav' : ''}`}>
      <header className="wm-top">
        <button ref={burgerRef} type="button" className="wm-tool wm-burger" onClick={() => setNavOpen((o) => !o)} aria-label="Folders" aria-expanded={navOpen} aria-controls="wm-folders">
          <Icon name="menu" />
        </button>
        <a className="wm-product" href="#/mail" aria-label={PRODUCT}>
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="9" fill="#2f5bd3" />
            <path d="M7 11l9 6 9-6v11H7z" fill="#fff" opacity=".95" />
            <path d="M7 10h18l-9 6z" fill="#c9d6ff" />
          </svg>
          <span>
            Inkwell<b>Mail</b>
          </span>
        </a>
        <label className="wm-search">
          <Icon name="search" />
          <input ref={searchRef} type="search" placeholder={`Search in ${folderName}`} aria-label={`Search in ${folderName}`} value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <AccountMenu boxes={boxes} box={box} signedIn={customer} onPick={pickBox} counts={counts} />
      </header>

      <h1 className="wm-sr">
        {PRODUCT}: {folderName} of {box}
      </h1>
      <div className="wm-body">
        <nav ref={navRef} id="wm-folders" className="wm-nav-pane" aria-label="Folders">
          <ul>
            {FOLDERS.map((f) => {
              const n = f.id === 'inbox' ? unreadIn(all, 'inbox') : f.id === 'spam' ? unreadIn(all, 'spam') : inFolder(all, f.id).length
              return (
                <li key={f.id}>
                  <button type="button" className={folder === f.id ? 'is-on' : ''} aria-current={folder === f.id ? 'page' : undefined} onClick={() => goFolder(f.id)}>
                    <Icon name={f.icon} />
                    <span>{f.name}</span>
                    {n > 0 && <span className={f.id === 'inbox' ? 'wm-count' : 'wm-count wm-count-quiet'}>{n}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
          <div className="wm-quota">
            <div className="wm-quota-bar">
              <span style={{ width: `${Math.max(0.5, (used / QUOTA) * 100)}%` }} />
            </div>
            <span>{sizeText(used)} of 1 GB used</span>
          </div>
          <p className="wm-nav-note">Brightmart sends to this mailbox through its mail server (mail.brightmart.lab). New mail shows here as it is sent.</p>
        </nav>
        {navOpen && <button type="button" className="wm-scrim" aria-label="Close folders" onClick={() => setNavOpen(false)} />}

        <section className="wm-list-pane" aria-label={`${folderName} messages`}>
          <div className="wm-list-bar">
            <label className="wm-check">
              <input
                type="checkbox"
                checked={allChecked}
                ref={(el) => el && (el.indeterminate = someChecked && !allChecked)}
                onChange={(e) => setChecked(e.target.checked ? new Set(list.map((m) => m.key)) : new Set())}
                aria-label="Select all"
                disabled={!list.length}
              />
            </label>
            {picked.length > 0 ? (
              folder === 'trash' ? (
                <>
                  <ToolButton icon="restore" label="Restore" onClick={() => act('restore', picked)} />
                  <ToolButton icon="forever" label="Delete forever" danger onClick={() => act('purge', picked)} />
                </>
              ) : (
                <>
                  <ToolButton icon="read" label="Mark as read" onClick={() => act('read', picked)} />
                  <ToolButton icon="unread" label="Mark as unread" onClick={() => act('unread', picked)} />
                  {folder === 'spam' ? <ToolButton icon="notspam" label="Not spam" onClick={() => act('inbox', picked)} /> : <ToolButton icon="spam" label="Report spam" onClick={() => act('spam', picked)} />}
                  <ToolButton icon="trash" label="Delete" onClick={() => act('trash', picked)} />
                </>
              )
            ) : (
              <span className="wm-list-title">
                <b>{folderName}</b>
                {query ? ` · ${list.length} ${list.length === 1 ? 'result' : 'results'}` : list.length ? ` · ${list.length}` : ''}
              </span>
            )}
            <span className="wm-grow" />
            {folder === 'trash' && list.length > 0 && !picked.length && (
              <button type="button" className="wm-link" onClick={() => act('purge', list.map((m) => m.key))}>
                Empty Trash
              </button>
            )}
          </div>
          {folder === 'trash' && list.length > 0 && <p className="wm-hint">Messages in Trash stay until you delete them forever.</p>}
          {list.length ? (
            <ul className="wm-rows">
              {list.map((m) => (
                <MessageRow key={m.key} m={m} nowStamp={nowStamp} open={open?.key === m.key} checked={checked.has(m.key)} onOpen={openMessage} onCheck={check} />
              ))}
            </ul>
          ) : (
            <div className="wm-list-empty">
              <Icon name={FOLDERS.find((f) => f.id === folder)?.icon} />
              <b>{query ? 'No messages match your search' : folder === 'inbox' ? 'Your inbox is empty' : `Nothing in ${folderName}`}</b>
              <span>{query ? 'Try other words, or clear the search.' : folder === 'inbox' ? 'Place an order in the Brightmart shop: the confirmation arrives here.' : folder === 'spam' ? 'Hooray, no spam here.' : 'Deleted messages show here.'}</span>
              {query && (
                <button type="button" className="wm-link" onClick={() => setQuery('')}>
                  Clear search
                </button>
              )}
            </div>
          )}
        </section>

        <Reader m={open} folder={folder} box={box} clock={state.clock ?? 0} onBack={backToList} onAct={act} onPrev={prev} onNext={next} />
      </div>

      <div role="status" aria-live="polite">
        {toast && (
        <div className="wm-toast">
          <span>{toast.text}</span>
          {toast.open && (
            <button
              type="button"
              onClick={() => {
                goFolder('inbox')
                openMessage(toast.open)
                setToast(null)
              }}
            >
              Open
            </button>
          )}
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                toast.undo()
                setToast(null)
              }}
            >
              Undo
            </button>
          )}
          <button type="button" className="wm-toast-x" aria-label="Dismiss" onClick={() => setToast(null)}>
            ×
          </button>
        </div>
        )}
      </div>
      <LiveTrace app="mail" />
    </div>
  )
}
