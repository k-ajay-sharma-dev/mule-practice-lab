// The model of the customer webmail (#/mail): which mailboxes there are, what is in each folder, and what the customer
// did to a mail (read, unread, moved to Spam or Trash, deleted for good).
//
// The mail itself is the mail server's (state.mailServer of platform-mailserver.js): mail that Brightmart sends to the
// customer domain mail.example lands in the INBOX of a mailbox made for the address. The webmail never changes those
// records. What the customer does is kept apart, in state.webmail, per mailbox:
//   state.webmail[address] = { seen: { key: true | false }, folder: { key: 'inbox' | 'spam' | 'trash' }, purged: { key: true } }
// key: the Message-ID the mail server gave the mail.
import { CUSTOMER_DOMAIN } from '../../lab/platform-mailserver.js'
import { BRIGHTMART_CUSTOMERS } from '../../lab/platform-salesforce.js'
import { CUSTOMER } from '../../lab/brightmart-shop.js'
import { POOL } from '../../lab/brightmart-traffic.js'
import { ENV, stampOf } from '../../lab/brightmart-events.js'
import { readMail, sender } from './transactional.js'

export const FOLDERS = [
  { id: 'inbox', name: 'Inbox', icon: 'inbox' },
  { id: 'sent', name: 'Sent', icon: 'sent' },
  { id: 'spam', name: 'Spam', icon: 'spam' },
  { id: 'trash', name: 'Trash', icon: 'trash' },
]
export const DEFAULT_MAILBOX = CUSTOMER.email
// the folders of the mail server a customer sees, and where the webmail shows them (Sent: what the customer wrote)
const SERVER_FOLDERS = { INBOX: 'inbox', Sent: 'sent', Junk: 'spam' }

export const normal = (address) => String(address ?? '').trim().toLowerCase()
const isCustomer = (address) => normal(address).endsWith(`@${CUSTOMER_DOMAIN}`)
const idNumber = (id) => Number(String(id ?? '').replace(/\D/g, '')) || Infinity

// Every customer mailbox of the practice: the customers Salesforce knows (the Account with its Brightmart customer ID
// and the e-mail of its Contact), the seeded and background customers, and any mailbox the mail server made for an
// address of mail.example. -> [{ email, name, id }], the practice customer first.
export function mailboxesOf(state) {
  const found = new Map()
  const add = (email, name, id) => {
    const key = normal(email)
    if (!isCustomer(key)) return
    const was = found.get(key)
    found.set(key, { email: key, name: was?.name ?? name ?? key, id: was?.id ?? id ?? null })
  }
  add(CUSTOMER.email, CUSTOMER.name, CUSTOMER.id)
  const org = state?.salesforce?.orgs?.[ENV]
  for (const acc of org?.records?.Account ?? []) {
    if (!acc.Brightmart_Customer_Id__c) continue
    const contact = org.records.Contact?.find((c) => c.AccountId === acc.Id && c.Email)
    if (contact) add(contact.Email, acc.Name, acc.Brightmart_Customer_Id__c)
  }
  for (const [name, id, , , , email] of BRIGHTMART_CUSTOMERS) add(email, name, id)
  for (const c of POOL) add(c.email, c.name, c.id)
  for (const address of Object.keys(state?.mailServer?.accounts ?? {})) add(address, null, null)
  return [...found.values()].sort((a, b) => (a.email === DEFAULT_MAILBOX ? -1 : b.email === DEFAULT_MAILBOX ? 1 : idNumber(a.id) - idNumber(b.id) || a.email.localeCompare(b.email)))
}

const EMPTY = { seen: {}, folder: {}, purged: {} }
export const viewOf = (state, address) => ({ ...EMPTY, ...state?.webmail?.[normal(address)] })
export const keyOf = (m, folder = 'INBOX') => m.messageId || `${folder}:${m.uid}`

