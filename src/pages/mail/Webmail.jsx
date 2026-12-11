// The customer's webmail (#/mail): the mailbox at the customer's mail provider (mail.example), where the mails that
// Brightmart sends arrive: order confirmations, ready for pickup, refunds, returns, points. It shows the mailbox of the
// customer signed in to the shop ('bm.customer', customer.js), Mara Quinn when nobody is, and lets the learner open the
// mailbox of any other customer as a practice convenience. New mail appears as it is sent, from this tab or another.
// The mail is the mail server's (state.mailServer); what the reader does to it is kept in state.webmail (mailbox.js).
// The customer writes too: Reply, Reply all, Forward and New message send through the provider (customerSend of the
// mail server, a copy in Sent); mail to service@brightmart.example reaches the cases of customer service through
// Email-to-Case (customerMail of brightmart-cases.js).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { saveConsoleNow, useOpenConsole, useSaveConsole } from '../anypoint/OpenConsole.jsx'
import { useCustomer } from '../brightmart/customer.js'
import { stampOf } from '../../lab/brightmart-events.js'
import { customerMail, emailToCase, SERVICE_MAILBOX } from '../../lab/brightmart-cases.js'
import LiveTrace from '../brightmart/LiveTrace.jsx'
import { useTraffic } from '../brightmart/useTraffic.js'
import useDrawerFocus from '../brightmart/useDrawerFocus.js'
import BrandedMail from './BrandedMail.jsx'
import { DEFAULT_MAILBOX, FOLDERS, inFolder, mailboxesOf, messagesOf, moveTo, normal, purge, restore, search, setRead, unreadIn, usedBytes } from './mailbox.js'
import { sender } from './transactional.js'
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
// the single-key shortcuts are on unless the reader turned them off (kept in this browser)
const KEYS_KEY = 'bm.webmail.shortcuts'
const readKeys = () => {
  try {
    return typeof window === 'undefined' || window.localStorage.getItem(KEYS_KEY) !== 'off'
  } catch {
    return true
  }
}
const writeKeys = (on) => {
  try {
    window.localStorage.setItem(KEYS_KEY, on ? 'on' : 'off')
  } catch {
    // storage blocked: the choice lasts for this page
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
  sent: <path d="M4 12 20 4l-4 16-4-7zM12 13l8-9" />,
  compose: <path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" />,
  reply: <path d="M10 8 4 13l6 5M4 13h10a6 6 0 0 1 6 6" />,
  replyAll: <path d="M11 8l-5 5 5 5M7 8l-5 5 5 5M6 13h8a6 6 0 0 1 6 6" />,
  forward: <path d="M14 8l6 5-6 5M20 13H10a6 6 0 0 0-6 6" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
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

// ---------- writing: reply, reply all, forward, new message ----------

// "Ann <ann@x.example>, bob@y.example" -> [{ raw, address }]
const addressesIn = (text) =>
  String(text ?? '')
    .split(/[,;]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((raw) => ({ raw, address: normal(raw.match(/<([^>]*)>/)?.[1] ?? raw) }))
const VALID = /^[^\s@<>(),;:"]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i
const prefixed = (prefix, subject) => (new RegExp(`^${prefix}`, 'i').test(subject) ? subject : `${prefix} ${subject}`)
const EMPTY_DRAFT = { mode: 'new', to: '', cc: '', showCc: false, subject: '', text: '', errors: {} }
const MODE_TITLE = { new: 'New message', reply: 'Reply', replyAll: 'Reply all', forward: 'Forward' }

// the people a reply all goes to besides the sender: the other recipients, without me
function othersOf(m, box) {
  const notMe = (list) => list.filter((a) => normal(sender(a).address) !== box && normal(sender(a).address) !== normal(m.from.address))
  return { to: notMe(m.to), cc: notMe(m.cc) }
}
// the draft of a reply or a forward of message m, as mail programs write it: the subject with Re: or Fwd:, the text
// quoted under a line that says who wrote it when. A reply to a mail I sent goes to its recipients again.
function draftFor(m, mode, box) {
  const text = String(m.message.text ?? '')
  if (mode === 'forward')
    return { ...EMPTY_DRAFT, mode, subject: prefixed('Fwd:', m.subject), text: `\n\n---------- Forwarded message ----------\nFrom: ${m.message.from}\nDate: ${fullTime(m.when)}\nSubject: ${m.subject}\nTo: ${m.to.join(', ')}\n\n${text}` }
  const mine = normal(m.from.address) === box
  const others = othersOf(m, box)
  const to = mine ? m.to : [m.message.from, ...(mode === 'replyAll' ? others.to : [])]
  const cc = mode === 'replyAll' ? others.cc : []
  const quoted = text.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')
  return { ...EMPTY_DRAFT, mode, to: to.join(', '), cc: cc.join(', '), showCc: cc.length > 0, subject: prefixed('Re:', m.subject), text: `\n\nOn ${fullTime(m.when)}, ${m.message.from} wrote:\n${quoted}` }
}
// what stops a send: { to?, cc?, text? }, each a sentence to show under its field
function problemsOf(d) {
  const errors = {}
  const to = addressesIn(d.to)
  const badTo = to.find((a) => !VALID.test(a.address))
  if (!to.length) errors.to = 'Add at least one recipient.'
  else if (badTo) errors.to = `“${badTo.raw}” is not a valid e-mail address.`
  const badCc = addressesIn(d.cc).find((a) => !VALID.test(a.address))
  if (badCc) errors.cc = `“${badCc.raw}” is not a valid e-mail address.`
  if (!d.subject.trim() && !d.text.trim()) errors.text = 'Write a subject or a message.'
  return errors
}

// The compose window: at the bottom right of a wide window, the whole screen on a phone. Esc or Close keeps the
// draft (New message opens it again); Discard drops it. Ctrl+Enter sends.
function Compose({ draft, box, name, onChange, onSend, onClose, onDiscard }) {
  const ref = useRef(null)
  const body = useRef(null)
  useDrawerFocus(true, ref, { onClose })
  // a reply starts in the text, above the quote; a new message or a forward in To (not on Close, the first control)
  useEffect(() => {
    if (draft.mode === 'reply' || draft.mode === 'replyAll') {
      body.current?.focus({ preventScroll: true })
      body.current?.setSelectionRange(0, 0)
      if (body.current) body.current.scrollTop = 0
    } else ref.current?.querySelector('#wm-c-to')?.focus({ preventScroll: true })
  }, [draft.mode])
  const set = (key) => (e) => onChange({ [key]: e.target.value, dirty: true, errors: { ...draft.errors, [key === 'subject' ? 'text' : key]: undefined } })
  const field = (key, label, extra = {}) => {
    const error = draft.errors[key]
    return (
      <div className={`wm-field${error ? ' is-bad' : ''}`}>
        <label htmlFor={`wm-c-${key}`}>{label}</label>
        <input
          id={`wm-c-${key}`}
          type="text"
          inputMode="email"
          autoComplete="email"
          spellCheck={false}
          value={draft[key]}
          onChange={set(key)}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? `wm-c-${key}-error` : undefined}
          {...extra}
        />
        {key === 'to' && !draft.showCc && (
          <button type="button" className="wm-link" onClick={() => onChange({ showCc: true })} aria-label="Add Cc recipients">
            Cc
          </button>
        )}
        {error && (
          <p className="wm-field-error" id={`wm-c-${key}-error`}>
            {error}
          </p>
        )}
      </div>
    )
  }
  return (
    <section ref={ref} className="wm-compose" role="dialog" aria-modal="true" aria-labelledby="wm-c-title" tabIndex={-1}>
      <header className="wm-compose-head">
        <h2 id="wm-c-title">{MODE_TITLE[draft.mode]}</h2>
        <button type="button" className="wm-tool" onClick={onClose} aria-label="Close (the draft is kept)" title="Close (Esc). The draft is kept.">
          <Icon name="close" />
        </button>
      </header>
      <form
        className="wm-compose-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          onSend()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            onSend()
          }
        }}
      >
        <p className="wm-compose-from">
          <span className="wm-muted">From</span> {name} &lt;{box}&gt;
        </p>
        {field('to', 'To', { placeholder: 'name@example.com' })}
        {draft.showCc && field('cc', 'Cc')}
        <div className="wm-field">
          <label htmlFor="wm-c-subject">Subject</label>
          <input id="wm-c-subject" type="text" value={draft.subject} onChange={set('subject')} maxLength={200} aria-describedby={draft.errors.text ? 'wm-c-text-error' : undefined} />
        </div>
        <textarea
          ref={body}
          id="wm-c-text"
          className="wm-compose-text"
          value={draft.text}
          onChange={set('text')}
          aria-label="Message"
          aria-invalid={draft.errors.text ? 'true' : undefined}
          aria-describedby={draft.errors.text ? 'wm-c-text-error' : undefined}
        />
        {draft.errors.text && (
          <p className="wm-field-error wm-compose-text-error" id="wm-c-text-error">
            {draft.errors.text}
          </p>
        )}
        <div className="wm-compose-foot">
          <button type="submit" className="wm-send" title="Send (Ctrl+Enter)" aria-keyshortcuts="Control+Enter">
            <Icon name="sent" />
            Send
          </button>
          <span className="wm-grow" />
          <ToolButton icon="trash" label="Discard draft" danger onClick={onDiscard} />
        </div>
      </form>
    </section>
  )
}

