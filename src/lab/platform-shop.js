// The shop data of the Brightmart apps (state.shop): the articles, the prices, and what the APIs answer once the web
// shop or the phone has been used. platform-enterprise-packages.js asks here before it answers with the example of a
// route. Without state.shop nothing here runs, so the console and the labs keep their sample answers (order O-2001 and
// so on). This file imports nothing, so the packages can load it without an import cycle.
//
// The trade price list and the business accounts of the Partner portal are here too (TRADE_ACCOUNTS, tradeQuoteIn).
//
// state.shop = { orders: [order], stock: { [sku]: number }, seq, profile?, sales: { [orderId]: SAP sales order } }
//   seq: the order numbers used so far
// order = { orderId, trackingId, status, items: [{ sku, name, qty, price }], total, placedAt, customerId, channel,
//   subtotal, discount, delivery, fulfilment: delivery | pickup | curbside | ship, substitutions: boolean, promo,
//   salesOrder, returnId?, refundId? }

export const DEPARTMENTS = [
  { id: 'fruit-veg', name: 'Fruit and veg', blurb: 'Picked ripe, packed loose where we can', colour: '#2f7d32' },
  { id: 'bakery', name: 'Bakery', blurb: 'Baked every night', colour: '#a05a1c' },
  { id: 'dairy-eggs', name: 'Dairy and eggs', blurb: 'Kept cold all the way', colour: '#1565a8' },
  { id: 'drinks', name: 'Drinks', blurb: 'Plant drinks, juices and water', colour: '#00796b' },
  { id: 'pantry', name: 'Pantry', blurb: 'The cupboard basics', colour: '#8d4004' },
  { id: 'frozen', name: 'Frozen', blurb: 'Frozen within hours', colour: '#3949ab' },
  { id: 'household', name: 'Household', blurb: 'Cleaning and paper goods', colour: '#6a3d9a' },
  { id: 'care', name: 'Personal care', blurb: 'Soap, teeth and skin', colour: '#ad1457' },
]

// stock: what the shop starts with (H-100 starts with what SAP has available, see brightmart-shop.js). store: on the
// shelf of the store. art: the drawing of the pack.
const p = (sku, department, name, price, unit, stock, store, art, about, more = {}) => ({ sku, department, category: DEPARTMENTS.find((d) => d.id === department).name, name: `Brightmart ${name}`, price, unit, stock, store, art, about, origin: 'Packed for Brightmart', storage: 'Store in a cool, dry place', allergens: 'None to declare', tags: [], chilled: false, ...more })
const COLD = { chilled: true, storage: 'Keep refrigerated' }
const FROZEN = { chilled: true, storage: 'Keep frozen at -18 C' }

