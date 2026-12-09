// Studio for go-live part 09: the apps are deployed to Sandbox with the properties of the sheet, so the code must read them.
// notifications-sys-api and orders-prc-api start with the values of the test typed into their flows, web-shop-exp-api with the
// default log4j2.xml. The tasks are in the Task tab of Studio; the steps of the lab only name the project. See index.js for the shape.
import { at } from '../../platform.js'
import { chk, holder, inHeaders, prop, solveTask, studioStep, withTask } from './kit-p09-11.js'

const SINCE = at(9, 0)
const EMAILS = 'post:\\emails:notifications-sys-api-config'
const SMS = 'post:\\sms:notifications-sys-api-config'
const ORDERS = 'post:\\orders:orders-prc-api-config'

const KEEP = 'Keep what works'
const keepAutodiscovery = (name) => chk(KEEP, 'API Autodiscovery still reads the ID from api.id and the main flow', { has: `<api-gateway:autodiscovery apiId="${holder('api.id')}" flowRef="${name}-main"` })

const NOTIFICATIONS = {
  title: 'Properties, not typed values',
  brief: [
    'Today notifications-sys-api goes to Sandbox with the lines of the deploy sheet: `mail.gateway.url` as a plain property and `mail.gateway.token` as a protected property. The first version of the project was tried on the Sandbox mail gateway, and the address and the token are typed into its flows. A jar like that cannot go to Production unchanged, and the token sits in the repository.',
    'Change the two flows so they read both values from the properties of the sheet, with the same names. config.yaml keeps only the defaults of a local run, never an address of an environment or a secret: Runtime Manager supplies those at deploy time.',
    'In each flow select the HTTP Request and change its Path and its Headers in the Properties view. A protected property is read like any other, with ${name} or p(\'name\'). `api.id` is already a property in API Autodiscovery, and `anypoint.platform.client_id` and `client_secret` of the sheet are read by the runtime, so no flow mentions them.',
    'When every line is ticked, use Project, Team, Commit and Push. The pipeline builds the jar that you deploy in Runtime Manager.',
  ].join('\n\n'),
  checks: [
    chk('Values from properties', 'The flow post:\\emails reads the mail address from the property mail.gateway.url', { flow: EMAILS, has: `<http:request url="${holder('mail.gateway.url')}[^"]*"` }),
    chk('Values from properties', 'The flow post:\\emails sends the token from the protected property mail.gateway.token', { flow: EMAILS, has: inHeaders('mail.gateway.token') }),
    chk('Values from properties', 'The flow post:\\sms reads the mail address from the property mail.gateway.url', { flow: SMS, has: `<http:request url="${holder('mail.gateway.url')}[^"]*"` }),
    chk('Values from properties', 'The flow post:\\sms sends the token from the protected property mail.gateway.token', { flow: SMS, has: inHeaders('mail.gateway.token') }),
    chk('Nothing typed in the project', 'No address of a mail gateway is typed in a flow', { not: 'https?://[\\w.-]*brightmart' }),
    chk('Nothing typed in the project', 'No token is typed in a flow', { not: "Bearer [\\w-]+'" }),
    chk('Nothing typed in the project', 'config.yaml has no mail address and no token', { in: 'config.yaml', not: 'mail|token' }),
    keepAutodiscovery('notifications-sys-api'),
  ],
}

const ORDERS_TASK = {
  title: 'The addresses of the layer below, from properties',
  brief: [
    'orders-prc-api calls the System APIs below it. Its lines of the deploy sheet are one address for each System API (`customers-sys.url`, `inventory-sys.url`, `notifications-sys.url`), the timeout `http.timeout`, the client ID `client.id` and the protected `client.secret` of the client application of the Process layer. The first version of the project has the Sandbox addresses, a timeout of 6000 and the client credentials typed into the flow.',
    'The project holds the three calls of the order that matter today. The team wrote the other four of the real flow in the same way, so what you do here is what they need too.',
    'In the flow post:\\orders select each HTTP Request and change its Path, its Response timeout and its Headers in the Properties view, so each value comes from the property of the sheet. The same jar then runs in Sandbox with the Sandbox sheet and in Production with the Production sheet.',
    'When every line is ticked, use Project, Team, Commit and Push.',
  ].join('\n\n'),
  checks: [
    chk('Addresses from properties', 'The call to customers-sys-api reads its address from the property customers-sys.url', { flow: ORDERS, has: `<http:request url="${holder('customers-sys.url')}/[^"]*"` }),
    chk('Addresses from properties', 'The call to inventory-sys-api reads its address from the property inventory-sys.url', { flow: ORDERS, has: `<http:request url="${holder('inventory-sys.url')}/[^"]*"` }),
    chk('Addresses from properties', 'The call to notifications-sys-api reads its address from the property notifications-sys.url', { flow: ORDERS, has: `<http:request url="${holder('notifications-sys.url')}/[^"]*"` }),
    chk('Timeout and client', 'Every call takes its Response timeout from the property http.timeout, not from a number', { flow: ORDERS, has: `<http:request responseTimeout="${holder('http.timeout')}"`, not: '<http:request responseTimeout="\\d' }),
    chk('Timeout and client', 'The client_id header comes from the property client.id', { flow: ORDERS, has: `client_id'?\\s*:\\s*${prop('client.id')}` }),
    chk('Timeout and client', 'The client_secret header comes from the protected property client.secret', { flow: ORDERS, has: `client_secret'?\\s*:\\s*${prop('client.secret')}` }),
    chk('Nothing typed in the project', 'No address of an environment is typed in a flow', { not: 'https?://[\\w.-]*cloudhub' }),
    chk('Nothing typed in the project', 'No client secret is typed in a flow', { not: "client_secret'?\\s*:\\s*'" }),
    chk('Nothing typed in the project', 'config.yaml has no address, secret, timeout or client', { in: 'config.yaml', not: 'url|secret|timeout|client' }),
    keepAutodiscovery('orders-prc-api'),
  ],
}

