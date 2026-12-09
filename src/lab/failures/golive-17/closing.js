// Chapters: compare three paths, the layers, and the closing exam that follows one order from the click to the mail.
import { markDepends, markOpened, runScenario } from '../../landscape-run.js'
import { ask2, okRun, seen } from './kit.js'

export const compareSteps = () => [
  { title: 'Compare: a request and response path', how: 'Landscape, Web shop product page, Send. The answer comes back in the same call, or the call fails.', done: (s) => okRun(s, 'web-browse') },
  { title: 'Compare: a file path', how: 'Landscape, Supplier stock file on SFTP, Send. The listener finds the file by polling and moves it to the archive.', done: (s) => okRun(s, 'supplier-stock-file') },
  { title: 'Compare: an event path', how: 'Landscape, What depends on this, the system Kafka brightmart-events: the apps in front of it and the scenarios that use it.', done: (s) => seen(s, 'landscape:depends:kafka') },
  ask2('Compare: who sees the failure', 'A request and response call, an event and a file all fail in their receiver. Who sees the failure first?', 'The caller of the request, at once. The sender of an event or a file sees nothing, because the message waits and only the receiver and its monitoring know', ['The sender of each, at once', 'Nobody, in all three', 'The customer, in all three'], 'Synchronous paths fail where the user is. Asynchronous paths fail where nobody is looking, so they need alerts on the receiver, on queue depth and on lag.', 0),
  ask2('Compare: which path keeps the data', 'The receiving app is down for an hour. Which paths hold the data until it is back?', 'The event and the file paths: the topic, the queue and the folder wait. The request path fails and the caller must retry', ['Only the request path', 'All three, because the gateway retries', 'None of them'], 'A broker or a folder is a buffer. A direct call has no buffer, so retries and timeouts are the design question of the caller.', 2),
]

export const layerSteps = () => [
  { title: 'Layers: what depends on one System API', how: 'Landscape, What depends on this, the node customers (its full name customers-sys-api shows when you point at it): read the callers above it and the scenarios that break.', done: (s) => seen(s, 'landscape:depends:customers-sys-api') },
  ask2('Layers: who owns connector and credentials', 'The payment provider changes the API key. Which app changes, and which apps above it stay untouched?', 'Only payments-sys-api, which owns the connector and the key. The apps above call its address with their own client ID', ['orders-prc-api and web-shop-exp-api', 'Every app that calls payments-sys-api', 'The API Manager policy of the web shop'], 'Credentials and connectors belong to the System API of the system, so a rotated key is one change in one app.', 1),
  ask2('Layers: why an Experience API never reaches a backend', 'web-shop-exp-api calls orders-prc-api and never a System API. Why?', 'The business flow that joins several systems lives once in the Process API. Every channel gets the same checkout, and the Experience API only shapes it for its channel', ['The gateway forbids it', 'System APIs are slower than Process APIs', 'Experience APIs have no client ID'], 'If each channel called the System APIs, the checkout would be rebuilt in every channel and would change in three places.', 3),
  ask2('Layers: replace a System API', 'customers-sys-api v1 is replaced by v2. What do you check first with the Landscape screen?', 'The apps above it, as the screen lists them, and their address property and contract on the new version. The channels and scenarios of those apps are the ones to test', ['Only the Salesforce org', 'Only the Experience APIs, because they face the customer', 'Nothing: the layers hide the change'], 'Impact analysis follows the call graph upward from the changed app, then the data downward to the systems.', 0),
  ask2('Layers: what a Process API owns', 'Which statement about orders-prc-api is right?', 'It owns the order flow and the order of its calls, and it owns no data and no connector', ['It owns the order table', 'It owns the SAP connector and its password', 'It owns the customer mail text'], 'A Process API orchestrates System APIs. If it needs a connector, that connector belongs in a System API.', 2),
]

export const closingSteps = () => [
  { title: 'Exam: send the order from the web shop', how: 'Landscape, Web shop checkout, Send. Read the correlation ID of the first step.', done: (s) => okRun(s, 'web-checkout') },
  { title: 'Exam: find the SAP posting', how: 'In the records of step 1 press Open in SAP (the sales order is the transaction VA03).', done: (s) => seen(s, 'landscape:open:SAP') },
  { title: 'Exam: find the customer mail', how: 'In the same records press Open in Mail server.', done: (s) => seen(s, 'landscape:open:Mail server') },
  { title: 'Exam: follow the loyalty points', how: 'Landscape, Mobile app: loyalty points, Send. Then look at the loyalty members in Salesforce.', done: (s) => okRun(s, 'mobile-loyalty') && seen(s, 'landscape:open:Salesforce') },
  { title: 'Exam: look for the order in Splunk', how: 'Landscape, What depends on this, the system Splunk, Open Splunk: the events of the apps that forward their logs carry the correlation ID of the checkout.', done: (s) => seen(s, 'landscape:open:Splunk') },
  ask2('Exam: the same ID everywhere', 'The first request of the checkout makes a correlation ID. Why does Splunk show it on the events of seven other apps?', 'Each app passes it to the next call, so one search finds the whole chain', ['Splunk invents it for each event', 'The mail server writes it', 'It is the order number'], 'Without a correlation ID you cannot join the logs of apps that ran in one request.', 1),
  ask2('Exam: the mail is missing', 'The order is in SAP but the mail never came. Where do you look first?', 'The last hop of the trace, notifications-sys-api, and its connector to the mail server', ['The SAP sales order', 'The Experience API of the web shop', 'The Kafka topic'], 'The trace says which hop failed and which hops were not reached. Start at the first failing hop.', 3),
  ask2('Exam: change the loyalty tier', 'A member should be Gold. Where is the change made, and where do the copies follow?', 'In the loyalty platform, the system of record. loyalty-crm-sys-api copies the tier to Salesforce on its schedule', ['In Salesforce, and the loyalty platform follows', 'In the mobile app', 'In the mail text'], 'Change data at its system of record and let the carrying apps follow.', 0),
  ask2('Exam: what a partial success costs', 'A checkout fails at the mail but SAP holds the sales order. What should the order flow do?', 'Answer the customer with success, retry the mail later, and make a repeated checkout find the order it made (an idempotency key)', ['Delete the sales order in SAP', 'Return an error and ask the customer to pay again', 'Ignore it'], 'Side effects must not turn a confirmed order into an error, and retries must be safe.', 2),
]

export const closingSolve = (s) => {
  let x = runScenario(s, 'web-checkout').state
  x = runScenario(x, 'mobile-loyalty').state
  x = runScenario(x, 'web-browse').state
  x = runScenario(x, 'supplier-stock-file').state
  for (const p of ['SAP', 'Mail server', 'Salesforce', 'Splunk']) x = markOpened(x, p)
  return markDepends(markDepends(x, 'kafka'), 'customers-sys-api')
}