export const PRODUCTS = [
  p('H-100', 'drinks', 'Oat Milk 1L', 1.99, '1 L carton', 340, 14, { kind: 'carton', colour: '#0b6b53', label: 'OAT' }, 'A dairy-free oat drink for cereal, coffee and cooking.', { tags: ['Vegan'], allergens: 'Oats (gluten)', origin: 'Oats from Ireland', storage: 'Store in a cool, dry place. Refrigerate once opened.' }),
  p('H-200', 'bakery', 'Sourdough Loaf', 2.8, '400 g loaf', 12, 31, { kind: 'loaf', colour: '#b97a3a', label: 'SOUR' }, 'A crusty loaf, proved slowly overnight.', { tags: ['Vegan'], allergens: 'Wheat (gluten)', storage: 'Best on the day. Freezes well.' }),
  p('H-300', 'dairy-eggs', 'Free Range Eggs', 2.4, 'Box of 6', 18, 9, { kind: 'eggs', colour: '#c9955a', label: 'EGGS' }, 'Six medium eggs from free range hens.', { ...COLD, allergens: 'Eggs' }),
  p('H-400', 'fruit-veg', 'Bananas', 1.6, 'Bunch of 5', 30, 22, { kind: 'banana', colour: '#e8b90c', label: '5' }, 'Sold slightly green, so they last the week.', { tags: ['Vegan'], origin: 'Grown in Colombia', storage: 'Keep at room temperature' }),
  p('H-500', 'pantry', 'Ground Coffee', 3.9, '227 g bag', 4, 3, { kind: 'bag', colour: '#5b3a29', label: 'COFFEE' }, 'A medium roast for filter and cafetiere. Small batches.', { tags: ['Vegan'], origin: 'Beans from Brazil and Peru' }),
  p('H-600', 'pantry', 'Tomato Passata', 1.1, '500 g jar', 25, 17, { kind: 'jar', colour: '#c62828', label: 'PASSATA' }, 'Sieved tomatoes and nothing else.', { tags: ['Vegan'], origin: 'Tomatoes from Italy' }),
  p('H-101', 'drinks', 'Orange Juice', 2.2, '1 L carton', 28, 12, { kind: 'carton', colour: '#ef7d00', label: 'JUICE' }, 'Not from concentrate, with the bits left in.', { ...COLD, tags: ['Vegan'] }),
  p('H-102', 'drinks', 'Sparkling Water', 0.65, '1.5 L bottle', 60, 40, { kind: 'bottle', colour: '#2a8fbd', label: 'FIZZ' }, 'Spring water with a lively sparkle.', { tags: ['Vegan'] }),
  p('H-103', 'drinks', 'Breakfast Tea', 1.85, '80 bags', 35, 16, { kind: 'box', colour: '#7b2d26', label: 'TEA' }, 'A strong blend that takes milk well.', { tags: ['Vegan'], origin: 'Leaves from Kenya and Assam' }),
  p('H-201', 'bakery', 'Butter Croissants', 2.5, 'Pack of 4', 16, 8, { kind: 'tray', colour: '#d08a2e', label: '4' }, 'All butter, flaky, ready to warm.', { allergens: 'Wheat (gluten), milk, eggs' }),
  p('H-202', 'bakery', 'Seeded Rolls', 1.7, 'Pack of 6', 22, 11, { kind: 'tray', colour: '#9c6b30', label: '6' }, 'Soft rolls with five kinds of seed.', { tags: ['Vegan'], allergens: 'Wheat (gluten), sesame' }),
  p('H-203', 'bakery', 'Cinnamon Buns', 2.9, 'Pack of 2', 6, 4, { kind: 'tray', colour: '#8a4b2a', label: '2' }, 'Two large buns with a thin sugar glaze.', { allergens: 'Wheat (gluten), milk' }),
  p('H-301', 'dairy-eggs', 'Whole Milk 2L', 1.75, '2 L bottle', 45, 24, { kind: 'bottle', colour: '#1e63b5', label: 'MILK' }, 'Pasteurised whole milk from local farms.', { ...COLD, allergens: 'Milk' }),
  p('H-302', 'dairy-eggs', 'Natural Yogurt', 1.35, '500 g tub', 20, 13, { kind: 'tub', colour: '#4b8bbe', label: 'YOGURT' }, 'Thick, unsweetened, live cultures.', { ...COLD, allergens: 'Milk' }),
  p('H-303', 'dairy-eggs', 'Mature Cheddar', 3.25, '350 g block', 14, 10, { kind: 'wedge', colour: '#f0a202', label: 'CHEDDAR' }, 'Aged for twelve months.', { ...COLD, allergens: 'Milk' }),
  p('H-401', 'fruit-veg', 'Gala Apples', 1.9, 'Bag of 6', 40, 26, { kind: 'apple', colour: '#c0392b', label: '6' }, 'Sweet and crisp.', { tags: ['Vegan'], origin: 'Grown in France' }),
  p('H-402', 'fruit-veg', 'Carrots', 0.85, '1 kg bag', 50, 33, { kind: 'carrot', colour: '#e8711a', label: '1KG' }, 'Washed and ready to peel.', { tags: ['Vegan'], origin: 'Grown in Ireland' }),
  p('H-403', 'fruit-veg', 'Baby Spinach', 1.45, '200 g bag', 9, 5, { kind: 'bag', colour: '#2e7d32', label: 'SPINACH' }, 'Young leaves, washed.', { ...COLD, tags: ['Vegan'], origin: 'Grown in Spain' }),
  p('H-601', 'pantry', 'Spaghetti', 0.95, '500 g pack', 55, 30, { kind: 'box', colour: '#c98a00', label: 'PASTA' }, 'Durum wheat, bronze cut.', { tags: ['Vegan'], allergens: 'Wheat (gluten)' }),
  p('H-602', 'pantry', 'Basmati Rice', 2.3, '1 kg bag', 32, 18, { kind: 'bag', colour: '#6d7f3f', label: 'RICE' }, 'Long grain, aged.', { tags: ['Vegan'], origin: 'Grown in India' }),
  p('H-603', 'pantry', 'Olive Oil', 6.4, '750 ml bottle', 15, 7, { kind: 'bottle', colour: '#6b7d1e', label: 'OLIVE' }, 'Extra virgin, cold extracted.', { tags: ['Vegan'], origin: 'Olives from Greece' }),
  p('H-701', 'frozen', 'Garden Peas', 1.25, '900 g bag', 38, 15, { kind: 'bag', colour: '#388e3c', label: 'PEAS' }, 'Frozen within hours of picking.', { ...FROZEN, tags: ['Vegan'] }),
  p('H-702', 'frozen', 'Margherita Pizza', 2.75, '340 g', 21, 9, { kind: 'box', colour: '#b23a2f', label: 'PIZZA' }, 'Stone baked base, mozzarella and basil.', { ...FROZEN, allergens: 'Wheat (gluten), milk' }),
  p('H-703', 'frozen', 'Vanilla Ice Cream', 2.95, '900 ml tub', 11, 6, { kind: 'tub', colour: '#8e6fb0', label: 'VANILLA' }, 'Made with fresh cream.', { ...FROZEN, allergens: 'Milk, eggs' }),
  p('H-801', 'household', 'Washing Up Liquid', 1.15, '750 ml bottle', 42, 20, { kind: 'bottle', colour: '#00897b', label: 'DISH' }, 'Lemon scented, plant based cleaners.'),
  p('H-802', 'household', 'Kitchen Roll', 2.1, '2 rolls', 33, 19, { kind: 'roll', colour: '#7b68b5', label: '2' }, 'Strong two ply sheets from recycled paper.'),
  p('H-803', 'household', 'Laundry Liquid', 4.8, '1.5 L, 30 washes', 17, 8, { kind: 'bottle', colour: '#4a3f9b', label: 'WASH' }, 'Works at 30 degrees.'),
  p('H-804', 'household', 'Bin Liners', 1.4, 'Roll of 20', 26, 14, { kind: 'roll', colour: '#455a64', label: '20' }, 'Drawstring liners, 50 litres.'),
  p('H-901', 'care', 'Hand Soap', 1.3, '300 ml pump', 29, 12, { kind: 'pump', colour: '#d81b60', label: 'SOAP' }, 'Gentle soap with oat extract.'),
  p('H-902', 'care', 'Mint Toothpaste', 1.55, '100 ml tube', 37, 21, { kind: 'tube', colour: '#0097a7', label: 'MINT' }, 'With fluoride.'),
  p('H-903', 'care', 'Everyday Shampoo', 2.65, '400 ml bottle', 19, 10, { kind: 'pump', colour: '#7e57c2', label: 'HAIR' }, 'For all hair types.'),
  p('H-904', 'care', 'Moisturising Cream', 3.45, '200 ml jar', 8, 5, { kind: 'jar', colour: '#c2185b', label: 'CREAM' }, 'Unscented, for dry skin.'),
]
export const productOf = (sku) => PRODUCTS.find((x) => x.sku === sku)
export const departmentOf = (id) => DEPARTMENTS.find((d) => d.id === id)

export const FULFILMENT = [
  { id: 'delivery', name: 'Home delivery', fee: 3.5, freeOver: 30, when: 'Delivered in 2 days, 8am to 8pm', days: 2 },
  { id: 'pickup', name: 'Pick up in store', fee: 0, freeOver: 0, when: 'Ready tomorrow from 10am at Brightmart Quay Street', days: 1 },
  { id: 'curbside', name: 'Curbside pickup', fee: 0, freeOver: 0, when: 'Ready tomorrow from 10am. We bring it to your car at Brightmart Quay Street', days: 1 },
  { id: 'ship', name: 'Ship by parcel', fee: 4.95, freeOver: 50, when: 'Parcel post, 3 days. No chilled or frozen goods', days: 3 },
]
export const fulfilmentOf = (id) => FULFILMENT.find((f) => f.id === id) ?? FULFILMENT[0]

