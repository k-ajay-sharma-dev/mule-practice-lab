// Studio for go-live part 05 (business systems): see index.js for the shape and golive-345-kit.js for the projects. Three
// small projects, each the System API of a console step of the day: the Salesforce loyalty System API (JWT bearer, no password), the SAP
// orders System API (the RFC user, the gateway and the registered program ID) and the order mail System API (STARTTLS, IMAPS, the folders).
// The settings of the EDI partner are in Partner Manager. The B2B orders System API that takes its orders is a fourth
// project, and its jar comes from Commit and Push.
import { at, chk, keys, ph, studioPart } from './golive-345-kit.js'
import { withoutJar } from '../../studio-kit-lifecycle.js'
import { B2B_STUDIO_STEP } from '../../late-steps.js'
import { FLOW as B2B_FLOW, NAME as B2B_APP } from '../b2b-setup.pkg.js'

const PROPS = 'Load config.yaml with a Configuration properties element and add a Secure Properties Config, so the ${secure::...} values resolve'
const HAS_PROPS = '<configuration-properties[^>]*config\\.yaml.*?<secure-properties:config|<secure-properties:config.*?<configuration-properties[^>]*config\\.yaml'
const SECURE_XML = `<configuration-properties file="config.yaml"/>
<secure-properties:config name="Secure_Properties" file="secure.yaml" key="@{mule.key}">
  <secure-properties:encrypt algorithm="Blowfish"/>
</secure-properties:config>
`

const sf = {
  app: 'loyalty-crm-sys-api',
  after: 'Salesforce: the connected app',
  title: 'Studio: the Salesforce connection with the JWT bearer flow',
  about: 'The connected app and the API only user of the console steps, as the System API logs on with them.',
  taskTitle: 'Connect the loyalty System API to Salesforce without a password',
  brief: `loyalty-crm-sys-api sends the loyalty members to the Salesforce sandbox as Accounts. The console steps of the day made the API only user mule.loyalty@brightmart.example.uat and the connected app Brightmart Loyalty Sync with the certificate brightmart-loyalty-jwt-2027. The deployment sets salesforce.url, salesforce.audienceUrl, salesforce.consumerKey, salesforce.keyStore, salesforce.principal and the protected salesforce.keyStorePassword. Build the app so that it uses exactly those names. It logs on with the OAuth JWT bearer flow: no password and no security token anywhere, because the connected app pre-authorizes the user. The practice password and token in config.yaml must go. The members are upserted on Brightmart_Customer_Id__c, and a small query proves the login.`,
  starter: `<flow name="loyalty-customer-sync">
  <logger level="INFO" message="Loyalty sync started"/>
</flow>`,
  yaml: `http:
  port: "8081"
salesforce:
  url: "https://test.salesforce.com"
  username: "mule.loyalty@brightmart.example.uat"
  password: "practice-only-password"
  securityToken: "practice-only-token"
`,
  checks: [
    chk('Properties', 'config.yaml has the salesforce settings url, audienceUrl, consumerKey, keyStore and principal', { in: 'config.yaml', has: keys('salesforce', 'url', 'audienceUrl', 'consumerKey', 'keyStore', 'principal') }),
    chk('Properties', 'There is no password and no security token in config.yaml', { in: 'config.yaml', not: 'password\\s*:|securityToken\\s*:' }),
    chk('Global Elements', PROPS, { has: HAS_PROPS }),
    chk('Global Elements', 'A Salesforce Config with a JWT connection: consumer key ${salesforce.consumerKey}, key store ${salesforce.keyStore}, principal ${salesforce.principal}', { has: `<salesforce:sfdc-config.*?${at('salesforce:jwt-connection', { consumerKey: ph('salesforce.consumerKey'), keyStore: ph('salesforce.keyStore'), principal: ph('salesforce.principal') })}` }),
    chk('Global Elements', 'The JWT connection has the audience ${salesforce.audienceUrl} and the key store password ${secure::salesforce.keyStorePassword}', { has: `${at('salesforce:jwt-connection', { audienceUrl: ph('salesforce.audienceUrl'), storePassword: ph('secure::salesforce.keyStorePassword') })}` }),
    chk('Global Elements', 'The configuration has no basic connection with a user name and a password', { has: '<salesforce:sfdc-config', not: '<salesforce:basic-connection' }),
    chk('Flow loyalty-customer-sync', 'The flow loyalty-customer-sync upserts Accounts (Salesforce Upsert, object type Account) on the external ID Brightmart_Customer_Id__c', { flow: 'loyalty-customer-sync', has: `${at('salesforce:upsert', { objectType: 'Account', externalIdFieldName: 'Brightmart_Customer_Id__c' })}` }),
    chk('Flow sf-connection-test', 'A second flow, sf-connection-test, proves the login with a Salesforce Query: SELECT Id FROM Account LIMIT 1', { flow: 'sf-connection-test', has: '<salesforce:query.*?SELECT Id FROM Account' }),
  ],
  fixed: {
    xml: `${SECURE_XML}
<salesforce:sfdc-config name="Salesforce_Config">
  <salesforce:jwt-connection consumerKey="@{salesforce.consumerKey}" keyStore="@{salesforce.keyStore}" storePassword="@{secure::salesforce.keyStorePassword}" principal="@{salesforce.principal}" audienceUrl="@{salesforce.audienceUrl}" tokenEndpoint="@{salesforce.url}/services/oauth2/token"/>
</salesforce:sfdc-config>

<flow name="loyalty-customer-sync">
  <logger level="INFO" message="Loyalty sync started"/>
  <salesforce:upsert config-ref="Salesforce_Config" objectType="Account" externalIdFieldName="Brightmart_Customer_Id__c"/>
  <logger level="INFO" message="Loyalty members upserted"/>
</flow>

<flow name="sf-connection-test">
  <scheduler><scheduling-strategy><fixed-frequency frequency="3600000"/></scheduling-strategy></scheduler>
  <salesforce:query config-ref="Salesforce_Config">
    <salesforce:salesforce-query>SELECT Id FROM Account LIMIT 1</salesforce:salesforce-query>
  </salesforce:query>
  <logger level="INFO" message="Test Connection: connection is valid"/>
</flow>`,
    yaml: `http:
  port: "8081"
salesforce:
  url: "https://test.salesforce.com"
  audienceUrl: "https://test.salesforce.com"
  consumerKey: "3MVG9-practice-only-consumer-key"
  keyStore: "brightmart-loyalty-jwt-2027.jks"
  principal: "mule.loyalty@brightmart.example.uat"
`,
  },
}