const WEB_SHOP = {
  title: 'Logs to Splunk from log4j2.xml',
  brief: [
    'The order path forwards its logs to Splunk: web-shop-exp-api, orders-prc-api and notifications-sys-api. Today you set it up for web-shop-exp-api in the code, and the other two get the same file. The project has the log4j2.xml that Studio makes: it writes to a file, which CloudHub does not read.',
    'Open src/main/resources/log4j2.xml from the Package Explorer. Add an Http appender named SPLUNK that posts to the HEC address of Splunk with the index mule. Its Authorization header reads the token from the system property splunk.hec.token, which you add in Runtime Manager as a protected property. Put an Async appender SPLUNK_ASYNC in front of it, so a slow Splunk never slows an order, and keep the CLOUDHUB appender of the platform. The root logger writes to both.',
    'The pattern of the lines keeps the correlation ID, so one order can be searched across the apps in part 10. It is a text file: type the lines in the editor.',
    'When every line is ticked, use Project, Team, Commit and Push. In Runtime Manager the Splunk step then ticks Disable CloudHub logs and adds the token.',
  ].join('\n\n'),
  checks: [
    chk('The Splunk appender', 'An Http appender named SPLUNK posts to the index mule', { in: 'log4j2.xml', has: '<Http name="SPLUNK"[^>]*[?&;]index=mule' }),
    chk('The Splunk appender', 'Its Authorization header reads the token from the system property splunk.hec.token', { in: 'log4j2.xml', has: '<Property name="Authorization" value="Splunk \\$\\{sys:splunk\\.hec\\.token\\}"' }),
    chk('The Splunk appender', 'An Async appender named SPLUNK_ASYNC wraps SPLUNK', { in: 'log4j2.xml', has: '<Async name="SPLUNK_ASYNC"[^>]*>\\s*<AppenderRef ref="SPLUNK"' }),
    chk('The root logger', 'The Log4J2CloudhubLogAppender named CLOUDHUB is in the file', { in: 'log4j2.xml', has: '<Log4J2CloudhubLogAppender name="CLOUDHUB"' }),
    chk('The root logger', 'The root logger writes to SPLUNK_ASYNC and to CLOUDHUB', { in: 'log4j2.xml', has: '<AsyncRoot[^>]*>(?=(?:(?!</AsyncRoot>).)*ref="SPLUNK_ASYNC")(?=(?:(?!</AsyncRoot>).)*ref="CLOUDHUB")' }),
    chk(KEEP, 'The pattern of the lines keeps the correlation ID %X{correlationId}', { in: 'log4j2.xml', has: '%X\\{correlationId\\}' }),
    chk(KEEP, 'The token is not typed in the file', { in: 'log4j2.xml', not: 'Splunk [\\w-]{6,}"' }),
    keepAutodiscovery('web-shop-exp-api'),
  ],
}


export default {
  start: (state) => {
    let s = withTask(state, 'notifications-sys-api', { stage: 0, ...NOTIFICATIONS })
    s = withTask(s, 'orders-prc-api', { stage: 0, ...ORDERS_TASK })
    return withTask(s, 'web-shop-exp-api', { stage: 0, ...WEB_SHOP })
  },
  steps: [
    {
      after: 'Get the client ID of Sandbox',
      step: studioStep({
        name: 'notifications-sys-api',
        since: SINCE,
        title: 'Take the mail address and token out of notifications-sys-api',
        how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project notifications-sys-api. It is about the two lines of the sheet that must come from properties and not from the flows. Then Project, Team, Commit and Push, so the jar you deploy next is the one you changed.',
      }),
    },
    {
      after: 'Where the keys go',
      step: studioStep({
        name: 'orders-prc-api',
        since: SINCE,
        title: 'Read the addresses of orders-prc-api from properties',
        how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project orders-prc-api. It is about the addresses of the System APIs, the timeout and the client of the sheet. Then Project, Team, Commit and Push.',
      }),
    },
    {
      after: 'See the layers in Visualizer',
      step: studioStep({
        name: 'web-shop-exp-api',
        since: SINCE,
        title: 'Prepare the Splunk appender of web-shop-exp-api',
        how: 'Open Anypoint Studio from the console menu and do the task in its Task tab, in the project web-shop-exp-api. It is about log4j2.xml, the file that sends the logs to Splunk. Then Project, Team, Commit and Push.',
      }),
    },
  ],
  solve: (s) => solveTask(solveTask(solveTask(s, 'notifications-sys-api', 1), 'orders-prc-api', 1), 'web-shop-exp-api', 1),
}
