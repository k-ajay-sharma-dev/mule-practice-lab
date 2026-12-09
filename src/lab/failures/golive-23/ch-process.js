// Chapter 1 of go-live part 23: three patterns of the Process layer that go wrong in Production: retries that multiply into
// a storm, a payment that is charged twice, and a trace that stops at the Process API.
import { ask } from '../../platform-kit.js'
import { CHANGE, CHECK_CID, ORD, PAY, TICKET_CID, WEB, WEB_CLIENT } from './base.js'
import { answered, correlationFixed, ordSendsKey, payIdempotent, refunded, retryFixed, searched, seen, sentCheck, STUDIO, stormOver, traceProved, webRetryFixed } from './checks.js'

export const steps = [
  // ---- 1. the retry storm
  {
    title: 'Look at payments-sys-api in Monitoring',
    how: `Monitoring, Built-in dashboards, ${PAY}. Read the chart of the requests and the errors of the last hour. The mail of Tidewater Pay in the Inbox tells the same story from the outside.`,
    done: (s) => seen(s, `dash:${PAY}`),
  },
  {
    title: 'Follow one click through the logs',
    how: `Runtime Manager, Production, ${WEB}, Logs, then ${ORD}, Logs. Take the lines of one correlation ID at 08:52 and follow them from the web shop into the Process API. Then open ${PAY}, Logs, for the answer of Tidewater Pay.`,
    done: (s) => seen(s, `logs:${WEB}`) && seen(s, `logs:${ORD}`) && seen(s, `logs:${PAY}`),
  },
  {
    title: 'Find what the night release changed',
    how: `Runtime Manager, Production, ${ORD}, Configuration history. Open Config 3 (04:30) and the Config before it, and compare their properties: four were added, the retries of the payment calls, the header of the key and http.correlation. Do the same for ${WEB}: two were added.`,
    done: (s) => seen(s, `history:${ORD}`) && seen(s, `history:${WEB}`),
  },
  ask(
    'Count the calls of one click',
    `The log of ${WEB} says that one click of Place order made 3 attempts, and the log of ${ORD} says Retry n of 12 after 0 ms for the payment call. When every attempt fails, how many calls reach ${PAY}, and so Tidewater Pay, for one click?`,
    ['3', '13', '15', '39'],
    3,
    'The retries multiply. Each attempt of the web shop runs the whole series of the Process API: the first call and 12 retries, which is 13 calls. Three attempts give 39. Counting 13 forgets the outer layer, and adding 12 and 3 treats the layers as if they took turns. Slow answers make it worse, because every call holds a thread until it times out.',
  ),
  {
    title: 'Cap the retries of the Process API',
    how: `Runtime Manager, Production, ${ORD}, Settings, Properties: payments.retry.max 3 and payments.retry.waitMs 2000. Apply Changes. A few tries with a wait between them, and a limit that stays small. The emergency change ${CHANGE} covers this app.`,
    done: retryFixed,
  },
  {
    title: 'Stop the retry of the web shop',
    how: `Runtime Manager, Production, ${WEB}, Settings, Properties: orders.retry.max 0. Apply Changes. The customer can press the button again, and the Process API below retries for the layers above.`,
    done: webRetryFixed,
  },
  {
    title: 'Watch the volume fall',
    how: 'Move the clock 3 minutes after the last change. Monitoring, Built-in dashboards, payments-sys-api shows no new 429 or 503, and the log of orders-prc-api has no Retry line above 3.',
    done: stormOver,
  },
  ask(
    'Where retries belong',
    'The storm came from two layers that each retried the call below them. Which design keeps the benefit of a retry and avoids the storm?',
    [
      'Every layer keeps its own retries, so that a failure in one layer is covered by the layer above and the customer sees fewer errors',
      'One layer retries, the one nearest to the failing system, a few times with a growing wait, only for calls that are safe to repeat, and it stops at 429 or 503 with Retry-After',
      'No layer ever retries, because every retry sends more load to a system that is slow already, so the customer presses the button again',
      'The retries stay as they are and the payments API gets a larger replica, so it can answer all 39 calls of a click in time',
    ],
    1,
    'A retry is a bet that the failure is short. Several layers placing the bet at once turn one slow system into a storm, and a provider such as Tidewater Pay then blocks the key, which is a longer failure than the first. A larger replica does not help, because the limit of 600 requests a minute is the limit of the provider. Count the retries of all layers together, and honour what the system tells you.',
  ),
  // ---- 2. the double payment
  {
    title: 'Read the two payments of one cart',
    how: `Runtime Manager, Production, ${PAY}, Logs. Find cart K-55 at 07:46: two charges, PAY-9101 and PAY-9102, one second apart. Then open the logs of ${WEB} and ${ORD} for the same minute.`,
    done: (s) => seen(s, `logs:${PAY}`) && seen(s, `logs:${ORD}`),
  },
  ask(
    'How a cart is charged twice',
    `The log of ${WEB} shows two POST /checkout for cart K-55 with different correlation IDs, and ${PAY} charged both with Idempotency-Key: none. What is the cause?`,
    [
      'Tidewater Pay charged the card twice on its side, because its own retry fired after a slow answer and our log shows only the first call',
      `Two requests for the same cart reached the chain, for example a double click, and nothing recognises a repeat: ${ORD} sends no key and ${PAY} does not compare payments`,
      `${PAY} retries every payment once after 800 ms, and the second try is charged because the first answer was slow`,
      'The log writes one charge twice because the logger of the System API runs in two threads, so the two lines are one charge',
    ],
    1,
    'The two charges have two payment IDs and two correlation IDs on our side, so they are two requests and not a retry of one, and not one line written twice. A payment is the kind of call that must not run twice, and the only protection is a key that stays the same for the same business action, checked by the system that holds the money.',
  ),
  {
    title: 'Switch the duplicate check on in the payments API',
    how: `Runtime Manager, Production, ${PAY}, Settings, Properties: idempotency.enabled true. Apply Changes. The System API then keeps the key of each payment for 24 hours and answers a repeat with the first result.`,
    done: payIdempotent,
  },
  {
    title: 'Make the Process API send the key',
    how: `Runtime Manager, Production, ${ORD}, Settings, Properties: payments.idempotency.header Idempotency-Key. Apply Changes. The Process API then sends the cart ID of the order in that header.`,
    done: ordSendsKey,
  },
  {
    title: 'Refund the second payment of cart K-55',
    how: `API client, Production, ${PAY}, Send as brightmart-process-apps, POST /refunds with the body below. The answer is 2xx. Finance asked for the refund of the second payment only.`,
    code: '{"paymentId":"PAY-9102","amount":25.00,"reason":"duplicate"}',
    done: refunded,
  },
  ask(
    'What the key is made of',
    'The Process API must build the Idempotency-Key. Which value is right for a card payment of a checkout?',
    [
      'A new random UUID for every call, so that no two payments can ever collide and every key is unique',
      'The time of the call in milliseconds, which grows with each call, so the System API can order the payments by it',
      'A value that stays the same for the same business action, such as the cart ID with the order ID, so a repeat carries the same key and a new cart a new one',
      'The customer ID, so that each customer is charged once and a second click of the same person is always refused',
    ],
    2,
    'A random value or a time is new on every call, so a repeat looks like a new payment and the check never fires. A key per customer would refuse the second order of a customer. Derive the key from the business action, keep it for as long as a repeat is possible, and test it with the same request twice.',
  ),
  // ---- 3. the trace
  {
    title: 'Search the ID of the ticket',
    how: `Monitoring, Log Search. Search for ${TICKET_CID}, the correlation ID of ticket SUP-5531. Read which applications wrote a line with it.`,
    done: (s) => searched(s, (q) => q.includes(TICKET_CID)),
  },
  ask(
    'Where the trail ends',
    `Log Search with ${TICKET_CID} finds lines of ${WEB} and of ${ORD}. The line of ${ORD} says it called customers-sys-api and inventory-sys-api, and the lines of those two have other IDs. What does this tell you?`,
    [
      'The System APIs run in another region and write their IDs in another format, so Log Search lists them under other IDs and nothing is wrong',
      `${ORD} did not send the X-Correlation-ID to the System APIs, so each of them started a new ID. Its own line says X-Correlation-ID not sent (http.correlation NEVER)`,
      'Log Search shows at most two applications for one ID, so the other lines are hidden until the list is paged',
      'The ticket ID is older than the retention of the System API logs, so they already deleted their lines for it',
    ],
    1,
    'Mule takes the correlation ID of a request from the X-Correlation-ID header, and generates one only when there is none. A requester set to NEVER sends no header, so the next layer starts a new story. The System APIs did write lines for the same minute, so retention and paging are not the cause, and the ID in the ticket leads to the wrong half of the picture.',
  ),
  { ...STUDIO.steps[0].step },
  {
    title: 'Put the agreed value into Production',
    how: `Runtime Manager, Production, ${ORD}, Settings, Properties: http.correlation AUTO. Apply Changes. The change of Studio is what the pipeline deploys next, this is the same value for the app that runs now.`,
    done: correlationFixed,
  },
  {
    title: 'Send a checkout with an ID of your own',
    how: `API client, ${WEB}, Send as ${WEB_CLIENT}, POST /checkout with the body below. Set X-Correlation-ID to ${CHECK_CID}. The answer is 201.`,
    code: '{"orderId":"O-7723","cartId":"K-55","customerId":"C-7","payment":"card","lines":[{"sku":"H-100","qty":2}]}',
    done: (s) => correlationFixed(s) && answered(s, WEB, 201, 'POST', /^\/checkout$/) && sentCheck(s),
  },
  {
    title: 'Prove that one ID spans the layers',
    how: `Monitoring, Log Search for ${CHECK_CID}. Lines of ${WEB}, ${ORD} and at least two System APIs carry it.`,
    done: traceProved,
  },
  ask(
    'Why the trace must not depend on one setting',
    'The ID got lost because of one value in one config file. What keeps the trail from breaking again?',
    [
      'Ask every team to check the setting by hand each quarter, to write the result in the release notes of the project, and to sign it off',
      'A synthetic checkout every few minutes with a known ID and an alert when it is missing in the System API logs, and the value in a shared parent configuration so that no project can pick NEVER',
      'Log the ID twice in every application, once from the header and once from a variable of the flow, so that one of the two is always there',
      'Turn the correlation IDs off and search by time and by customer name instead, which needs no setting in any project of the team',
    ],
    1,
    'A trace is a property of the whole path, so it is tested on the whole path. A check that runs all the time finds the break in minutes, and a shared configuration removes the chance that a developer copies a test setting into a release. A hand check every quarter is late by up to three months, and time based search fails as soon as the traffic grows.',
  ),
]