// ---------- the order mails ----------
// One text for every mail about a shop order, so the mail of notifications-sys-api (during a call) and the mail sent
// from the bus (brightmart-events.js) say the same. The lines add up to the total: the promotion and the delivery fee
// are lines of their own, as on the till receipt. A pickup order says where and when to collect it, a carrier order its
// tracking number. Names are the shop's, without the "Brightmart" of the article master.
export const STORE_NAME = 'Brightmart Quay Street'
export const PICKUP_DAYS = 3 // the bags wait this long at the store, then the order is cancelled (brightmart-sor.js)
export const PICKUP_REMINDER = 24 * 3600000 // a reminder once they waited a day
const atStoreWay = (order) => order?.fulfilment === 'pickup' || order?.fulfilment === 'curbside'
const eur = (n) => `EUR ${Number(n ?? 0).toFixed(2)}`
const shopName = (name) => String(name ?? '').replace(/^Brightmart /, '')
// kinds: confirmed, shipped, ready, reminder, delivered, collected, missed, cancelled, update (the order as it is now)
export const MAIL_KINDS = [
  ['shipped', /is on its way$/],
  ['ready', /is ready for pickup$/],
  ['reminder', /is waiting for you$/],
  ['delivered', /is delivered$/],
  ['collected', /^Thank you for collecting/],
  ['missed', /^We missed you/],
  ['cancelled', /is cancelled$/],
  ['confirmed', /is confirmed$/],
]
export const mailKindOf = (subject) => (subject ? (MAIL_KINDS.find(([, re]) => re.test(subject))?.[0] ?? 'update') : 'confirmed')
// orderMail(kind, order, { sor, day: (t) => 'YYYY-MM-DD', now, name, subject, signedBy, refundId, uncollected, readyAt })
export function orderMail(kind, order, { sor, day = (t) => String(t), now = 0, name = 'customer', subject, signedBy, refundId, uncollected, readyAt } = {}) {
  const id = order.orderId
  const way = fulfilmentOf(order.fulfilment)
  const store = atStoreWay(order)
  const carrier = order.fulfilment === 'ship' ? 'Kestrel Parcel' : 'Bayline Logistics'
  const due = day((order.placedAt ?? now) + way.days * DAY)
  const slot = order.slot ? `, ${order.slot}` : ''
  const until = day((readyAt ?? now) + PICKUP_DAYS * DAY)
  const items = order.items ?? []
  const promo = order.discount > 0 ? promosIn(sor).find((x) => x.code === order.promo) : null
  const lines = items.length
    ? [
        ...items.map((i) => `${i.qty} x ${shopName(i.name)}, ${eur(i.price * i.qty)}`),
        ...(order.discount > 0 ? [`${order.promo ?? 'Promotion'}${promo?.text ? ` ${promo.text}` : ''}: -${eur(order.discount)}`] : []),
        ...(order.delivery > 0 ? [`${way.name}: ${eur(order.delivery)}`] : []),
        `Total ${eur(order.total)}`,
      ].join('\n')
    : ''
  const collect = order.fulfilment === 'curbside' ? `Park outside the store and tap "I'm here" in the app: we bring it to your car.` : `Show the order number at the pickup desk of ${STORE_NAME}.`
  const texts = {
    confirmed: [`Your Brightmart order ${id} is confirmed`, `thank you for your order ${id}. ${store ? `We pick it at ${STORE_NAME} and email you when it is ready to collect, on ${due}${slot}.` : `We pack it and send it with ${carrier}, tracking number ${order.trackingId}. It arrives on ${due}${slot}.`}`],
    shipped: [`Your Brightmart order ${id} is on its way`, `your order ${id} has left our warehouse with ${carrier}, tracking number ${order.trackingId}. It arrives on ${due}${slot}.`],
    ready: [`Your Brightmart order ${id} is ready for pickup`, `your order ${id} is ready at ${STORE_NAME}. ${collect} Please collect it by ${until}. The payment is taken when you collect it.`],
    reminder: [`Your Brightmart order ${id} is waiting for you`, `your order ${id} is still waiting at ${STORE_NAME}. ${collect} If it is not collected by ${until} we cancel it and release the payment.`],
    delivered: [`Your Brightmart order ${id} is delivered`, `${carrier} delivered your order ${id}${signedBy ? `, signed for by ${signedBy}` : ''}. Something not right? Reply to this mail or return it from your account.`],
    collected: [`Thank you for collecting your Brightmart order ${id}`, `you collected your order ${id} at ${STORE_NAME}. The payment of ${eur(order.total)} is taken from your card now.`],
    missed: [`We missed you: your Brightmart order ${id}`, `${carrier} tried to deliver your order ${id} but nobody was in. They try again on the next working day: tracking number ${order.trackingId}.`],
    cancelled: [`Your Brightmart order ${id} is cancelled`, `your order ${id} is cancelled${uncollected ? ` because it was not collected at ${STORE_NAME} within ${PICKUP_DAYS} days` : ''}. ${refundId ? `The refund ${refundId} goes back to your card.` : 'No money was taken from your card: the payment is released.'}`],
    update: [subject ?? `Your Brightmart order ${id}`, `this is your order ${id} as it is now.`],
  }
  const [s, words] = texts[kind] ?? texts.update
  const listed = kind !== 'cancelled' && kind !== 'missed' && kind !== 'delivered' && lines
  return { subject: subject ?? s, text: `Hello ${name},\n\n${words}${listed ? `\n\n${lines}` : ''}\n\nBrightmart` }
}

export const PROMOS = [
  { code: 'WELCOME5', text: 'EUR 5 off a basket of EUR 25 or more', min: 25, off: (items, sum) => Math.min(5, sum) },
  { code: 'FRESH10', text: '10% off fruit, veg and bakery', min: 0, off: (items) => items.reduce((n, i) => n + (['fruit-veg', 'bakery'].includes(productOf(i.sku)?.department) ? 0.1 * i.price * i.qty : 0), 0) },
]

const money = (n) => Math.round(n * 100) / 100
// What a basket costs. The shop shows it and orders-prc-api charges it, so both use this.
// items: [{ sku, qty }] -> { items, subtotal, discount, delivery, total, promo, promoError, toFree }
export function quote(items, fulfilment = 'delivery', code = '') {
  const priced = items.map((i) => ({ sku: String(i?.sku), name: productOf(i?.sku)?.name ?? String(i?.sku), qty: Number(i?.qty), price: productOf(i?.sku)?.price ?? 0 }))
  const subtotal = money(priced.reduce((n, i) => n + i.price * i.qty, 0))
  const wanted = String(code ?? '').trim().toUpperCase()
  const promo = PROMOS.find((x) => x.code === wanted)
  let discount = 0
  let promoError = null
  if (wanted && !promo) promoError = `${wanted} is not a code we know`
  else if (promo && subtotal < promo.min) promoError = `${promo.code} needs a basket of EUR ${promo.min.toFixed(2)} or more`
  else if (promo) discount = money(promo.off(priced, subtotal))
  if (promo && !promoError && !discount) promoError = `${promo.code} does not apply to anything in your basket`
  const how = fulfilmentOf(fulfilment)
  const delivery = how.fee && !(how.freeOver && subtotal >= how.freeOver) ? how.fee : 0
  return { items: priced, subtotal, discount, delivery, total: money(subtotal - discount + delivery), promo: discount ? promo.code : null, promoError, toFree: delivery && how.freeOver ? money(how.freeOver - subtotal) : 0 }
}

// ---------- the master data of the systems of record (state.systemsOfRecord, see brightmart-sor.js) ----------
// `sor` is state.systemsOfRecord, or undefined: then every answer is the one of the articles above. brightmart-sor.js
// shows the same data in the apps of the systems, so a change made there is what the APIs answer.

// The price engine: { list, sale } of an article
export function priceIn(sor, sku) {
  const base = productOf(sku)?.price ?? 0
  return { list: base, sale: base, ...sor?.pricing?.prices?.[sku] }
}
// The article as the PIM has published it, with the selling price of the price engine
export function productIn(sor, sku) {
  const base = productOf(sku)
  if (!base) return null
  const price = priceIn(sor, sku)
  return { ...base, ...sor?.pim?.[sku]?.published, price: price.sale, listPrice: price.list }
}
export const DEFAULT_PROMOS = [
  { code: 'WELCOME5', text: 'EUR 5 off a basket of EUR 25 or more', kind: 'amount', value: 5, min: 25, department: '', active: true },
  { code: 'FRESH10', text: '10% off fruit, veg and bakery', kind: 'percent', value: 10, min: 0, department: 'fruit-veg,bakery', active: true },
]
export const promosIn = (sor) => sor?.pricing?.promos ?? DEFAULT_PROMOS