const sap = {
  app: 'sap-orders-sys-api',
  after: 'SAP: destination, port and partner profile',
  title: 'Studio: the SAP connection and the registered program ID',
  about: 'The user, the gateway and the program ID of the SAP steps, as the System API uses them.',
  taskTitle: 'Connect the SAP orders System API to SAP',
  brief: `sap-orders-sys-api posts the ORDERS IDocs of the web shop to SAP and receives the INVOIC02 IDocs back. The console steps of the day made the System user MULE_RFC and, in SAP, the registered server destination with the program ID MULE_BRIGHTMART on the gateway sapgw00, with the partner profile BRIGHTWEB. The deployment sets sap.applicationServerHost, sap.systemNumber, sap.client, sap.username, sap.gatewayHost, sap.gatewayService, sap.programId, sap.connectionCount and the protected sap.password. Build the app so that it uses exactly those names. The listener registers at the gateway with the program ID: if it differs by one letter from the destination in SAP, no IDoc arrives. The practice password in config.yaml must go.`,
  starter: `<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>

<flow name="send-order-idoc">
  <logger level="INFO" message="Order received"/>
</flow>`,
  yaml: `http:
  port: "8081"
sap:
  applicationServerHost: "sap.brightmart.lab"
  systemNumber: "00"
  client: "100"
  username: "MULE_RFC"
  password: "practice-only-password"
`,
  checks: [
    chk('Properties', 'config.yaml has the sap settings applicationServerHost, systemNumber, client, username, gatewayHost, gatewayService, programId and connectionCount', { in: 'config.yaml', has: keys('sap', 'applicationServerHost', 'systemNumber', 'client', 'username', 'gatewayHost', 'gatewayService', 'programId', 'connectionCount') }),
    chk('Properties', 'The gateway service is sapgw00 and the program ID is MULE_BRIGHTMART, as in the destination in SAP', { in: 'config.yaml', has: '^(?=.*gatewayService:\\s*"?sapgw00)(?=.*programId:\\s*"?MULE_BRIGHTMART)' }),
    chk('Properties', 'The password is not in config.yaml: it is the protected property sap.password', { in: 'config.yaml', not: 'password\\s*:' }),
    chk('Global Elements', PROPS, { has: HAS_PROPS }),
    chk('Global Elements', 'An SAP Config whose connection uses ${sap.applicationServerHost}, the system number ${sap.systemNumber} and the client ${sap.client}', { has: `<sap:sap-config.*?${at('sap:simple-connection-provider-connection', { applicationServerHost: ph('sap.applicationServerHost'), systemNumber: ph('sap.systemNumber'), client: ph('sap.client') })}` }),
    chk('Global Elements', 'The connection logs in as ${sap.username} with the password ${secure::sap.password}', { has: `${at('sap:simple-connection-provider-connection', { username: ph('sap.username'), password: ph('secure::sap.password') })}` }),
    chk('Flow send-order-idoc', 'The flow send-order-idoc listens for POST on /orders and sends the IDoc with SAP Send, key ORDERS05', { flow: 'send-order-idoc', has: '<http:listener[^>]*path="/orders".*?<sap:send[^>]*ORDERS05' }),
    chk('Flow receive-invoice-idoc', 'The flow receive-invoice-idoc starts with an SAP On New Document with the gateway ${sap.gatewayHost}, the service ${sap.gatewayService} and the program ID ${sap.programId}', { flow: 'receive-invoice-idoc', has: `${at('sap:document-listener', { gatewayHost: ph('sap.gatewayHost'), gatewayService: ph('sap.gatewayService'), programID: ph('sap.programId') })}` }),
  ],
  fixed: {
    xml: `${SECURE_XML}
<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="0.0.0.0" port="@{http.port}"/>
</http:listener-config>

<sap:sap-config name="SAP_Config">
  <sap:simple-connection-provider-connection applicationServerHost="@{sap.applicationServerHost}" systemNumber="@{sap.systemNumber}" client="@{sap.client}" username="@{sap.username}" password="@{secure::sap.password}"/>
</sap:sap-config>

<flow name="send-order-idoc">
  <http:listener config-ref="HTTP_Listener_config" path="/orders" allowedMethods="POST"/>
  <logger level="INFO" message="#['Order of customer ' ++ (payload.customer default '')]"/>
  <sap:send config-ref="SAP_Config" key="ORDERS05"/>
</flow>

<flow name="receive-invoice-idoc">
  <sap:document-listener config-ref="SAP_Config" gatewayHost="@{sap.gatewayHost}" gatewayService="@{sap.gatewayService}" programID="@{sap.programId}" connectionCount="@{sap.connectionCount}"/>
  <logger level="INFO" message="#['IDoc ' ++ payload.IDOC.EDI_DC40.DOCNUM ++ ' received']"/>
</flow>`,
    yaml: `http:
  port: "8081"
sap:
  applicationServerHost: "sap.brightmart.lab"
  systemNumber: "00"
  client: "100"
  username: "MULE_RFC"
  gatewayHost: "sap.brightmart.lab"
  gatewayService: "sapgw00"
  programId: "MULE_BRIGHTMART"
  connectionCount: "2"
`,
  },
}

