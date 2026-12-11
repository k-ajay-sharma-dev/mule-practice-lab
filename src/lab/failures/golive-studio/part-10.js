// Studio for go-live part 18: the end to end test run. The three projects start as part 17 left them, with the properties and the
// Splunk appender, and the tasks are what the test plan would find in the code: one correlation ID, a mail that names its order,
// and an order that fails when a system fails. See index.js for the shape.
import { at } from '../../platform.js'
import { chk, holder, inHeaders, inOrder, solveTask, studioStep, withTask } from './kit-p09-11.js'

const SINCE = at(10, 0)
const CHECKOUT = 'post:\\checkout:web-shop-exp-api-config'
const EMAILS = 'post:\\emails:notifications-sys-api-config'
const ORDERS = 'post:\\orders:orders-prc-api-config'

const KEEP = 'Keep what works'
const keepAutodiscovery = (name) => chk(KEEP, 'API Autodiscovery still reads the ID from api.id and the main flow', { has: `<api-gateway:autodiscovery apiId="${holder('api.id')}" flowRef="${name}-main"` })

const WEB_SHOP = {
  title: 'One correlation ID through the order path',
  brief: [
    'QA follows one order by its X-Correlation-ID. In Splunk the search finds the line `POST /checkout received` of web-shop-exp-api, and next to it the lines of orders-prc-api and notifications-sys-api with the same ID. Read the checkout flow of web-shop-exp-api against that plan before the test run.',
    'Mule gives each request a correlation ID and sends it on in the X-Correlation-ID header of every HTTP request the flow makes, so the next app logs the same ID. The checkout flow of the first version breaks that: its call to orders-prc-api sets the header to a new uuid(), so orders-prc-api logs another ID and the trace stops at the web shop. The flow also writes no line that says an order arrived.',
    'In the flow post:\\checkout, change the Headers of the HTTP Request so the header of the correlation ID is no longer set by the flow, and add a Logger as the first component. Its message is `POST /checkout received` and the order ID, taken from the payload, with the level INFO. The log4j2.xml of part 17 already writes the correlation ID in every line.',
    'When every line is ticked, use Project, Team, Commit and Push.',
  ].join('\n\n'),
  checks: [
    chk('One correlation ID', 'The call to orders-prc-api does not set X-Correlation-ID to a new uuid(): Mule sends the ID of the request', { flow: CHECKOUT, not: 'X-Correlation-ID[^,}]*uuid\\(' }),
    chk('The line QA looks for', 'The flow has a Logger with the text POST /checkout received', { flow: CHECKOUT, has: '<logger message="[^"]*POST /checkout received[^"]*"' }),
    chk('The line QA looks for', 'The Logger names the order: its message uses payload.orderId or vars.orderId', { flow: CHECKOUT, has: '<logger message="[^"]*POST /checkout received[^"]*(?:payload\\.orderId|vars\\.orderId)[^"]*"' }),
    chk('The line QA looks for', 'The Logger comes before the call to orders-prc-api', { flow: CHECKOUT, has: 'POST /checkout received.*<http:request' }),
    chk(KEEP, 'The call to orders-prc-api still reads its address and timeout from properties', { flow: CHECKOUT, has: `<http:request url="${holder('orders-prc.url')}/orders" responseTimeout="${holder('http.timeout')}"` }),
    chk(KEEP, 'log4j2.xml still writes the correlation ID %X{correlationId}', { in: 'log4j2.xml', has: '%X\\{correlationId\\}' }),
    keepAutodiscovery('web-shop-exp-api'),
  ],
}

const NOTIFICATIONS = {
  title: 'A confirmation that names its order',
  brief: [
    'QA finds the confirmation mail of the test order in the log of the mail server by its subject, and the lines the apps write in Splunk. Two things in notifications-sys-api would fail that. The subject is the same words for every order, and the Logger of the flow writes the address of the customer into the log, a personal address in every log line of the estate.',
    'In the flow post:\\emails, change the DataWeave of the Transform Message so the subject names the order: `Your Brightmart order O-3001 is confirmed`, with the order ID from the payload, orderId. Then change the Logger so it names the order and not the address.',
    'The mail still goes out through the properties of part 17, and API Autodiscovery stays as it is. When every line is ticked, use Project, Team, Commit and Push.',
  ].join('\n\n'),
  checks: [
    chk('The mail', 'The subject of the mail uses payload.orderId', { flow: EMAILS, has: 'subject:[^}]*payload\\.orderId' }),
    chk('The log', 'The Logger does not write payload.to, the address of the customer', { flow: EMAILS, not: '<logger[^>]*payload\\.to(?![\\w])' }),
    chk('The log', 'The Logger names the order: its message uses payload.orderId', { flow: EMAILS, has: '<logger message="[^"]*payload\\.orderId' }),
    chk(KEEP, 'The flow still reads the address of the gateway and the token from properties', { flow: EMAILS, has: `<http:request url="${holder('mail.gateway.url')}[^"]*".*${inHeaders('mail.gateway.token')}` }),
    keepAutodiscovery('notifications-sys-api'),
  ],
}