// ---------- trade: the business customers of the Partner portal ----------
// Each has its own account number (B-...), a Salesforce business account with that External ID, and a sold-to party in
// SAP (platform-sap.js newSapSystem). Their orders are numbered WO-5001 and up, apart from the O-3001 of the shop.
export const TRADE_ACCOUNTS = [
  { id: 'B-1001', name: 'Driftwood Cafes', soldTo: '4720', city: 'Harborview', country: 'Norway', cc: 'NO', contact: ['Sam', 'Carter'], email: 'buyer@driftwoodcafes.example', terms: 'Invoice, 30 days' },
  { id: 'B-1002', name: 'Pelican Wholesale', soldTo: '4721', city: 'Saltmere', country: 'Denmark', cc: 'DK', contact: ['Rhea', 'Lund'], email: 'orders@pelicanwholesale.example', terms: 'Invoice, 30 days' },
]
export const tradeAccountOf = (key) => TRADE_ACCOUNTS.find((a) => a.id === key || a.name === key) ?? null
export const TRADE_PREFIX = 'WO-'
export const FIRST_TRADE_ORDER = 5001
// The trade price list: articles are sold by the case, at the list price less the B2B discount of their department
export const TRADE_TERMS = {
  'fruit-veg': { caseQty: 6, discount: 12 },
  bakery: { caseQty: 4, discount: 15 },
  'dairy-eggs': { caseQty: 6, discount: 12 },
  drinks: { caseQty: 6, discount: 18 },
  pantry: { caseQty: 12, discount: 20 },
  frozen: { caseQty: 8, discount: 15 },
  household: { caseQty: 12, discount: 22 },
  care: { caseQty: 12, discount: 20 },
}
// { sku, name, caseQty, discount, list, unit, casePrice } of an article, or null. list and unit are per piece.
export function tradePriceIn(sor, sku) {
  const base = productOf(sku)
  if (!base) return null
  const terms = TRADE_TERMS[base.department] ?? { caseQty: 1, discount: 0 }
  const list = priceIn(sor, sku).list
  const unit = money(list * (1 - terms.discount / 100))
  return { sku, name: productIn(sor, sku)?.name ?? base.name, ...terms, list, unit, casePrice: money(unit * terms.caseQty) }
}
// What a trade order line costs: { ...tradePriceIn, qty, cases, total, error }. qty is in pieces, a whole number of cases.
export function tradeQuoteIn(sor, sku, qty) {
  const p = tradePriceIn(sor, sku)
  if (!p) return { sku, qty, cases: 0, total: 0, error: `${sku} is not on the trade price list` }
  const n = Number(qty)
  const error = !Number.isInteger(n) || n < 1 ? 'Enter a quantity of 1 or more' : n % p.caseQty ? `${p.name} is sold in cases of ${p.caseQty}: order a multiple of ${p.caseQty}` : null
  return { ...p, qty: n, cases: error ? 0 : n / p.caseQty, total: error ? 0 : money(p.unit * n), error }
}

// quote() with the prices and the promotions of the price engine. Same answer.
export function quoteIn(sor, items, fulfilment = 'delivery', code = '') {
  const q = quote(items, fulfilment, '')
  const priced = q.items.map((i) => ({ ...i, name: productIn(sor, i.sku)?.name ?? i.name, price: priceIn(sor, i.sku).sale }))
  const subtotal = money(priced.reduce((n, i) => n + i.price * i.qty, 0))
  const wanted = String(code ?? '').trim().toUpperCase()
  const promo = promosIn(sor).find((x) => x.code === wanted && x.active)
  let discount = 0
  let promoError = null
  if (wanted && !promo) promoError = `${wanted} is not a code we know`
  else if (promo && subtotal < promo.min) promoError = `${promo.code} needs a basket of EUR ${promo.min.toFixed(2)} or more`
  else if (promo) {
    const departments = promo.department ? promo.department.split(',') : []
    const base = departments.length ? priced.reduce((n, i) => n + (departments.includes(productOf(i.sku)?.department) ? i.price * i.qty : 0), 0) : subtotal
    discount = money(promo.kind === 'percent' ? (base * promo.value) / 100 : Math.min(promo.value, base))
    if (!discount) promoError = `${promo.code} does not apply to anything in your basket`
  }
  const how = fulfilmentOf(fulfilment)
  const delivery = how.fee && !(how.freeOver && subtotal >= how.freeOver) ? how.fee : 0
  return { items: priced, subtotal, discount, delivery, total: money(subtotal - discount + delivery), promo: discount ? promo.code : null, promoError, toFree: delivery && how.freeOver ? money(how.freeOver - subtotal) : 0 }
}

// The payment provider: what payments-sys-api answers while it declines, or null to approve
export const DECLINE_MODES = [
  { id: 'none', name: 'Off: approve payments', message: '' },
  { id: 'insufficient_funds', name: 'Insufficient funds (51)', message: 'The card was declined: insufficient funds' },
  { id: 'expired_card', name: 'Expired card (54)', message: 'The card was declined: it has expired' },
  { id: 'do_not_honour', name: 'Do not honour (05)', message: 'The card was declined by the bank' },
  { id: 'suspected_fraud', name: 'Suspected fraud (59)', message: 'The card was declined: suspected fraud' },
]
export const declineIn = (sor) => sor?.psp?.declineMode ?? 'none'
export function paymentDeclineIn(sor) {
  const mode = DECLINE_MODES.find((m) => m.id === declineIn(sor))
  return mode && mode.id !== 'none' ? { status: 402, out: { status: 'DECLINED', reason: mode.id, message: mode.message } } : null
}

// The loyalty platform: the members with their points ledger. Delivered orders earn a point per euro.
export const TIERS = [
  { name: 'Gold', from: 1000, perk: '2 points per EUR, free delivery events' },
  { name: 'Silver', from: 500, perk: '1.5 points per EUR' },
  { name: 'Bronze', from: 0, perk: '1 point per EUR' },
]
const MEMBERS = [
  { id: 'C-7', name: 'Mara Quinn', email: 'mara.quinn@mail.example', opening: 1280, since: '2023-04-11' },
  { id: 'C-12', name: 'Tomas Berg', email: 'tomas.berg@mail.example', opening: 640, since: '2024-01-22' },
  { id: 'C-19', name: 'Aisha Rahman', email: 'aisha.rahman@mail.example', opening: 215, since: '2025-06-03' },
  { id: 'C-23', name: 'Liam Doyle', email: 'liam.doyle@mail.example', opening: 1875, since: '2022-09-30' },
]
export function membersIn(sor, orders = []) {
  const l = sor?.loyalty ?? {}
  return [...MEMBERS, ...(l.members ?? [])].map((m) => {
    const earned = orders
      .filter((o) => o.status === 'DELIVERED' && (o.customerId ?? 'C-7') === m.id)
      .map((o) => ({ t: o.placedAt, points: Math.floor(o.total), reason: `Order ${o.orderId}` }))
    const ledger = [{ t: null, points: m.opening, reason: 'Balance brought forward' }, ...earned, ...(l.entries ?? []).filter((e) => e.id === m.id)]
    const points = ledger.reduce((n, e) => n + e.points, 0)
    return { ...m, points, ledger: ledger.reverse(), tier: TIERS.find((t) => points >= t.from)?.name ?? 'Bronze', frozen: Boolean(l.frozen?.[m.id]) }
  })
}