// The mail of a mailbox, newest first.
// -> [{ key, uid, folder, unread, from: { name, address }, to, cc, subject, date, when, size, attachments, message, mail }]
// message: the mail server's record (read only); mail: readMail(message), the parts of the branded mail.
export function messagesOf(state, address) {
  const acc = state?.mailServer?.accounts?.[normal(address)]
  const view = viewOf(state, address)
  const out = []
  for (const [serverFolder, list] of Object.entries(acc?.folders ?? {})) {
    const base = SERVER_FOLDERS[serverFolder]
    if (!base) continue
    for (const m of list ?? []) {
      if (m.flags?.includes('\\Deleted')) continue
      const key = keyOf(m, serverFolder)
      if (view.purged[key]) continue
      out.push({
        key,
        uid: m.uid,
        folder: view.folder[key] ?? base,
        unread: key in view.seen ? !view.seen[key] : !m.flags?.includes('\\Seen'),
        from: sender(m.from),
        to: m.to ?? [],
        cc: m.cc ?? [],
        subject: m.subject || '(no subject)',
        date: m.date ?? 0,
        when: stampOf(m.date ?? 0),
        size: m.size ?? 0,
        attachments: m.attachments ?? [],
        message: m,
        mail: readMail(m),
      })
    }
  }
  return out.sort((a, b) => b.date - a.date || (b.uid ?? 0) - (a.uid ?? 0))
}

export const inFolder = (messages, folder) => messages.filter((m) => m.folder === folder)
export const unreadIn = (messages, folder) => messages.filter((m) => m.folder === folder && m.unread).length
export const usedBytes = (messages) => messages.reduce((n, m) => n + m.size, 0)

// the mail of a folder that matches a search: sender, addresses, subject and text, every word somewhere
export function search(messages, query) {
  const words = normal(query).split(/\s+/).filter(Boolean)
  if (!words.length) return messages
  return messages.filter((m) => {
    const hay = `${m.from.name} ${m.from.address} ${m.to.join(' ')} ${m.subject} ${m.message.text ?? ''} ${m.mail.orderId ?? ''}`.toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}

// ---------- what the customer does: each returns a new state, the mail server untouched ----------

// a mark for a mail that is no longer on the server is dropped, so state.webmail stays as small as the mailbox
function change(state, address, edit) {
  const box = normal(address)
  const live = new Set(messagesOfServer(state, box))
  const prune = (map) => Object.fromEntries(Object.entries(map).filter(([k]) => live.has(k)))
  const before = viewOf(state, box)
  const next = edit({ seen: { ...before.seen }, folder: { ...before.folder }, purged: { ...before.purged } })
  return { ...state, webmail: { ...state.webmail, [box]: { seen: prune(next.seen), folder: prune(next.folder), purged: prune(next.purged) } } }
}
function messagesOfServer(state, box) {
  const acc = state?.mailServer?.accounts?.[box]
  return Object.entries(acc?.folders ?? {}).flatMap(([f, list]) => (list ?? []).map((m) => keyOf(m, f)))
}

export const setRead = (state, address, keys, read = true) =>
  change(state, address, (v) => {
    for (const k of keys) v.seen[k] = read
    return v
  })

// to: 'inbox' | 'spam' | 'trash'. A mail moved to Spam or Trash counts as read, as most mail programs do.
export const moveTo = (state, address, keys, to) =>
  change(state, address, (v) => {
    for (const k of keys) {
      v.folder[k] = to
      if (to !== 'inbox') v.seen[k] = true
    }
    return v
  })

// back out of Trash or Spam, to the folder the mail server delivered it to
export const restore = (state, address, keys) =>
  change(state, address, (v) => {
    for (const k of keys) delete v.folder[k]
    return v
  })

// deleted for good: the webmail hides it; the mail server keeps its record
export const purge = (state, address, keys) =>
  change(state, address, (v) => {
    for (const k of keys) v.purged[k] = true
    return v
  })
