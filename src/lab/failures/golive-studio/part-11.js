// Studio for go-live part 19: the change and the System layer in Production. The projects start as part 18 left them. The tasks are
// the two things the change needs from the code: notifications-sys-api, the System API of wave 1 that goes to Production today,
// must survive a mail gateway that restarts, and web-shop-exp-api gets the switch that the backout plan uses. See index.js.
import { at } from '../../platform.js'
import { chk, holder, inHeaders, inOrder, prop, solveTask, studioStep, withTask } from './kit-p09-11.js'

const SINCE = at(11, 0)
const CHECKOUT = 'post:\\checkout:web-shop-exp-api-config'
const EMAILS = 'post:\\emails:notifications-sys-api-config'

const KEEP = 'Keep what works'
const keepAutodiscovery = (name) => chk(KEEP, 'API Autodiscovery still reads the ID from api.id and the main flow', { has: `<api-gateway:autodiscovery apiId="${holder('api.id')}" flowRef="${name}-main"` })
const inHandler = (pattern) => `<error-handler name="[^"]+">(?:(?!</error-handler>).)*${pattern}`

const NOTIFICATIONS = {
  title: 'Ready for the mail gateway of Production',
  brief: [
    'notifications-sys-api is the System API of wave 1 that goes to Production today. The mail gateway of Production restarts for patches at night and is slow now and then. As the first version is written, the first failed call fails the mail, and the caller gets a 500 with the raw error of the connector.',
    'The change board asks for two things before the deploy. A short retry, so a restart of a few seconds does not lose a mail: in the flow post:\\emails put the HTTP Request into an Until Successful scope, 2 to 5 retries with at least 1000 ms between them. And an answer that the Process layer understands when the gateway still does not answer: a 503 with a message and the correlationId, not a 500.',
    'Make the answer once for the whole app. In Global Elements create a Global Error Handler, and in it an On Error Propagate for MULE:RETRY_EXHAUSTED (the error of Until Successful) and the connection errors, HTTP:CONNECTIVITY and HTTP:TIMEOUT. It logs at ERROR with the correlationId, sets the variable httpStatus to 503 and answers with the message. Then create a Configuration element that makes it the default error handler.',
    'The subject that names the order and the Logger without the address of the customer stay as part 18 left them. When every line is ticked, use Project, Team, Commit and Push, so the jar that goes to Production has the change.',
  ].join('\n\n'),
  checks: [
    chk('Retry', 'The HTTP Request of post:\\emails runs inside an Until Successful scope', { flow: EMAILS, has: '<until-successful[^>]*>(?:(?!</until-successful>).)*<http:request' }),
    chk('Retry', 'Until Successful retries 2 to 5 times with at least 1000 ms between the tries', { flow: EMAILS, has: '<until-successful maxRetries="[2-5]" millisBetweenRetries="\\d{4,}"' }),
    chk('The answer when the gateway is down', 'A Global Error Handler has an On Error Propagate for MULE:RETRY_EXHAUSTED', { has: inHandler('<on-error-propagate type="[^"]*MULE:RETRY_EXHAUSTED[^"]*"') }),
    chk('The answer when the gateway is down', 'It logs at ERROR with the correlationId', { has: inHandler('<logger level="ERROR"[^>]*correlationId') }),
    chk('The answer when the gateway is down', 'It sets the variable httpStatus to 503', { has: inHandler('<set-variable variableName="httpStatus" value="503"') }),
    chk('The answer when the gateway is down', 'A Configuration element makes a global error handler the default of the app', { has: '<configuration defaultErrorHandler-ref="[^"]+"' }),
    chk(KEEP, 'The subject names the order and the Logger does not write the address of the customer', { flow: EMAILS, has: 'subject:[^}]*payload\\.orderId', not: '<logger[^>]*payload\\.to(?![\\w])' }),
    chk(KEEP, 'The flow still reads the address of the gateway and the token from properties', { flow: EMAILS, has: `<http:request url="${holder('mail.gateway.url')}[^"]*".*${inHeaders('mail.gateway.token')}` }),
    keepAutodiscovery('notifications-sys-api'),
  ],
}