export const CANCELLABLE = ['CONFIRMED', 'PICKING']
const FIRST_ORDER = 3001
const FIRST_TRACKING = 55201
const DAY = 24 * 3600000
const CUSTOMER_ID = 'C-7'

const orderOf = (shop, orderId) => shop.orders.find((o) => o.orderId === orderId)
const parcelOf = (shop, trackingId) => shop.orders.find((o) => o.trackingId === trackingId)
const stockLeft = (shop, sku) => shop.stock[sku] ?? 0
const change = (shop, orderId, patch) => void (shop.orders = shop.orders.map((o) => (o.orderId === orderId ? { ...o, ...patch } : o)))
// The next refund number. One counter for the shop and the payment provider, so no two refunds share an id.
export const nextRefundId = (shop) => `RF-${301 + (shop.refundSeq = (shop.refundSeq ?? 0) + 1)}`
// What can still go back to the card of a shop order: what was captured (by hand, or the whole total once the goods
// left) minus what went back already (refunds of the provider, short picks after the capture). The Payments view of
// brightmart-sor.js counts the same; an order cancelled before the capture has nothing to refund (it is voided).
const paymentIdOf = (order) => `PAY-${9002 + Number(order.orderId.slice(2)) - FIRST_ORDER}`
// a pickup order waiting at the store (READY) is not captured yet: the money is taken when the customer collects it
const SHIPPED = ['IN_TRANSIT', 'DELIVERED', 'RETURNED']
const capturedIn = (sor, order) => sor?.psp?.ops?.[paymentIdOf(order)]?.captured ?? (SHIPPED.includes(order.status) ? order.total : 0)
export function refundDueIn(sor, order) {
  const op = sor?.psp?.ops?.[paymentIdOf(order)] ?? {}
  const captured = capturedIn(sor, order)
  const short = (order.substitutionLog ?? []).filter((x) => x.refund > 0 && x.refundId && x.afterCapture)
  // a refund still pending (the payment provider did not answer) is owed already: it is not given twice
  const refunded = [...short.map((x) => x.refund), ...(op.refunds ?? []).map((r) => r.amount), order.refundPending?.amount ?? 0].reduce((n, a) => n + a, 0)
  return Math.max(0, money(captured - refunded))
}
// The shop keeps at most 50 orders: the oldest closed ones go first, an open order (or one with a refund pending) is
// never dropped
const CLOSED = ['CANCELLED', 'RETURNED', 'DELIVERED']
const keepOrders = (orders, max = 50) => {
  let drop = orders.length - max
  return orders.filter((o) => {
    if (drop <= 0 || !CLOSED.includes(o.status) || o.refundPending) return true
    drop -= 1
    return false
  })
}
// the day the parcel is expected, or the day it arrived when that was earlier
const etaOf = (order, now, day) => {
  const due = order.placedAt + fulfilmentOf(order.fulfilment).days * DAY
  return day(order.status === 'DELIVERED' ? Math.min(now, due) : due)
}

// The routes that exist once the shop is in use: the next release of the apps. The calls are [app, method, path].
const route = (m, path, calls, status = 200) => ({ m, p: path, out: {}, calls, status })
const toPrc = (app, path) => [[app, 'POST', path]]
const ORDER_CHANGES = [
  route('POST', '/orders/{orderId}/cancel', toPrc('orders-prc-api', '/orders/{orderId}/cancel')),
  route('POST', '/orders/{orderId}/return', toPrc('returns-prc-api', '/returns'), 201),
]
const SAVE_ME = route('PUT', '/me/{customerId}', [['customers-prc-api', 'PUT', '/customers/{customerId}/profile']])
export const SHOP_ROUTES = {
  'web-shop-exp-api': [route('GET', '/me/{customerId}', [['customers-prc-api', 'GET', '/customers/{customerId}/profile']]), SAVE_ME, ...ORDER_CHANGES],
  'mobile-app-exp-api': [route('POST', '/checkout', [['orders-prc-api', 'POST', '/orders']], 201), SAVE_ME, ...ORDER_CHANGES],
  'customers-prc-api': [route('PUT', '/customers/{customerId}/profile', [['customers-sys-api', 'PUT', '/customers/{customerId}']])],
  'customers-sys-api': [route('PUT', '/customers/{customerId}', [])],
  'orders-prc-api': [
    // the money: a refund when it was captured, a void of the authorisation when not ({paymentCall}, see shopPath).
    // The money goes first and the stock is released last, so a system that does not answer leaves nothing half done:
    // the order stays open with its reservation and the customer can cancel again. The mail is a side effect: when
    // notifications-sys-api fails the cancellation still stands.
    route('POST', '/orders/{orderId}/cancel', [['customers-sys-api', 'GET', '/customers/{customerId}'], ['orders-sys-api', 'GET', '/orders/{orderId}'], ['payments-sys-api', 'POST', '/{paymentCall}'], ['orders-sys-api', 'PUT', '/orders/{orderId}'], ['inventory-sys-api', 'DELETE', '/reservations/{orderId}'], ['notifications-sys-api', 'POST', '/emails', 'fallback']]),
  ],
  'payments-sys-api': [route('POST', '/payments/{paymentId}/void', [])],
  'inventory-sys-api': [route('DELETE', '/reservations/{orderId}', [])],
  'orders-sys-api': [route('PUT', '/orders/{orderId}', [])],
}

// A checkout is a saga: when one of its calls fails, orders-prc-api undoes the calls that went through, the last one
// first, and still answers the error. Per call that went through: the call that undoes it ([app, method, path], with
// the values of the order and of the answers), what it adds to the body, what the log says when it worked and what is
// left when it did not.
export const SHOP_UNDO = {
  'orders-prc-api POST /orders': {
    'payments-sys-api POST /payments': { call: ['payments-sys-api', 'POST', '/payments/{paymentId}/void'], done: 'voided authorisation {paymentId} of {orderId}', left: 'authorisation {paymentId} of EUR {total} at Tidewater Pay (the card stays blocked until it expires)' },
    'inventory-sys-api POST /reservations': { call: ['inventory-sys-api', 'DELETE', '/reservations/{orderId}'], done: 'released reservation of {orderId} (SAP sales order {salesOrder} rejected)', left: 'SAP sales order {salesOrder} of {orderId} with its stock reserved' },
    'orders-sys-api POST /orders': { call: ['orders-sys-api', 'PUT', '/orders/{orderId}'], body: { cancelled: true }, done: 'cancelled order {orderId} in order management', left: 'order {orderId} in order management' },
  },
}