const mail = {
  app: 'order-mail-sys-api',
  after: 'Mail: the mailbox',
  title: 'Studio: the order mail System API with STARTTLS, IMAPS and its two folders',
  about: 'The mailbox, the app password and the folders of the console step, as the System API uses them.',
  taskTitle: 'Connect the order mail System API to the mail server',
  brief: `order-mail-sys-api sends the order confirmations from webshop@brightmart.example and reads what customers write to it. The console step of the day made the mailbox with the folders Processed and Error and its own app password. The deployment sets smtp.host, smtp.port, smtp.starttls, smtp.user, imap.host, imap.port, imap.user and the protected smtp.password and imap.password. Build the app so that it uses exactly those names. Sending uses port 587 with STARTTLS and reading uses IMAPS on port 993, never the plain ports 25 and 143. A mail that was read is moved to Processed, a mail that cannot be read is moved to Error, and nothing is deleted. The practice password in config.yaml must go.`,
  starter: `<flow name="sort-customer-mail">
  <logger level="INFO" message="Customer mail arrived"/>
</flow>`,
  yaml: `http:
  port: "8081"
smtp:
  host: "mail.brightmart.lab"
  port: "25"
  user: "webshop@brightmart.example"
  password: "practice-only-password"
imap:
  host: "mail.brightmart.lab"
  port: "143"
  user: "webshop@brightmart.example"
`,
  checks: [
    chk('Properties', 'config.yaml has the smtp settings host, port, starttls and user, the imap settings host, port and user, and the mail folders processedFolder and errorFolder', { in: 'config.yaml', has: keys('smtp', 'starttls', 'imap', 'processedFolder', 'errorFolder') }),
    chk('Properties', 'The values are SMTP port 587 with starttls true, and IMAP port 993', { in: 'config.yaml', has: '^(?=.*smtp:(?:(?!imap:).)*port:\\s*"?587)(?=.*smtp:(?:(?!imap:).)*starttls:\\s*"?true)(?=.*imap:.*port:\\s*"?993)' }),
    chk('Properties', 'There is no password in config.yaml: the two passwords are protected properties', { in: 'config.yaml', not: 'password\\s*:' }),
    chk('Global Elements', PROPS, { has: HAS_PROPS }),
    chk('Global Elements', 'An SMTP Config whose connection uses ${smtp.host}, ${smtp.port}, the user ${smtp.user} and the password ${secure::smtp.password}', { has: `<email:smtp-config.*?${at('email:smtp-connection', { host: ph('smtp.host'), port: ph('smtp.port'), user: ph('smtp.user'), password: ph('secure::smtp.password') })}` }),
    chk('Global Elements', 'The SMTP connection turns STARTTLS on: the property mail.smtp.starttls.enable with ${smtp.starttls}', { has: at('email:property', { key: 'mail\\.smtp\\.starttls\\.enable', value: ph('smtp.starttls') }) }),
    chk('Global Elements', 'An IMAP Config with an IMAPS connection: ${imap.host}, ${imap.port}, the user ${imap.user} and the password ${secure::imap.password}', { has: `<email:imap-config.*?${at('email:imaps-connection', { host: ph('imap.host'), port: ph('imap.port'), user: ph('imap.user'), password: ph('secure::imap.password') })}` }),
    chk('Flow sort-customer-mail', 'The flow sort-customer-mail reads the INBOX with an Email On New Email IMAP and moves a mail it has read to ${mail.processedFolder}', { flow: 'sort-customer-mail', has: `<email:listener-imap.*?<email:move-to-folder[^>]*targetFolder="${ph('mail.processedFolder')}"` }),
    chk('Flow sort-customer-mail', 'When a mail cannot be read, an error handler moves it to ${mail.errorFolder} and logs why', { flow: 'sort-customer-mail', has: `<on-error-(?:continue|propagate).*?<email:move-to-folder[^>]*targetFolder="${ph('mail.errorFolder')}".*?<logger` }),
  ],
  fixed: {
    xml: `${SECURE_XML}
<email:smtp-config name="Mailer_SMTP">
  <email:smtp-connection host="@{smtp.host}" port="@{smtp.port}" user="@{smtp.user}" password="@{secure::smtp.password}">
    <email:properties><email:property key="mail.smtp.starttls.enable" value="@{smtp.starttls}"/></email:properties>
  </email:smtp-connection>
</email:smtp-config>

<email:imap-config name="Mailer_IMAP">
  <email:imaps-connection host="@{imap.host}" port="@{imap.port}" user="@{imap.user}" password="@{secure::imap.password}"/>
</email:imap-config>

<flow name="sort-customer-mail">
  <email:listener-imap config-ref="Mailer_IMAP" folder="INBOX">
    <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>
  </email:listener-imap>
  <set-variable variableName="mailId" value="#[attributes.id]"/>
  <logger level="INFO" message="#['Mail ' ++ attributes.subject ++ ' read']"/>
  <email:move-to-folder config-ref="Mailer_IMAP" emailId="#[vars.mailId]" sourceFolder="INBOX" targetFolder="@{mail.processedFolder}" createTargetFolder="true"/>
  <error-handler>
    <on-error-continue type="ANY">
      <email:move-to-folder config-ref="Mailer_IMAP" emailId="#[vars.mailId]" sourceFolder="INBOX" targetFolder="@{mail.errorFolder}" createTargetFolder="true"/>
      <logger level="WARN" message="#['Mail could not be read: ' ++ (error.description default '')]"/>
    </on-error-continue>
  </error-handler>
</flow>`,
    yaml: `http:
  port: "8081"
smtp:
  host: "mail.brightmart.lab"
  port: "587"
  starttls: "true"
  user: "webshop@brightmart.example"
imap:
  host: "mail.brightmart.lab"
  port: "993"
  user: "webshop@brightmart.example"
mail:
  processedFolder: "Processed"
  errorFolder: "Error"
`,
  },
}

