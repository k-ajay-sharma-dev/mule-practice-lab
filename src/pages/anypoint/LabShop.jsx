// The web shop and the phone inside the step of a guided lab, on the data of the lab (LabPanels.jsx). The practice
// console's shop (#/shop) works on the open console, not on a lab.
import { advance, MINUTE } from '../../lab/platform.js'
import { ordersOf, shopCall, shopStock } from '../../lab/brightmart-shop.js'
import WebShop from '../brightmart/WebShop.jsx'
import MobileApp from '../brightmart/MobileApp.jsx'

// one action of the customer: the real call through the APIs of the lab, then a minute passes
const actOn = (update, channel) => (op) => {
  let result = null
  update((s) => {
    result = shopCall(s, channel ? { ...op, channel } : op)
    return advance(result.state, MINUTE)
  })
  return result
}
const dataOf = (state) => ({ orders: ordersOf(state), stock: shopStock(state), sor: state.systemsOfRecord })

export function LabWebShop({ state, update }) {
  return <WebShop onAction={actOn(update)} {...dataOf(state)} />
}
export function LabPhone({ state, update }) {
  return <MobileApp onAction={actOn(update, 'mobile')} {...dataOf(state)} />
}