const refuse = (message, extra, status = 409) => ({ status, out: { message, ...extra } })

// A request the shop data does not allow: { status, out } or null. The Process APIs check the state of the order and
// inventory-sys-api the stock, payments-sys-api the decline mode of the payment provider. sor: state.systemsOfRecord.
export function shopRefusal(app, key, shop, body, params, sor) {
  const orderId = params.orderId ?? body.orderId
  const o = orderOf(shop, orderId)
  if (app === 'orders-prc-api' && key === 'POST /orders/{orderId}/cancel') {
    if (!o) return refuse(`There is no order ${orderId}`, { orderId }, 404)
    // an order nobody collected in the pickup window is cancelled by the store (brightmart-sor.js), not by the customer
    if (!CANCELLABLE.includes(o.status) && !(o.status === 'READY' && body.uncollected)) return refuse(`Order ${orderId} cannot be cancelled: it is ${o.status.replace('_', ' ').toLowerCase()}`, { orderId, orderStatus: o.status })
  }
  // body.refused: the driver brings a parcel back from the door (brightmart-driver.js)
  if (app === 'returns-prc-api' && key === 'POST /returns' && o && o.status !== 'DELIVERED' && !(body.refused && o.status === 'IN_TRANSIT')) return refuse(`Order ${orderId} can be returned once it is delivered`, { orderId, orderStatus: o.status })
  if (app === 'returns-prc-api' && key === 'POST /returns' && o?.refundPending) return refuse(`The refund of return ${o.refundPending.returnId} for ${orderId} is still pending: the next return can be taken once it is made`, { orderId, refundPending: o.refundPending.amount })
  // a return for an amount (a part return at the store) gets at most what is left on the card
  if (app === 'returns-prc-api' && key === 'POST /returns' && o && body.amount !== undefined && Number(body.amount) > refundDueIn(sor, o)) return refuse(`At most ${refundDueIn(sor, o).toFixed(2)} can be refunded for ${orderId}`, { orderId, refundable: refundDueIn(sor, o) })
  if (app === 'customers-sys-api' && key === 'PUT /customers/{customerId}' && !String(body.name ?? '').trim()) return refuse('A name is needed', {}, 400)
  if (app === 'payments-sys-api' && key === 'POST /payments' && Array.isArray(body.items)) {
    const declined = paymentDeclineIn(sor)
    // a declined checkout uses up its order number, as a real shop does, so the next order gets a new one
    if (declined) shop.seq += 1
    if (declined) return { ...declined, out: { ...declined.out, orderId: body.orderId ?? null, amount: body.total ?? null } }
  }
  if (app !== 'inventory-sys-api' || key !== 'POST /reservations' || !Array.isArray(body.items)) return null
  if (!body.items.length) return refuse('There is nothing to reserve')
  const wanted = {}
  for (const i of body.items) {
    const qty = Number(i?.qty)
    const item = productIn(sor, i?.sku)
    if (!item) return refuse(`There is no article ${i?.sku}`, { sku: i?.sku })
    if (!Number.isInteger(qty) || qty < 1) return refuse(`The quantity of ${i.sku} is not a whole number above 0`, { sku: i.sku })
    if (body.fulfilment === 'ship' && item.chilled) return refuse(`${item.name} is chilled or frozen and cannot go by parcel`, { sku: i.sku })
    wanted[i.sku] = (wanted[i.sku] ?? 0) + qty
  }
  for (const [sku, qty] of Object.entries(wanted)) {
    const left = stockLeft(shop, sku)
    if (qty > left) return refuse(`Not enough stock of ${productIn(sor, sku).name}: ${left} left, ${qty} ordered`, { sku, available: left, ordered: qty })
  }
  return null
}

// What a Process API adds to the request before it makes its calls, so every system gets the same numbers.
// Returns the new body, or null to leave the request as it is. sor: state.systemsOfRecord (prices and promotions).
export function shopPrepare(app, key, shop, body, params, sor) {
  // a checkout with items gets its order number, tracking number and the prices of the price engine
  if (app === 'orders-prc-api' && key === 'POST /orders' && Array.isArray(body.items)) {
    const q = quoteIn(sor, body.items, body.fulfilment, body.promo)
    return { ...body, orderId: `O-${FIRST_ORDER + shop.seq}`, trackingId: `BL-${FIRST_TRACKING + shop.seq}`, items: q.items, subtotal: q.subtotal, discount: q.discount, delivery: q.delivery, total: q.total, promo: q.promo, fulfilment: fulfilmentOf(body.fulfilment).id, currency: 'EUR' }
  }
  const o = orderOf(shop, params.orderId ?? body.orderId)
  if (!o) return null
  const about = { orderId: o.orderId, customerId: o.customerId, items: o.items, total: o.total, amount: o.total, currency: 'EUR', email: MEMBERS.find((m) => m.id === (o.customerId ?? CUSTOMER_ID))?.email }
  // a cancellation or a return refunds what is left on the card, not the total again after an earlier refund
  const refund = { amount: refundDueIn(sor, o) }
  // a cancellation before the capture took no money: the authorisation is voided, nothing is refunded
  if (app === 'orders-prc-api' && key === 'POST /orders/{orderId}/cancel') return capturedIn(sor, o) > 0 ? { ...about, ...refund, cancelled: true, paymentCall: 'refunds' } : { ...about, amount: 0, cancelled: true, voided: true, paymentCall: 'void', ...(body.uncollected && { uncollected: true }) }
  if (app === 'returns-prc-api' && key === 'POST /returns') {
    const returnId = `R-${310 + Number(o.orderId.slice(2)) - FIRST_ORDER + 1}`
    // a part return (an amount below what is left) refunds that amount; the payment provider records it as a part
    // refund and the order stays delivered, so the rest can be returned later
    const asked = money(Number(body.amount))
    if (!(asked > 0 && asked < refund.amount && sor)) return { ...about, ...refund, returnId }
    const parts = (sor.psp?.ops?.[paymentIdOf(o)]?.refunds ?? []).length
    return { ...about, amount: asked, partial: true, reason: String(body.reason ?? 'Part return'), returnId: `${returnId}-${parts + 1}` }
  }
  return null
}

const profileOf = (x) => ({ customerId: x.customerId, name: x.name, email: x.email, phone: x.phone ?? '', street: x.street ?? '', city: x.city ?? '' })