const b2b = {
  app: B2B_APP,
  after: 'EDI: Bayside Foods as a partner',
  title: B2B_STUDIO_STEP,
  about: 'Partner Manager checks the X12 and sends the 997, and the System API takes the order as JSON.',
  taskTitle: 'Build the B2B orders System API',
  brief: `${B2B_APP} is the order API for EDI partners. Partner Manager validates each X12 850, answers with the 997 and delivers the order as JSON {"orderNumber", "partner", "lines"} to POST /api/orders. The app never sees the X12, so it needs no EDI settings and no secret. A good order must not be lost: the app sends it on to orders-sys-api. Build the flow ${B2B_FLOW}: a listener on the port of the property http.port, a check that refuses an order without orderNumber or lines with 400, and for a good order an HTTP Request POST /api/orders to orders-sys-api (configuration Orders_API_Config, HTTPS to @{orders.host}; add orders.host "orders-sys-api.internal.brightmart.lab" to config.yaml), then a log line with the order number and the status 201.`,
  starter: `<flow name="${B2B_FLOW}">
  <logger level="INFO" message="Order received"/>
</flow>`,
  yaml: `http:
  port: "8081"
`,
  checks: [
    chk('Global Elements', 'config.yaml is read by a Configuration properties element', { has: '<configuration-properties[^>]*config\\.yaml' }),
    chk('Global Elements', 'An HTTP Listener configuration on the port ${http.port}', { has: at('http:listener-connection', { port: ph('http.port') }) }),
    chk('Properties', 'config.yaml has the address of the orders System API: orders.host', { in: 'config.yaml', has: keys('orders', 'host') }),
    chk('Global Elements', 'An HTTP Request configuration Orders_API_Config: HTTPS to the host ${orders.host}', { has: `<http:request-config[^>]*name="Orders_API_Config".*?${at('http:request-connection', { protocol: 'HTTPS', host: ph('orders.host') })}` }),
    chk(`Flow ${B2B_FLOW}`, 'A good order is sent on with an HTTP Request POST /api/orders (Orders_API_Config), before the answer 201', { flow: B2B_FLOW, has: '<otherwise>.*?<http:request(?=[^>]*method="POST")(?=[^>]*config-ref="Orders_API_Config")(?=[^>]*path="/api/orders").*?value="201"' }),
    chk(`Flow ${B2B_FLOW}`, 'It starts with an HTTP Listener for POST /api/orders', { flow: B2B_FLOW, has: '<http:listener(?=[^>]*path="/api/orders")(?=[^>]*allowedMethods="POST")' }),
    chk(`Flow ${B2B_FLOW}`, 'A Choice refuses an order without orderNumber or lines with a WARN log line and the status 400', { flow: B2B_FLOW, has: '<choice>.*?isEmpty\\(payload\\.orderNumber\\).*?isEmpty\\(payload\\.lines\\).*?<logger[^>]*level="WARN".*?value="400"' }),
    chk(`Flow ${B2B_FLOW}`, 'A good order is logged with its order number and answered 201', { flow: B2B_FLOW, has: '<otherwise>.*?<logger[^>]*payload\\.orderNumber.*?value="201"' }),
  ],
  fixed: {
    xml: `<configuration-properties file="config.yaml"/>
<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="0.0.0.0" port="@{http.port}"/>
</http:listener-config>

<http:request-config name="Orders_API_Config">
  <http:request-connection protocol="HTTPS" host="@{orders.host}" port="443"/>
</http:request-config>

<flow name="${B2B_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/api/orders" allowedMethods="POST"/>
  <choice>
    <when expression="#[isEmpty(payload.orderNumber) or isEmpty(payload.lines)]">
      <logger level="WARN" message="Order refused: orderNumber and lines are required"/>
      <set-variable variableName="httpStatus" value="400"/>
    </when>
    <otherwise>
      <http:request method="POST" config-ref="Orders_API_Config" path="/api/orders"/>
      <logger level="INFO" message="#['Order ' ++ payload.orderNumber ++ ' created']"/>
      <set-variable variableName="httpStatus" value="201"/>
    </otherwise>
  </choice>
</flow>`,
    yaml: `http:
  port: "8081"
orders:
  host: "orders-sys-api.internal.brightmart.lab"
`,
  },
}

const part = studioPart([sf, sap, mail, b2b])

export default { ...part, start: (state) => withoutJar(part.start(state), B2B_APP) }
