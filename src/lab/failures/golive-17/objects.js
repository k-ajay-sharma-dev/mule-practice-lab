// Chapter: one business object after the other. Change it at its source, find the app that carried it, find it in each
// system, and answer one question about its path.
import { OBJECTS, objectOf } from '../../landscape-objects.js'
import { SYSTEMS } from '../../landscape-model.js'
import { ask2, changed, seen } from './kit.js'

// per object: what to type, the copy to open in its system, whether a forward view is a step, the question
const DATA = {
  customer: { how: 'Set the name of customer C-7 and press the button. The apps read the customer, place an order and mirror it to Dynamics.', open: 'mail', fwd: true,
    q: ['Mara Quinn changed her name in Salesforce. The mobile profile shows the new name at once, but the mail of her older orders keeps the old one. Why?', 'The profile is read from Salesforce at each request. The mail is a copy that was written when the order was confirmed, and nothing rewrites it', ['The mail server keeps names for a week', 'customers-sys-api sends the name to the mobile app only once', 'The mobile app has its own newer copy of Salesforce'], 'A request that reads the record each time (live) always shows the current value. A copy that an event or an order wrote stays as it was until another flow writes it again. Lineage tells which is which.'] },
  'loyalty-tier': { how: 'Type a tier into the Salesforce Account of the member. The loyalty sync runs and shows what it does with it.', open: 'sf', fwd: true,
    q: ['Someone types a loyalty tier into Salesforce by hand. Minutes later the tier is back. What is the right reading?', 'Salesforce holds a copy. The loyalty platform is the system of record, and loyalty-crm-sys-api upserts its members on a schedule, so a change belongs in the loyalty platform', ['Salesforce locks the field after one edit', 'The tier field is read only in the lab', 'The sync runs only at night'], 'A copy that a schedule rewrites from its source cannot be fixed at the copy. Change the data where the system of record lives.'] },
  'stock-sap': { how: 'Set the unrestricted stock of H-100 in SAP, then see what a Process API reads.', open: 'sap', fwd: true,
    q: ['After the stock changes in SAP, inventory-sys-api answers the new number at once, with no job in between. Why?', 'It calls BAPI_MATERIAL_AVAILABILITY in SAP at each request, so there is no stored copy to refresh', ['A schedule copies the stock every minute', 'The gateway caches the answer and drops it on a change', 'The Process API keeps the stock in its object store'], 'A System API over a system of record with a synchronous connector is a live read. The cost is that the answer fails when SAP or the credentials fail.'] },
  'stock-pos': { how: 'Set the count of H-100 in the POS table of store S-12 and read it through pos-sys-api.', open: 'sql', fwd: true,
    q: ['availability-prc-api shows the warehouse stock from SAP and the store count from SQL Server. Where is the joined number stored?', 'Nowhere. The Process API joins the two answers at read time', ['In an object store of the Process API', 'In a POS table that pos-sys-api writes', 'In SAP, as a second plant'], 'Process APIs compose answers. They do not own data, so there is nothing to refresh and nothing to repair after a change at the source.'] },
  order: { how: 'Give the cart a reference and send it. Find the order in SAP, the mail, the Kafka event and the consumer.', open: 'sap', fwd: true,
    q: ['After a checkout, SAP has the sales order and the mail was sent. Which one is written by the checkout request itself, and which by a separate flow?', 'SAP and the mail are written inside the request. The Kafka event and the order history come from separate flows with their own apps', ['All four are written by the request', 'Only the Kafka event is written by the request', 'Only the mail is written by the request'], 'The synchronous chain makes the records that the customer waits for. Events and copies for other systems are produced next to it, so a failure there must not break the order.'] },
  shipment: { how: 'Post a status for shipment 500103 as the carrier. Find the new row and the new status in Oracle.', open: 'evt', fwd: false,
    q: ['The carrier event inserts a row in SHIPMENT_EVENTS and updates SHIPMENTS in one transaction. Why one?', 'So the history and the current status never disagree: both are written or neither', ['Oracle allows only one statement per connection', 'To make the answer faster', 'Because the carrier sends the event twice'], 'A transaction keeps two records of the same fact consistent. Without it a failure between the two statements leaves a status that the history cannot explain.'] },
  pod: { how: 'Post a proof of delivery as the carrier. Find the object in S3 and the log line that marks the order delivered.', open: 's3', fwd: false,
    q: ['The POD bridge writes the file to S3 and sends an event to SQS. What does the event do?', 'A listener of the queue marks the order delivered, and a message that fails is delivered again', ['It sends the file to the customer', 'It deletes the object after a day', 'It replaces the S3 write'], 'The event decouples the slow follow up from the carrier call. The queue also gives retries and a dead letter queue for the follow up.'] },
  return: { how: 'Give a reason and register the return on the tablet. Follow the refund to Anypoint MQ and the ActiveMQ ledger.', open: 'mail', fwd: false,
    q: ['The refund is booked by a JMS listener. If that app is stopped for an hour, what happens to the refund messages?', 'They wait in the queue and are booked when the app runs again', ['They are lost after a minute', 'They are sent back to the store tablet as errors', 'They are booked twice at once'], 'A queue holds the work for a consumer that is down. What you must watch is the depth and the age of the oldest message.'] },
  po: { how: 'Set a quantity and create the purchase order. Find the SAP number and the EDI 850 sent to Northwind.', open: 'edi', fwd: false,
    q: ['Which system gives the purchase order its number, and what does the 850 carry?', 'SAP gives the number when the order is created, and the 850 carries that number to the supplier', ['Partner Manager gives the number', 'Northwind gives the number in its 855', 'purchasing-prc-api makes the number'], 'The system of record creates identifiers. Other systems and partners refer to them. The lineage of the 850 starts at the SAP order.'] },
  edi: { how: 'Let Bayside Foods send a test 850 and send the order to SAP. Find the 850, the 997, the order and the IDoc.', open: 'idoc', fwd: false,
    q: ['Partner Manager answers an 850 with a 997 by itself. What does the 997 prove?', 'That the interchange was received and accepted by syntax. It does not say that the order is accepted or shipped', ['That the order is shipped', 'That the IDoc exists in SAP', 'That the payment cleared'], 'A functional acknowledgment is about the document, not the business. The order API and SAP carry the business answer.'] },
  worker: { how: 'Change the mail name of worker 21001 in Workday. The feed sends the delta to the identity hub.', open: 'hub', fwd: false,
    q: ['The worker feed runs every 15 minutes with the prompts Updated_From and Updated_To. Why not send every worker each time?', 'The watermark limits each run to the workers changed since the last run, which keeps the run short and the hub quiet', ['Workday refuses more than one run a day', 'The identity hub deletes workers it receives twice', 'The report has no other way to select workers'], 'A delta with a watermark is how a poll carries only what changed. A lost watermark means a full load.'] },
  patient: { how: 'Change the family name of patient 203711 in Epic. Read the patient through the API and run the sync.', open: 'sync', fwd: false,
    q: ['The nurse reads the patient through the API and sees the new name. Is the answer a copy of the patient?', 'No. The API reads Epic at each request, so the system of record answers. Only the sync run keeps a trace of what it read', ['Yes, the System API stores every patient', 'Yes, the Process API stores it for an hour', 'Yes, HL7 sends it to the LIS'], 'Health data should have as few copies as possible. A live read keeps one record and one audit trail.'] },
  incident: { how: 'Type the summary of an alert and send it twice. Find the incident and the work note.', open: 'inc', fwd: false,
    q: ['The same alert twice gives one incident and a work note. What makes the second one a note?', 'The alert key is stored as the correlation_id of the incident, and the bridge looks for an open incident with that key first', ['The impact field of the alert', 'The sys_id of the first answer', 'ServiceNow merges incidents every hour'], 'Idempotency needs a stable key in the target system. The bridge asks before it creates.'] },
  shopify: { how: 'Make a test order in the Shopify store. Follow the webhook, the queue and the order API.', open: 'shop', fwd: false,
    q: ['The webhook is answered with 200 at once and the order is stored a moment later. Why?', 'Shopify retries slow answers and removes webhooks that keep failing, so the bridge queues the order and answers fast', ['Shopify only sends the order after the answer', 'The queue is needed to calculate tax', 'The order API cannot be called over HTTP'], 'A webhook receiver does the least work it can before it answers, and hands the rest to a queue.'] },
}
const word = (o) => o.title.replace(/ \(.*\)$/, '')

