// Reads a Brightmart mail the way the customer's mail program shows it: the plain text that notifications-sys-api and
// the event consumers send (platform-enterprise-packages.js, brightmart-events.js, brightmart-after.js) becomes the
// parts of a branded transactional e-mail: what kind of mail it is, the greeting, the paragraphs, the order lines and
// total, and the buttons that lead back to the shop. Every sentence of the mail is kept; nothing is made up beyond the
// headline that names the kind of mail. Pure: no React.

const ITEM = /^(\d+) x (.+), EUR (-?[\d.]+)$/
const TOTAL = /^Total EUR (-?[\d.]+)$/
const GREETING = /^(?:hello|hi|dear|good (?:morning|afternoon|evening))\b[^\n]{0,60},?$/i
const SIGNOFF = /^(?:brightmart|the brightmart team|your brightmart team)\.?$/i

// "Brightmart <no-reply@brightmart.example>" -> { name, address }
export function sender(from) {
  const raw = String(from ?? '').trim()
  const m = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/)
  const address = (m ? m[2] : raw).trim().toLowerCase()
  const local = address.split('@')[0] ?? ''
  const guess = /^(no-?reply|noreply|notifications?)$/.test(local) ? domainName(address) : local.replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  return { name: (m && m[1].trim()) || guess || address, address }
}
const domainName = (address) => {
  const d = (address.split('@')[1] ?? '').split('.')[0] ?? ''
  return d ? d.charAt(0).toUpperCase() + d.slice(1) : ''
}
export const isBrightmart = (from) => /@brightmart\.example$/i.test(sender(from).address)

const first = (re, ...texts) => {
  for (const t of texts) {
    const m = String(t ?? '').match(re)
    if (m) return m[1] ?? m[0]
  }
  return null
}
const upper = (p) => p.charAt(0).toUpperCase() + p.slice(1)

const shop = (path = '') => `#/shop${path}`
const ACTIONS = {
  order: (x) => x.orderId && { label: 'View your order', href: shop(`/account/orders/${x.orderId}`) },
  track: (x) => x.orderId && { label: 'Track your parcel', href: shop(`/account/orders/${x.orderId}/tracking`) },
  orders: () => ({ label: 'Your orders', href: shop('/account/orders') }),
  returns: () => ({ label: 'Your returns', href: shop('/account/returns') }),
  account: () => ({ label: 'Your account', href: shop('/account') }),
  shop: () => ({ label: 'Start shopping', href: shop('') }),
}

// The kinds of mail Brightmart sends, told apart by the subject (the body of an order mail is one text for all).
// tone: the colour of the band at the top; icon: the picture next to the headline.
const KINDS = [
  { id: 'refund', test: /refund of .* is on its way/i, eyebrow: 'Refund issued', headline: 'Your refund is on its way', tone: 'ok', icon: 'refund', actions: ['order', 'orders'] },
  { id: 'confirmed', test: /order .* is confirmed/i, eyebrow: 'Order confirmed', headline: 'Thank you for your order', tone: 'brand', icon: 'bag', actions: ['order', 'track'] },
  { id: 'shipped', test: /order .* is on its way/i, eyebrow: 'Shipped', headline: 'Your order is on its way', tone: 'brand', icon: 'truck', actions: ['track', 'order'] },
  { id: 'pickup', test: /ready for pickup/i, eyebrow: 'Ready to collect', headline: 'Your order is ready for pickup', tone: 'sun', icon: 'store', actions: ['order'] },
  { id: 'outOfStock', test: /is cancelled: .* out of stock/i, eyebrow: 'Order cancelled', headline: 'We had to cancel your order', tone: 'bad', icon: 'cancel', actions: ['order', 'shop'] },
  { id: 'cancelled', test: /order .* is cancelled/i, eyebrow: 'Order cancelled', headline: 'Your order is cancelled', tone: 'bad', icon: 'cancel', actions: ['order', 'orders'] },
  { id: 'substitution', test: /replaces/i, eyebrow: 'Order updated', headline: 'We swapped an item in your order', tone: 'sun', icon: 'swap', actions: ['order'] },
  { id: 'partial', test: /back for/i, eyebrow: 'Part refund', headline: 'Part of your order is refunded', tone: 'ok', icon: 'refund', actions: ['order'] },
  { id: 'return', test: /return for order .* registered/i, eyebrow: 'Return registered', headline: 'We have registered your return', tone: 'brand', icon: 'return', actions: ['returns', 'order'] },
  { id: 'points', test: /brightmart points/i, eyebrow: 'Brightmart Rewards', headline: 'Your points balance changed', tone: 'sun', icon: 'star', actions: ['account'] },
  { id: 'welcome', test: /^welcome to brightmart/i, eyebrow: 'Welcome', headline: 'Welcome to Brightmart', tone: 'brand', icon: 'hello', actions: ['shop', 'account'] },
]
const NOTICE = { id: 'notice', eyebrow: 'Brightmart', headline: null, tone: 'brand', icon: 'mail', actions: ['account'] }

