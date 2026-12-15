// What the learner does next with an order of the shop, step by step through the staff apps. Pure.
import { wmsOrders } from './brightmart-sor.js'

const handheld = (title, text) => ({ title, text, user: 'tomas.reyes', app: 'the Handheld', href: '#/handheld' })

// -> { title, text, user, app, href } or null when there is nothing left to do
export function nextPracticeStep(state, order) {
  if (!order || ['CANCELLED', 'RETURNED', 'DELIVERED'].includes(order.status)) return null
  if (order.hold) return { title: 'release the hold', text: `The order is on hold (${order.hold.reason}). Release it in Operations > Orders.`, user: 'lena.dorsey', app: 'Operations', href: `#/ops/orders/${order.orderId}` }
  const collect = order.fulfilment === 'pickup' || order.fulfilment === 'curbside'
  if (order.status === 'READY') return { title: 'hand the order over', text: `In Operations > Store, open ${order.orderId} and use the button at the top right until it is handed over.`, user: 'jade.murphy', app: 'Operations, Store', href: '#/ops/store' }
  if (order.status === 'IN_TRANSIT') return { title: 'deliver the parcel', text: `In the Driver app, start the route, open the stop of ${order.orderId}, choose Delivered and type who received it.`, user: 'pavel.marsh', app: 'the Driver app', href: '#/driver' }
  const stage = wmsOrders(state).find((o) => o.orderId === order.orderId)?.stage
  if (stage === 'packed') return handheld('load it', `On the Handheld choose Pack and load, and load ${order.orderId} at ${collect ? 'DOCK-03 (store collection)' : 'the dock of its carrier'}.`)
  if (stage === 'picked') return handheld('pack it', `On the Handheld choose Pack and load, and pack ${order.orderId}.`)
  return handheld('pick the order', `On the Handheld choose Pick and pick the lines of ${order.orderId}. The SCAN button reads the right label.`)
}