export const objectSteps = () =>
  OBJECTS.flatMap((o, i) => {
    const d = DATA[o.id]
    const copy = o.copies.find((c) => c.id === d.open)
    const product = SYSTEMS[copy.system]?.product
    const T = word(o)
    return [
      { title: `${T}: change it`, how: `Landscape, Change data, ${o.title}. ${d.how}`, done: (s) => changed(s, o.id) },
      ...(d.fwd ? [{ title: `${T}: where does it go`, how: 'Press Where does it go: the apps and systems after the record.', done: (s) => seen(s, `landscape:fwd:${o.id}`) }] : []),
      { title: `${T}: where did it come from`, how: `In the lineage table press Where from on the row ${copy.label}.`, done: (s) => seen(s, `landscape:back:${o.id}`) },
      { title: `${T}: find it in ${product}`, how: `Press Open in ${product} on the row ${copy.label}, and find the record.`, done: (s) => seen(s, `landscape:open:${product}:${o.id}`) },
      ask2(`${T}: how it travels`, d.q[0], d.q[1], d.q[2], d.q[3], i + 1),
    ]
  })

// the actions of a learner who does every step of the chapter
export const objectSolve = (s, changeRecord, mark) => {
  let x = s
  for (const o of OBJECTS) {
    x = changeRecord(x, o.id).state
    const copy = o.copies.find((c) => c.id === DATA[o.id].open)
    x = mark(mark(mark(x, `landscape:fwd:${o.id}`), `landscape:back:${o.id}`), `landscape:open:${SYSTEMS[copy.system].product}:${o.id}`)
  }
  return x
}
export const objectIds = OBJECTS.map((o) => objectOf(o.id).id)
