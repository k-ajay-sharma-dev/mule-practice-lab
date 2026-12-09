// Chapter: break it. Stop an app or spoil a secret, change the same data again, and see which copies go stale and which
// channels are hit. Then repair it and see the copies catch up.
import { finishDeploys, setBackend, startApp, stopApp } from '../../platform.js'
import { changeRecord } from '../../landscape-lineage.js'
import { ask2, caughtUp, staleChange } from './kit.js'

const TIER = 'loyalty-crm-sys-api'
const DV = 'dynamics-customers-sys-api'
const WH = 'warehouse-events-sys-api'
const back = (s, n) => finishDeploys(startApp(s, n))
const go = (s, id) => changeRecord(s, id).state

export const breakSteps = () => [
  { title: 'Break: stop the loyalty sync and change the tier', how: `Runtime Manager, Production, ${TIER}, Stop. Landscape, Change data, Loyalty tier of a member, press the button. The Salesforce row stays wrong.`, done: (s) => Boolean(staleChange(s, 'loyalty-tier', 'sf')) },
  ask2('Break: who is hit by a stale tier', `${TIER} is stopped and Salesforce keeps the hand typed tier. Which flows of the landscape are hit?`, 'Only what reads the tier from Salesforce, such as reports and offers. The checkout, the product page and the tracking do not use it', ['The web shop checkout fails', 'Every mobile profile fails', 'Nothing, because Salesforce is the source of the tier'], 'The blast radius of a stale copy is the set of readers of that copy. The Landscape screen names the system and the app responsible.', 1),
  { title: 'Repair: start it and change again', how: `Runtime Manager, ${TIER}, Start, and wait until it shows Running. Change the tier again: the Salesforce row follows the loyalty platform.`, done: (s) => caughtUp(s, 'loyalty-tier', 'sf') },
  { title: 'Break: stop the Dynamics bridge and rename the customer', how: `Runtime Manager, ${DV}, Stop. Change the name of customer C-7. The Dataverse row stays stale, the other rows follow.`, done: (s) => Boolean(staleChange(s, 'customer', 'dv')) },
  { title: 'Repair: start it and change again', how: `Start ${DV} and wait until it shows Running, change the name once more: the Dataverse row catches up.`, done: (s) => caughtUp(s, 'customer', 'dv') },
  { title: 'Break: stop the warehouse consumer and place an order', how: `Runtime Manager, ${WH}, Stop. Change data, A new order, send it. The sales order and the mail are fine, the consumer row is stale.`, done: (s) => Boolean(staleChange(s, 'order', 'wh')) },
  ask2('Break: where the events wait', `${WH} is stopped and three orders were placed. Where are the order events?`, 'On the Kafka topic, with a growing lag. The consumer group reads them from its committed offset when the app runs again', ['They are lost, because nobody reads them', 'In the dead letter topic', 'In the Process API that placed the order'], 'A topic keeps the events for its retention time and the group keeps its offset, so a stopped consumer delays the copy and does not lose it.', 2),
  { title: 'Repair: start the consumer and place an order', how: `Start ${WH} and wait until it shows Running, place an order again: the consumer row is current.`, done: (s) => caughtUp(s, 'order', 'wh') },
  { title: 'Break: stop SAP', how: 'Backends, SAP S/4HANA (HRP), Stop. Change data, Warehouse stock of H-100: the SAP row has the new value in the record, and the live answer row of inventory-sys-api fails.', done: (s) => Boolean(staleChange(s, 'stock-sap', 'inv')) },
  { title: 'Repair: start SAP and change again', how: 'Backends, SAP S/4HANA (HRP), Start. Change the stock again: the live answer row answers.', done: (s) => caughtUp(s, 'stock-sap', 'inv') },
  ask2('Break: stale or unavailable', 'With SAP stopped the stock answer fails for every caller. Which word fits: stale copy or unavailable read?', 'An unavailable live read. There was no copy, so every caller got the failure at once, and the fix is to bring the system back', ['A stale copy, which a schedule repairs later', 'A lost record in SAP', 'A dead letter message'], 'Live reads fail loudly and fast. Copies fail quietly and late. Knowing which one you are looking at tells you how to find the problem.', 3),
]

export const breakSolve = (s) => {
  let x = go(stopApp(s, TIER), 'loyalty-tier')
  x = go(back(x, TIER), 'loyalty-tier')
  x = go(stopApp(x, DV), 'customer')
  x = go(back(x, DV), 'customer')
  x = go(stopApp(x, WH), 'order')
  x = go(back(x, WH), 'order')
  x = go(setBackend(x, 'erp', { up: false }), 'stock-sap')
  return go(setBackend(x, 'erp', { up: true }), 'stock-sap')
}