// readMail(message) -> { brand, kind, eyebrow, headline, tone, icon, greeting, paragraphs, items, total, orderId,
//   trackingId, refundId, returnId, amount, actions: [{ label, href, primary }], signoff, preview }
export function readMail(m) {
  const subject = String(m?.subject ?? '')
  const text = String(m?.text ?? '').replace(/\r\n?/g, '\n').trim()
  const paras = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  let greeting = null
  let signoff = null
  let items = []
  let total = null
  const paragraphs = []
  paras.forEach((p, i) => {
    const lines = p.split('\n').map((l) => l.trim())
    if (i === 0 && lines.length === 1 && GREETING.test(p)) return void (greeting = p)
    if (i === paras.length - 1 && i > 0 && SIGNOFF.test(p)) return void (signoff = p.replace(/\.$/, ''))
    if (lines.every((l) => ITEM.test(l) || TOTAL.test(l)) && lines.some((l) => ITEM.test(l))) {
      for (const l of lines) {
        const it = l.match(ITEM)
        if (it) items.push({ qty: Number(it[1]), name: it[2], amount: Number(it[3]) })
        else total = Number(l.match(TOTAL)[1])
      }
      return
    }
    // a paragraph after "Hello Mara," starts lower case, as the mail was written; on screen it starts a sentence
    paragraphs.push(greeting && paragraphs.length === 0 ? upper(p) : p)
  })
  const kind = KINDS.find((k) => k.test.test(subject)) ?? NOTICE
  const ids = {
    orderId: first(/\b(O-\d+)\b/, subject, text),
    trackingId: first(/\b(BL-\d+)\b/, text, subject),
    refundId: first(/\b(RF-\d+)\b/, text, subject),
    returnId: first(/\b(R-\d+)\b/, text, subject),
    amount: (() => {
      const a = first(/EUR (-?[\d.]+)/, subject)
      return a == null ? null : Number(a)
    })(),
  }
  const actions = kind.actions
    .filter((id) => id !== 'track' || ids.trackingId || kind.id === 'shipped')
    .map((id) => ACTIONS[id](ids))
    .filter(Boolean)
    .map((a, i) => ({ ...a, primary: i === 0 }))
  const brand = isBrightmart(m?.from)
  return {
    brand,
    kind: kind.id,
    eyebrow: kind.eyebrow,
    headline: kind.headline ?? subject.replace(/^Brightmart:\s*/i, ''),
    tone: kind.tone,
    icon: kind.icon,
    greeting,
    paragraphs,
    items,
    total,
    ...ids,
    actions,
    signoff: signoff ?? (brand ? 'Brightmart' : null),
    preview: previewOf(paragraphs, items, total, text),
  }
}

// the line a mail list shows under the subject
function previewOf(paragraphs, items, total, text) {
  const words = paragraphs.length ? paragraphs.join(' ') : text
  const bought = items.length ? ` ${items.map((i) => `${i.qty} x ${i.name}`).join(', ')}${total != null ? `, total €${total.toFixed(2)}` : ''}` : ''
  return `${words}${bought}`.replace(/\s+/g, ' ').trim().slice(0, 200)
}

export const euro = (n) => `€${(Math.round(Number(n ?? 0) * 100) / 100).toFixed(2)}`