const ORDERS_TASK = {
  title: 'An order fails when a system fails',
  brief: [
    'In the test run SAP is stopped and an order is placed. The web shop must get a 502, orders-prc-api must count an error so the alert of the Process APIs fires, and SAP must hold no half order. The first version of orders-prc-api fails all three.',
    'It sends the confirmation mail before it reserves the stock in SAP, so the customer is told about an order that then fails. And one On Error Continue for ANY logs the error and answers 201 CONFIRMED: the web shop sees a success, and an error that is handled is not an error for the alert.',
    'In the flow post:\\orders, put the call that reserves the stock before the call that sends the mail. Then replace the handler with an On Error Propagate for the errors of a system that does not answer, HTTP:CONNECTIVITY and HTTP:TIMEOUT. It logs at ERROR with the correlationId, sets the variable httpStatus to 502 and answers with a message and the correlationId.',
    'When every line is ticked, use Project, Team, Commit and Push.',
  ].join('\n\n'),
  checks: [
    chk('The order of the calls', 'The stock is reserved before the confirmation mail is sent', { flow: ORDERS, has: `<http:request url="${holder('inventory-sys.url')}/reservations".*<http:request url="${holder('notifications-sys.url')}/emails"` }),
    chk('The error', 'A failed call propagates the error: On Error Propagate, and no On Error Continue', { flow: ORDERS, has: '<on-error-propagate', not: '<on-error-continue' }),
    chk('The error', 'It handles HTTP:CONNECTIVITY and HTTP:TIMEOUT', { flow: ORDERS, has: '<on-error-propagate type="(?:ANY|(?=[^"]*HTTP:CONNECTIVITY)(?=[^"]*HTTP:TIMEOUT)[^"]*)"' }),
    chk('The error', 'It logs at ERROR with the correlationId', { flow: ORDERS, has: '<on-error-propagate[^>]*>(?:(?!</on-error-propagate>).)*<logger level="ERROR"[^>]*correlationId' }),
    chk('The error', 'It sets the variable httpStatus to 502', { flow: ORDERS, has: '<on-error-propagate[^>]*>(?:(?!</on-error-propagate>).)*<set-variable variableName="httpStatus" value="502"' }),
    chk(KEEP, 'Every call still takes its Response timeout from the property http.timeout', { flow: ORDERS, has: `<http:request responseTimeout="${holder('http.timeout')}"`, not: '<http:request responseTimeout="\\d' }),
    keepAutodiscovery('orders-prc-api'),
  ],
}

export default {
  start: (state) => {
    let s = withTask(state, 'web-shop-exp-api', { stage: 1, after: 2, ...WEB_SHOP })
    s = withTask(s, 'notifications-sys-api', { stage: 1, after: 2, ...NOTIFICATIONS })
    s = withTask(s, 'orders-prc-api', { stage: 1, after: 2, ...ORDERS_TASK })
    return inOrder(s, ['web-shop-exp-api', 'notifications-sys-api', 'orders-prc-api'])
  },
  steps: [
    {
      after: 'Read the test plan',
      step: studioStep({
        name: 'web-shop-exp-api',
        since: SINCE,
        title: 'Check the checkout of web-shop-exp-api against the test plan',
        how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project web-shop-exp-api. It is about the one correlation ID that the test follows and the line it looks for in Splunk. Then Project, Team, Commit and Push.',
      }),
    },
    {
      after: 'Read the test plan',
      step: studioStep({
        name: 'notifications-sys-api',
        since: SINCE,
        title: 'Name the order in the confirmation mail',
        how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project notifications-sys-api. It is about the subject of the mail and what its Logger writes. Then Project, Team, Commit and Push.',
      }),
    },
    {
      after: 'A body nested too deep',
      step: studioStep({
        name: 'orders-prc-api',
        since: SINCE,
        title: 'Make a failed order fail in orders-prc-api',
        how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project orders-prc-api. It is about what the flow does when SAP does not answer. Then Project, Team, Commit and Push.',
      }),
    },
  ],
  solve: (s) => solveTask(solveTask(solveTask(s, 'web-shop-exp-api', 2), 'notifications-sys-api', 2), 'orders-prc-api', 2),
}