const WEB_SHOP = {
  title: 'A pause switch for the checkout',
  brief: [
    'The backout plan of the change says: stop web-shop-exp-api and point the web shop back to the old checkout within 60 minutes. A stopped app gives the web shop a connection error and no message, and the alerts of the app stop with it. A switch in the code gives a better first move: the app keeps running and answers 503 with a clear message while the web shop team changes over.',
    'Add the switch as a property. In config.yaml add `checkout.enabled` with the default "true", so the deploy sheet needs no new line. In the flow post:\\checkout put a Choice around the call to orders-prc-api. The first route runs when `p(\'checkout.enabled\') == \'true\'` and holds the call with its answer. The default route sets the variable httpStatus to 503 and answers with a message that says checkout is paused and the order ID. Operations then pauses checkout with one property in Runtime Manager and no new jar.',
    'The call to orders-prc-api still reads its address and timeout from properties. When every line is ticked, use Project, Team, Commit and Push.',
  ].join('\n\n'),
  checks: [
    chk('The property', 'config.yaml has checkout.enabled with the default "true"', { in: 'config.yaml', has: 'checkout:\\s*enabled:\\s*"?true"?' }),
    chk('The Choice', 'The flow post:\\checkout has a Choice whose first route tests the property checkout.enabled', { flow: CHECKOUT, has: `<choice>.*?<when expression="[^"]*${prop('checkout.enabled')}` }),
    chk('The Choice', 'The call to orders-prc-api is inside the route that runs when checkout is enabled', { flow: CHECKOUT, has: `<when[^>]*>(?:(?!</when>).)*<http:request url="${holder('orders-prc.url')}`, not: `<http:request url="${holder('orders-prc.url')}[^"]*"(?:(?!<when).)*?<choice` }),
    chk('The default route', 'The default route sets the variable httpStatus to 503', { flow: CHECKOUT, has: '<otherwise>(?:(?!</otherwise>).)*<set-variable variableName="httpStatus" value="503"' }),
    chk('The default route', 'The default route answers that checkout is paused', { flow: CHECKOUT, has: '<otherwise>(?:(?!</otherwise>).)*paused' }),
    chk(KEEP, 'The call to orders-prc-api still reads its timeout from the property http.timeout', { flow: CHECKOUT, has: `<http:request responseTimeout="${holder('http.timeout')}"` }),
    chk(KEEP, 'The Logger POST /checkout received is still the first step of the flow', { flow: CHECKOUT, has: '<logger message="[^"]*POST /checkout received' }),
    keepAutodiscovery('web-shop-exp-api'),
  ],
}

const ORDERS = 'post:\\orders:orders-prc-api-config'
const MAIL_CALL = holder('notifications-sys.url')

