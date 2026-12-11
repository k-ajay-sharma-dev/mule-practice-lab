// Studio for go-live part 23 (day 2: the files, Salesforce, SAP, mail and EDI in Production): see index.js for the shape.
// The jar goes to Production without a change, so what differs between the environments must be a property. Two projects:
//   orders-prc-api         the addresses of the System APIs (the stock reservation in SAP is one of them) and the timeout
//   notifications-sys-api  the SMTP connection of the mail, with its password as a protected property
import { chk, G_FIX, G_KEEP, GLOBAL, mainFile, mainOf, studioStep, studioTasks, YAML } from './p1516-kit.js'
import { globalFixed, globalTyped, sendFlow, yamlFixed, yamlStart } from './p1516-files.js'

// ---------- orders-prc-api ----------
const ORDER_FLOW = 'post:\\orders:orders-prc-api-config'
const SBX = (api) => `https://${api}-lab1a2.internal-sbx.usa-e2.cloudhub.example/api`
const call = (name, url, timeout, path) => `    <http:request method="POST" ${url ? `url="${url}${path}"` : `url="\${${name}.url}${path}"`} responseTimeout="${timeout}" doc:name="${name} ${path}">
      <http:headers>#[{ 'client_id': p('client.id'), 'client_secret': p('client.secret') }]</http:headers>
    </http:request>`
const ordersFlow = (typed) => `  <flow name="${ORDER_FLOW}">
    <logger level="INFO" message="Start of the checkout" doc:name="Checkout"/>
${[
  ['orders-sys', '/orders'],
  ['inventory-sys', '/reservations'],
  ['notifications-sys', '/emails'],
].map(([name, path]) => (typed ? call(name, SBX(name.replace('-sys', '-sys-api')), '6000', path) : call(name, '', '${http.timeout}', path))).join('\n')}
    <ee:transform doc:name="The order of the contract">
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ orderId: payload.orderId default "O-2001", status: "CONFIRMED", trackingId: payload.trackingId default "BL-55102" }]]></ee:set-payload>
      </ee:message>
    </ee:transform>
  </flow>`

const ordersYamlStart = `${yamlStart}client:\n  id: "334147a9c0d4"\n`
const ordersYamlFixed = `${ordersYamlStart.replace('port: "8081"\n', 'port: "8081"\n  timeout: "6000"\n')}orders-sys:\n  url: "${SBX('orders-sys-api')}"\ninventory-sys:\n  url: "${SBX('inventory-sys-api')}"\nnotifications-sys:\n  url: "${SBX('notifications-sys-api')}"\n`

const ordersTask = {
  name: 'orders-prc-api',
  title: 'The addresses of the System APIs',
  doneText: 'No address of an environment is left in the project. The task is done.',
  brief: `When an order is placed, orders-prc-api calls three System APIs: orders-sys-api creates the order, inventory-sys-api reserves the stock (the one that talks to SAP) and notifications-sys-api sends the customer mail.

In the project the addresses of Sandbox are typed into the three calls, and each call has its response timeout as a number. The same jar goes to Production, where the System APIs have other addresses, so the jar must not hold any. Each call reads its address from a property (orders-sys.url, inventory-sys.url and notifications-sys.url, followed by the path of the call) and its response timeout from the property http.timeout.

The values of Sandbox stay in config.yaml for a run on your computer. config.yaml holds no secret: the client ID and the client secret of the calls are read as they are today.

Open the flow post:\\orders in ${mainOf('orders-prc-api')} and use the Properties of each HTTP Request. Open config.yaml from the Package Explorer.`,
  files: (p) => ({
    [mainOf(p.name)]: mainFile(p, { namespaces: ['api-gateway'], flows: { [ORDER_FLOW]: ordersFlow(true) } }),
    [GLOBAL]: '<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core"\n      xmlns:doc="http://www.mulesoft.org/schema/mule/documentation">\n\n<configuration-properties file="config.yaml"/>\n\n</mule>\n',
    [YAML]: ordersYamlStart,
  }),
  fixed: (p) => ({
    [mainOf(p.name)]: mainFile(p, { namespaces: ['api-gateway'], flows: { [ORDER_FLOW]: ordersFlow(false) } }),
    [YAML]: ordersYamlFixed,
  }),
  checks: [
    chk(G_FIX, 'The order is created at the address of the property orders-sys.url', { has: '<http:request[^>]*url="\\$\\{orders-sys\\.url\\}' }),
    chk(G_FIX, 'The stock is reserved at the address of the property inventory-sys.url', { has: '<http:request[^>]*url="\\$\\{inventory-sys\\.url\\}' }),
    chk(G_FIX, 'The mail is sent at the address of the property notifications-sys.url', { has: '<http:request[^>]*url="\\$\\{notifications-sys\\.url\\}' }),
    chk(G_FIX, 'No address of an environment is typed in a flow', { not: 'internal-(sbx|prd)' }),
    chk(G_FIX, 'All three calls take their timeout from the property http.timeout, and none has a number', { has: '(responseTimeout="\\$\\{http\\.timeout\\}".*){3}', not: 'responseTimeout="[0-9]' }),
    chk(G_FIX, 'config.yaml has the three addresses of Sandbox for a run on your computer', { in: 'config.yaml', has: '^(?=.*orders-sys: url: "?https://)(?=.*inventory-sys: url: "?https://)(?=.*notifications-sys: url: "?https://)' }),
    chk(G_FIX, 'config.yaml has the timeout 6000 under http', { in: 'config.yaml', has: 'http: .*timeout: "?6000' }),
    chk(G_FIX, 'config.yaml holds no secret', { in: 'config.yaml', not: 'secret' }),
    chk(G_KEEP, 'The calls still send the client ID and the client secret from the properties client.id and client.secret', { flow: ORDER_FLOW, has: "'client_id': p\\(['\"]client\\.id['\"]\\).*'client_secret': p\\(['\"]client\\.secret['\"]\\)" }),
    chk(G_KEEP, 'The checkout flow still answers with the order and its tracking ID', { flow: ORDER_FLOW, has: 'trackingId' }),
    chk(G_KEEP, 'The flow for GET /orders/{orderId} stays', { flow: 'get:\\orders\\(orderId):orders-prc-api-config' }),
    chk(G_KEEP, 'API Autodiscovery of the project stays', { has: '<api-gateway:autodiscovery[^>]*flowRef="orders-prc-api-main"' }),
  ],
}