// ---------- the mailbox switcher ----------

function AccountMenu({ boxes, box, signedIn, onPick, counts, shortcuts, onShortcuts }) {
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
          {/* single-key shortcuts can be turned off (WCAG 2.1.4), for speech input and for those who type by accident */}
          <label className="wm-menu-switch">
            <input type="checkbox" checked={shortcuts} onChange={(e) => onShortcuts(e.target.checked)} />
            <span>
              Keyboard shortcuts
              <small>c new, r reply, a reply all, f forward, j and k next and previous, u unread, # delete, / search</small>
            </span>
          </label>
        </div>
      )}
    </div>
  )
}

// ---------- the list ----------

function MessageRow({ m, nowStamp, open, checked, onOpen, onCheck, sentList }) {
  // in Sent a row names the recipients, as mail programs do
  const first = sentList ? sender(m.to[0] ?? '') : m.from
  const who = sentList ? `To: ${m.to.map((a) => sender(a).name).join(', ')}` : m.from.name
  return (
    <li className={`wm-row${m.unread ? ' is-unread' : ''}${open ? ' is-open' : ''}${checked ? ' is-checked' : ''}`}>
      <label className="wm-check" onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" checked={checked} onChange={(e) => onCheck(m.key, e.target.checked)} aria-label={`Select: ${m.subject}`} />
      </label>
      <button type="button" className="wm-row-main" data-key={m.key} onClick={() => onOpen(m.key)} aria-current={open ? 'true' : undefined}>
        <Avatar name={first.name} address={first.address} brand={!sentList && m.mail.brand} />
        <span className="wm-row-text">
          <span className="wm-row-top">
            <span className="wm-row-from">{who}</span>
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

function Reader({ m, folder, box, clock, onBack, onAct, onPrev, onNext, onWrite }) {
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
  // Reply all only where it reaches more than Reply does
  const others = othersOf(m, box)
  const canReplyAll = normal(m.from.address) === box ? m.to.length + m.cc.length > 1 : others.to.length + others.cc.length > 0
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
            {folder !== 'sent' && <ToolButton icon="spam" label="Report spam" onClick={() => onAct('spam', [m.key])} />}
          </>
        )}
        <ToolButton icon="unread" label="Mark as unread" onClick={() => onAct('unread', [m.key])} />
        {folder !== 'spam' && (
          <span className="wm-write-tools">
            <ToolButton icon="reply" label="Reply" onClick={() => onWrite('reply', m)} />
            {canReplyAll && <ToolButton icon="replyAll" label="Reply all" onClick={() => onWrite('replyAll', m)} />}
            <ToolButton icon="forward" label="Forward" onClick={() => onWrite('forward', m)} />
          </span>
        )}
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
      <div className="wm-reader-scroll" tabIndex={0} role="region" aria-label="Message">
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
        {folder !== 'spam' && (
          <div className="wm-reply-row">
            <button type="button" className="wm-pill" onClick={() => onWrite('reply', m)} title="Reply (r)">
              <Icon name="reply" />
              Reply
            </button>
            {canReplyAll && (
              <button type="button" className="wm-pill" onClick={() => onWrite('replyAll', m)} title="Reply all (a)">
                <Icon name="replyAll" />
                Reply all
              </button>
            )}
            <button type="button" className="wm-pill" onClick={() => onWrite('forward', m)} title="Forward (f)">
              <Icon name="forward" />
              Forward
            </button>
          </div>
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
  const toastRef = useRef(null)
  const [shortcuts, setShortcuts] = useState(readKeys)
  // the message being written: { ...EMPTY_DRAFT, open }; closed with content it is kept until sent or discarded
  const [draft, setDraft] = useState(null)
  const composing = Boolean(draft?.open)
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

  // ---------- writing ----------
  const me = boxes.find((b) => b.email === box) ?? { email: box, name: box }
  // a draft is worth keeping once the customer typed in it (a reply opened and closed again is not)
  const hasText = (d) => Boolean(d?.dirty)
  // mode: 'new' | 'reply' | 'replyAll' | 'forward'; a draft being written is not thrown away for another
  const write = (mode, m = null) => {
    if (hasText(draft)) {
      if (!draft.open) setDraft({ ...draft, open: true })
      else document.getElementById('wm-c-text')?.focus()
      if (mode !== 'new' || draft.open) setToast({ text: 'Finish or discard the message you are writing first.', at: Date.now() })
      return
    }
    setDraft({ ...(m ? draftFor(m, mode, box) : EMPTY_DRAFT), open: true })
  }
  const closeDraft = () => {
    if (hasText(draft)) {
      setDraft((d) => ({ ...d, open: false }))
      setToast({ text: 'Draft kept. New message opens it again.', at: Date.now() })
    } else setDraft(null)
  }
  const discardDraft = () => {
    setDraft(null)
    setToast({ text: 'Draft discarded.', at: Date.now() })
  }
  const sendDraft = () => {
    const errors = problemsOf(draft)
    if (Object.keys(errors).length) {
      setDraft((d) => ({ ...d, errors }))
      // the focus goes to the first field to correct, whose message the screen reader then reads
      // (Ctrl+Enter in that very field: it leaves and comes back, so the reader announces the field and its error)
      setTimeout(() => {
        const el = document.getElementById(errors.to ? 'wm-c-to' : errors.cc ? 'wm-c-cc' : 'wm-c-text')
        if (el && el === document.activeElement) document.getElementById('wm-c-title')?.closest('[role="dialog"]')?.focus?.()
        el?.focus()
      }, 0)
      return
    }
    // sent on the newest console (what another tab saved meanwhile included), so nothing of it is written over
    let r = null
    const mail = { from: `${me.name} <${box}>`, to: addressesIn(draft.to).map((a) => a.raw), cc: addressesIn(draft.cc).map((a) => a.raw), subject: draft.subject.trim(), text: draft.text }
    setState((s) => {
      r = customerMail(s, box, mail)
      return r.result?.ok ? r.state : s
    })
    if (!r?.result?.ok) {
      setToast({ text: `Not sent: ${r?.result?.error ?? 'the mail provider did not take the message'}.`, at: Date.now() })
      return
    }
    saveConsoleNow()
    setDraft(null)
    setToast({ text: 'Message sent.', open: r.result.messageId, folder: 'sent', at: Date.now(), sent: true })
  }

  const pickBox = (email) => {
    const mine = normal(customer?.email ?? DEFAULT_MAILBOX)
    const next = email === mine ? null : email
    writePick(next)
    setPick(next)
    setOpenKey(null)
    setChecked(new Set())
    setQuery('')
    setFolder('inbox')
    setDraft(null)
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
      // right after a send (the auto-response of customer service, a bounce) the notice says both
      const text = fresh.length === 1 ? `New message from ${fresh[0].from.name}: ${fresh[0].subject}` : `${fresh.length} new messages`
      if (fresh.length) setToast((t) => ({ text: t?.sent && Date.now() - t.at < 2000 ? `Message sent. ${text}` : text, open: fresh.length === 1 ? fresh[0].key : null, folder: 'inbox', at: Date.now(), fresh: true }))
    }
    known.current = { box, keys }
  }, [all, box])
  // checking for new mail, as a mail program does over IMAP IDLE: every few seconds and when the tab is shown again or
  // gets the focus. It takes over what another tab delivered meanwhile (a reply from the service console, the work of
  // a tab that was hidden), and Email-to-Case takes a customer mail it could not take when it was sent.
  const failed = useRef(null)
  useEffect(() => {
    const check = () => {
      let changed = false
      setState((s) => {
        const pending = s?.mailServer?.accounts?.[SERVICE_MAILBOX]?.folders?.INBOX
        const mark = `${pending?.length ?? 0}:${pending?.at(-1)?.uid ?? 0}`
        // a run Email-to-Case could not do (IMAP refused) is not tried again until new mail comes
        if (failed.current === mark) return s
        const r = emailToCase(s)
        failed.current = r.ok ? null : mark
        changed = r.state !== s
        return r.state
      })
      if (changed) saveConsoleNow()
    }
    const onShow = () => document.visibilityState === 'visible' && check()
    const timer = setInterval(check, 5000)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', onShow)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [setState])
  // the notice goes after a few seconds, but not while the pointer is on it or the focus in it (its Undo or Open)
  useEffect(() => {
    if (!toast) return undefined
    let t
    const tick = () => {
      const el = toastRef.current
      if (el && (el.matches(':hover') || el.contains(document.activeElement))) t = setTimeout(tick, 1000)
      else setToast(null)
    }
    t = setTimeout(tick, toast.fresh ? 8000 : 6000)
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

  // keyboard: j and k move, Delete or # deletes, u marks unread, / searches, Escape closes, c writes a new message,
  // r replies, a replies to all, f forwards (none while the compose window is open)
  const index = open ? list.findIndex((m) => m.key === open.key) : -1
  const prev = index > 0 ? () => openMessage(list[index - 1].key) : null
  const next = index >= 0 && index < list.length - 1 ? () => openMessage(list[index + 1].key) : null
  useEffect(() => {
    const at = open ? list.findIndex((m) => m.key === open.key) : -1
    const prev = at > 0 ? () => openMessage(list[at - 1].key) : null
    const next = at >= 0 && at < list.length - 1 ? () => openMessage(list[at + 1].key) : null
    const onKey = (e) => {
      if (composing || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable) return
      // with the shortcuts off, only Escape and the arrows (not character keys) still work
      if (!shortcuts && !/^(Escape|Arrow)/.test(e.key)) return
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
      else if (e.key === 'c') write('new')
      else if ((e.key === 'r' || e.key === 'f' || e.key === 'a') && open && folder !== 'spam') write({ r: 'reply', f: 'forward', a: 'replyAll' }[e.key], open)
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
        <AccountMenu
          boxes={boxes}
          box={box}
          signedIn={customer}
          onPick={pickBox}
          counts={counts}
          shortcuts={shortcuts}
          onShortcuts={(on) => {
            writeKeys(on)
            setShortcuts(on)
          }}
        />
      </header>

      <h1 className="wm-sr">
        {PRODUCT}: {folderName} of {box}
      </h1>
      <div className="wm-body">
        <nav ref={navRef} id="wm-folders" className="wm-nav-pane" aria-label="Folders">
          <button
            type="button"
            className="wm-compose-btn"
            onClick={() => {
              // the compose window gives the focus back to what had it: the Folders button, not this one in the closed drawer
              if (navOpen) burgerRef.current?.focus()
              setNavOpen(false)
              write('new')
            }}
            title="New message (c)"
            aria-label={draft && !draft.open ? 'New message: open the kept draft' : 'New message'}
          >
            <Icon name="compose" />
            <span>{draft && !draft.open ? 'Draft' : 'New message'}</span>
          </button>
          <ul>
            {FOLDERS.map((f) => {
              const n = f.id === 'inbox' ? unreadIn(all, 'inbox') : f.id === 'spam' ? unreadIn(all, 'spam') : f.id === 'trash' ? inFolder(all, f.id).length : 0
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
                  {folder === 'spam' ? <ToolButton icon="notspam" label="Not spam" onClick={() => act('inbox', picked)} /> : folder !== 'sent' && <ToolButton icon="spam" label="Report spam" onClick={() => act('spam', picked)} />}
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
                <MessageRow key={m.key} m={m} nowStamp={nowStamp} open={open?.key === m.key} checked={checked.has(m.key)} onOpen={openMessage} onCheck={check} sentList={normal(m.from.address) === box} />
              ))}
            </ul>
          ) : (
            <div className="wm-list-empty">
              <Icon name={FOLDERS.find((f) => f.id === folder)?.icon} />
              <b>{query ? 'No messages match your search' : folder === 'inbox' ? 'Your inbox is empty' : `Nothing in ${folderName}`}</b>
              <span>{query ? 'Try other words, or clear the search.' : folder === 'inbox' ? 'Place an order in the Brightmart shop: the confirmation arrives here.' : folder === 'spam' ? 'Hooray, no spam here.' : folder === 'sent' ? 'Messages you send show here. Write to service@brightmart.example to reach Brightmart Customer Service.' : 'Deleted messages show here.'}</span>
              {query && (
                <button type="button" className="wm-link" onClick={() => setQuery('')}>
                  Clear search
                </button>
              )}
            </div>
          )}
        </section>

        <Reader m={open} folder={folder} box={box} clock={state.clock ?? 0} onBack={backToList} onAct={act} onPrev={prev} onNext={next} onWrite={write} />
      </div>
      {/* hidden, not removed, while writing: the focus comes back to it when the compose window closes */}
      <button type="button" className="wm-fab" hidden={composing} onClick={() => write('new')} aria-label={draft ? 'New message: open the kept draft' : 'New message'}>
        <Icon name="compose" />
        <span>{draft ? 'Draft' : 'New message'}</span>
      </button>
      {composing && <Compose draft={draft} box={box} name={me.name} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} onSend={sendDraft} onClose={closeDraft} onDiscard={discardDraft} />}

      <div role="status" aria-live="polite">
        {toast && (
        <div className="wm-toast" ref={toastRef}>
          <span>{toast.text}</span>
          {toast.open && (
            <button
              type="button"
              onClick={() => {
                goFolder(toast.folder ?? 'inbox')
                openMessage(toast.open)
                setToast(null)
              }}
            >
              {toast.folder === 'sent' ? 'View message' : 'Open'}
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
