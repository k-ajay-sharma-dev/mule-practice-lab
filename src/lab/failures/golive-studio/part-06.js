// Studio for go-live part 06: Workday, ServiceNow, Dynamics with SharePoint, and Shopify. See index.js for the shape.
// Five small tasks, one for each app the day deploys: the Workday workers System API, the ServiceNow incidents System API,
// the Microsoft connection of the Dynamics customers System API, the signed Shopify webhook and the Shopify orders System
// API. Each project is the package of the System API, so Commit and Push builds the jar that the deploy step then uses.
import { FEED, FEED_FLOW } from '../wd-setup.pkg.js'
import { BRIDGE as G_BRIDGE } from '../graph-setup.pkg.js'
import { ORDER_API as SHP_ORDERS, BRIDGE as SHP_BRIDGE, BRIDGE_FLOW as SHP_FLOW, BRIDGE_PATH as SHP_PATH } from '../shopify-setup.pkg.js'
import { WD_HOST, TENANT as WD_TENANT, SCREEN_USER } from '../../platform-workday.js'
import { ORG_URL, SP_HOST, TENANT_ID } from '../../platform-msgraph.js'
import { API_VERSION, SHOP } from '../../platform-shopify.js'
import { chk, committed, M, ph, projectOf, RES, solved, startWith, tagWith, taskOf, X, yamlAll } from './kit-678.js'
import { solveProject, studioDone } from '../../studio-kit-lifecycle.js'
import { SHP_ORDERS_STUDIO_STEP, SN_STUDIO_STEP } from '../../late-steps.js'
import { SN_APP, snProject, snTask } from './sn-incidents.js'