// ---------- notifications-sys-api ----------
const SEND_LOG = "#['Sending a customer mail to ' ++ payload.to]"
const mailTask = {
  name: 'notifications-sys-api',
  title: 'The mail connection and its password',
  doneText: 'The connection holds no value of an environment. The task is done.',
  brief: `notifications-sys-api sends the customer mail over SMTP, the way the order mail System API (order-mail-sys-api) of today does. In the project the connection has the host, the port, the user and the password of the Sandbox mailbox typed into it, the password in plain text.

The jar goes to Production without a change, and the mail team made the Production mailbox with an app password. The connection must take each setting from a property: smtp.host, smtp.port, smtp.user and smtp.password, the names order-mail-sys-api uses. The password is a protected property that Runtime Manager holds. It is never in a file of the project.

config.yaml keeps the values of Sandbox for a run on your computer (host, port and user), and no password. The flow that sends the mail stays as it is.

Open the SMTP configuration in the Global Elements of global.xml and change its fields. Open config.yaml from the Package Explorer.`,
  files: (p) => ({
    [mainOf(p.name)]: mainFile(p, { namespaces: ['api-gateway', 'email'], flows: { 'post:\\emails:notifications-sys-api-config': sendFlow(SEND_LOG) } }),
    [GLOBAL]: globalTyped,
    [YAML]: yamlStart,
  }),
  fixed: () => ({ [GLOBAL]: globalFixed, [YAML]: yamlFixed }),
  checks: [
    chk(G_FIX, 'The SMTP host is the property smtp.host', { has: '<email:smtp-connection[^>]*host="\\$\\{smtp\\.host\\}"' }),
    chk(G_FIX, 'The SMTP port is the property smtp.port', { has: '<email:smtp-connection[^>]*port="\\$\\{smtp\\.port\\}"' }),
    chk(G_FIX, 'The SMTP user is the property smtp.user', { has: '<email:smtp-connection[^>]*user="\\$\\{smtp\\.user\\}"' }),
    chk(G_FIX, 'The SMTP password is the property smtp.password', { has: '<email:smtp-connection[^>]*password="\\$\\{smtp\\.password\\}"' }),
    chk(G_FIX, 'No password is typed into the connection', { not: '<email:smtp-connection[^>]*password="[^$"]' }),
    chk(G_FIX, 'config.yaml has the host, the port and the user of Sandbox under smtp', { in: 'config.yaml', has: '^(?=.*smtp: .*host: )(?=.*smtp: .*port: )(?=.*smtp: .*user: )' }),
    chk(G_FIX, 'config.yaml has no password', { in: 'config.yaml', not: 'password' }),
    chk(G_KEEP, 'The flow still sends with the configuration Email_SMTP', { flow: 'post:\\emails:notifications-sys-api-config', has: '<email:send[^>]*config-ref="Email_SMTP"' }),
    chk(G_KEEP, 'The mail is still sent from no-reply@brightmart.example', { flow: 'post:\\emails:notifications-sys-api-config', has: '<email:send[^>]*fromAddress="no-reply@brightmart\\.example"' }),
    chk(G_KEEP, 'API Autodiscovery of the project stays', { has: '<api-gateway:autodiscovery[^>]*flowRef="notifications-sys-api-main"' }),
  ],
}

const tasks = studioTasks([ordersTask, mailTask])

export default {
  start: tasks.start,
  solve: tasks.solve,
  steps: [
    { after: 'How SAP Production is set up', step: studioStep({ title: 'Studio: the addresses of the System APIs in orders-prc-api', name: 'orders-prc-api', about: 'the System APIs move to Production, so the jar must hold none of their addresses' }) },
    { after: 'How SAP Production is set up', step: studioStep({ title: 'Studio: the mail connection of notifications-sys-api', name: 'notifications-sys-api', about: 'the mail settings and the password are properties, not typed values' }) },
  ],
}