// What a Process API does when all its calls went through. Returns its answer, or null for the example.
export function shopDone(app, key, { shop, body, params, seen, now, cid }) {
  // a return whose refund the payment provider could not make: the goods are back, the refund is owed. The order keeps
  // it as refundPending until returns-prc-api has made it (retryRefunds of brightmart-after.js), once.
  if (app === 'returns-prc-api' && key === 'POST /returns' && body.returnId && seen.pending && orderOf(shop, body.orderId)) {
    const o = orderOf(shop, body.orderId)
    const refundPending = { returnId: body.returnId, amount: body.amount, partial: Boolean(body.partial), reason: body.reason ?? null, since: now, tries: 1, lastError: seen.pending.error, cid: cid ?? null }
    change(shop, body.orderId, { ...(!body.partial && { status: 'RETURNED', returnId: body.returnId }), refundPending })
    return { orderId: body.orderId, returnId: body.returnId, status: 'REFUND_PENDING', orderStatus: body.partial ? o.status : 'RETURNED', ...(body.partial && { partial: true }), receiptId: seen.receiptId ?? null, refundId: null, refunded: 0, refundPending: body.amount, currency: 'EUR', ...(seen.mailPending && { mailPending: true }) }
  }
  if (app === 'orders-prc-api' && key === 'POST /orders' && Array.isArray(body.items)) {
    const { orderId, trackingId, items, total, subtotal, discount, delivery, promo, fulfilment, customerId = CUSTOMER_ID } = body
    const channel = body.channel === 'mobile' ? 'mobile' : 'web'
    const order = { orderId, trackingId, status: 'CONFIRMED', items, total, placedAt: now, customerId, channel, subtotal, discount, delivery, promo, fulfilment, substitutions: Boolean(body.substitutions), salesOrder: shop.sales?.[orderId] ?? null, ...(body.slot && { slot: String(body.slot).slice(0, 40) }) }
    shop.orders = keepOrders([...shop.orders, order])
    return { orderId, status: 'CONFIRMED', trackingId, total, subtotal, discount, delivery, fulfilment, currency: 'EUR', items }
  }
  if (app === 'orders-prc-api' && key === 'POST /orders/{orderId}/cancel') {
    change(shop, params.orderId, { status: 'CANCELLED', refundId: seen.refundId })
    return { orderId: params.orderId, status: 'CANCELLED', refundId: seen.refundId ?? null, refunded: body.amount, currency: 'EUR', ...(body.voided && { paymentStatus: 'VOIDED' }) }
  }
  if (app === 'returns-prc-api' && key === 'POST /returns' && body.returnId && body.partial && orderOf(shop, body.orderId)) {
    return { orderId: body.orderId, returnId: body.returnId, status: orderOf(shop, body.orderId).status, partial: true, receiptId: seen.receiptId ?? null, refundId: seen.refundId ?? null, refunded: body.amount, currency: 'EUR', ...(seen.mailPending && { mailPending: true }) }
  }
  if (app === 'returns-prc-api' && key === 'POST /returns' && body.returnId && orderOf(shop, body.orderId)) {
    change(shop, body.orderId, { status: 'RETURNED', returnId: body.returnId, refundId: seen.refundId })
    return { orderId: body.orderId, returnId: body.returnId, status: 'RETURNED', receiptId: seen.receiptId ?? null, refundId: seen.refundId ?? null, refunded: body.amount, currency: 'EUR', ...(seen.mailPending && { mailPending: true }) }
  }
  if (app === 'customers-prc-api' && key === 'GET /customers/{customerId}/profile') return { ...profileOf({ ...seen, customerId: params.customerId }), tier: seen.tier ?? null, points: seen.points ?? null }
  if (app === 'customers-prc-api' && key === 'PUT /customers/{customerId}/profile') return profileOf({ ...seen, customerId: params.customerId })
  return null
}

// The authorisation of a checkout that failed, as the payment provider keeps it: voided by the compensation, or left
// authorised when the void failed (with the incident that asks for it). The order number is used up, so the next
// checkout does not get this payment again. brightmart-sor.js lists these as payments without an order.
export function pspFailedCheckout(shop, sor, { paymentId, orderId, total, failedAt, cid, now, voided, incident }) {
  if (shop && shop.seq <= Number(orderId.slice(2)) - FIRST_ORDER) shop.seq += 1
  if (!sor) return
  sor.psp ??= {}
  sor.psp.ops ??= {}
  const was = sor.psp.ops[paymentId] ?? {}
  sor.psp.ops[paymentId] = { ...was, orderId, authorised: total ?? was.authorised ?? null, compensation: true, t: was.t ?? now, ...(failedAt && { failedAt }), ...(cid && { cid }), ...(voided ? { voided: now, voidFailed: false } : { voidFailed: true, incident: incident ?? null }) }
}