const ORDERS_TASK = {
  title: 'The mail must not fail a confirmed order',
  brief: [
    'orders-prc-api reserves the stock and then sends the confirmation mail through notifications-sys-api. Since the change of today, that System API answers 503 when the mail gateway of Production is down. As the flow is written, that 503 reaches the error handler of the flow, and a customer whose stock is already reserved gets a failed order.',
    'The mail is a side effect, not the order. In the flow post:\\orders put the call to notifications-sys-api into a Try scope. In its error handler add an On Error Continue for HTTP:SERVICE_UNAVAILABLE, HTTP:CONNECTIVITY and HTTP:TIMEOUT. It logs at WARN that the order is confirmed and the mail was not sent, with the order ID and the correlationId, and then the flow goes on to answer 201 CONFIRMED.',
    'The call that reserves the stock stays outside the Try, so a failed reservation still fails the order. The error handler of the flow stays as part 18 left it. When every line is ticked, use Project, Team, Commit and Push.',
  ].join('\n\n'),
  checks: [
    chk('The Try', 'The call to notifications-sys-api runs inside a Try scope', { flow: ORDERS, has: `<try[^>]*>(?:(?!</try>).)*<http:request[^>]*url="${MAIL_CALL}` }),
    chk('The Try', 'The call that reserves the stock is not inside the Try scope', { flow: ORDERS, has: `<http:request[^>]*url="${holder('inventory-sys.url')}[^"]*"(?:(?!<try).)*<try`, not: `<try[^>]*>(?:(?!</try>).)*<http:request[^>]*url="${holder('inventory-sys.url')}` }),
    chk('The answer', 'An On Error Continue handles HTTP:SERVICE_UNAVAILABLE, HTTP:CONNECTIVITY and HTTP:TIMEOUT inside the Try', { flow: ORDERS, has: '<try[^>]*>(?:(?!</try>).)*<on-error-continue type="(?=[^"]*HTTP:SERVICE_UNAVAILABLE)(?=[^"]*HTTP:CONNECTIVITY)(?=[^"]*HTTP:TIMEOUT)[^"]*"' }),
    chk('The answer', 'It logs at WARN with the correlationId', { flow: ORDERS, has: '<on-error-continue[^>]*>(?:(?!</on-error-continue>).)*<logger level="WARN"[^>]*correlationId' }),
    chk(KEEP, 'The error handler of the flow still answers a failed order with 502', { flow: ORDERS, has: '<on-error-propagate type="[^"]*HTTP:CONNECTIVITY[^"]*"(?:(?!</on-error-propagate>).)*<set-variable variableName="httpStatus" value="502"' }),
    chk(KEEP, 'The flow still answers 201 CONFIRMED after the calls', { flow: ORDERS, has: '<set-variable variableName="httpStatus" value="201"' }),
    chk(KEEP, 'The calls still read their timeout from the property http.timeout', { flow: ORDERS, has: `<http:request[^>]*responseTimeout="${holder('http.timeout')}"` }),
    keepAutodiscovery('orders-prc-api'),
  ],
}

export default {
  start: (state) => {
    let s = withTask(state, 'notifications-sys-api', { stage: 2, after: 3, ...NOTIFICATIONS })
    s = withTask(s, 'web-shop-exp-api', { stage: 2, after: 3, ...WEB_SHOP })
    s = withTask(s, 'orders-prc-api', { stage: 2, after: 3, ...ORDERS_TASK })
    return inOrder(s, ['web-shop-exp-api', 'notifications-sys-api', 'orders-prc-api'])
  },
  steps: [
    {
      after: 'Backout of a first go-live',
      step: studioStep({
        name: 'web-shop-exp-api',
        since: SINCE,
        title: 'Add a pause switch to the checkout of web-shop-exp-api',
        how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project web-shop-exp-api. It is about the property that the backout plan uses to pause checkout. Then Project, Team, Commit and Push.',
      }),
    },
    {
      after: 'Why contracts start empty',
      step: studioStep({
        name: 'notifications-sys-api',
        since: SINCE,
        title: 'Make notifications-sys-api ready for Production',
        how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project notifications-sys-api. It is about a mail gateway that restarts. Then Project, Team, Commit and Push, so the jar you deploy has the change.',
      }),
    },
    {
      after: 'Why contracts start empty',
      step: studioStep({
        name: 'orders-prc-api',
        since: SINCE,
        title: 'Keep a confirmed order when the mail fails in orders-prc-api',
        how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project orders-prc-api. It is about the confirmation mail, which must not fail an order. Then Project, Team, Commit and Push.',
      }),
    },
  ],
  solve: (s) => solveTask(solveTask(solveTask(s, 'web-shop-exp-api', 3), 'notifications-sys-api', 3), 'orders-prc-api', 3),
}