const WD_ISU = 'ISU_BRIGHTMART_FEED'
const WD_REPORT = 'INT_Worker_Feed'
const G_SITE = 'Sales'
const G_LIB = 'Contracts'
const QUEUE = 'shopify-orders'
const HOST = (url) => url.replace(/^https:\/\//, '')
const re = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const PROPS = 'Properties (config.yaml)'
const GLOBALS = 'Global elements (global.xml)'
const FLOW = 'Flows'

// ---------- Workday: the connection and the feed ----------

const WD_TASK = taskOf({
  title: 'Set the Workday connection and the worker flow',
  brief: `${FEED}, the Workday workers System API, reads the active workers of Workday through the custom report ${WD_REPORT} (RaaS) and sends them on. Set the project up the way the console will run it. The addresses, the user and the report name are properties in config.yaml, and the project holds no password: the connection reads \${workday.password}, which Runtime Manager supplies as a protected property when you deploy. The worker flow runs every 15 minutes, asks the report for the workers that changed since the last run and keeps a worker without an Email aside.\n\nThe values are in the Inbox of the part: the host ${WD_HOST} and the tenant ${WD_TENANT}, the integration user ${WD_ISU}, the report ${WD_REPORT} of the owner ${SCREEN_USER}, a response timeout of 60000 ms.`,
  checks: [
    chk(PROPS, `workday in config.yaml: host ${WD_HOST}, tenant ${WD_TENANT}, username ${WD_ISU} and responseTimeout 60000`, {
      in: 'config.yaml',
      has: yamlAll([['workday.host', re(WD_HOST)], ['workday.tenant', re(WD_TENANT)], ['workday.username', re(WD_ISU)], ['workday.responseTimeout', '60000']]),
    }),
    chk(PROPS, `raas in config.yaml: owner ${SCREEN_USER} and report ${WD_REPORT}`, { in: 'config.yaml', has: yamlAll([['raas.owner', re(SCREEN_USER)], ['raas.report', re(WD_REPORT)]]) }),
    chk(GLOBALS, 'Create the Configuration properties element that reads config.yaml', { has: tagWith('configuration-properties', 'file="config\\.yaml"') }),
    chk(GLOBALS, 'Create the HTTP Request configuration Workday_RaaS_Config: HTTPS on ${workday.host}, response timeout ${workday.responseTimeout}, basic authentication with ${workday.username} and ${workday.password}', {
      in: 'global.xml',
      has: `<http:request-config\\s(?=[^>]*name="Workday_RaaS_Config")(?=[^>]*responseTimeout="${ph('workday.responseTimeout')}").*?<http:request-connection\\s(?=[^>]*protocol="HTTPS")(?=[^>]*host="${ph('workday.host')}").*?<http:basic-authentication\\s(?=[^>]*username="${ph('workday.username')}")(?=[^>]*password="${ph('workday.password')}")`,
      not: 'password="(?!\\$\\{)',
    }),
    chk(FLOW, `Flow ${FEED_FLOW}: a Scheduler every 15 minutes`, { flow: FEED_FLOW, has: '<scheduler>.*?<fixed-frequency\\s+frequency="15"\\s+timeUnit="MINUTES"' }),
    chk(FLOW, `Flow ${FEED_FLOW}: an HTTP Request GET on Workday_RaaS_Config to /ccx/service/customreport2 with the tenant, the owner and the report from properties, and the query parameters Updated_From and Updated_To`, {
      flow: FEED_FLOW,
      has: `<http:request\\s(?=[^>]*method="GET")(?=[^>]*config-ref="Workday_RaaS_Config")(?=[^>]*customreport2)(?=[^>]*${ph('workday.tenant')})(?=[^>]*${ph('raas.owner')})(?=[^>]*${ph('raas.report')}).*?Updated_From.*?Updated_To`,
    }),
    chk(FLOW, `Flow ${FEED_FLOW}: a Choice that keeps a worker without an Email aside, with an Object Store Store`, { flow: FEED_FLOW, has: '<choice>.*?Email.*?<os:store\\s' }),
  ],
  files: {
    [`${M}global.xml`]: X(`<configuration-properties file="config.yaml"/>
<http:request-config name="Workday_RaaS_Config" responseTimeout="@{workday.responseTimeout}">
  <http:request-connection protocol="HTTPS" host="@{workday.host}" port="443">
    <http:authentication>
      <http:basic-authentication username="@{workday.username}" password="@{workday.password}"/>
    </http:authentication>
  </http:request-connection>
</http:request-config>
<os:object-store name="Worker_Store" persistent="true"/>`),
    [`${M}${FEED}.xml`]: X(`<flow name="${FEED_FLOW}">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <os:retrieve key="watermark" objectStore="Worker_Store">
    <os:default-value>#[now() - |P1D|]</os:default-value>
  </os:retrieve>
  <set-variable variableName="from" value="#[payload]"/>
  <set-variable variableName="to" value="#[now()]"/>
  <http:request method="GET" config-ref="Workday_RaaS_Config" path="/ccx/service/customreport2/@{workday.tenant}/@{raas.owner}/@{raas.report}">
    <http:query-params>#[{ format: "json", Updated_From: vars.from, Updated_To: vars.to }]</http:query-params>
  </http:request>
  <foreach collection="#[payload.Report_Entry]">
    <choice>
      <when expression="#[isEmpty(payload.Email)]">
        <logger level="WARN" message="#['Worker ' ++ payload.Employee_ID ++ ' has no Email, kept aside']"/>
        <os:store key="#['rejected-' ++ payload.Employee_ID]" objectStore="Worker_Store">
          <os:value>#[payload]</os:value>
        </os:store>
      </when>
      <otherwise>
        <logger level="INFO" message="#['Worker ' ++ payload.Employee_ID ++ ' sent to the identity hub']"/>
      </otherwise>
    </choice>
  </foreach>
  <os:store key="watermark" objectStore="Worker_Store">
    <os:value>#[vars.to]</os:value>
  </os:store>
</flow>`),
    [`${RES}config.yaml`]: `http:
  port: "8081"
workday:
  host: "${WD_HOST}"
  tenant: "${WD_TENANT}"
  username: "${WD_ISU}"
  responseTimeout: "60000"
raas:
  owner: "${SCREEN_USER}"
  report: "${WD_REPORT}"
`,
  },
})
const WD_START = projectOf(FEED, `<flow name="${FEED_FLOW}">\n  <logger level="INFO" message="Worker feed starts"/>\n</flow>`)

// ---------- Dynamics 365 and SharePoint: the Microsoft connection ----------

const OAUTH = (scope) => `<oauth:client-credentials-grant-type\\s(?=[^>]*clientId="${ph('azure.clientId')}")(?=[^>]*clientSecret="${ph('azure.clientSecret')}")(?=[^>]*tokenUrl="[^"]*${ph('azure.tenantId')}[^"]*oauth2/v2\\.0/token")(?=[^>]*scopes="${scope}")`
const G_TASK = taskOf({
  title: 'Set the Microsoft connection and the customer flows',
  brief: `${G_BRIDGE}, the Dynamics customers System API, upserts web shop customers as Accounts in Dataverse and files the contract of a customer in the ${G_LIB} library of the ${G_SITE} site in SharePoint. Both calls sign in as the app registration of the console with a client secret. Put the tenant and the addresses in config.yaml and give the project two HTTP Request configurations that get their token with the client credentials grant. The client ID and the client secret are properties that Runtime Manager supplies (the secret is protected), so the project holds neither. An Account is written on its alternate key accountnumber, so the same customer twice is one Account. A customer number that is too long for the key is kept aside.\n\nThe values: tenant ID ${TENANT_ID}, Dataverse ${ORG_URL}, SharePoint host ${SP_HOST}, site /sites/${G_SITE}, library ${G_LIB}.`,
  checks: [
    chk(PROPS, `azure in config.yaml: tenantId ${TENANT_ID}`, { in: 'config.yaml', has: yamlAll([['azure.tenantId', re(TENANT_ID)]]) }),
    chk(PROPS, `dataverse in config.yaml: url ${ORG_URL} and host ${HOST(ORG_URL)}`, { in: 'config.yaml', has: yamlAll([['dataverse.url', re(ORG_URL)], ['dataverse.host', re(HOST(ORG_URL))]]) }),
    chk(PROPS, `sharepoint in config.yaml: hostname ${SP_HOST}, sitePath /sites/${G_SITE} and library ${G_LIB}`, {
      in: 'config.yaml',
      has: yamlAll([['sharepoint.hostname', re(SP_HOST)], ['sharepoint.sitePath', re(`/sites/${G_SITE}`)], ['sharepoint.library', re(G_LIB)]]),
    }),
    chk(GLOBALS, 'Create the Configuration properties element that reads config.yaml', { has: tagWith('configuration-properties', 'file="config\\.yaml"') }),
    chk(GLOBALS, 'Create the HTTP Request configuration Dataverse_Config: HTTPS on ${dataverse.host}, OAuth client credentials with ${azure.clientId}, ${azure.clientSecret}, the token URL of ${azure.tenantId} and the scope ${dataverse.url}/.default', {
      in: 'global.xml',
      has: `<http:request-config\\s(?=[^>]*name="Dataverse_Config").*?<http:request-connection\\s(?=[^>]*protocol="HTTPS")(?=[^>]*host="${ph('dataverse.host')}").*?${OAUTH(`${ph('dataverse.url')}/\\.default`)}`,
    }),
    chk(GLOBALS, 'Create the HTTP Request configuration SharePoint_Config: HTTPS on graph.microsoft.com, the same client credentials and the scope https://graph.microsoft.com/.default', {
      in: 'global.xml',
      has: `<http:request-config\\s(?=[^>]*name="SharePoint_Config").*?<http:request-connection\\s(?=[^>]*protocol="HTTPS")(?=[^>]*host="graph\\.microsoft\\.com").*?${OAUTH('https://graph\\.microsoft\\.com/\\.default')}`,
      not: 'clientSecret="(?!\\$\\{)',
    }),
    chk(FLOW, 'Flow upsert-customer-flow: an HTTP Request PATCH on Dataverse_Config to /api/data/v9.2/accounts with the alternate key accountnumber in the address', {
      flow: 'upsert-customer-flow',
      has: '<http:request\\s(?=[^>]*method="PATCH")(?=[^>]*config-ref="Dataverse_Config")(?=[^>]*/api/data/v9\\.2/accounts\\(accountnumber=)',
    }),
    chk(FLOW, 'Flow upsert-customer-flow: a Choice on accountNumber that keeps a customer number that is too long aside, with an Object Store Store', { flow: 'upsert-customer-flow', has: '<choice>.*?accountNumber.*?<os:store\\s' }),
    chk(FLOW, 'Flow file-contract-flow: an HTTP Request PUT on SharePoint_Config to the Graph site address, with sharepoint.hostname, sharepoint.sitePath and sharepoint.library from properties', {
      flow: 'file-contract-flow',
      has: `<http:request\\s(?=[^>]*method="PUT")(?=[^>]*config-ref="SharePoint_Config")(?=[^>]*${ph('sharepoint.hostname')})(?=[^>]*${ph('sharepoint.sitePath')})(?=[^>]*${ph('sharepoint.library')})`,
    }),
  ],
  files: {
    [`${M}global.xml`]: X(`<configuration-properties file="config.yaml"/>
<http:request-config name="Dataverse_Config">
  <http:request-connection protocol="HTTPS" host="@{dataverse.host}" port="443">
    <http:authentication>
      <oauth:client-credentials-grant-type clientId="@{azure.clientId}" clientSecret="@{azure.clientSecret}" tokenUrl="https://login.microsoftonline.com/@{azure.tenantId}/oauth2/v2.0/token" scopes="@{dataverse.url}/.default"/>
    </http:authentication>
  </http:request-connection>
</http:request-config>
<http:request-config name="SharePoint_Config">
  <http:request-connection protocol="HTTPS" host="graph.microsoft.com" port="443">
    <http:authentication>
      <oauth:client-credentials-grant-type clientId="@{azure.clientId}" clientSecret="@{azure.clientSecret}" tokenUrl="https://login.microsoftonline.com/@{azure.tenantId}/oauth2/v2.0/token" scopes="https://graph.microsoft.com/.default"/>
    </http:authentication>
  </http:request-connection>
</http:request-config>
<os:object-store name="Reject_Store" persistent="true"/>`),
    [`${M}${G_BRIDGE}.xml`]: X(`<flow name="upsert-customer-flow">
  <choice>
    <when expression="#[sizeOf(payload.accountNumber) > 20]">
      <logger level="WARN" message="#['Customer number too long: ' ++ payload.accountNumber]"/>
      <os:store key="#[payload.accountNumber]" objectStore="Reject_Store">
        <os:value>#[payload]</os:value>
      </os:store>
      <set-variable variableName="httpStatus" value="400"/>
    </when>
    <otherwise>
      <http:request method="PATCH" config-ref="Dataverse_Config" path="/api/data/v9.2/accounts(accountnumber='#[payload.accountNumber]')">
        <http:headers>#[{ 'If-Match': '*' }]</http:headers>
      </http:request>
    </otherwise>
  </choice>
</flow>

<flow name="file-contract-flow">
  <http:request method="PUT" config-ref="SharePoint_Config" path="/v1.0/sites/@{sharepoint.hostname}:@{sharepoint.sitePath}:/drive/root:/@{sharepoint.library}/#[attributes.uriParams.customerNo]/contract.pdf:/content"/>
</flow>`),
    [`${RES}config.yaml`]: `http:
  port: "8081"
azure:
  tenantId: "${TENANT_ID}"
dataverse:
  url: "${ORG_URL}"
  host: "${HOST(ORG_URL)}"
sharepoint:
  hostname: "${SP_HOST}"
  sitePath: "/sites/${G_SITE}"
  library: "${G_LIB}"
`,
  },
})
const G_START = projectOf(G_BRIDGE, '<flow name="upsert-customer-flow">\n  <logger level="INFO" message="Customer upsert starts"/>\n</flow>\n\n<flow name="file-contract-flow">\n  <logger level="INFO" message="Contract filing starts"/>\n</flow>')

// ---------- Shopify: the signed webhook ----------

const LISTENER = '<http:listener-config name="HTTP_Listener_config">\n  <http:listener-connection host="0.0.0.0" port="${http.port}"/>\n</http:listener-config>'
const S_TASK = taskOf({
  title: 'Set the Shopify connection and the signed webhook flow',
  brief: `${SHP_BRIDGE}, the Shopify webhooks System API, takes the orders/create webhook of Shopify at POST /api${SHP_PATH}, checks that the call is signed by Shopify and puts the order on the Anypoint MQ queue ${QUEUE}. The shop, the API version and the queue are properties in config.yaml. The access token and the API secret of the custom app, and the client ID and secret of Anypoint MQ (written \${secure::mq.clientId} and \${secure::mq.clientSecret}), are properties that Runtime Manager supplies, so the project holds none of them. Shopify signs the raw body with the API secret and sends the result in the header X-Shopify-Hmac-Sha256: a call with another signature is answered 401 and nothing goes on the queue.\n\nThe values: shop ${SHOP}, API version ${API_VERSION}, queue ${QUEUE}.`,
  checks: [
    chk(PROPS, `shopify in config.yaml: shop ${SHOP} and apiVersion ${API_VERSION}`, { in: 'config.yaml', has: yamlAll([['shopify.shop', re(SHOP)], ['shopify.apiVersion', re(API_VERSION)]]) }),
    chk(PROPS, `orders in config.yaml: queue ${QUEUE}, and mq with the url of the broker`, { in: 'config.yaml', has: yamlAll([['orders.queue', re(QUEUE)], ['mq.url', 'https://[\\w./-]+']]) }),
    chk(GLOBALS, 'Create the Configuration properties element that reads config.yaml', { has: tagWith('configuration-properties', 'file="config\\.yaml"') }),
    chk(GLOBALS, 'Create the Anypoint MQ configuration Anypoint_MQ_Config on ${mq.url}, with the protected properties ${secure::mq.clientId} and ${secure::mq.clientSecret}, plus a Secure Properties Config', {
      has: `<anypoint-mq:config\\s(?=[^>]*name="Anypoint_MQ_Config").*?<anypoint-mq:connection\\s(?=[^>]*url="${ph('mq.url')}")(?=[^>]*clientId="${ph('secure::mq.clientId')}")(?=[^>]*clientSecret="${ph('secure::mq.clientSecret')}")`,
      not: 'clientSecret="(?!\\$\\{)',
    }),
    chk(GLOBALS, 'Create the HTTP Request configuration Shopify_Admin_Config: HTTPS on ${shopify.shop} with the default header X-Shopify-Access-Token from ${shopify.accessToken}', {
      has: `<http:request-config\\s(?=[^>]*name="Shopify_Admin_Config").*?<http:request-connection\\s(?=[^>]*protocol="HTTPS")(?=[^>]*host="${ph('shopify.shop')}").*?<http:default-header\\s(?=[^>]*key="X-Shopify-Access-Token")(?=[^>]*value="${ph('shopify.accessToken')}")`,
    }),
    chk(FLOW, `Flow ${SHP_FLOW}: sign the raw body with HMAC and \${shopify.apiSecret} and compare it with the header x-shopify-hmac-sha256`, { flow: SHP_FLOW, has: 'x-shopify-hmac-sha256.*?HMAC.*?shopify\\.apiSecret|HMAC.*?shopify\\.apiSecret.*?x-shopify-hmac-sha256' }),
    chk(FLOW, `Flow ${SHP_FLOW}: a wrong signature sets httpStatus 401 and nothing goes on the queue`, { flow: SHP_FLOW, has: '<choice>.*?<set-variable\\s(?=[^>]*variableName="httpStatus")(?=[^>]*value="401")' }),
    chk(FLOW, `Flow ${SHP_FLOW}: an Anypoint MQ Publish of the order to the queue \${orders.queue}`, { flow: SHP_FLOW, has: `<anypoint-mq:publish\\s(?=[^>]*config-ref="Anypoint_MQ_Config")(?=[^>]*destination="${ph('orders.queue')}")` }),
  ],
  files: {
    [`${M}global.xml`]: X(`${LISTENER}
<configuration-properties file="config.yaml"/>
<secure-properties:config name="Secure_Properties" file="secure.yaml" key="@{mule.key}">
  <secure-properties:encrypt algorithm="Blowfish"/>
</secure-properties:config>
<anypoint-mq:config name="Anypoint_MQ_Config">
  <anypoint-mq:connection url="@{mq.url}" clientId="@{secure::mq.clientId}" clientSecret="@{secure::mq.clientSecret}"/>
</anypoint-mq:config>
<http:request-config name="Shopify_Admin_Config">
  <http:request-connection protocol="HTTPS" host="@{shopify.shop}" port="443"/>
  <http:default-headers>
    <http:default-header key="X-Shopify-Access-Token" value="@{shopify.accessToken}"/>
  </http:default-headers>
</http:request-config>`),
    [`${M}${SHP_BRIDGE}.xml`]: X(`<flow name="${SHP_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/api${SHP_PATH}" allowedMethods="POST"/>
  <set-variable variableName="signature" value="#[attributes.headers['x-shopify-hmac-sha256']]"/>
  <set-variable variableName="expected" value="#[toBase64(dw::Crypto::HMACBinary(p('shopify.apiSecret') as Binary, payload as Binary, 'HmacSHA256'))]"/>
  <choice>
    <when expression="#[vars.signature != vars.expected]">
      <logger level="WARN" message="Webhook with a wrong signature refused"/>
      <set-variable variableName="httpStatus" value="401"/>
      <set-payload value="#[output application/json --- { message: 'Invalid signature' }]"/>
    </when>
    <otherwise>
      <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="@{orders.queue}"/>
      <set-payload value="#[output application/json --- { status: 'accepted' }]"/>
    </otherwise>
  </choice>
</flow>`),
    [`${RES}config.yaml`]: `http:
  port: "8081"
shopify:
  shop: "${SHOP}"
  apiVersion: "${API_VERSION}"
orders:
  queue: "${QUEUE}"
mq:
  url: "https://mq-us-east-1.anypoint.mulesoft.com/api/v1"
`,
  },
})
const S_START = projectOf(SHP_BRIDGE, `<flow name="${SHP_FLOW}">\n  <http:listener config-ref="HTTP_Listener_config" path="/api${SHP_PATH}" allowedMethods="POST"/>\n  <logger level="INFO" message="Webhook received"/>\n</flow>`)
S_START.files[`${M}global.xml`] = X(LISTENER)

// ---------- Shopify: the orders System API ----------

const O_FLOW = 'order-subscriber-flow'
const O_TASK = taskOf({
  title: 'Set the queue subscriber and the order list',
  brief: `${SHP_ORDERS}, the Shopify orders System API, takes each order from the Anypoint MQ queue ${QUEUE} and keeps it, and GET /orders lists them. The queue is the property mq.queue, which the console step also sets in Runtime Manager. The client ID and the client secret of Anypoint MQ are protected properties of Runtime Manager (written \${secure::mq.clientId} and \${secure::mq.clientSecret}), so the project holds neither. The same order can come twice, so it is stored under its order number.\n\nThe values: queue ${QUEUE}, broker https://mq-us-east-1.anypoint.mulesoft.com/api/v1.`,
  checks: [
    chk(PROPS, `mq in config.yaml: queue ${QUEUE} and the url of the broker`, { in: 'config.yaml', has: yamlAll([['mq.queue', re(QUEUE)], ['mq.url', 'https://[\\w./-]+']]) }),
    chk(GLOBALS, 'Create the Configuration properties element that reads config.yaml', { has: tagWith('configuration-properties', 'file="config\\.yaml"') }),
    chk(GLOBALS, 'Create the Anypoint MQ configuration Anypoint_MQ_Config on ${mq.url}, with the protected properties ${secure::mq.clientId} and ${secure::mq.clientSecret}, plus a Secure Properties Config', {
      has: `<anypoint-mq:config\\s(?=[^>]*name="Anypoint_MQ_Config").*?<anypoint-mq:connection\\s(?=[^>]*url="${ph('mq.url')}")(?=[^>]*clientId="${ph('secure::mq.clientId')}")(?=[^>]*clientSecret="${ph('secure::mq.clientSecret')}")`,
      not: 'clientSecret="(?!\\$\\{)',
    }),
    chk(FLOW, `Flow ${O_FLOW}: an Anypoint MQ Subscriber on the queue \${mq.queue}`, { flow: O_FLOW, has: `<anypoint-mq:subscriber\\s(?=[^>]*config-ref="Anypoint_MQ_Config")(?=[^>]*destination="${ph('mq.queue')}")` }),
    chk(FLOW, `Flow ${O_FLOW}: an Object Store Store keeps the order under its order number`, { flow: O_FLOW, has: '<os:store\\s(?=[^>]*key="#\\[payload\\.order\\]")' }),
    chk(FLOW, 'Flow get-orders: an HTTP Listener for GET /orders, then an Object Store Retrieve all', { flow: 'get-orders', has: '<http:listener\\s(?=[^>]*path="/orders")(?=[^>]*allowedMethods="GET").*?<os:retrieve-all\\s' }),
  ],
  files: {
    [`${M}global.xml`]: X(`${LISTENER}
<configuration-properties file="config.yaml"/>
<secure-properties:config name="Secure_Properties" file="secure.yaml" key="@{mule.key}">
  <secure-properties:encrypt algorithm="Blowfish"/>
</secure-properties:config>
<anypoint-mq:config name="Anypoint_MQ_Config">
  <anypoint-mq:connection url="@{mq.url}" clientId="@{secure::mq.clientId}" clientSecret="@{secure::mq.clientSecret}"/>
</anypoint-mq:config>
<os:object-store name="Order_Store" persistent="true"/>`),
    [`${M}${SHP_ORDERS}.xml`]: X(`<flow name="${O_FLOW}">
  <anypoint-mq:subscriber config-ref="Anypoint_MQ_Config" destination="@{mq.queue}"/>
  <os:store key="#[payload.order]" objectStore="Order_Store">
    <os:value>#[payload]</os:value>
  </os:store>
  <logger level="INFO" message="#['Order ' ++ payload.order ++ ' stored']"/>
</flow>

<flow name="get-orders">
  <http:listener config-ref="HTTP_Listener_config" path="/orders" allowedMethods="GET"/>
  <os:retrieve-all objectStore="Order_Store"/>
</flow>`),
    [`${RES}config.yaml`]: `http:
  port: "8081"
mq:
  url: "https://mq-us-east-1.anypoint.mulesoft.com/api/v1"
  queue: "${QUEUE}"
`,
  },
})
const O_START = projectOf(SHP_ORDERS, `<flow name="${O_FLOW}">\n  <logger level="INFO" message="Order received"/>\n</flow>`)
O_START.files[`${M}global.xml`] = X(LISTENER)

const HOW = (what) => `Open Anypoint Studio from the console menu and do the task in its Task tab: ${what}. Then Project, Team, Commit and Push: the jar it builds is the one you deploy next.`

export default {
  start: (state) =>
    startWith(state, {
      projects: [WD_START, snProject(), G_START, S_START, O_START],
      tasks: { [FEED]: WD_TASK, [SN_APP]: snTask(), [G_BRIDGE]: G_TASK, [SHP_BRIDGE]: S_TASK, [SHP_ORDERS]: O_TASK },
      drop: [FEED, SN_APP, G_BRIDGE, SHP_BRIDGE, SHP_ORDERS],
    }),
  steps: [
    { after: 'Workday: the report', step: { title: `Workday: the connection of ${FEED} in Studio`, how: HOW('the Workday connection from properties and the worker flow'), done: (s) => committed(s, [FEED]) } },
    { after: 'ServiceNow: the web service user', step: { title: SN_STUDIO_STEP, how: HOW('the ServiceNow connection and the two flows'), done: studioDone(SN_APP) } },
    { after: 'Dynamics: the application user', step: { title: `Dynamics: the Microsoft connection of ${G_BRIDGE} in Studio`, how: HOW('the connection to Dataverse and SharePoint, and the two customer flows'), done: (s) => committed(s, [G_BRIDGE]) } },
    { after: 'Shopify: the custom app', step: { title: `Shopify: the signed webhook of ${SHP_BRIDGE} in Studio`, how: HOW('the connection to the queue and the check of the Shopify signature'), done: (s) => committed(s, [SHP_BRIDGE]) } },
    { after: 'Shopify: the custom app', step: { title: SHP_ORDERS_STUDIO_STEP, how: HOW('the connection to the queue, the subscriber and the order list'), done: (s) => committed(s, [SHP_ORDERS]) } },
  ],
  solve: (s) => solveProject(solved(s, [FEED, G_BRIDGE, SHP_BRIDGE, SHP_ORDERS]), SN_APP),
}