const ANSWERS = {
  'products-sys-api GET /products/{sku}': ({ params, sor }) => {
    const x = productIn(sor, params.sku)
    return x && { out: { sku: x.sku, name: x.name, category: x.category, brand: 'Brightmart', images: [`${x.sku.toLowerCase()}.jpg`], description: x.about, attributes: { unit: x.unit, vegan: x.tags.includes('Vegan'), allergens: x.allergens } } }
  },
  'prices-sys-api GET /prices/{sku}': ({ params, sor }) => {
    const x = productIn(sor, params.sku)
    return x && { out: { sku: x.sku, currency: 'EUR', list: x.listPrice, sale: x.price } }
  },
  // the points of a member, with what the loyalty team adjusted and what delivered orders earned
  'loyalty-sys-api GET /members/{customerId}': ({ shop, params, sor }) => {
    const m = membersIn(sor, shop.orders).find((x) => x.id === params.customerId)
    return m && { out: { customerId: m.id, tier: m.tier, points: m.points } }
  },
  'inventory-sys-api GET /stock/{sku}': ({ shop, params, real }) => {
    if (!productOf(params.sku)) return null
    const left = stockLeft(shop, params.sku)
    const reserved = real?.out?.reserved ?? 0
    return { status: 200, out: { sku: params.sku, dc: 'Plant 1000', onHand: left + reserved, reserved, available: left } }
  },
  // the reservation takes the articles out of the stock of the shop; SAP made the sales order just before
  'inventory-sys-api POST /reservations': ({ shop, body, real }) => {
    if (!Array.isArray(body.items) || real?.status >= 400) return null
    for (const i of body.items) shop.stock[i.sku] = stockLeft(shop, i.sku) - Number(i.qty)
    shop.seq += 1
    if (real?.out?.salesOrder) shop.sales = { ...shop.sales, [body.orderId]: real.out.salesOrder }
    return { out: real?.out ?? { reservationId: `RS-${500 + shop.seq}`, orderId: body.orderId ?? null, lines: body.items.map((i) => ({ sku: i.sku, qty: Number(i.qty) })) } }
  },
  // a cancelled order gives its articles back, once
  'inventory-sys-api DELETE /reservations/{orderId}': ({ shop, params, body, real }) => {
    const o = orderOf(shop, params.orderId)
    if (real?.status >= 400) return null
    // the compensation of a checkout that failed after the reservation: there is no order, the sales order is in
    // shop.sales until it is released
    const sales = !o && shop.sales?.[params.orderId]
    if (sales && Array.isArray(body.items)) {
      for (const i of body.items) shop.stock[i.sku] = stockLeft(shop, i.sku) + Number(i.qty)
      const { [params.orderId]: gone, ...rest } = shop.sales
      shop.sales = rest
      return { status: 200, out: { orderId: params.orderId, salesOrder: gone, status: 'RELEASED', lines: body.items.map((i) => ({ sku: i.sku, qty: Number(i.qty) })) } }
    }
    if (!o) return null
    if (!o.released) {
      for (const i of o.items) shop.stock[i.sku] = stockLeft(shop, i.sku) + i.qty
      change(shop, o.orderId, { released: true })
    }
    return { status: 200, out: { orderId: o.orderId, salesOrder: o.salesOrder, status: 'RELEASED', lines: o.items.map((i) => ({ sku: i.sku, qty: i.qty })) } }
  },
  // the till tables of the lab have two of the articles
  'pos-sys-api GET /stores/{storeId}/stock/{sku}': ({ params, real }) => {
    const x = productOf(params.sku)
    return x && !(real && (real.status ?? 200) < 400) ? { status: 200, out: { storeId: params.storeId, sku: x.sku, onHand: x.store } } : null
  },
  'availability-prc-api GET /availability/{sku}': ({ shop, params, seen }) => productOf(params.sku) && { out: { sku: params.sku, atp: stockLeft(shop, params.sku), dc: stockLeft(shop, params.sku), storeShelf: seen.onHandStore ?? productOf(params.sku).store } },
  'catalog-prc-api GET /products/{sku}': ({ shop, params, seen, sor }) => {
    const x = productIn(sor, params.sku)
    if (!x) return null
    const left = stockLeft(shop, params.sku)
    return { out: { sku: x.sku, name: x.name, description: x.about, price: x.price, ...(x.listPrice !== x.price && { listPrice: x.listPrice }), currency: 'EUR', unit: x.unit, available: left > 0, stock: left, storeShelf: seen.storeShelf ?? x.store, fulfilment: FULFILMENT.map((f) => ({ method: f.id, available: left > 0 && !(f.id === 'ship' && x.chilled) })) } }
  },
  'payments-sys-api POST /payments': ({ shop, body }) => Array.isArray(body.items) && { out: { paymentId: `PAY-${9002 + shop.seq}`, status: 'AUTHORIZED', amount: body.total, currency: body.currency, orderId: body.orderId } },
  // the authorisation of an order cancelled before the capture is released: no money moves
  'payments-sys-api POST /payments/{paymentId}/void': ({ shop, params, body, sor, now }) => {
    const o = shop.orders.find((x) => paymentIdOf(x) === params.paymentId)
    if (o) return { out: { paymentId: params.paymentId, status: 'VOIDED', orderId: o.orderId, amount: 0, currency: 'EUR' } }
    // the compensation of a checkout that failed after the authorisation: there is no order, the provider keeps the void
    const orderId = /^O-\d+$/.test(String(body.orderId ?? '')) ? body.orderId : null
    if (!orderId || paymentIdOf({ orderId }) !== params.paymentId) return null
    pspFailedCheckout(shop, sor, { paymentId: params.paymentId, orderId, total: body.total, failedAt: body.failedAt, cid: body.correlationId, now, voided: true })
    return { out: { paymentId: params.paymentId, status: 'VOIDED', orderId, amount: 0, currency: 'EUR' } }
  },
  'payments-sys-api POST /refunds': ({ shop, sor, body, now }) => {
    const o = orderOf(shop, body.orderId)
    if (!o) return null
    const amount = body.amount ?? body.total
    // nothing was captured (an order cancelled before the goods left): the authorisation is voided, no refund is made
    if (!(Number(amount) > 0)) return { out: { refundId: null, status: 'VOIDED', amount: 0, currency: 'EUR', orderId: body.orderId } }
    const refundId = nextRefundId(shop)
    // a part refund stays on the payment as one of its refunds (as a refund of the payment team does, brightmart-sor.js)
    if (body.partial && sor) {
      sor.psp ??= {}
      sor.psp.ops ??= {}
      const op = (sor.psp.ops[paymentIdOf(o)] ??= {})
      op.captured ??= o.total
      op.refunds = [...(op.refunds ?? []), { id: refundId, amount, reason: `Part return ${body.returnId ?? ''}: ${body.reason ?? ''}`.trim(), t: now }]
    }
    return { out: { refundId, status: 'PENDING', amount, currency: 'EUR', orderId: body.orderId } }
  },
  'orders-sys-api POST /orders': ({ body }) => Array.isArray(body.items) && { out: { orderId: body.orderId, status: 'CREATED', total: body.total, currency: body.currency } },
  'orders-sys-api PUT /orders/{orderId}': ({ params, body }) => ({ out: { orderId: params.orderId, status: body.cancelled ? 'CANCELLED' : 'UPDATED' } }),
  'warehouse-sys-api POST /releases': ({ shop, body }) => Array.isArray(body.items) && { out: { releaseId: `W-${881 + shop.seq}`, wave: 'WV-14', status: 'RELEASED', orderId: body.orderId, lines: body.items.length } },
  'warehouse-sys-api POST /receipts': ({ shop, body, real }) => !real && orderOf(shop, body.orderId) && { out: { receiptId: `RC-${Number(body.orderId.slice(2)) - 2900}`, status: 'RECEIVED', orderId: body.orderId } },
  'carriers-sys-api POST /labels': ({ body }) => Array.isArray(body.items) && { out: { trackingId: body.trackingId, carrier: 'Bayline Logistics', labelUrl: `https://labels.bayline.example/${body.trackingId}.pdf` } },
  'orders-sys-api GET /orders/{orderId}': ({ shop, params }) => {
    const o = orderOf(shop, params.orderId)
    return o && { out: { orderId: o.orderId, status: o.status, customerId: o.customerId, trackingId: o.trackingId, total: o.total, currency: 'EUR', items: o.items } }
  },
  'orders-prc-api GET /orders/{orderId}': ({ shop, params }) => {
    const o = orderOf(shop, params.orderId)
    return o && { out: { orderId: o.orderId, status: o.status, total: o.total, currency: 'EUR', items: o.items } }
  },
  'carriers-sys-api GET /tracking/{trackingId}': ({ shop, params, now, day }) => {
    const o = parcelOf(shop, params.trackingId)
    return o && { out: { trackingId: o.trackingId, status: o.status, eta: etaOf(o, now, day) } }
  },
  'shipments-prc-api GET /shipments/{orderId}': ({ shop, params, now, day }) => {
    const o = orderOf(shop, params.orderId)
    return o && { out: { orderId: o.orderId, trackingId: o.trackingId, status: o.status, eta: etaOf(o, now, day) } }
  },
}

// What a System API (or a Process API that only reads) answers from the shop data, as { out, status? }, or null to
// answer as it does without shop data. `real` is what the system of the lab answered, when the API asked one.
export function shopAnswer(app, key, args) {
  return ANSWERS[`${app} ${key}`]?.(args) || null
}

// the path of a call that a Process API makes with a sample number: a shop order has its own
export function shopPath(shop, orderId, path) {
  const o = orderOf(shop, orderId)
  if (!o) return path
  if (path.startsWith('/tracking/')) return `/tracking/${o.trackingId}`
  if (path === '/void') return `/payments/${paymentIdOf(o)}/void`
  return /^\/orders\/O-\d+$/.test(path) ? `/orders/${o.orderId}` : path
}
