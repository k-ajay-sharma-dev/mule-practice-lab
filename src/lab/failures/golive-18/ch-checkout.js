// Chapter 1 of go-live part 18: the web shop checkout fails. A chain of two causes: the key of the payment provider,
// then the timeout of the hotfix. Experience API symptom, System API cause, Process API cause.
import { ask, sawLogs } from '../../platform-kit.js'
import { ORD, orderBody, PAY, PAY_KEY, PROVE_ORDER, WEB, WEB_CLIENT, WMS } from './base.js'
import { answered, checkoutProved, keyFixed, keyProved, payAlerted, seen, STUDIO, timeoutFixed } from './checks.js'

export const steps = [
  { title: 'Read the reports of the morning', how: 'Open the Inbox from the menu under Lab tools. Six reports and five alerts came in since 06:15. This chapter is the one of the web shop checkout.', done: (s) => seen(s, 'inbox') },
  {
    title: 'See the checkout fail yourself',
    how: `API client, Production, ${WEB}, Send as ${WEB_CLIENT}, POST /checkout with the body below. The answer is 502. Note the X-Correlation-ID of the answer.`,
    code: orderBody(PROVE_ORDER),
    done: (s) => answered(s, WEB, 502, 'POST', /^\/checkout$/),
  },
  sawLogs(ORD),
  ask(
    'Which call broke the order',
    `${ORD} calls seven System APIs in a row for one checkout: customers, payments, inventory, orders, warehouse, carriers, notifications. In its log find the call that fails with the correlation ID of your request. Which System API is it?`,
    ['customers-sys-api', 'payments-sys-api', 'carriers-sys-api', `${WEB}, because it answers the customer with the error`],
    1,
    `The log of ${ORD} names the call and the status it got: it called payments-sys-api and got 500. The calls before it worked, and the calls after it were never made. ${WEB} only passes on the error of the layer below, so it never is the cause.`,
  ),
  sawLogs(PAY),
  ask(
    'What the 401 of the provider says',
    `The error block of ${PAY} says: HTTP GET on resource 'https://api.tidewaterpay.example' failed: unauthorized (401). The API key is not valid or has expired. What does this tell you?`,
    [
      'The host of Tidewater Pay is down, so wait',
      'Tidewater answered and refused the key that this app signs its requests with. The connection and the host work, the credential does not. The mail of Tidewater Pay from 04:20 says that the old key was retired at 06:00',
      `${PAY} needs more memory`,
      `${WEB_CLIENT} has no contract on payments-sys-api`,
    ],
    1,
    'A 401 is an answer: the other side is up and has judged the credential. A host that is down gives a connection error, a slow system gives a timeout. Here the key was rotated by the provider and the Production app still holds the old value.',
  ),
  {
    title: 'Put the new key into payments-sys-api',
    how: `Runtime Manager, Production, ${PAY}, Settings, Properties. The protected property ${PAY_KEY} gets the live key from the mail of Tidewater Pay (type it again, the value is hidden). Apply Changes. The emergency change CHG0041237 covers this app.`,
    done: keyFixed,
  },
  {
    title: 'Check the checkout again',
    how: `Move the clock 2 minutes so that the app is up. API client, ${WEB}, Send as ${WEB_CLIENT}, POST /checkout with the same body. The answer changed: it is not 502 any more.`,
    code: orderBody(PROVE_ORDER),
    done: keyProved,
  },
  {
    title: `Read how fast ${WMS} answers`,
    how: `Monitoring, Built-in dashboards, ${WMS}. Read the status of its requests and its response time. Then open the log of ${ORD} again if you need the failing call.`,
    done: (s) => seen(s, `dash:${WMS}`),
  },
  {
    title: `Read the history of ${ORD}`,
    how: `Runtime Manager, Production, ${ORD}, the history of its deployments. Compare the property http.timeout of the entry before 05:40 with the one of 05:40.`,
    done: (s) => seen(s, `history:${ORD}`),
  },
  ask(
    'Why the checkout times out',
    `The checkout answers 504. The log of ${ORD} says: Timeout exceeded after 1000 ms on the call to ${WMS}. ${WMS} itself answered 201 to every request, in about 1.8 seconds. What is the cause?`,
    [
      `${WMS} is down`,
      `The hotfix of 05:40 left http.timeout at 1000 ms. The warehouse needs about 1.8 seconds while its cycle count runs, so every release is cut off by ${ORD} before the answer comes, and ${WMS} shows no error at all`,
      `${WEB} waits 8 seconds, which is too long`,
      'The warehouse must be scaled out to answer within one second',
    ],
    1,
    `A timeout is the caller giving up. The callee did its work and logged a 201, so its dashboard is green, and only the caller's log and its configuration history show the cause. The agreed limit for a System API call is 6 seconds, and the 1000 came from a developer's copy of the file.`,
  ),
  { ...STUDIO.steps[0].step },
  {
    title: 'Put the agreed timeout into Production',
    how: `Runtime Manager, Production, ${ORD}, Settings, Properties: http.timeout 6000. Apply Changes. The hotfix of Studio is what the pipeline deploys next, this is the same value for the app that runs now.`,
    done: timeoutFixed,
  },
  {
    title: 'Place an order again',
    how: `Move the clock 2 minutes. API client, ${WEB}, Send as ${WEB_CLIENT}, POST /checkout with the body below: 201 and the status CONFIRMED. The call takes about 3 seconds because the warehouse is slow, and that is within the agreed limit.`,
    code: orderBody(PROVE_ORDER),
    done: checkoutProved,
  },
  ask(
    'The timeouts of the three layers',
    `${WEB} waits 8000 ms for ${ORD}, and ${ORD} waits 6000 ms for each System API. How do the limits of the layers relate in a sound design?`,
    [
      'All layers use the same value, so that nobody has to think about it',
      'The outer layer waits longer than everything it waits for inside: the Experience API longer than the sum of the calls of the Process API, and the Process API longer than one System API. Otherwise the caller gives up while the work goes on, and the customer retries a call that is still running',
      'The inner layer waits longest, because it knows the backend',
      'No limit at all, a call that ends late is better than an error',
    ],
    1,
    'A caller that gives up early leaves work running below it, and a retry from the customer then starts the same work twice. Put the limits in properties per environment, lowest at the System API, and test the sum of the calls.',
  ),
  {
    title: 'Alert on payments-sys-api in Production',
    how: `Monitoring, Alerts, Create Alert in Production: Resource Application, ${PAY}, Metric Message Error Count, Above 0 for 1 minute, Severity High, to payments-oncall@brightmart.example. The 401 ran for 40 minutes before a human saw it, because this app had no alert of its own.`,
    done: payAlerted,
  },
]
