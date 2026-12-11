// What Merchandise Hub and Operations > Merchandise planning both show: the plain-English explanation and small helpers.
import { FEEDS } from '../../lab/brightmart-merch-feeds.js'

export const HOW = {
  title: 'How merchandise planning works at Brightmart',
  intro: 'Merchandise planning decides what Brightmart sells, how much of it to buy and which store gets it. Merchandise Hub is the system that holds the plan; SAP, the shop, the tills and the stores tell it what really happened.',
  terms: [
    ['Item hierarchy', 'Items are grouped like folders: department (Fresh), category (bakery), then the single item with its SKU. Plans are made per department.'],
    ['Open-to-buy', 'The budget still free to order stock in a month: the planned sales at cost, less what has arrived and what is on order. Below zero means the department has bought more than planned.'],
    ['Assortment', 'The list of items each store sells.'],
    ['Forecast', 'How many units of an item are expected to sell in a week. When stock will not cover the coming weeks, the hub proposes an order, and a merchandiser approves or rejects it.'],
    ['Allocation', 'How one lot of stock in the distribution centre is shared between the stores.'],
  ],
}

const CARRIES = {
  suppliers: 'Who Brightmart buys from, from SAP',
  stores: 'The stores',
  items: 'Each item with its department, category, supplier, cost and price',
  prices: 'Price and cost changes',
  sales: 'What the web shop, app and tills sold, as a nightly CSV file over SFTP',
  stock: 'Stock of the distribution centre and the store shelves, as a nightly CSV file over SFTP',
  'purchase-orders': 'Purchase orders of SAP',
  receipts: 'Goods received against those orders',
  proposals: 'Approved order proposals, which become SAP purchase orders',
  allocations: 'Approved allocations, which move stock from the distribution centre to the store shelves',
}
export const FEED_INFO = FEEDS.map((f) => ({ ...f, way: f.way === 'from the hub' ? 'Out of the hub' : 'Into the hub', what: CARRIES[f.name] ?? f.name }))

export const eur = (n) => (typeof n === 'number' ? new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(n) : '-')
// margins are kept as a share, 0.52 for 52%
export const percent = (n) => (typeof n === 'number' ? `${Math.round(n * 1000) / 10}%` : '-')
export const monthsOf = (m) => [...new Set(Object.values(m.plan).flatMap((d) => Object.keys(d)))].sort().reverse()
export const nameOf = (list, id) => list[id]?.name ?? id ?? '-'
export const splitText = (m, a) => Object.entries(a.split ?? {}).map(([id, qty]) => `${nameOf(m.stores, id)} ${qty}`).join(', ')
// a proposal or allocation nobody has decided on; a proposal whose sending failed may be decided again
export const isWaiting = (row) => row.status === 'proposed' || (row.status === 'failed' && 'supplier' in row)
export const isOpenReject = (r) => r.status === 'open'
